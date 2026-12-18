/**
 * Even Hub owner API.
 *
 * The portal accept/deny path lives in index.html (acceptAppointment / confirmDenyAppointment):
 * it writes status accepted or denied through the private roster, then emails the client.
 * Accept skips the confirmation when a deposit is still unpaid, and skips it when
 * confirmation email is off (a text can still go out). Deny emails "Request not accepted"
 * and does not refund; the denial copy tells the client to contact the business if they
 * already paid. A denied or cancelled status releases the slot. Saving the roster also
 * updates the public slot docs (the booking page and calendar feed) and the client list.
 *
 * This module performs that same save and those same client messages. It does not add a
 * second approval workflow. The glasses token is not a portal session: it is random,
 * shown once, stored as a hash, and revocable per business.
 */
import { readSession } from './owner-auth.js';
import { loadClients } from './private-clients.js';
import {
  buildConfirmedBooking,
  draftFromExtraction,
  extractFields,
  isoInZone,
  matchClient,
  slotOk as voiceSlotOk,
  transcribeWav,
} from './glasses-voice.js';

const TOKEN_PREFIX = 'sch_';
const HASH_PREFIX = 'glassesTok:';
const INDEX_PREFIX = 'glassesToks:';
const DEC_PREFIX = 'glassesDec:';
const MAIL_PREFIX = 'glassesMail:';
const SMS_PREFIX = 'glassesSms:';
const BIND_PREFIX = 'glassesBind:';
const QUEUE_PREFIX = 'glassesQueue:';
const MAX_ACTIVE = 3;
const MAX_PENDING = 20;
const MAX_NOTICES = 8;
const MAX_QUEUE = 20;
const NOTICE_MS = 14 * 24 * 60 * 60 * 1000;
const BOOKED_MS = 48 * 60 * 60 * 1000;
const QUEUE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAIL_TTL_SEC = 90 * 24 * 60 * 60;

function clip(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function jsonParse(raw) {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (_) { return null; }
}

async function kvGet(env, key) {
  if (!env || !env.AUTH_KV) return null;
  return jsonParse(await env.AUTH_KV.get(key));
}

async function kvPut(env, key, value, ttlSec) {
  if (!env || !env.AUTH_KV) return false;
  const opts = ttlSec ? { expirationTtl: ttlSec } : undefined;
  await env.AUTH_KV.put(key, JSON.stringify(value), opts);
  return true;
}

// Poll paths (widget, notify, feed) run every minute. A failed write must not
// become error 1101, and an unchanged value must not spend a KV write.
async function kvPutIfChanged(env, key, value, ttlSec) {
  const next = JSON.stringify(value);
  let current = null;
  try { current = await env.AUTH_KV.get(key); } catch (e) { current = null; }
  if (current === next) return false;
  try {
    await kvPut(env, key, value, ttlSec);
    return true;
  } catch (e) {
    console.warn('auth kv write failed');
    return false;
  }
}

async function kvDelete(env, key) {
  if (!env || !env.AUTH_KV || typeof env.AUTH_KV.delete !== 'function') return;
  await env.AUTH_KV.delete(key);
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export async function hashGlassesToken(token, pepper) {
  const data = new TextEncoder().encode(String(pepper || '') + '\n' + String(token || ''));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function pepperOf(env) {
  return env && env.AUTH_PEPPER ? String(env.AUTH_PEPPER) : '';
}

export function planOf(tenant) {
  if (tenant && (tenant.complimentaryPro === true || tenant.billingExempt === true)) return 'pro';
  const plan = String(tenant && tenant.plan || '').toLowerCase();
  if (plan === 'free' || plan === 'starter' || plan === 'pro') return plan;
  const price = Number(tenant && tenant.monthlyPrice);
  if (price === 29 || price === 49) return 'starter';
  if (price === 99) return 'pro';
  return 'free';
}

export function isWaitingRequest(booking) {
  if (!booking || booking.cancelled === true) return false;
  const status = String(booking.status == null ? '' : booking.status).replace(/[\s-]+/g, ' ').trim().toLowerCase();
  return status === 'pending' || status === 'requested';
}

function isCancelledBooking(booking) {
  if (!booking) return false;
  if (booking.cancelled === true) return true;
  const status = String(booking.status || '').toLowerCase();
  return status === 'cancelled' || status === 'canceled';
}

function isDeniedBooking(booking) {
  return String(booking && booking.status || '').toLowerCase() === 'denied';
}

function toMinutes(label) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*(AM|PM)?\s*$/i.exec(String(label || ''));
  if (!m) return 24 * 60;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const ampm = (m[3] || '').toUpperCase();
  if (ampm === 'PM' && h !== 12) h += 12;
  if (ampm === 'AM' && h === 12) h = 0;
  if (!ampm && h < 8) h += 12;
  return h * 60 + min;
}

/** Calendar date already stored in the business timezone. Do not shift it. */
export function formatWhen(dateStr, timeStr) {
  const raw = String(dateStr || '').trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  let dateLabel = raw;
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const dt = new Date(Date.UTC(year, month, day, 12, 0, 0));
    if (dt.getUTCFullYear() === year && dt.getUTCMonth() === month && dt.getUTCDate() === day) {
      dateLabel = new Intl.DateTimeFormat('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }).format(dt);
    }
  }
  const time = clip(timeStr, 20);
  return { dateLabel, when: [dateLabel, time].filter(Boolean).join(' · ') };
}

function shortNote(value) {
  return clip(String(value || '').replace(/\s+/g, ' '), 80);
}

function depositLabel(booking) {
  const amount = Number(booking && booking.depositAmount);
  if (!Number.isFinite(amount) || amount <= 0) return '';
  return booking.depositPaid === true ? 'Deposit paid' : 'Deposit not paid';
}

function rowFromBooking(booking) {
  const when = formatWhen(booking.date, booking.time);
  return {
    id: clip(booking.id, 40),
    client: clip(booking.clientName, 40) || 'Client',
    service: clip(booking.serviceName, 40) || 'Appointment',
    when: when.when,
    date: clip(booking.date, 10),
    time: clip(booking.time, 20),
    note: shortNote(booking.notes),
    deposit: depositLabel(booking),
  };
}

function bySoonest(a, b) {
  const ad = String(a.date || '');
  const bd = String(b.date || '');
  if (ad !== bd) return ad < bd ? -1 : 1;
  return toMinutes(a.time) - toMinutes(b.time);
}

function emailOn(tenant) {
  const notes = tenant && tenant.notifications;
  if (!notes || typeof notes !== 'object') return true;
  return notes.emailConfirmations !== false;
}

function depositBlocksConfirmation(booking) {
  return Number(booking && booking.depositAmount) > 0 && booking.depositPaid !== true;
}

function ownerReply(tenant) {
  const notes = tenant && tenant.notifications && typeof tenant.notifications === 'object' ? tenant.notifications : {};
  const pick = clip(notes.replyTo || (tenant && tenant.ownerEmail) || '', 160);
  return pick.indexOf('@') > 0 ? pick : '';
}

function businessName(tenant) {
  return clip(tenant && tenant.name, 120) || 'Schedi';
}

function publicSlug(tenant) {
  const slug = String((tenant && (tenant.slug || tenant.id)) || '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,40}$/.test(slug) ? slug : '';
}

function mayHavePaid(booking) {
  const pay = String((booking && (booking.paymentMethod || booking.paymentOption)) || '').toLowerCase();
  if (['cashapp', 'cash-app', 'zelle', 'venmo', 'paypal', 'card'].includes(pay)) return true;
  return !!(booking && booking.depositPaid === true);
}

function htmlFromText(text) {
  return '<div style="font-family:Arial,Helvetica,sans-serif;line-height:1.5;color:#0f172a"><p>'
    + esc(text).replace(/\n/g, '<br>')
    + '</p></div>';
}

function isSeries(booking) {
  const rec = booking && booking.recurrence;
  if (!rec || rec.frequency === 'once') return false;
  return Number(rec.total) > 1 || (Array.isArray(rec.dates) && rec.dates.length > 1);
}

export function buildDecisionMail(tenant, booking, decision) {
  const biz = businessName(tenant);
  const when = formatWhen(booking.date, booking.time);
  const service = clip(booking.serviceName, 80) || 'Appointment';
  const replyTo = ownerReply(tenant);
  if (decision === 'deny') {
    const refund = mayHavePaid(booking) ? ('If you already sent a payment, contact ' + biz + ' to get it back.') : '';
    const slug = publicSlug(tenant);
    const bookUrl = slug ? ('https://schedi.app/' + slug + '/') : '';
    const lines = [
      'Request not accepted',
      'Sorry, ' + biz + ' could not take this time. You are welcome to pick another one.',
      '',
      'Requested date: ' + (when.dateLabel || ''),
      'Requested time: ' + clip(booking.time, 20),
      'Service: ' + service,
      'Booking ref: #' + clip(booking.id, 40),
    ];
    if (refund) lines.push('', refund);
    if (bookUrl) lines.push('', 'Book another time:', bookUrl);
    lines.push('', '— ' + biz);
    const text = lines.join('\n');
    return {
      subject: 'Request not accepted \u2014 ' + biz,
      text,
      html: htmlFromText(text),
      replyTo,
    };
  }
  const slug = publicSlug(tenant);
  const manage = booking.manageToken && /^[A-Za-z0-9_-]{16,128}$/.test(String(booking.manageToken)) && slug
    ? ('https://schedi.app/' + slug + '/manage/' + booking.manageToken)
    : '';
  const extra = tenant && tenant.notifications && tenant.notifications.extraNote
    ? clip(tenant.notifications.extraNote, 500)
    : '';
  const lines = [
    isSeries(booking) ? 'Series booked' : "You're booked!",
    'See you soon at ' + biz + '.',
    '',
    'Service: ' + service,
    'Date: ' + (when.dateLabel || ''),
    'Time: ' + clip(booking.time, 20),
    'Booking ref: #' + clip(booking.id, 40),
  ];
  if (extra) lines.push('', extra);
  if (manage) lines.push('', 'Manage:', manage);
  lines.push('', '— ' + biz);
  const text = lines.join('\n');
  const subject = (isSeries(booking) ? 'Series booked' : "You're booked!") + ' \u2014 ' + biz;
  return { subject, text, html: htmlFromText(text), replyTo };
}

export function buildGlassesFeed(tenant, now) {
  const bookings = Array.isArray(tenant && tenant.appointments) ? tenant.appointments : [];
  const clock = now instanceof Date ? now.getTime() : Date.now();
  const pending = [];
  const notices = [];
  for (const booking of bookings) {
    if (!booking || !booking.id) continue;
    if (isWaitingRequest(booking)) {
      pending.push(rowFromBooking(booking));
      continue;
    }
    const row = rowFromBooking(booking);
    if (isCancelledBooking(booking)) {
      const at = Date.parse(booking.cancelledAt || booking.createdAt || '');
      if (!Number.isFinite(at) || clock - at > NOTICE_MS || clock < at) continue;
      notices.push(Object.assign({ kind: 'cancelled', title: 'Cancelled', at }, row));
      continue;
    }
    if (isDeniedBooking(booking)) continue;
    const created = Date.parse(booking.createdAt || '');
    const status = String(booking.status || '').toLowerCase();
    const confirmed = !status || status === 'accepted' || status === 'confirmed';
    if (confirmed && Number.isFinite(created) && clock - created >= 0 && clock - created < BOOKED_MS) {
      notices.push(Object.assign({ kind: 'booked', title: 'New booking', at: created }, row));
    }
  }
  pending.sort(bySoonest);
  notices.sort((a, b) => b.at - a.at);
  return {
    business: businessName(tenant),
    timezone: clip((tenant && (tenant.timezone || tenant.timeZone)) || 'America/New_York', 64) || 'America/New_York',
    pending: pending.slice(0, MAX_PENDING).map((row) => {
      const copy = Object.assign({}, row);
      return copy;
    }),
    notices: notices.slice(0, MAX_NOTICES).map((row) => ({
      id: row.kind + '-' + row.id,
      kind: row.kind,
      title: row.title,
      client: row.client,
      service: row.service,
      when: row.when,
      note: row.note,
    })),
  };
}

function widgetText(feed) {
  const n = feed.pending.length;
  const summary = n === 0 ? 'No requests' : (n === 1 ? '1 request' : (n + ' requests'));
  const lines = feed.pending.slice(0, 4).map((row) => row.client + ' · ' + (row.when || row.service));
  if (!lines.length && feed.notices.length) {
    const note = feed.notices[0];
    lines.push((note.title || 'Update') + ': ' + note.client);
  }
  if (!lines.length) lines.push('Nothing waiting');
  return {
    summary: clip(summary, 40),
    detail: clip(lines.join('\n'), 400),
  };
}

function originHost(origin) {
  try { return new URL(origin).hostname.toLowerCase(); } catch (_) { return ''; }
}

function isLocalHost(host) {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

function isPrivateHost(host) {
  if (isLocalHost(host) || host.endsWith('.local')) return true;
  const match = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export function schediDashboardOrigin(origin) {
  if (!origin) return true;
  let url;
  try { url = new URL(origin); } catch (_) { return false; }
  const host = url.hostname.toLowerCase();
  if ((host === 'schedi.app' || host === 'www.schedi.app') && url.protocol === 'https:') return true;
  if (url.protocol === 'https:' && host.endsWith('.schedi.pages.dev')) return true;
  if ((url.protocol === 'http:' || url.protocol === 'https:') && isLocalHost(host)) return true;
  return false;
}

/** Bearer calls from the Even WebView. https origins vary by install; http is only local dev. */
export function glassesWebViewOrigin(origin) {
  if (!origin || origin === 'null') return true;
  if (schediDashboardOrigin(origin)) return true;
  let url;
  try { url = new URL(origin); } catch (_) { return false; }
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:' && isPrivateHost(originHost(origin))) return true;
  return false;
}

function corsHeaders(origin, allow) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-EvenHub-Recipient-Id',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  if (allow && origin) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function respond(body, status, origin, allow) {
  return new Response(JSON.stringify(body), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, corsHeaders(origin, allow)),
  });
}

function bearer(request) {
  const header = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : '';
}

function safeTenantId(value) {
  const id = clip(value, 48);
  return /^[A-Za-z0-9_-]{1,48}$/.test(id) ? id : '';
}

function safeBookingId(value) {
  const id = clip(value, 40);
  return /^[A-Za-z0-9_-]{4,40}$/.test(id) ? id : '';
}

function normalizeDecision(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'approve' || raw === 'accept') return 'approve';
  if (raw === 'deny' || raw === 'decline') return 'deny';
  return '';
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > 20000) return { error: 'too_large' };
  if (!text) return { body: {} };
  try { return { body: JSON.parse(text) }; } catch (_) { return { error: 'invalid_json' }; }
}

async function ownerSession(env, body, deps) {
  const tenantId = safeTenantId(body && body.tenantId);
  if (!tenantId) return { error: { status: 400, body: { ok: false, error: 'invalid_tenant' } } };
  const session = await deps.readSession(env, body && body.session);
  if (!session) return { error: { status: 401, body: { ok: false, error: 'session_required' } } };
  if (session.role !== 'owner' || session.tenantId !== tenantId) {
    return { error: { status: 403, body: { ok: false, error: 'forbidden' } } };
  }
  return { tenantId };
}

function publicToken(row) {
  return {
    id: row.id,
    last4: row.last4 || '',
    createdAt: row.createdAt || '',
    revokedAt: row.revokedAt || '',
  };
}

async function tokenIndex(env, tenantId) {
  const rows = await kvGet(env, INDEX_PREFIX + tenantId);
  return Array.isArray(rows) ? rows : [];
}

async function handleTokenRoute(request, env, origin, deps) {
  if (request.method !== 'POST') return respond({ ok: false, error: 'method_not_allowed' }, 405, origin, true);
  const parsed = await readBody(request);
  if (parsed.error) return respond({ ok: false, error: parsed.error }, parsed.error === 'too_large' ? 413 : 400, origin, true);
  const body = parsed.body || {};
  const access = await ownerSession(env, body, deps);
  if (access.error) return respond(access.error.body, access.error.status, origin, true);
  const tenantId = access.tenantId;
  const action = clip(body.action, 20) || 'list';
  if (!env.AUTH_KV) return respond({ ok: false, error: 'auth_not_configured' }, 503, origin, true);

  if (action === 'list') {
    const rows = await tokenIndex(env, tenantId);
    return respond({ ok: true, tokens: rows.map(publicToken) }, 200, origin, true);
  }

  if (action === 'revoke') {
    const id = clip(body.id, 32);
    if (!/^[a-f0-9]{8,32}$/.test(id)) return respond({ ok: false, error: 'invalid_token' }, 400, origin, true);
    const rows = await tokenIndex(env, tenantId);
    const row = rows.find((item) => item && item.id === id);
    if (!row) return respond({ ok: false, error: 'not_found' }, 404, origin, true);
    if (!row.revokedAt) {
      row.revokedAt = new Date().toISOString();
      if (row.hash) await kvDelete(env, HASH_PREFIX + row.hash);
      delete row.hash;
      await kvPut(env, INDEX_PREFIX + tenantId, rows);
    }
    return respond({ ok: true, token: publicToken(row) }, 200, origin, true);
  }

  if (action === 'create') {
    const rows = await tokenIndex(env, tenantId);
    const active = rows.filter((item) => item && !item.revokedAt);
    if (active.length >= MAX_ACTIVE) {
      return respond({ ok: false, error: 'token_limit', limit: MAX_ACTIVE }, 409, origin, true);
    }
    const secret = TOKEN_PREFIX + randomHex(32);
    const hash = await hashGlassesToken(secret, pepperOf(env));
    const record = {
      id: randomHex(8),
      hash,
      last4: secret.slice(-4),
      createdAt: new Date().toISOString(),
      revokedAt: '',
      tenantId,
    };
    rows.push(record);
    await kvPut(env, HASH_PREFIX + hash, { tenantId, id: record.id, createdAt: record.createdAt });
    await kvPut(env, INDEX_PREFIX + tenantId, rows);
    return respond({
      ok: true,
      token: secret,
      id: record.id,
      last4: record.last4,
      createdAt: record.createdAt,
    }, 200, origin, true);
  }

  return respond({ ok: false, error: 'invalid_action' }, 400, origin, true);
}

async function tokenRecord(env, secret) {
  const token = String(secret || '').trim();
  if (!/^sch_[a-f0-9]{64}$/.test(token)) return null;
  const hash = await hashGlassesToken(token, pepperOf(env));
  const found = await kvGet(env, HASH_PREFIX + hash);
  if (!found || !found.tenantId) return null;
  const rows = await tokenIndex(env, found.tenantId);
  const row = rows.find((item) => item && item.id === found.id);
  if (!row || row.revokedAt) return null;
  return { tenantId: found.tenantId, id: found.id, hash };
}

async function touchToken(env, record) {
  if (!record) return;
  const rows = await tokenIndex(env, record.tenantId);
  const row = rows.find((item) => item && item.id === record.id);
  if (!row) return;
  const at = Date.parse(row.lastUsedAt || '');
  if (Number.isFinite(at) && Date.now() - at < 60 * 60 * 1000) return;
  row.lastUsedAt = new Date().toISOString();
  try {
    await kvPut(env, INDEX_PREFIX + record.tenantId, rows);
  } catch (e) {
    console.warn('auth kv write failed');
  }
}

async function requireToken(request, env, body) {
  const header = bearer(request);
  const secret = header || clip(body && (body.token || body.accessToken), 80);
  const record = await tokenRecord(env, secret);
  if (!record) return { error: { status: 401, body: { ok: false, error: 'unauthorized' } } };
  return { record };
}

async function loadTenant(env, tenantId, deps) {
  try {
    const tenant = await deps.getTenant(env, tenantId);
    if (!tenant) return { error: { status: 404, body: { ok: false, error: 'not_found' } } };
    if (!tenant.id) tenant.id = tenantId;
    return { tenant };
  } catch (_) {
    return { error: { status: 502, body: { ok: false, error: 'tenant_lookup_failed' } } };
  }
}

async function claim(env, key) {
  if (!env.AUTH_KV) return true;
  const existing = await env.AUTH_KV.get(key);
  if (existing) return false;
  await env.AUTH_KV.put(key, new Date().toISOString(), { expirationTtl: MAIL_TTL_SEC });
  return true;
}

async function release(env, key) {
  await kvDelete(env, key);
}

async function sendEffects(env, tenant, booking, decision, deps) {
  const target = decision === 'deny' ? 'denied' : 'accepted';
  const email = { sent: false, skipped: false, reason: '' };
  const sms = { sent: false, skipped: true, reason: 'not_requested' };
  if (decision === 'approve' && depositBlocksConfirmation(booking)) {
    email.skipped = true;
    email.reason = 'deposit_unpaid';
    return { email, sms: { sent: false, skipped: true, reason: 'deposit_unpaid' }, mailState: 'done' };
  }
  if (decision === 'approve' && deps.sendSms) {
    const smsKey = SMS_PREFIX + tenant.id + ':' + booking.id;
    if (await claim(env, smsKey)) {
      try {
        const result = await deps.sendSms(env, { tenantId: tenant.id, bookingId: booking.id });
        if (result && result.skipped) {
          sms.skipped = true;
          sms.reason = result.reason || 'skipped';
        } else if (result && result.ok === false) {
          await release(env, smsKey);
          sms.skipped = false;
          sms.reason = 'send_failed';
        } else {
          sms.sent = true;
          sms.skipped = false;
          sms.reason = '';
        }
      } catch (_) {
        await release(env, smsKey);
        sms.skipped = false;
        sms.reason = 'send_failed';
      }
    } else {
      sms.skipped = true;
      sms.reason = 'already';
    }
  }
  const clientEmail = clip(booking.clientEmail, 160);
  if (decision === 'approve' && !emailOn(tenant)) {
    email.skipped = true;
    email.reason = 'email_off';
    return { email, sms, mailState: 'done' };
  }
  if (!clientEmail || clientEmail.indexOf('@') < 1) {
    email.skipped = true;
    email.reason = 'no_email';
    return { email, sms, mailState: 'done' };
  }
  const mailKey = MAIL_PREFIX + tenant.id + ':' + booking.id + ':' + target;
  if (!(await claim(env, mailKey))) {
    email.skipped = true;
    email.reason = 'already';
    return { email, sms, mailState: 'done' };
  }
  const content = buildDecisionMail(tenant, booking, decision);
  try {
    if (!deps.sendResend) {
      await release(env, mailKey);
      email.reason = 'send_failed';
      return { email, sms, mailState: 'retry' };
    }
    const result = await deps.sendResend(env, {
      to: clientEmail,
      subject: content.subject,
      text: content.text,
      html: content.html,
      replyTo: content.replyTo || undefined,
      fromName: businessName(tenant),
      fromAddress: 'bookings@schedi.app',
    });
    if (!result || result.ok === false) {
      await release(env, mailKey);
      email.reason = 'send_failed';
      return { email, sms, mailState: 'retry' };
    }
    email.sent = true;
    return { email, sms, mailState: 'done' };
  } catch (_) {
    await release(env, mailKey);
    email.reason = 'send_failed';
    return { email, sms, mailState: 'retry' };
  }
}

async function rememberDecision(env, tenantId, bookingId, status, mailState) {
  await kvPut(env, DEC_PREFIX + tenantId + ':' + bookingId, {
    by: 'glasses',
    status,
    mail: mailState,
    at: new Date().toISOString(),
  }, MAIL_TTL_SEC);
}

async function decide(env, tenant, bookingId, decision, deps) {
  const appointments = (Array.isArray(tenant.appointments) ? tenant.appointments : []).map((item) => (
    item && typeof item === 'object' ? Object.assign({}, item) : item
  ));
  const idx = appointments.findIndex((item) => item && String(item.id) === bookingId);
  if (idx < 0) return { status: 404, body: { ok: false, error: 'not_found' } };
  const booking = appointments[idx];
  const target = decision === 'deny' ? 'denied' : 'accepted';
  const current = String(booking.status || '').toLowerCase();
  const waiting = isWaitingRequest(booking);

  async function already() {
    const rec = await kvGet(env, DEC_PREFIX + tenant.id + ':' + bookingId);
    if (rec && rec.by === 'glasses' && rec.status === target && (rec.mail === 'pending' || rec.mail === 'retry')) {
      const effects = await sendEffects(env, tenant, booking, decision, deps);
      await rememberDecision(env, tenant.id, bookingId, target, effects.mailState);
      return {
        status: 200,
        body: {
          ok: true,
          id: bookingId,
          status: target,
          already: true,
          retried: true,
          email: effects.email,
          sms: effects.sms,
        },
      };
    }
    return {
      status: 200,
      body: {
        ok: true,
        id: bookingId,
        status: target,
        already: true,
        email: { sent: false, skipped: true, reason: 'already' },
        sms: { sent: false, skipped: true, reason: 'already' },
      },
    };
  }

  if (!waiting) {
    if (current === target || (target === 'accepted' && current === 'confirmed')) return already();
    return { status: 409, body: { ok: false, error: 'not_pending', status: current || 'confirmed' } };
  }
  if (decision === 'approve' && planOf(tenant) === 'free') {
    return { status: 409, body: { ok: false, error: 'free_plan', message: 'Free bookings are already confirmed.' } };
  }

  booking.status = target;
  appointments[idx] = booking;
  let saved;
  try {
    saved = await deps.persist(env, tenant.id, appointments);
  } catch (_) {
    return { status: 502, body: { ok: false, error: 'save_failed' } };
  }
  const savedRow = (Array.isArray(saved) ? saved : appointments).find((item) => item && String(item.id) === bookingId) || booking;
  if (String(savedRow.status || '').toLowerCase() !== target) {
    return { status: 409, body: { ok: false, error: 'not_pending', status: String(savedRow.status || '') } };
  }
  await rememberDecision(env, tenant.id, bookingId, target, 'pending');
  const effects = await sendEffects(env, tenant, savedRow, decision, deps);
  await rememberDecision(env, tenant.id, bookingId, target, effects.mailState);
  return {
    status: 200,
    body: {
      ok: true,
      id: bookingId,
      status: target,
      already: false,
      email: effects.email,
      sms: effects.sms,
    },
  };
}

function queueEventId(kind, bookingId) {
  return kind + '-' + bookingId;
}

async function syncQueue(env, tenant, now) {
  const feed = buildGlassesFeed(tenant, now);
  const key = QUEUE_PREFIX + tenant.id;
  const stored = await kvGet(env, key);
  const events = stored && Array.isArray(stored.events) ? stored.events.slice() : [];
  const known = new Set(events.map((item) => item && item.id).filter(Boolean));
  const clockDate = now instanceof Date ? now : new Date();
  const clock = clockDate.toISOString();
  const clockMs = clockDate.getTime();
  function push(id, title, description) {
    if (known.has(id)) return;
    events.push({
      id,
      title: clip(title, 80),
      description: clip(description, 180),
      createdAt: clock,
      ackedAt: '',
    });
    known.add(id);
  }
  for (const row of feed.pending) {
    const bits = [row.client, row.service, row.when, row.deposit].filter(Boolean);
    push(queueEventId('req', row.id), 'New request', bits.join(' · '));
  }
  for (const row of feed.notices) {
    const title = row.title || 'Update';
    push(row.id, title, [row.client, row.service, row.when].filter(Boolean).join(' · '));
  }
  const pendingIds = new Set(feed.pending.map((row) => queueEventId('req', row.id)));
  const live = events.filter((item) => {
    if (!item || !item.id) return false;
    if (item.id.indexOf('req-') === 0 && !item.ackedAt && !pendingIds.has(item.id)) return false;
    const at = Date.parse(item.createdAt || '');
    if (Number.isFinite(at) && clockMs - at > QUEUE_TTL_MS) return false;
    return true;
  });
  live.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const trimmed = live.slice(-MAX_QUEUE);
  const previous = stored && Array.isArray(stored.events) ? stored.events : [];
  if (!previous.length && !trimmed.length) return trimmed;
  await kvPutIfChanged(env, key, { events: trimmed });
  return trimmed;
}

function nextNotification(events) {
  const open = (events || []).filter((item) => item && item.id && !item.ackedAt);
  open.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  return open[0] || null;
}

async function ackQueue(env, tenantId, ids) {
  const key = QUEUE_PREFIX + tenantId;
  const stored = await kvGet(env, key);
  const events = stored && Array.isArray(stored.events) ? stored.events : [];
  const want = new Set((Array.isArray(ids) ? ids : []).map((id) => clip(id, 80)).filter(Boolean));
  if (!want.size) return events;
  const now = new Date().toISOString();
  let changed = false;
  for (const item of events) {
    if (item && want.has(item.id) && !item.ackedAt) {
      item.ackedAt = now;
      changed = true;
    }
  }
  if (changed) {
    try {
      await kvPut(env, key, { events });
    } catch (e) {
      console.warn('auth kv write failed');
    }
  }
  return events;
}

function recipientId(request) {
  const raw = clip(request.headers.get('X-EvenHub-Recipient-Id') || '', 128);
  return /^[A-Za-z0-9_-]{8,128}$/.test(raw) ? raw : '';
}

async function bindRecipient(env, request, record) {
  const id = recipientId(request);
  if (!id || !record) return;
  const existing = await kvGet(env, BIND_PREFIX + id);
  if (
    existing
    && existing.tenantId === record.tenantId
    && existing.tokenId === record.id
    && existing.hash === record.hash
  ) return;
  try {
    await kvPut(env, BIND_PREFIX + id, {
      tenantId: record.tenantId,
      tokenId: record.id,
      hash: record.hash,
      updatedAt: new Date().toISOString(),
    }, 180 * 24 * 60 * 60);
  } catch (e) {
    console.warn('auth kv write failed');
  }
}

async function boundTenant(env, request) {
  const id = recipientId(request);
  if (!id) return null;
  const bind = await kvGet(env, BIND_PREFIX + id);
  if (!bind || !bind.tenantId || !bind.hash) return null;
  const hashRow = await kvGet(env, HASH_PREFIX + bind.hash);
  if (!hashRow || hashRow.tenantId !== bind.tenantId) return null;
  return bind.tenantId;
}

function notificationBody(event) {
  if (!event) return { notification: { available: false } };
  return {
    notification: {
      available: true,
      id: event.id,
      title: event.title || 'Schedi',
      description: event.description || 'Open Schedi',
    },
  };
}

async function rateOk(env, key, limit, windowSec) {
  if (!env.AUTH_KV) return true;
  const now = Date.now();
  const prev = jsonParse(await env.AUTH_KV.get(key)) || { n: 0, start: now };
  let rec = prev;
  if (!rec.start || now - Number(rec.start) > windowSec * 1000) rec = { n: 0, start: now };
  if (Number(rec.n) >= limit) return false;
  rec.n = Number(rec.n || 0) + 1;
  await env.AUTH_KV.put(key, JSON.stringify(rec), { expirationTtl: windowSec });
  return true;
}

export async function handleGlassesHttp(request, env, path, deps) {
  deps = deps || {};
  if (!deps.readSession) deps.readSession = readSession;
  const origin = request.headers.get('Origin') || '';
  const route = String(path || '').replace(/\/+$/, '') || '/';
  const tokenRoute = route === '/api/glasses/token';
  const allow = tokenRoute ? schediDashboardOrigin(origin) : glassesWebViewOrigin(origin);
  if (request.method === 'OPTIONS') {
    if (origin && !allow) return new Response(null, { status: 403, headers: { Vary: 'Origin' } });
    return new Response(null, { status: 204, headers: corsHeaders(origin, allow) });
  }
  if (!allow) return respond({ ok: false, error: 'origin_not_allowed' }, 403, origin, false);

  if (tokenRoute) return handleTokenRoute(request, env, origin, deps);

  if (route === '/api/glasses/notify') {
    if (request.method !== 'POST') return respond({ notification: { available: false } }, 405, origin, true);
    const parsed = await readBody(request);
    const body = parsed.body || {};
    const tenantId = await boundTenant(env, request);
    if (!tenantId) return respond({ notification: { available: false } }, 200, origin, true);
    let events = await ackQueue(env, tenantId, body.receivedIds);
    const loaded = await loadTenant(env, tenantId, deps);
    if (loaded.tenant) events = await syncQueue(env, loaded.tenant, deps.now ? deps.now() : new Date());
    return respond(notificationBody(nextNotification(events)), 200, origin, true);
  }

  if (route === '/api/glasses/widget') {
    if (request.method !== 'POST' && request.method !== 'GET') {
      return respond({ summary: 'Connect Schedi', detail: 'Paste token in app' }, 405, origin, true);
    }
    const parsed = request.method === 'POST' ? await readBody(request) : { body: {} };
    const body = parsed.body || {};
    const url = new URL(request.url);
    const secret = clip(body.token || url.searchParams.get('token') || bearer(request), 80);
    const record = await tokenRecord(env, secret);
    if (!record) return respond({ summary: 'Connect Schedi', detail: 'Paste token in app' }, 200, origin, true);
    await bindRecipient(env, request, record);
    const loaded = await loadTenant(env, record.tenantId, deps);
    if (loaded.error) return respond({ summary: 'Schedi', detail: 'Could not load' }, 200, origin, true);
    await syncQueue(env, loaded.tenant, deps.now ? deps.now() : new Date());
    const feed = buildGlassesFeed(loaded.tenant, deps.now ? deps.now() : new Date());
    return respond(widgetText(feed), 200, origin, true);
  }

  if (route === '/api/glasses/feed') {
    if (request.method !== 'GET' && request.method !== 'POST') {
      return respond({ ok: false, error: 'method_not_allowed' }, 405, origin, true);
    }
    const parsed = request.method === 'POST' ? await readBody(request) : { body: {} };
    if (parsed.error) return respond({ ok: false, error: parsed.error }, 400, origin, true);
    const auth = await requireToken(request, env, parsed.body);
    if (auth.error) return respond(auth.error.body, auth.error.status, origin, true);
    const loaded = await loadTenant(env, auth.record.tenantId, deps);
    if (loaded.error) return respond(loaded.error.body, loaded.error.status, origin, true);
    await touchToken(env, auth.record);
    await syncQueue(env, loaded.tenant, deps.now ? deps.now() : new Date());
    const feed = buildGlassesFeed(loaded.tenant, deps.now ? deps.now() : new Date());
    return respond(Object.assign({ ok: true }, feed), 200, origin, true);
  }

  if (route === '/api/glasses/decide') {
    if (request.method !== 'POST') return respond({ ok: false, error: 'method_not_allowed' }, 405, origin, true);
    const parsed = await readBody(request);
    if (parsed.error) return respond({ ok: false, error: parsed.error }, parsed.error === 'too_large' ? 413 : 400, origin, true);
    const auth = await requireToken(request, env, parsed.body);
    if (auth.error) return respond(auth.error.body, auth.error.status, origin, true);
    const decision = normalizeDecision(parsed.body && parsed.body.decision);
    const bookingId = safeBookingId(parsed.body && (parsed.body.id || parsed.body.bookingId));
    if (!decision) return respond({ ok: false, error: 'invalid_decision' }, 400, origin, true);
    if (!bookingId) return respond({ ok: false, error: 'invalid_booking' }, 400, origin, true);
    if (!(await rateOk(env, 'glassesRate:' + auth.record.tenantId, 30, 600))) {
      return respond({ ok: false, error: 'rate_limited' }, 429, origin, true);
    }
    const loaded = await loadTenant(env, auth.record.tenantId, deps);
    if (loaded.error) return respond(loaded.error.body, loaded.error.status, origin, true);
    await touchToken(env, auth.record);
    const result = await decide(env, loaded.tenant, bookingId, decision, deps);
    if (result.status === 200) {
      try { await syncQueue(env, Object.assign({}, loaded.tenant, {
        appointments: (loaded.tenant.appointments || []).map((item) => (
          item && String(item.id) === bookingId
            ? Object.assign({}, item, { status: result.body.status })
            : item
        )),
      }), deps.now ? deps.now() : new Date()); } catch (_) {}
    }
    return respond(result.body, result.status, origin, true);
  }

  if (route === '/api/glasses/voice-booking') {
    return handleVoiceBooking(request, env, origin, deps);
  }
  if (route === '/api/glasses/voice-booking/confirm') {
    return handleVoiceConfirm(request, env, origin, deps);
  }

  return respond({ ok: false, error: 'not_found' }, 404, origin, true);
}

async function readWav(request) {
  const type = String(request.headers.get('content-type') || '').toLowerCase();
  if (type.includes('application/json')) {
    const parsed = await readBody(request);
    if (parsed.error) return { error: parsed.error };
    const raw = parsed.body && (parsed.body.wav || parsed.body.audio);
    if (typeof raw !== 'string' || !raw) return { error: 'empty_audio' };
    let bytes;
    try { bytes = Uint8Array.from(atob(raw), (ch) => ch.charCodeAt(0)); } catch (_) { return { error: 'not_wav' }; }
    if (bytes.length > 1500000) return { error: 'too_large' };
    return wavBytes(bytes);
  }
  const buf = await request.arrayBuffer();
  if (buf.byteLength > 1500000) return { error: 'too_large' };
  return wavBytes(new Uint8Array(buf));
}

function wavBytes(bytes) {
  if (!bytes || bytes.length < 44) return { error: 'empty_audio' };
  const head = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (head !== 'RIFF') return { error: 'not_wav' };
  return { bytes };
}

async function handleVoiceBooking(request, env, origin, deps) {
  if (request.method !== 'POST') return respond({ ok: false, error: 'method_not_allowed' }, 405, origin, true);
  const auth = await requireToken(request, env, {});
  if (auth.error) return respond(auth.error.body, auth.error.status, origin, true);
  if (!(await rateOk(env, 'glassesVoice:' + auth.record.tenantId, 8, 600))) {
    return respond({ ok: false, error: 'rate_limited' }, 429, origin, true);
  }
  const audio = await readWav(request);
  if (audio.error) {
    const status = audio.error === 'too_large' ? 413 : 400;
    return respond({ ok: false, error: audio.error }, status, origin, true);
  }
  const loaded = await loadTenant(env, auth.record.tenantId, deps);
  if (loaded.error) return respond(loaded.error.body, loaded.error.status, origin, true);
  const now = deps.now ? deps.now() : new Date();
  let transcript = '';
  try {
    transcript = deps.transcribe
      ? await deps.transcribe(env, audio.bytes)
      : await transcribeWav(env, audio.bytes);
  } catch (err) {
    console.error('glasses-voice-transcribe', clip(err && (err.message || err), 180), 'bytes', audio.bytes.length);
    return respond({ ok: false, reason: 'Transcription failed.', bytes: audio.bytes.length }, 502, origin, true);
  }
  transcript = clip(transcript, 2000);
  console.log('glasses-voice', JSON.stringify({ bytes: audio.bytes.length, transcriptChars: transcript.length }));
  if (!transcript) return respond({ ok: false, transcript: '', reason: 'Transcript empty.', bytes: audio.bytes.length }, 200, origin, true);
  let extracted;
  try {
    extracted = deps.extract
      ? await deps.extract(env, transcript, loaded.tenant, isoInZone(now, loaded.tenant.timezone || loaded.tenant.timeZone))
      : await extractFields(env, transcript, loaded.tenant, isoInZone(now, loaded.tenant.timezone || loaded.tenant.timeZone));
  } catch (err) {
    const detail = clip(err && (err.message || err), 500);
    console.error('glasses-voice-extract', detail, 'bytes', audio.bytes.length, 'transcriptChars', transcript.length);
    return respond({ ok: false, transcript, reason: "Couldn't parse the booking.", detail }, 200, origin, true);
  }
  const draft = draftFromExtraction(loaded.tenant, extracted, now);
  if (!draft.ok) return respond({ ok: false, transcript, reason: draft.reason }, 200, origin, true);
  return respond({ ok: true, transcript, draft: draft.draft }, 200, origin, true);
}

async function handleVoiceConfirm(request, env, origin, deps) {
  if (request.method !== 'POST') return respond({ ok: false, error: 'method_not_allowed' }, 405, origin, true);
  const parsed = await readBody(request);
  if (parsed.error) return respond({ ok: false, error: parsed.error }, parsed.error === 'too_large' ? 413 : 400, origin, true);
  const auth = await requireToken(request, env, parsed.body);
  if (auth.error) return respond(auth.error.body, auth.error.status, origin, true);
  if (!(await rateOk(env, 'glassesVoice:' + auth.record.tenantId, 8, 600))) {
    return respond({ ok: false, error: 'rate_limited' }, 429, origin, true);
  }
  const loaded = await loadTenant(env, auth.record.tenantId, deps);
  if (loaded.error) return respond(loaded.error.body, loaded.error.status, origin, true);
  const body = parsed.body || {};
  const draft = {
    client: clip(body.client, 80),
    service: clip(body.service, 80),
    serviceId: clip(body.serviceId, 40),
    date: clip(body.date, 10),
    time: clip(body.time, 20),
  };
  const service = (loaded.tenant.services || []).find((svc) => svc && String(svc.id) === draft.serviceId)
    || (loaded.tenant.services || []).find((svc) => svc && clip(svc.name, 80) === draft.service);
  if (!service) return respond({ ok: false, error: 'invalid_service' }, 400, origin, true);
  const duration = Number(service.durationMins) > 0 ? Math.round(Number(service.durationMins)) : 60;
  const now = deps.now ? deps.now() : new Date();
  if (!voiceSlotOk(loaded.tenant, draft.date, draft.time, duration, now)) {
    return respond({ ok: false, error: 'slot_taken', message: 'That time is no longer open.' }, 409, origin, true);
  }
  let clients = [];
  try { clients = await loadClients(env, loaded.tenant.id); } catch (_) { clients = []; }
  const contact = matchClient(draft.client, clients, loaded.tenant.appointments || []);
  const built = buildConfirmedBooking(loaded.tenant, Object.assign({}, draft, { service: service.name, serviceId: String(service.id) }), contact);
  if (built.error) return respond({ ok: false, error: built.error }, 400, origin, true);
  const existing = Array.isArray(loaded.tenant.appointments) ? loaded.tenant.appointments.slice() : [];
  const saved = existing.concat([built.booking]);
  try {
    await deps.persist(env, loaded.tenant.id, saved);
  } catch (_) {
    return respond({ ok: false, error: 'save_failed' }, 502, origin, true);
  }
  const hasContact = !!(built.booking.clientEmail || built.booking.clientPhone);
  let email = { sent: false, skipped: true, reason: 'no_email' };
  let sms = { sent: false, skipped: true, reason: 'not_requested' };
  if (hasContact) {
    const effects = await sendEffects(env, loaded.tenant, built.booking, 'approve', deps);
    email = effects.email;
    sms = effects.sms;
  }
  try {
    await syncQueue(env, Object.assign({}, loaded.tenant, { appointments: saved }), now);
  } catch (_) {}
  return respond({
    ok: true,
    id: built.booking.id,
    status: built.booking.status || 'accepted',
    when: draft.date + ' ' + draft.time,
    email,
    sms,
  }, 200, origin, true);
}
