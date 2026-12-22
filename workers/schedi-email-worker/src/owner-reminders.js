/**
 * Owner upcoming-appointment reminders (email + Web Push).
 * Starter and Pro only, including complimentary Pro / billing-exempt accounts.
 * Off until the owner turns ownerRemindersEnabled on.
 * Dedup lives in ownerApptReminders, never bookingReminders.
 */
import { tenantPlanName } from './cancellation-fee.js';
import { parseClockMinutes, wallTimeToUtc } from './booking-notice.js';
import { resolveOwnerNotifyAddress } from './owner-notify.js';
import { adminAuthHeaders } from './firebase-admin.js';
import { decodeDoc, encodeValue, privateTenantsUrl } from './tenant-private.js';
import { readSession } from './owner-auth.js';
import {
  sendWebPush,
  vapidConfigured,
  vapidPublicKey,
} from './web-push.js';

export const OWNER_REMINDER_LEADS = [0, 15, 30, 60, 120];
export const DEFAULT_OWNER_REMINDER_LEAD = 30;
export const REMINDER_WINDOW_MS = 15 * 60 * 1000;
export const ZERO_LEAD_GRACE_MS = 10 * 60 * 1000;
const DEFAULT_TZ = 'America/New_York';
const PORTAL_URL = 'https://schedi.app/login';
const HELLO_FROM = 'hello@schedi.app';
const MAX_SUBS_PER_TENANT = 20;
const ICON_URL = '/assets/homescreen-icon.png';

function clip(v, n) {
  return String(v == null ? '' : v).trim().slice(0, n || 160);
}

function safeId(v) {
  const s = clip(v, 80);
  return /^[A-Za-z0-9_-]{1,80}$/.test(s) ? s : '';
}

function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function ownerRemindersPlanAllowed(tenant) {
  const plan = tenantPlanName(tenant);
  return plan === 'starter' || plan === 'pro';
}

export function tenantTimezone(tenant) {
  return String((tenant && (tenant.timezone || tenant.timeZone)) || DEFAULT_TZ).trim() || DEFAULT_TZ;
}

export function normalizeLeadMinutes(value) {
  const n = parseInt(value, 10);
  return OWNER_REMINDER_LEADS.indexOf(n) !== -1 ? n : null;
}

export function ownerReminderLeads(tenant) {
  const raw = tenant && tenant.ownerReminderLeadMinutes;
  const list = Array.isArray(raw) ? raw : (raw == null || raw === '' ? [DEFAULT_OWNER_REMINDER_LEAD] : [raw]);
  const out = [];
  for (const item of list) {
    const n = normalizeLeadMinutes(item);
    if (n != null && out.indexOf(n) === -1) out.push(n);
  }
  return out.length ? out : [DEFAULT_OWNER_REMINDER_LEAD];
}

export function ownerRemindersEnabled(tenant) {
  return !!(tenant && tenant.ownerRemindersEnabled === true);
}

export function ownerReminderEmailOn(tenant) {
  if (!ownerRemindersEnabled(tenant)) return false;
  if (tenant.ownerReminderEmail === false) return false;
  return true;
}

export function ownerReminderPushOn(tenant) {
  return ownerRemindersEnabled(tenant) && tenant.ownerReminderPush === true;
}

/** Confirmed/accepted only. Legacy empty status counts as accepted. */
export function isOwnerRemindableBooking(booking) {
  if (!booking || !booking.id) return false;
  if (booking.cancelled === true || booking.deleted === true) return false;
  if (booking.walkIn === true) return false;
  const status = String((booking.status || booking.state) || '').toLowerCase();
  if (!status) return true;
  if (status === 'accepted' || status === 'confirmed') return true;
  return false;
}

export function appointmentStartUtc(booking, timeZone) {
  const mins = parseClockMinutes(booking && booking.time);
  if (mins == null) return null;
  const start = wallTimeToUtc(booking && booking.date, mins, timeZone || DEFAULT_TZ);
  if (!start || Number.isNaN(start.getTime())) return null;
  return start;
}

/**
 * True when `now` is in [targetReminderTime, targetReminderTime + 15 min).
 * For lead 0, also skip once the appointment has passed by more than 10 min.
 */
export function inOwnerReminderWindow(now, appointmentStart, leadMinutes) {
  const lead = normalizeLeadMinutes(leadMinutes);
  if (lead == null || !appointmentStart) return false;
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const startMs = appointmentStart instanceof Date ? appointmentStart.getTime() : Number(appointmentStart);
  if (!Number.isFinite(nowMs) || !Number.isFinite(startMs)) return false;
  const target = startMs - lead * 60 * 1000;
  if (nowMs < target) return false;
  if (nowMs >= target + REMINDER_WINDOW_MS) return false;
  if (lead === 0 && nowMs > startMs + ZERO_LEAD_GRACE_MS) return false;
  return true;
}

export function ownerReminderDocId(tenantId, bookingId, leadMinutes) {
  const t = safeId(tenantId) || String(tenantId || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
  const b = String(bookingId || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
  const lead = normalizeLeadMinutes(leadMinutes);
  return t + '__' + b + '__' + String(lead == null ? DEFAULT_OWNER_REMINDER_LEAD : lead);
}

export function leadLabel(leadMinutes) {
  const n = normalizeLeadMinutes(leadMinutes);
  if (n === 0) return 'Appointment starting now';
  if (n === 15) return 'Upcoming appointment in 15 min';
  if (n === 30) return 'Upcoming appointment in 30 min';
  if (n === 60) return 'Upcoming appointment in 1 hour';
  if (n === 120) return 'Upcoming appointment in 2 hours';
  return 'Upcoming appointment';
}

function formatClock(booking) {
  return clip(booking && booking.time, 20);
}

export function buildOwnerPushPayload(booking, leadMinutes) {
  const client = clip(booking && booking.clientName, 80) || 'Client';
  const service = clip(booking && booking.serviceName, 80) || 'Appointment';
  const time = formatClock(booking);
  return {
    title: leadLabel(leadMinutes),
    body: [time, client + ' · ' + service].filter(Boolean).join(' — ').replace(' — ', ' — '),
    url: PORTAL_URL,
    icon: ICON_URL,
  };
}

export function buildOwnerReminderEmail(tenant, booking, leadMinutes) {
  const biz = clip(tenant && tenant.name, 80) || 'your business';
  const client = clip(booking && booking.clientName, 80) || 'Client';
  const service = clip(booking && booking.serviceName, 80) || 'Appointment';
  const date = clip(booking && booking.date, 20);
  const time = formatClock(booking);
  const address = clip(booking && (booking.serviceAddress || booking.address), 240);
  const when = [date, time].filter(Boolean).join(' at ');
  const lead = leadLabel(leadMinutes);
  const subject = lead + ' — ' + client;
  const text =
    lead + '\n\n' +
    'Client: ' + client + '\n' +
    'Service: ' + service + '\n' +
    'When: ' + when + '\n' +
    (address ? ('Address: ' + address + '\n') : '') +
    '\nOpen your schedule: ' + PORTAL_URL + '\n\n— ' + biz + ' via Schedi';
  const html =
    '<div style="font-family:Inter,Arial,sans-serif;line-height:1.5;color:#0f172a">' +
    '<h2 style="margin:0 0 12px;color:#059669">' + esc(lead) + '</h2>' +
    '<p style="margin:0 0 16px;color:#334155">' + esc(biz) + '</p>' +
    '<table style="border-collapse:collapse;margin:0 0 16px">' +
    '<tr><td style="padding:4px 12px 4px 0;color:#64748b">Client</td><td style="padding:4px 0;font-weight:600">' + esc(client) + '</td></tr>' +
    '<tr><td style="padding:4px 12px 4px 0;color:#64748b">Service</td><td style="padding:4px 0;font-weight:600">' + esc(service) + '</td></tr>' +
    '<tr><td style="padding:4px 12px 4px 0;color:#64748b">When</td><td style="padding:4px 0;font-weight:600">' + esc(when) + '</td></tr>' +
    (address ? ('<tr><td style="padding:4px 12px 4px 0;color:#64748b">Address</td><td style="padding:4px 0;font-weight:600">' + esc(address) + '</td></tr>') : '') +
    '</table>' +
    '<p><a href="' + PORTAL_URL + '" style="color:#059669;font-weight:700">Open Schedi</a></p>' +
    '</div>';
  return { subject, text, html };
}

function projectBits(env) {
  return {
    projectId: String((env && env.FIREBASE_PROJECT_ID) || 'siteforge-97699').trim(),
    appId: String((env && env.FIREBASE_APP_ID) || 'siteforge-97699').trim(),
  };
}

function privateRoot(env) {
  return privateTenantsUrl(env).replace(/\/tenants$/, '');
}

function reminderDocUrl(env, docId) {
  return privateRoot(env) + '/ownerApptReminders/' + encodeURIComponent(docId);
}

function subDocUrl(env, docId) {
  return privateRoot(env) + '/ownerPushSubscriptions/' + encodeURIComponent(docId);
}

function subCollectionUrl(env) {
  return privateRoot(env) + '/ownerPushSubscriptions';
}

export async function hashEndpoint(endpoint) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(endpoint || '')));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

export async function subscriptionDocId(tenantId, endpoint) {
  return safeId(tenantId) + '__' + (await hashEndpoint(endpoint));
}

async function adminFetch(env, url, init) {
  const h = await adminAuthHeaders(env);
  const headers = Object.assign({ Authorization: h.Authorization, 'Content-Type': 'application/json' }, (init && init.headers) || {});
  return fetch(url, Object.assign({}, init, { headers }));
}

export async function getOwnerReminderDoc(env, tenantId, bookingId, leadMinutes) {
  const url = reminderDocUrl(env, ownerReminderDocId(tenantId, bookingId, leadMinutes));
  let res;
  try {
    res = await adminFetch(env, url, { method: 'GET' });
  } catch (_) {
    return { exists: false, error: true };
  }
  if (res.status === 404) return { exists: false, error: false };
  if (!res.ok) return { exists: false, error: true, status: res.status };
  const doc = decodeDoc(await res.json().catch(() => null)) || {};
  return { exists: true, error: false, fields: doc };
}

export async function markOwnerReminderSent(env, tenantId, bookingId, leadMinutes, patch) {
  const docId = ownerReminderDocId(tenantId, bookingId, leadMinutes);
  const fields = {
    tenantId: encodeValue(tenantId),
    bookingId: encodeValue(String(bookingId)),
    leadMinutes: encodeValue(Number(leadMinutes)),
    sentAt: encodeValue(new Date().toISOString()),
  };
  if (patch && patch.emailId) fields.emailId = encodeValue(String(patch.emailId));
  if (patch && patch.pushSent != null) fields.pushSent = encodeValue(Number(patch.pushSent) || 0);
  const qs = 'updateMask.fieldPaths=tenantId&updateMask.fieldPaths=bookingId&updateMask.fieldPaths=leadMinutes&updateMask.fieldPaths=sentAt&updateMask.fieldPaths=emailId&updateMask.fieldPaths=pushSent';
  const res = await adminFetch(env, reminderDocUrl(env, docId) + '?' + qs, {
    method: 'PATCH',
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error('owner_reminder_stamp_failed:' + res.status);
}

function encodeSubscription(sub) {
  return {
    tenantId: encodeValue(sub.tenantId),
    endpoint: encodeValue(sub.endpoint),
    p256dh: encodeValue(sub.p256dh),
    auth: encodeValue(sub.auth),
    updatedAt: encodeValue(sub.updatedAt || new Date().toISOString()),
    userAgent: encodeValue(clip(sub.userAgent, 180)),
  };
}

export async function saveOwnerPushSubscription(env, tenantId, subscription, userAgent) {
  const endpoint = clip(subscription && subscription.endpoint, 2048);
  const keys = (subscription && subscription.keys) || {};
  const p256dh = clip(keys.p256dh, 200);
  const auth = clip(keys.auth, 80);
  if (!/^https:\/\//.test(endpoint) || !p256dh || !auth) return { ok: false, error: 'invalid_subscription' };
  const docId = await subscriptionDocId(tenantId, endpoint);
  const res = await adminFetch(env, subDocUrl(env, docId), {
    method: 'PATCH',
    body: JSON.stringify({
      fields: encodeSubscription({
        tenantId,
        endpoint,
        p256dh,
        auth,
        userAgent,
        updatedAt: new Date().toISOString(),
      }),
    }),
  });
  if (!res.ok) return { ok: false, error: 'save_failed' };
  return { ok: true, id: docId };
}

export async function deleteOwnerPushSubscription(env, tenantId, endpoint) {
  const docId = await subscriptionDocId(tenantId, endpoint);
  const res = await adminFetch(env, subDocUrl(env, docId), { method: 'DELETE' });
  if (res.status === 404 || res.ok) return { ok: true };
  return { ok: false, error: 'delete_failed' };
}

export async function listOwnerPushSubscriptions(env, tenantId) {
  const { projectId } = projectBits(env);
  const parent = 'projects/' + projectId + '/databases/(default)/documents/artifacts/' +
    String(env.FIREBASE_APP_ID || 'siteforge-97699') + '/private/data';
  const url = 'https://firestore.googleapis.com/v1/' + parent + ':runQuery';
  const res = await adminFetch(env, url, {
    method: 'POST',
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'ownerPushSubscriptions' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'tenantId' },
            op: 'EQUAL',
            value: { stringValue: tenantId },
          },
        },
        limit: MAX_SUBS_PER_TENANT,
      },
    }),
  });
  if (!res.ok) throw new Error('owner_push_list_failed:' + res.status);
  const rows = await res.json().catch(() => []);
  const out = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !row.document) continue;
    const doc = decodeDoc(row.document) || {};
    const name = String(row.document.name || '');
    const id = name.split('/').pop();
    if (!doc.endpoint || !doc.p256dh || !doc.auth) continue;
    out.push({
      id,
      tenantId: doc.tenantId,
      endpoint: doc.endpoint,
      keys: { p256dh: doc.p256dh, auth: doc.auth },
    });
  }
  return out;
}

export async function pruneExpiredOwnerPush(env, tenantId, subscription) {
  try {
    await deleteOwnerPushSubscription(env, tenantId, subscription.endpoint);
  } catch (_) {}
}

export async function sendOwnerPushToTenant(env, tenantId, payload, deps) {
  const list = deps && deps.listSubscriptions
    ? await deps.listSubscriptions(env, tenantId)
    : await listOwnerPushSubscriptions(env, tenantId);
  const send = (deps && deps.sendWebPush) || sendWebPush;
  const prune = (deps && deps.pruneExpired) || pruneExpiredOwnerPush;
  let sent = 0;
  let expired = 0;
  for (const sub of list) {
    const result = await send(env, sub, payload);
    if (result && result.ok) {
      sent++;
      continue;
    }
    if (result && (result.expired || result.status === 404 || result.status === 410)) {
      expired++;
      await prune(env, tenantId, sub);
    }
  }
  return { sent, expired, devices: list.length };
}

function cors(origin, isAllowedOrigin) {
  const h = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  if (origin && isAllowedOrigin(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

async function readJsonBody(request) {
  try {
    const t = await request.text();
    if (t.length > 16384) return { error: 'too_large' };
    return { body: JSON.parse(t || '{}') };
  } catch (_) {
    return { body: {} };
  }
}

function sessionFromRequest(request, body) {
  const fromBody = clip(body && body.session, 256);
  if (fromBody) return fromBody;
  const h = String((request.headers && request.headers.get('Authorization')) || '');
  if (/^Bearer\s+/i.test(h)) return h.replace(/^Bearer\s+/i, '').trim().slice(0, 256);
  try {
    return clip(new URL(request.url).searchParams.get('session'), 256);
  } catch (_) {
    return '';
  }
}

async function requireOwnerSession(request, env, body, tenantId) {
  const token = sessionFromRequest(request, body);
  const session = await readSession(env, token);
  if (!session) return { error: 'session_required', status: 401 };
  if (session.role === 'owner') {
    if (session.tenantId !== tenantId) return { error: 'forbidden', status: 403 };
    return { session };
  }
  if (session.role === 'agency') return { session };
  return { error: 'forbidden', status: 403 };
}

async function loadTenant(env, tenantId, deps) {
  if (deps && typeof deps.getTenant === 'function') return deps.getTenant(env, tenantId);
  return null;
}

/**
 * HTTP: /api/owner-push/public-key | subscribe | unsubscribe | test
 */
export async function handleOwnerPushHttp(request, env, origin, path, deps) {
  const okOrigin = deps.isAllowedOrigin;
  const out = (body, status) => new Response(JSON.stringify(body), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json' }, cors(origin, okOrigin)),
  });
  if (origin && !okOrigin(origin)) return new Response(null, { status: 403 });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin, okOrigin) });

  if (path === '/api/owner-push/public-key') {
    if (request.method !== 'GET') return out({ ok: false, error: 'method_not_allowed' }, 405);
    if (!vapidConfigured(env)) return out({ configured: false }, 200);
    return out({ configured: true, publicKey: vapidPublicKey(env) }, 200);
  }

  if (request.method !== 'POST') return out({ ok: false, error: 'method_not_allowed' }, 405);
  const parsed = await readJsonBody(request);
  if (parsed.error) return out({ ok: false, error: parsed.error }, 413);
  const body = parsed.body || {};
  const tenantId = safeId(body.tenantId);
  if (!tenantId) return out({ ok: false, error: 'invalid_tenant' }, 400);
  const auth = await requireOwnerSession(request, env, body, tenantId);
  if (auth.error) return out({ ok: false, error: auth.error }, auth.status);

  let tenant = null;
  try { tenant = await loadTenant(env, tenantId, deps); } catch (_) { tenant = null; }
  if (!tenant) return out({ ok: false, error: 'tenant_not_found' }, 404);
  if (!ownerRemindersPlanAllowed(tenant)) return out({ ok: false, error: 'plan_required' }, 403);

  if (path === '/api/owner-push/subscribe') {
    const saved = await saveOwnerPushSubscription(env, tenantId, body.subscription || body, request.headers.get('User-Agent'));
    if (!saved.ok) return out({ ok: false, error: saved.error }, saved.error === 'invalid_subscription' ? 400 : 500);
    return out({ ok: true, id: saved.id }, 200);
  }

  if (path === '/api/owner-push/unsubscribe') {
    const endpoint = clip((body.subscription && body.subscription.endpoint) || body.endpoint, 2048);
    if (!endpoint) return out({ ok: false, error: 'invalid_subscription' }, 400);
    const gone = await deleteOwnerPushSubscription(env, tenantId, endpoint);
    if (!gone.ok) return out({ ok: false, error: gone.error }, 500);
    return out({ ok: true }, 200);
  }

  if (path === '/api/owner-push/test') {
    if (!vapidConfigured(env)) return out({ ok: false, error: 'vapid_not_configured' }, 503);
    const payload = {
      title: 'Schedi reminders are on',
      body: 'This is a test. Upcoming appointments will pop up on this device.',
      url: PORTAL_URL,
      icon: ICON_URL,
    };
    try {
      const result = await sendOwnerPushToTenant(env, tenantId, payload, deps);
      if (!result.devices) return out({ ok: false, error: 'not_registered' }, 404);
      return out({ ok: result.sent > 0, sent: result.sent, expired: result.expired }, result.sent > 0 ? 200 : 502);
    } catch (err) {
      return out({ ok: false, error: 'send_failed' }, 500);
    }
  }

  return out({ ok: false, error: 'not_found' }, 404);
}

function dueLeadsForBooking(tenant, booking, now) {
  const tz = tenantTimezone(tenant);
  const start = appointmentStartUtc(booking, tz);
  if (!start) return [];
  const due = [];
  for (const lead of ownerReminderLeads(tenant)) {
    if (inOwnerReminderWindow(now, start, lead)) due.push(lead);
  }
  return due;
}

/**
 * Cron entry. Lists tenants, matches lead-time windows, dedups, then emails and/or pushes.
 */
export async function runOwnerAppointmentReminders(env, deps) {
  deps = deps || {};
  const now = deps.now instanceof Date ? deps.now : new Date();
  const listTenants = deps.listAllTenants;
  const sendResend = deps.sendResend;
  const getReminder = deps.getOwnerReminderDoc || getOwnerReminderDoc;
  const markSent = deps.markOwnerReminderSent || markOwnerReminderSent;
  const results = [];
  let sent = 0;
  let skipped = 0;
  let errors = 0;

  if (typeof listTenants !== 'function') throw new Error('listAllTenants_required');
  const tenants = await listTenants(env);
  for (const tenant of tenants) {
    if (!tenant || !tenant.id) continue;
    if (!ownerRemindersEnabled(tenant)) { skipped++; continue; }
    if (!ownerRemindersPlanAllowed(tenant)) { skipped++; continue; }
    const appts = Array.isArray(tenant.appointments) ? tenant.appointments : [];
    for (const booking of appts) {
      if (!isOwnerRemindableBooking(booking)) { skipped++; continue; }
      const leads = dueLeadsForBooking(tenant, booking, now);
      for (const lead of leads) {
        const rec = await getReminder(env, tenant.id, booking.id, lead);
        if (rec && rec.error) {
          errors++;
          results.push({ tenantId: tenant.id, bookingId: booking.id, lead, status: 'dedup_check_failed' });
          continue;
        }
        if (rec && rec.exists && rec.fields && rec.fields.sentAt) {
          skipped++;
          results.push({ tenantId: tenant.id, bookingId: booking.id, lead, status: 'already_sent' });
          continue;
        }
        if (deps.dryRun) {
          results.push({ tenantId: tenant.id, bookingId: booking.id, lead, status: 'dry_run' });
          continue;
        }
        let emailId = '';
        let emailOk = false;
        let pushSent = 0;
        if (ownerReminderEmailOn(tenant) && typeof sendResend === 'function') {
          const to = resolveOwnerNotifyAddress(tenant, tenant);
          if (to) {
            const content = buildOwnerReminderEmail(tenant, booking, lead);
            const mail = await sendResend(env, {
              to,
              subject: content.subject,
              text: content.text,
              html: content.html,
              fromAddress: HELLO_FROM,
              fromName: 'Schedi',
            });
            emailOk = !!(mail && mail.ok);
            emailId = (mail && mail.id) || '';
            if (!emailOk) errors++;
          }
        }
        if (ownerReminderPushOn(tenant)) {
          try {
            const payload = buildOwnerPushPayload(booking, lead);
            const push = await sendOwnerPushToTenant(env, tenant.id, payload, deps);
            pushSent = push.sent;
          } catch (_) {
            errors++;
          }
        }
        if (emailOk || pushSent > 0 || (!ownerReminderEmailOn(tenant) && !ownerReminderPushOn(tenant))) {
          try {
            await markSent(env, tenant.id, booking.id, lead, { emailId, pushSent });
            sent++;
            results.push({ tenantId: tenant.id, bookingId: booking.id, lead, status: 'sent', emailOk, pushSent });
          } catch (_) {
            errors++;
            results.push({ tenantId: tenant.id, bookingId: booking.id, lead, status: 'stamp_failed' });
          }
        } else {
          results.push({ tenantId: tenant.id, bookingId: booking.id, lead, status: 'not_delivered' });
        }
      }
    }
  }
  return { sent, skipped, errors, results };
}

export { HELLO_FROM, PORTAL_URL, subCollectionUrl };
