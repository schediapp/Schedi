/**
 * Private appointment store.
 * Full bookings (name, email, phone, manage token) live in Worker KV.
 * Firestore only gets slot docs with date, time, duration, status, and service name.
 * Slot writes use the Firebase Admin service account so browser rules can deny client writes.
 *
 * Portal saves (`sync`) merge by booking id. A booking the client did not send stays
 * as stored, so a stale roster cannot delete or replace a booking it never loaded.
 * Only action `delete` removes a booking, and only that id. A client that sends the
 * rosterRevision from an older read gets 409 and must reload. Successful writes
 * return the new rosterRevision so the same page can save again without a 409.
 */
import { readSession } from './owner-auth.js';
import { isUnpaidPast } from './unpaid-digest.js';
import { adminAuthHeaders } from './firebase-admin.js';
import { applyCancellationFee, cancellationPolicyPublic } from './cancellation-fee.js';
import { proOnlyBookingError, tenantPlanName } from './entitlements.js';
import {
  awaitingCardQuote,
  catalogChargeDollars,
  createQuotedPayLink,
  quoteAmountCents,
  quotedPayEmail,
} from './card-quote-link.js';
import { squareClientBookingError } from './deposit-methods.js';
import { applyDepositToNewBooking } from './deposit-scope.js';
import { rateLimitOk } from './rate-limit.js';
import { bookingMakesClient, upsertClientsFromBookings } from './private-clients.js';
import { bookingNoticeError } from './booking-notice.js';
import { bookingAvailabilityError, SLOT_UNAVAILABLE_MESSAGE } from './slot-availability.js';
import { busyBlocksForTenant, bookingOverlapsBusy, BUSY_MESSAGE } from './calendar-sync.js';
import { handleWaitlistAction, offerWaitlistSlots, settleWaitlistBooked, slotFromBooking } from './waitlist.js';
import { getPrivateTenant } from './tenant-private.js';
import { resolveOwnerNotifyAddress } from './owner-notify.js';
import {
  STATUS_PENDING_SCHEDULE,
  confirmScheduledBooking,
  declineScheduledBooking,
  declinedRequestEmail,
  ownerNewRequestEmail,
  prepareOwnerScheduleRequest,
  requestReceivedEmail,
  scheduledClientEmail,
  selfBookingCreateError,
  sanitizePreferredDays,
  sanitizeTimeWindows,
} from './owner-schedule.js';
import { preserveRouteServerFields, stripRouteServerFields } from './route-settings.js';

const PRIVATE_PREFIX = 'privateAppts:';
// Same key as the hourly Square reconcile index in square.js.
const RECONCILE_TENANTS_KEY = 'sqrecon:tenants';
const MAX_BOOKINGS = 800;
const TOO_SOON_MESSAGE = 'That time is too soon. Choose a later time.';

function firebaseConfig(env) {
  return {
    apiKey: String(env.FIREBASE_API_KEY || '').trim(),
    projectId: String(env.FIREBASE_PROJECT_ID || 'siteforge-97699').trim(),
    appId: String(env.FIREBASE_APP_ID || 'siteforge-97699').trim(),
  };
}

function tenantsCollectionUrl(env) {
  const { projectId, appId } = firebaseConfig(env);
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/artifacts/${appId}/public/data/tenants`;
}

function tenantDocUrl(env, tenantId) {
  return `${tenantsCollectionUrl(env)}/${encodeURIComponent(tenantId)}`;
}

function encodeFirestoreValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeFirestoreValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const k of Object.keys(v)) {
      if (v[k] !== undefined) fields[k] = encodeFirestoreValue(v[k]);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

function decodeFirestoreValue(v) {
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeFirestoreValue);
  if ('mapValue' in v) {
    const o = {};
    const f = v.mapValue.fields || {};
    for (const k of Object.keys(f)) o[k] = decodeFirestoreValue(f[k]);
    return o;
  }
  return null;
}

async function firebaseAnonymousToken(env) {
  const { apiKey } = firebaseConfig(env);
  if (!apiKey) throw new Error('FIREBASE_API_KEY not set');
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ returnSecureToken: true }),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.idToken) throw new Error('firebase_anon_auth_failed');
  return data.idToken;
}

function clip(value, max) {
  return String(value == null ? '' : value).slice(0, max);
}

function slotDocId(bookingId) {
  const raw = clip(bookingId, 80).replace(/[^A-Za-z0-9_-]/g, '_');
  return raw || 'slot';
}

export function publicSlotFromBooking(booking) {
  if (!booking || typeof booking !== 'object') return null;
  const status = clip(booking.status, 20).toLowerCase();
  // Unscheduled requests do not occupy a public calendar slot, and never carry client PII.
  if (status === 'pending_schedule' || !clip(booking.date, 10) || !clip(booking.time, 15)) return null;
  const serviceName = clip(booking.serviceName, 80).replace(/@/g, '');
  let duration = Math.round(Number(booking.durationMins) || 0);
  if (!Number.isFinite(duration) || duration < 0) duration = 0;
  if (duration > 480) duration = 480;
  return {
    date: clip(booking.date, 10),
    time: clip(booking.time, 15),
    durationMins: duration,
    status: status,
    cancelled: booking.cancelled === true || status === 'cancelled' || status === 'canceled',
    serviceName: serviceName,
  };
}

// Recorded ways a client paid. Square here is a label only. It is not a Square charge.
export const RECORDED_PAY_METHODS = ['card', 'cashapp', 'zelle', 'venmo', 'paypal', 'square', 'cash', 'later', 'other'];

export function recordedPayMethod(value) {
  const raw = clip(String(value == null ? '' : value), 40).toLowerCase().trim();
  if (raw === 'cash-app' || raw === 'cash app') return 'cashapp';
  if (RECORDED_PAY_METHODS.includes(raw)) return raw;
  return '';
}

const BOOKING_KEYS = [
  'id', 'tenantId', 'manageToken', 'clientName', 'clientPhone', 'clientEmail', 'serviceName',
  'date', 'time', 'paymentStatus', 'paymentMethod', 'paymentOptionLabel', 'paidMethod', 'amount', 'durationMins',
  'status', 'seriesId', 'recurrence', 'depositAmount', 'depositPaid', 'balanceDue', 'cancelled', 'noShow',
  'cancelledAt', 'cancelledBy', 'reminderSentAt', 'smsReminderSentAt', 'smsConfirmSentAt',
  'depositConfirmSentAt', 'paymentReceivedSentAt', 'notes', 'createdAt', 'walkIn',
  'depositNudgeSentAt', 'depositDayBeforeSentAt', 'depositOwnerWarnSentAt', 'depositExpiredAt',
  'payCode', 'invoiceOpen',
  'stripeCustomerId', 'stripePaymentMethodId', 'stripePaymentIntentId',
  'cancellationFeeStatus', 'cancellationFeeReason', 'cancellationFeeAmount', 'cancellationFeeAt',
  'cancellationFeePaymentIntentId',
  'squarePaymentId', 'squareOrderId', 'squarePaymentLinkId',
  'squareRefundId', 'squareRefundStatus', 'squareRefundedCents', 'squareAmountCents', 'squareCurrency',
  'items',
  'serviceAddress', 'preferredDays', 'preferredWindows', 'scheduleNote',
  'lockedFromReshuffle',
];

/** Written by the Square webhook and refund route. A booking save from the browser cannot set them. */
export const SQUARE_SERVER_KEYS = [
  'squarePaymentId', 'squareOrderId', 'squarePaymentLinkId',
  'squareRefundId', 'squareRefundStatus', 'squareRefundedCents', 'squareAmountCents', 'squareCurrency',
];

function sanitizeRecurrence(value) {
  if (!value || typeof value !== 'object') return undefined;
  const dates = Array.isArray(value.dates) ? value.dates.map((d) => clip(d, 10)).slice(0, 52) : [];
  return {
    frequency: clip(value.frequency || 'once', 20),
    count: Math.min(52, Math.max(1, Number(value.count) || 1)),
    index: Math.max(1, Number(value.index) || 1),
    total: Math.min(52, Math.max(1, Number(value.total) || 1)),
    dates: dates,
    ...(Array.isArray(value.times) ? { times: value.times.map((t) => clip(t, 15)).slice(0, 52) } : {}),
  };
}

const MAX_ITEMS = 10;
const MAX_ITEM_QTY = 10;
const MAX_BLOCK_MINS = 480;

function sanitizeItems(value) {
  if (!Array.isArray(value)) return undefined;
  const out = [];
  for (const raw of value.slice(0, MAX_ITEMS)) {
    if (!raw || typeof raw !== 'object') continue;
    const qty = Math.round(Number(raw.qty) || 1);
    if (!(qty >= 1)) continue;
    const item = {
      serviceId: typeof raw.serviceId === 'number' ? raw.serviceId : clip(raw.serviceId, 40),
      name: clip(raw.name, 80).replace(/@/g, ''),
      qty: Math.min(MAX_ITEM_QTY, qty),
    };
    const price = raw.price === null || raw.price === '' || raw.price === undefined ? null : Number(raw.price);
    if (price !== null && Number.isFinite(price) && price >= 0) item.price = Math.round(price * 100) / 100;
    else item.price = null;
    const dur = Math.round(Number(raw.durationMins) || 0);
    if (dur > 0) item.durationMins = Math.min(MAX_BLOCK_MINS, dur);
    out.push(item);
  }
  return out.length ? out : undefined;
}

export function catalogDurationMins(svc) {
  if (!svc) return 60;
  if (Number(svc.durationMins) > 0) return Math.round(Number(svc.durationMins));
  const str = String(svc.duration || '').toLowerCase();
  if (/^\d+(\.\d+)?$/.test(str.trim())) return Math.round(Number(str.trim()));
  const hrs = /(\d+(?:\.\d+)?)\s*(h|hr|hour)/.exec(str);
  const mins = /(\d+)\s*(m|min)/.exec(str);
  let total = 0;
  if (hrs) total += parseFloat(hrs[1]) * 60;
  if (mins) total += parseInt(mins[1], 10);
  return total > 0 ? Math.round(total) : 60;
}

function findCatalogService(tenant, item) {
  const services = Array.isArray(tenant && tenant.services) ? tenant.services : [];
  const byId = services.find((s) => s && item.serviceId !== '' && item.serviceId !== undefined && String(s.id) === String(item.serviceId));
  if (byId) return byId;
  return services.find((s) => s && s.name === item.name) || null;
}

/**
 * Multi-service bookings: rebuild every item from the business's own service list so price and
 * length cannot be set by the browser. Sets the summary serviceName / durationMins / amount that
 * older code reads. Returns '' or an error code. Bookings without items are left as they are.
 */
export function normalizeBookingItems(tenant, booking) {
  if (!booking || !Array.isArray(booking.items) || !booking.items.length) {
    if (booking) delete booking.items;
    return '';
  }
  const merged = [];
  for (const item of booking.items) {
    const svc = findCatalogService(tenant, item);
    if (!svc) return 'invalid_service';
    const prev = merged.find((m) => String(m.serviceId) === String(svc.id));
    if (prev) { prev.qty = Math.min(MAX_ITEM_QTY, prev.qty + item.qty); continue; }
    const priceRaw = svc.price;
    const priced = !(priceRaw === null || priceRaw === undefined || priceRaw === '') && Number.isFinite(Number(priceRaw)) && Number(priceRaw) >= 0;
    merged.push({
      serviceId: typeof svc.id === 'number' ? svc.id : clip(svc.id, 40),
      name: clip(svc.name, 80).replace(/@/g, ''),
      qty: item.qty,
      price: priced ? Math.round(Number(priceRaw) * 100) / 100 : null,
      durationMins: Math.min(MAX_BLOCK_MINS, catalogDurationMins(svc)),
    });
  }
  const total = merged.reduce((n, m) => n + m.durationMins * m.qty, 0);
  if (total > MAX_BLOCK_MINS) return 'too_long';
  booking.items = merged;
  booking.durationMins = Math.max(5, total);
  booking.serviceName = merged.map((m) => m.name + (m.qty > 1 ? ' ×' + m.qty : '')).join(' + ').slice(0, 160);
  if (merged.every((m) => m.price !== null)) {
    booking.amount = Math.round(merged.reduce((n, m) => n + m.price * m.qty, 0) * 100) / 100;
  } else {
    delete booking.amount;
  }
  return '';
}

// Payment code for manual payments: SCH- + 4 chars with no 0/O/1/I/L (easy to read and type).
export const PAY_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const PAY_CODE_RE = /^SCH-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;

export function newPayCode() {
  const buf = new Uint32Array(4);
  crypto.getRandomValues(buf);
  let out = '';
  for (let i = 0; i < 4; i++) out += PAY_CODE_ALPHABET.charAt(buf[i] % PAY_CODE_ALPHABET.length);
  return 'SCH-' + out;
}

function wantsPayCode(booking) {
  if (!booking) return false;
  const method = String(booking.paymentMethod || '').toLowerCase();
  if (method === 'card' || method === 'square') return false;
  // Cash App, Zelle, Venmo, and PayPal still need a code when the deposit is unpaid.
  if (method === 'cashapp' || method === 'zelle' || method === 'venmo' || method === 'paypal') return true;
  if (Number(booking.depositAmount) > 0) return false;
  return true;
}

/**
 * Keep payment codes unique within one business and give one to any non-card booking that lacks it
 * (new bookings normally bring their own; older bookings get one the next time the list is saved).
 * Earlier bookings keep their code; a later duplicate is re-rolled.
 */
export function ensurePayCodes(appointments) {
  const seen = new Set();
  for (const b of appointments) {
    if (!b) continue;
    if (b.payCode && !seen.has(b.payCode)) { seen.add(b.payCode); continue; }
    if (b.payCode) delete b.payCode;
    if (!wantsPayCode(b)) continue;
    let code = newPayCode();
    for (let n = 0; n < 20 && seen.has(code); n++) code = newPayCode();
    b.payCode = code;
    seen.add(code);
  }
  return appointments;
}

export function sanitizeBooking(raw, tenantId) {
  if (!raw || typeof raw !== 'object') return null;
  let id = clip(raw.id, 40);
  if (!/^[A-Za-z0-9_-]{4,40}$/.test(id)) {
    id = clip(String(raw.id || '').replace(/[^A-Za-z0-9_-]/g, '_'), 40);
  }
  if (!/^[A-Za-z0-9_-]{4,40}$/.test(id)) return null;
  const out = { id: id, tenantId: clip(tenantId || raw.tenantId, 48) };
  for (const key of BOOKING_KEYS) {
    if (raw[key] === undefined || key === 'id' || key === 'tenantId') continue;
    if (key === 'recurrence') {
      const rec = sanitizeRecurrence(raw.recurrence);
      if (rec) out.recurrence = rec;
      continue;
    }
    if (key === 'items') {
      const items = sanitizeItems(raw.items);
      if (items) out.items = items;
      continue;
    }
    if (key === 'preferredDays') {
      const days = sanitizePreferredDays(raw.preferredDays);
      if (days.length) out.preferredDays = days;
      continue;
    }
    if (key === 'preferredWindows') {
      const windows = sanitizeTimeWindows(raw.preferredWindows);
      if (windows.length) out.preferredWindows = windows;
      continue;
    }
    if (key === 'serviceAddress') {
      const address = clip(raw.serviceAddress, 240);
      if (address) out.serviceAddress = address;
      continue;
    }
    if (key === 'scheduleNote') {
      const note = clip(raw.scheduleNote, 500);
      if (note) out.scheduleNote = note;
      continue;
    }
    if (key === 'lockedFromReshuffle') {
      if (raw.lockedFromReshuffle === true || raw.lockedFromReshuffle === false) {
        out.lockedFromReshuffle = raw.lockedFromReshuffle === true;
      }
      continue;
    }
    if (key === 'amount' || key === 'depositAmount' || key === 'balanceDue' || key === 'durationMins' || key === 'cancellationFeeAmount') {
      // null / blank amount means "no price" — omit rather than store $0.
      if (raw[key] === null || raw[key] === '') continue;
      const n = Number(raw[key]);
      if (Number.isFinite(n) && n >= 0) out[key] = Math.round(n * 100) / 100;
      continue;
    }
    if (key === 'depositPaid' || key === 'cancelled' || key === 'noShow') {
      out[key] = raw[key] === true;
      continue;
    }
    if (key === 'walkIn') {
      // Owner-logged walk-in (Log Manual Appointment). Only stored when true.
      if (raw[key] === true) out[key] = true;
      continue;
    }
    if (key === 'stripeCustomerId' || key === 'stripePaymentMethodId' || key === 'stripePaymentIntentId' || key === 'cancellationFeePaymentIntentId') {
      continue;
    }
    if (SQUARE_SERVER_KEYS.includes(key)) continue;
    if (key === 'cancellationFeeStatus') {
      const status = clip(raw[key], 40);
      if (status === 'outside_window' || status === 'collected' || status === 'not_collected') out[key] = status;
      continue;
    }
    if (key === 'cancellationFeeReason') {
      const reason = clip(raw[key], 40);
      if (/^[a-z_]{1,40}$/.test(reason)) out[key] = reason;
      continue;
    }
    if (key === 'payCode') {
      const code = clip(raw[key], 8).toUpperCase();
      if (PAY_CODE_RE.test(code)) out[key] = code;
      continue;
    }
    if (key === 'invoiceOpen') {
      if (raw[key] === true) out[key] = true;
      continue;
    }
    if (key === 'paidMethod' || key === 'paymentMethod') {
      const method = recordedPayMethod(raw[key]);
      if (method) out[key] = method;
      continue;
    }
    if (key === 'cancellationFeeAt') {
      const at = clip(raw[key], 40);
      if (/^\d{4}-\d{2}-\d{2}T/.test(at)) out[key] = at;
      continue;
    }
    const max = key === 'notes' ? 500 : key === 'manageToken' ? 128 : 160;
    out[key] = clip(raw[key], max);
  }
  if (out.manageToken && !/^[A-Za-z0-9_-]{16,128}$/.test(out.manageToken)) delete out.manageToken;
  return out;
}

function mergeById(primary, extra) {
  const map = new Map();
  for (const item of extra || []) {
    const clean = item && item.id ? item : null;
    if (clean) map.set(String(clean.id), clean);
  }
  for (const item of primary || []) {
    if (!item || !item.id) continue;
    const prev = map.get(String(item.id)) || {};
    map.set(String(item.id), Object.assign({}, prev, item));
  }
  return Array.from(map.values()).slice(0, MAX_BOOKINGS);
}

function rosterFromStored(data) {
  if (Array.isArray(data)) return { appointments: data, revision: 0 };
  const appointments = data && Array.isArray(data.appointments) ? data.appointments : [];
  const revision = Number(data && data.revision);
  return {
    appointments,
    revision: Number.isFinite(revision) && revision >= 0 ? Math.floor(revision) : 0,
  };
}

async function readPrivateRecord(env, tenantId) {
  if (!env.AUTH_KV) return { appointments: [], revision: 0 };
  const raw = await env.AUTH_KV.get(PRIVATE_PREFIX + tenantId);
  if (!raw) return { appointments: [], revision: 0 };
  try {
    return rosterFromStored(JSON.parse(raw));
  } catch (_) {
    return { appointments: [], revision: 0 };
  }
}

export async function loadPrivateRoster(env, tenantId) {
  const id = clip(tenantId, 80);
  if (!id) return { appointments: [], revision: 0 };
  return readPrivateRecord(env, id);
}

export async function loadPrivateAppointments(env, tenantId) {
  const roster = await loadPrivateRoster(env, tenantId);
  return roster.appointments;
}

export async function savePrivateAppointments(env, tenantId, appointments, prevRevision) {
  const id = clip(tenantId, 80);
  if (!id || !env.AUTH_KV) throw new Error('private_store_unavailable');
  const list = (Array.isArray(appointments) ? appointments : []).slice(0, MAX_BOOKINGS);
  let base = prevRevision;
  if (base === undefined || base === null || !Number.isFinite(Number(base))) {
    const cur = await loadPrivateRoster(env, id);
    base = cur.revision;
  }
  const revision = Math.floor(Number(base) || 0) + 1;
  await env.AUTH_KV.put(PRIVATE_PREFIX + id, JSON.stringify({ appointments: list, revision }));
  await rememberReconcileTenant(env, id);
  list.rosterRevision = revision;
  return list;
}

async function rememberReconcileTenant(env, tenantId) {
  if (!env || !env.AUTH_KV) return;
  let raw;
  try {
    raw = await env.AUTH_KV.get(RECONCILE_TENANTS_KEY);
  } catch (_) {
    return;
  }
  if (raw == null || raw === '') return;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (_) {
    return;
  }
  if (Array.isArray(parsed)) {
    const ids = parsed.map((item) => String(item));
    if (ids.includes(tenantId)) return;
    ids.push(tenantId);
    await env.AUTH_KV.put(RECONCILE_TENANTS_KEY, JSON.stringify(ids.slice(0, 5000)));
    return;
  }
  if (!parsed || !Array.isArray(parsed.tenants)) return;
  const ids = parsed.tenants.map((item) => String(item));
  if (ids.includes(tenantId)) return;
  ids.push(tenantId);
  parsed.tenants = ids.slice(0, 5000);
  await env.AUTH_KV.put(RECONCILE_TENANTS_KEY, JSON.stringify(parsed));
}

/**
 * A booking the owner just added (walk-in or phone) often arrives with no status.
 * Stamp those new rows accepted. Bookings already stored keep a blank status.
 * An explicit status, including pending or requested, is left as sent.
 */
export function acceptNewOwnerBookings(incoming, stored) {
  const known = new Set((stored || []).filter((a) => a && a.id).map((a) => String(a.id)));
  for (const item of incoming || []) {
    if (!item || !item.id || known.has(String(item.id))) continue;
    if (!String(item.status || '').trim()) item.status = 'accepted';
  }
  return incoming;
}

/**
 * Full-list save merge. Client rows update bookings the client already had (owner edits).
 * Server bookings whose ids are absent stay byte-for-byte as stored. Client-only rows
 * (a booking the owner just added) are appended. Unknown rows are kept even at the cap.
 */
export function mergeRosterSync(stored, incoming) {
  const storedById = new Map();
  for (const item of stored || []) {
    if (!item || !item.id) continue;
    const id = String(item.id);
    if (!storedById.has(id)) storedById.set(id, item);
  }
  const seen = new Set();
  const fromClient = [];
  for (const item of incoming || []) {
    if (!item || !item.id) continue;
    const id = String(item.id);
    if (seen.has(id)) continue;
    seen.add(id);
    const prev = storedById.get(id);
    if (prev) preserveRouteServerFields(item, prev);
    fromClient.push(item);
  }
  const unknown = [];
  for (const [id, item] of storedById) {
    if (!seen.has(id)) unknown.push(item);
  }
  if (fromClient.length + unknown.length <= MAX_BOOKINGS) return fromClient.concat(unknown);
  const room = Math.max(0, MAX_BOOKINGS - unknown.length);
  return fromClient.slice(0, room).concat(unknown);
}

async function authHeader(idToken) {
  return { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' };
}

async function deleteFirestoreField(env, idToken, tenantId, field) {
  const url = tenantDocUrl(env, tenantId) + '?updateMask.fieldPaths=' + encodeURIComponent(field);
  const res = await fetch(url, {
    method: 'PATCH',
    headers: await adminAuthHeaders(env),
    body: JSON.stringify({ fields: {} }),
  });
  if (!res.ok && res.status !== 404) {
    const t = await res.text().catch(() => '');
    console.warn('delete field failed', res.status, t.slice(0, 180));
  }
}

async function listSlotDocs(env, idToken, tenantId) {
  const docs = [];
  let pageToken = '';
  do {
    const url = tenantDocUrl(env, tenantId) + '/slots?pageSize=200' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    const res = await fetch(url, { headers: { Authorization: `Bearer ${idToken}` } });
    if (res.status === 404) return docs;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.warn('list slots failed', res.status);
      return docs;
    }
    for (const doc of data.documents || []) {
      docs.push(String(doc.name || '').split('/').pop());
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return docs;
}

async function writeSlotDoc(env, idToken, tenantId, booking) {
  const slot = publicSlotFromBooking(booking);
  if (!slot || !slot.date || !slot.time) return;
  const docId = slotDocId(booking.id);
  const fields = {};
  for (const k of Object.keys(slot)) fields[k] = encodeFirestoreValue(slot[k]);
  const base = tenantDocUrl(env, tenantId) + '/slots/' + encodeURIComponent(docId);
  const headers = await adminAuthHeaders(env);
  let res = await fetch(base, { method: 'PATCH', headers, body: JSON.stringify({ fields }) });
  if (res.status === 404) {
    const parent = tenantDocUrl(env, tenantId) + '/slots?documentId=' + encodeURIComponent(docId);
    res = await fetch(parent, { method: 'POST', headers, body: JSON.stringify({ fields }) });
  }
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    console.warn('slot write failed', res.status, t.slice(0, 180));
  }
}

async function cancelSlotDoc(env, idToken, tenantId, docId) {
  const fields = {
    cancelled: encodeFirestoreValue(true),
    status: encodeFirestoreValue('cancelled'),
  };
  const url = tenantDocUrl(env, tenantId) + '/slots/' + encodeURIComponent(docId) + '?updateMask.fieldPaths=cancelled&updateMask.fieldPaths=status';
  await fetch(url, { method: 'PATCH', headers: await adminAuthHeaders(env), body: JSON.stringify({ fields }) });
}


async function deleteSlotDoc(env, tenantId, docId) {
  const url = tenantDocUrl(env, tenantId) + '/slots/' + encodeURIComponent(docId);
  const res = await fetch(url, { method: 'DELETE', headers: await adminAuthHeaders(env) });
  if (!res.ok && res.status !== 404) {
    const body = await res.text().catch(() => '');
    console.warn('slot delete failed', res.status, body.slice(0, 180));
  }
}

async function deleteReminderDoc(env, tenantId, bookingId) {
  const cfg = firebaseConfig(env);
  const projectId = String((cfg && cfg.projectId) || (env && env.FIREBASE_PROJECT_ID) || '').trim();
  const appId = String((cfg && cfg.appId) || (env && (env.FIREBASE_APP_ID || env.FIREBASE_PROJECT_ID)) || projectId).trim();
  if (!projectId || !appId || !tenantId || !bookingId) return;
  const docId = (String(tenantId) + '__' + String(bookingId)).replace(/[^a-zA-Z0-9_-]/g, '_');
  const url = 'https://firestore.googleapis.com/v1/projects/' + projectId
    + '/databases/(default)/documents/artifacts/' + appId
    + '/public/data/bookingReminders/' + encodeURIComponent(docId);
  const res = await fetch(url, { method: 'DELETE', headers: await adminAuthHeaders(env) });
  if (!res.ok && res.status !== 404) {
    const body = await res.text().catch(() => '');
    console.warn('reminder delete failed', res.status, body.slice(0, 180));
  }
}

function slotSignature(booking) {
  const slot = publicSlotFromBooking(booking);
  return slot ? JSON.stringify(slot) : '';
}

export async function syncPublicSlots(env, idToken, tenantId, appointments, previous) {
  const list = Array.isArray(appointments) ? appointments : [];
  const prevById = new Map();
  const canDiff = Array.isArray(previous);
  if (canDiff) {
    for (const booking of previous) {
      if (booking && booking.id) prevById.set(String(booking.id), booking);
    }
  }
  const keep = new Set();
  const existing = await listSlotDocs(env, idToken, tenantId);
  const existingSet = new Set(existing);
  for (const booking of list) {
    if (!booking || !booking.id) continue;
    const docId = slotDocId(booking.id);
    keep.add(docId);
    if (canDiff) {
      const prev = prevById.get(String(booking.id));
      const unchanged = prev && slotSignature(prev) === slotSignature(booking);
      if (unchanged && existingSet.has(docId)) continue;
    }
    await writeSlotDoc(env, idToken, tenantId, booking);
  }
  for (const docId of existing) {
    if (!keep.has(docId)) await cancelSlotDoc(env, idToken, tenantId, docId);
  }
}

const FEE_KEEP_KEYS = [
  'cancellationFeeStatus', 'cancellationFeeReason', 'cancellationFeeAmount',
  'cancellationFeeAt', 'cancellationFeePaymentIntentId',
];

function validServerId(value, kind) {
  const s = String(value || '').trim();
  if (kind === 'cus' && /^cus_[A-Za-z0-9]+$/.test(s)) return s;
  if (kind === 'pm' && /^pm_[A-Za-z0-9]+$/.test(s)) return s;
  if (kind === 'pi' && /^pi_[A-Za-z0-9]+$/.test(s)) return s;
  return '';
}

function bookingForClient(booking) {
  if (!booking || typeof booking !== 'object') return booking;
  const copy = Object.assign({}, booking);
  delete copy.stripeCustomerId;
  delete copy.stripePaymentMethodId;
  delete copy.stripePaymentIntentId;
  delete copy.cancellationFeePaymentIntentId;
  stripRouteServerFields(copy);
  return copy;
}

const DEPOSIT_STAMP_KEYS = ['depositNudgeSentAt', 'depositDayBeforeSentAt', 'depositOwnerWarnSentAt', 'depositExpiredAt'];

function applyServerOnlyFields(booking, prev, options) {
  const trustFee = !!(options && options.trustFee);
  const card = options && options.cards ? options.cards[String(booking.id)] : null;
  delete booking.stripeCustomerId;
  delete booking.stripePaymentMethodId;
  delete booking.cancellationFeePaymentIntentId;
  if (!trustFee) {
    if (prev && prev.cancellationFeeStatus) {
      for (const key of FEE_KEEP_KEYS) {
        if (prev[key] !== undefined && prev[key] !== '') booking[key] = prev[key];
        else delete booking[key];
      }
    } else {
      for (const key of FEE_KEEP_KEYS) delete booking[key];
    }
  } else if (booking.cancellationFeePaymentIntentId) {
    delete booking.cancellationFeePaymentIntentId;
  }
  if (trustFee && prev && prev.cancellationFeePaymentIntentId && !booking.cancellationFeePaymentIntentId) {
    const pi = validServerId(prev.cancellationFeePaymentIntentId, 'pi');
    if (pi) booking.cancellationFeePaymentIntentId = pi;
  }
  // Deposit follow-up stamps are server-owned: keep them even if a stale client copy omits them,
  // and never let a stale copy "un-release" a slot the cron already released for non-payment.
  // A payment code never changes once issued (the client already has it in their note/email).
  if (prev && prev.payCode) booking.payCode = prev.payCode;
  if (prev && prev.invoiceOpen === true) booking.invoiceOpen = true;
  if (prev) {
    for (const key of DEPOSIT_STAMP_KEYS) {
      if (prev[key] && !booking[key]) booking[key] = prev[key];
    }
    if (prev.depositExpiredAt && booking.depositPaid !== true) {
      booking.status = 'cancelled';
      booking.cancelled = true;
      if (prev.cancelledAt) booking.cancelledAt = prev.cancelledAt;
      if (prev.cancelledBy) booking.cancelledBy = prev.cancelledBy;
    }
  }
  if (prev && prev.stripeCustomerId) {
    const customer = validServerId(prev.stripeCustomerId, 'cus');
    if (customer) booking.stripeCustomerId = customer;
  }
  if (prev && prev.stripePaymentMethodId) {
    const method = validServerId(prev.stripePaymentMethodId, 'pm');
    if (method) booking.stripePaymentMethodId = method;
  }
  if (!booking.stripeCustomerId && card) {
    const customer = validServerId(card.stripeCustomerId, 'cus');
    if (customer) booking.stripeCustomerId = customer;
  }
  if (!booking.stripePaymentMethodId && card) {
    const method = validServerId(card.stripePaymentMethodId, 'pm');
    if (method) booking.stripePaymentMethodId = method;
  }
  if (prev && prev.stripePaymentIntentId && !booking.stripePaymentIntentId) {
    const previousIntent = validServerId(prev.stripePaymentIntentId, 'pi');
    if (previousIntent) booking.stripePaymentIntentId = previousIntent;
  }
  if (card && card.stripePaymentIntentId) {
    const intent = validServerId(card.stripePaymentIntentId, 'pi');
    if (intent) booking.stripePaymentIntentId = intent;
  }
  if (trustFee) {
    const pi = validServerId(options && options.feePaymentIntentId, 'pi');
    if (pi && String(options.feeBookingId || '') === String(booking.id)) {
      booking.cancellationFeePaymentIntentId = pi;
    }
  }
  if (prev) {
    for (const key of SQUARE_SERVER_KEYS) {
      if (prev[key] !== undefined && prev[key] !== '' && prev[key] !== null) booking[key] = prev[key];
    }
    const prevPaid = String(prev.paymentStatus || '').toUpperCase();
    const nextStatus = String(booking.paymentStatus || '').toUpperCase();
    if (prev.paidMethod === 'square' && prevPaid.indexOf('PAID') !== -1 && prevPaid.indexOf('AWAITING') === -1) {
      if (nextStatus.indexOf('AWAITING') !== -1 || nextStatus.indexOf('PENDING SQUARE') !== -1) {
        booking.paymentStatus = prev.paymentStatus;
        booking.paidMethod = 'square';
        booking.paymentMethod = 'square';
        if (prev.depositPaid === true) booking.depositPaid = true;
      }
    }
    if (prev.squareRefundStatus === 'COMPLETED' && booking.squareRefundStatus !== 'COMPLETED') {
      booking.squareRefundStatus = 'COMPLETED';
      if (prev.squareRefundId) booking.squareRefundId = prev.squareRefundId;
      if (prev.squareRefundedCents != null) booking.squareRefundedCents = prev.squareRefundedCents;
      if (String(prev.paymentStatus || '').toUpperCase() === 'REFUNDED') booking.paymentStatus = prev.paymentStatus;
    }
  }
  const stamps = options && options.squareStamps;
  const stamp = stamps && stamps[String(booking.id)];
  if (stamp && typeof stamp === 'object') {
    for (const key of SQUARE_SERVER_KEYS) {
      if (stamp[key] !== undefined && stamp[key] !== '' && stamp[key] !== null) booking[key] = stamp[key];
    }
    if (stamp.paymentStatus) booking.paymentStatus = clip(stamp.paymentStatus, 60);
    if (stamp.paidMethod === 'square') booking.paidMethod = 'square';
    if (stamp.paymentMethod === 'square') booking.paymentMethod = 'square';
    if (stamp.depositPaid === true) booking.depositPaid = true;
    if (stamp.paymentOptionLabel) booking.paymentOptionLabel = clip(stamp.paymentOptionLabel, 60);
  }
  preserveRouteServerFields(booking, prev);
  const routeStamps = options && options.routeStamps;
  const routeStamp = routeStamps && booking && booking.id ? routeStamps[String(booking.id)] : null;
  if (routeStamp && routeStamp.reshuffledAt) booking.reshuffledAt = String(routeStamp.reshuffledAt).slice(0, 40);
  if (routeStamp && routeStamp.reshuffleMailPendingAt) {
    booking.reshuffleMailPendingAt = String(routeStamp.reshuffleMailPendingAt).slice(0, 40);
  }
  if (routeStamp && routeStamp.reshuffleMailKey) {
    booking.reshuffleMailKey = String(routeStamp.reshuffleMailKey).slice(0, 120);
  }
  if (routeStamp && routeStamp.reshuffleMailedAt) {
    booking.reshuffleMailedAt = String(routeStamp.reshuffleMailedAt).slice(0, 40);
    delete booking.reshuffleMailPendingAt;
  }
  if (routeStamp && routeStamp.clearMailPending === true) delete booking.reshuffleMailPendingAt;
  return booking;
}

export async function persistTenantAppointments(env, idToken, tenantId, appointments, options) {
  const token = idToken || await firebaseAnonymousToken(env);
  const roster = await loadPrivateRoster(env, tenantId);
  const required = options && options.requireRevision;
  if (required !== undefined && required !== null) {
    const want = Math.floor(Number(required));
    if (!Number.isFinite(want) || want !== roster.revision) {
      const err = new Error('stale_roster');
      err.code = 'stale_roster';
      err.rosterRevision = roster.revision;
      throw err;
    }
  }
  const previous = roster.appointments;
  const prevById = new Map();
  for (const item of previous) {
    if (item && item.id) prevById.set(String(item.id), item);
  }
  const drop = new Set(
    (options && Array.isArray(options.removeIds) ? options.removeIds : [])
      .map((id) => String(id || ''))
      .filter(Boolean)
  );
  // Every full-list write keeps bookings that are not in this payload. Delete passes removeIds.
  const merged = mergeRosterSync(previous, appointments).filter((item) => item && item.id && !drop.has(String(item.id)));
  const clean = merged.map((item) => {
    const booking = sanitizeBooking(item, tenantId);
    if (!booking) return null;
    return applyServerOnlyFields(booking, prevById.get(String(booking.id)), options);
  }).filter(Boolean);
  // Existing codes win over newcomers: order by createdAt so a re-rolled duplicate is always the newer booking.
  ensurePayCodes(clean.slice().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))));
  const saved = await savePrivateAppointments(env, tenantId, clean, roster.revision);
  await syncPublicSlots(env, token, tenantId, clean, previous);
  await addClientsForNewlyConfirmed(env, tenantId, clean, prevById);
  clean.rosterRevision = saved.rosterRevision;
  return clean;
}

/**
 * Owner Clients list: bookings that just became accepted/confirmed (new auto-confirmed or manual
 * bookings, owner accepts, deposit paid, accepted reschedules) are upserted into privateClients.
 * Never blocks or fails the booking save. Never contacts the client.
 */
async function addClientsForNewlyConfirmed(env, tenantId, saved, prevById) {
  try {
    const fresh = (saved || []).filter((b) => {
      if (!bookingMakesClient(b)) return false;
      const prev = prevById.get(String(b.id));
      if (!prev || !bookingMakesClient(prev)) return true;
      return String(prev.date || '') !== String(b.date || '') || String(prev.time || '') !== String(b.time || '');
    });
    if (fresh.length) await upsertClientsFromBookings(env, tenantId, fresh);
  } catch (err) {
    console.warn('booking->clients upsert failed', err && err.message ? err.message : err);
  }
}

export async function hydrateTenantBookings(env, idToken, tenant) {
  if (!tenant || !tenant.id) return tenant;
  const hadField = Object.prototype.hasOwnProperty.call(tenant, 'appointments');
  const legacy = hadField && Array.isArray(tenant.appointments) ? tenant.appointments : [];
  const roster = await loadPrivateRoster(env, tenant.id);
  let stored = roster.appointments;
  let revision = roster.revision;
  if (hadField) {
    const legacyClean = legacy.map((item) => sanitizeBooking(item, tenant.id)).filter(Boolean);
    const merged = mergeById(stored, legacyClean);
    const saved = await savePrivateAppointments(env, tenant.id, merged, revision);
    revision = saved.rosterRevision;
    await syncPublicSlots(env, idToken, tenant.id, merged, stored);
    await deleteFirestoreField(env, idToken, tenant.id, 'appointments');
    delete tenant.appointments;
    stored = merged;
  }
  tenant.appointments = stored || [];
  tenant.rosterRevision = revision;
  return tenant;
}

function toMinutes(label) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*(AM|PM)?\s*$/i.exec(String(label || ''));
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const ampm = (m[3] || '').toUpperCase();
  if (ampm === 'PM' && h !== 12) h += 12;
  if (ampm === 'AM' && h === 12) h = 0;
  return h * 60 + min;
}

function isCancelled(booking) {
  if (!booking) return false;
  if (booking.cancelled === true) return true;
  const status = String(booking.status || '').toLowerCase();
  return status === 'cancelled' || status === 'canceled';
}

function releasesSlot(booking) {
  if (!booking) return true;
  if (booking.cancelled === true) return true;
  const status = String(booking.status || '').toLowerCase();
  return status === 'cancelled' || status === 'canceled' || status === 'denied' || status === 'pending_schedule';
}

export const APPOINTMENT_BUFFER_CHOICES = [0, 5, 10, 15, 20, 30, 45, 60];

export function appointmentBufferMins(tenant) {
  const raw = tenant && tenant.appointmentBufferMins;
  if (raw == null || raw === '') return 15;
  const n = Number(raw);
  if (APPOINTMENT_BUFFER_CHOICES.includes(n)) return n;
  return 15;
}

function bufferedOverlap(aStart, aEnd, bStart, bEnd, gap) {
  const g = gap == null || gap === '' ? 15 : Number(gap);
  const buf = Number.isFinite(g) && g >= 0 ? g : 15;
  return aStart < bEnd + buf && bStart < aEnd + buf;
}

/**
 * Public create and customer reschedule. Owner and agency sessions may book outside hours
 * and inside the notice window (dashboard manual appointments). Calendar conflicts stay separate.
 */
function publicWindowReject(tenant, booking, now) {
  const availErr = bookingAvailabilityError(tenant, booking);
  if (availErr) return { error: availErr, message: SLOT_UNAVAILABLE_MESSAGE };
  const noticeErr = bookingNoticeError(tenant, booking, now || new Date());
  if (noticeErr) return { error: noticeErr, message: TOO_SOON_MESSAGE };
  return null;
}

async function externalBusyReject(env, tenant, booking) {
  try {
    const blocks = await busyBlocksForTenant(env, tenant && tenant.id, {
      getTenant: async () => tenant,
      freshMs: 120000,
      timeoutMs: 4000,
    });
    return bookingOverlapsBusy(blocks, booking, {
      timeZone: (tenant && (tenant.timezone || tenant.timeZone)) || 'America/New_York',
      bufferMins: appointmentBufferMins(tenant),
    });
  } catch (_) {
    console.log(JSON.stringify({ calendarSync: 'refresh_fail_open', tenantId: String(tenant && tenant.id || ''), reason: 'error' }));
    return false;
  }
}

export function slotTaken(existing, booking, ignoreId, bufferMins) {
  const start = toMinutes(booking.time);
  if (start === null || !booking.date) return false;
  const dur = Number(booking.durationMins) > 0 ? Math.round(Number(booking.durationMins)) : 60;
  const end = start + dur;
  return (existing || []).some((other) => {
    if (!other || releasesSlot(other)) return false;
    if (ignoreId && other.id === ignoreId) return false;
    if (other.date !== booking.date) return false;
    const tStart = toMinutes(other.time);
    if (tStart === null) return false;
    const tDur = Number(other.durationMins) > 0 ? Math.round(Number(other.durationMins)) : 60;
    return bufferedOverlap(start, end, tStart, tStart + tDur, bufferMins == null ? 15 : bufferMins);
  });
}

function randomToken() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomBookingId() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return 'BK-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function clientRosterRevision(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1e15) return null;
  return Math.floor(n);
}

function publishedRosterRevision(list) {
  const n = Number(list && list.rosterRevision);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

async function sessionCanAccess(env, sessionToken, tenantId) {
  const session = await readSession(env, sessionToken);
  if (!session) return { ok: false, status: 401, error: 'session_required' };
  if (session.role === 'agency') return { ok: true, session };
  if (session.role === 'owner' && session.tenantId === tenantId) return { ok: true, session };
  return { ok: false, status: 403, error: 'forbidden' };
}

function bookingCors(origin, isAllowedOrigin) {
  const headers = {
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
  };
  if (!origin || origin === 'null') headers['Access-Control-Allow-Origin'] = '*';
  else if (isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  } else headers['Access-Control-Allow-Origin'] = 'https://schedi.app';
  return headers;
}

function respond(json, body, status, origin, isAllowedOrigin) {
  const res = json(body, status, origin);
  const headers = new Headers(res.headers);
  const cors = bookingCors(origin, isAllowedOrigin);
  for (const k of Object.keys(cors)) headers.set(k, cors[k]);
  return new Response(res.body, { status: res.status, headers });
}

async function findTenantBySlug(env, idToken, slug, getTenantById, listAllTenants) {
  const direct = await getTenantById(env, idToken, slug);
  if (direct) return direct;
  const tenants = await listAllTenants(env, idToken);
  const want = String(slug || '').toLowerCase();
  const current = tenants.find((t) => String((t && (t.slug || t.id)) || '').toLowerCase() === want) || null;
  if (current) return current;
  return tenants.find((t) => Array.isArray(t && t.previousSlugs) && t.previousSlugs.some((item) => String(item || '').toLowerCase() === want)) || null;
}

async function deleteCollection(env, idToken, collectionUrl) {
  const headers = await adminAuthHeaders(env);
  let removed = 0;
  let pageToken = '';
  do {
    const url = collectionUrl + '?pageSize=100' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    const res = await fetch(url, { headers: { Authorization: headers.Authorization } });
    if (!res.ok) break;
    const data = await res.json().catch(() => ({}));
    for (const doc of data.documents || []) {
      if (!doc.name) continue;
      const del = await fetch('https://firestore.googleapis.com/v1/' + doc.name, {
        method: 'DELETE',
        headers: { Authorization: headers.Authorization },
      });
      if (del.ok || del.status === 404) removed += 1;
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return removed;
}

export async function migratePrivateBookings(env, deps) {
  const idToken = await firebaseAnonymousToken(env);
  const tenants = await deps.listAllTenants(env, idToken);
  let moved = 0;
  for (const tenant of tenants) {
    if (!tenant || !tenant.id) continue;
    const before = Object.prototype.hasOwnProperty.call(tenant, 'appointments');
    await hydrateTenantBookings(env, idToken, tenant);
    if (before) moved += 1;
    else await syncPublicSlots(env, idToken, tenant.id, tenant.appointments || []);
  }
  const { projectId, appId } = firebaseConfig(env);
  const root = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
  const mailRemoved = await deleteCollection(env, idToken, root + `/artifacts/${appId}/public/data/mail`);
  const topMailRemoved = await deleteCollection(env, idToken, root + '/mail');
  return { ok: true, tenants: tenants.length, stripped: moved, mailRemoved: mailRemoved + topMailRemoved };
}

function runOwnerCancelNotify(deps, env, tenant, bookings, ctx) {
  if (typeof deps.notifyOwnerOfCancellations !== 'function') return Promise.resolve();
  const list = (bookings || []).filter(Boolean);
  if (!list.length) return Promise.resolve();
  const task = Promise.resolve()
    .then(() => deps.notifyOwnerOfCancellations(env, tenant, list))
    .catch((err) => {
      console.warn('owner-cancel batch failed', err && err.message ? err.message : err);
    });
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(task);
    return Promise.resolve();
  }
  return task;
}

export async function handlePrivateBookingHttp(request, env, origin, path, deps, ctx) {
  const { json, isAllowedOrigin } = deps;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: bookingCors(origin, isAllowedOrigin) });
  }
  const url = new URL(request.url);

  if (request.method === 'GET' && path === '/api/manage') {
    const slug = clip(url.searchParams.get('slug') || '', 48).toLowerCase();
    const token = clip(url.searchParams.get('token') || '', 128);
    if (!slug || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
      return respond(json, { ok: false, error: 'not_found' }, 404, origin, isAllowedOrigin);
    }
    const idToken = await firebaseAnonymousToken(env);
    const tenant = await findTenantBySlug(env, idToken, slug, deps.getTenantById, deps.listAllTenants);
    if (!tenant) return respond(json, { ok: false, error: 'not_found' }, 404, origin, isAllowedOrigin);
    const appt = (tenant.appointments || []).find((a) => a && String(a.manageToken || '') === token) || null;
    if (!appt) return respond(json, { ok: false, error: 'not_found' }, 404, origin, isAllowedOrigin);
    const slots = (tenant.appointments || []).map(publicSlotFromBooking).filter(Boolean);
    return respond(json, {
      ok: true,
      businessName: clip(tenant.name, 120),
      appointment: bookingForClient(appt),
      slots: slots,
      cancellationPolicy: cancellationPolicyPublic(tenant),
    }, 200, origin, isAllowedOrigin);
  }

  if (request.method !== 'POST' || path !== '/api/bookings') {
    return respond(json, { ok: false, error: 'not_found' }, 404, origin, isAllowedOrigin);
  }

  let body = {};
  try { body = await request.json(); } catch (_) { body = {}; }
  const action = clip(body.action, 20);

  if (action.indexOf('waitlist_') === 0) {
    const result = await handleWaitlistAction(env, body, {
      now: () => new Date(),
      sendResend: deps.sendResend,
      sessionCanAccess: (token, tenantId) => sessionCanAccess(env, token, tenantId),
      findTenant: async (ref) => {
        const idToken = await firebaseAnonymousToken(env);
        const key = clip(ref, 80);
        if (!key) return null;
        try {
          const byId = await deps.getTenantById(env, idToken, key);
          if (byId) return byId;
        } catch (_) {}
        try {
          return await findTenantBySlug(env, idToken, key.toLowerCase(), deps.getTenantById, deps.listAllTenants);
        } catch (_) {
          return null;
        }
      },
    });
    return respond(json, result.body, result.status, origin, isAllowedOrigin);
  }

  if (action === 'migrate') {
    // One-off maintenance (rewrites every tenant's store and clears old mail collections): agency only.
    const migrator = await readSession(env, body.session);
    if (!migrator) return respond(json, { ok: false, error: 'session_required' }, 401, origin, isAllowedOrigin);
    if (migrator.role !== 'agency') {
      return respond(json, { ok: false, error: 'forbidden' }, 403, origin, isAllowedOrigin);
    }
    try {
      const result = await migratePrivateBookings(env, deps);
      return respond(json, result, 200, origin, isAllowedOrigin);
    } catch (err) {
      return respond(json, { ok: false, error: 'migrate_failed' }, 500, origin, isAllowedOrigin);
    }
  }

  if (action === 'list') {
    const session = await readSession(env, body.session);
    if (!session) return respond(json, { ok: false, error: 'session_required' }, 401, origin, isAllowedOrigin);
    const idToken = await firebaseAnonymousToken(env);
    const tenants = await deps.listAllTenants(env, idToken);
    const visible = tenants.filter((t) => session.role === 'agency' || (session.role === 'owner' && t.id === session.tenantId));
    return respond(json, {
      ok: true,
      tenants: visible.map((t) => ({
        id: t.id,
        appointments: (t.appointments || []).map(bookingForClient),
        rosterRevision: Number.isFinite(Number(t.rosterRevision)) ? Math.floor(Number(t.rosterRevision)) : 0,
      })),
    }, 200, origin, isAllowedOrigin);
  }

  if (action === 'counts') {
    const session = await readSession(env, body.session);
    if (!session) return respond(json, { ok: false, error: 'session_required' }, 401, origin, isAllowedOrigin);
    if (session.role !== 'agency') {
      return respond(json, { ok: false, error: 'forbidden' }, 403, origin, isAllowedOrigin);
    }
    const idToken = await firebaseAnonymousToken(env);
    const tenants = await deps.listAllTenants(env, idToken);
    const counts = {};
    // HQ directory health (agency only): bookings this month, unpaid past visits, last booking date.
    const health = {};
    for (const t of tenants) {
      if (!t || !t.id) continue;
      const appts = Array.isArray(t.appointments) ? t.appointments : [];
      let today = new Date().toISOString().slice(0, 10);
      try {
        today = new Intl.DateTimeFormat('en-CA', { timeZone: t.timezone || 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      } catch (_) {}
      const month = today.slice(0, 7);
      let n = 0, inMonth = 0, unpaid = 0, last = '';
      for (const a of appts) {
        if (!a) continue;
        if (!releasesSlot(a)) {
          n += 1;
          if (String(a.date || '').slice(0, 7) === month) inMonth += 1;
        }
        if (isUnpaidPast(a, today)) unpaid += 1;
        const made = String(a.createdAt || a.date || '').slice(0, 10);
        if (made && made > last) last = made;
      }
      counts[String(t.id)] = n;
      health[String(t.id)] = { month: inMonth, unpaid: unpaid, lastBooking: last };
    }
    return respond(json, { ok: true, counts: counts, health: health }, 200, origin, isAllowedOrigin);
  }

  if (action === 'sync') {
    const tenantId = clip(body.tenantId, 48);
    const access = await sessionCanAccess(env, body.session, tenantId);
    if (!access.ok) return respond(json, { ok: false, error: access.error }, access.status, origin, isAllowedOrigin);
    const incoming = (Array.isArray(body.appointments) ? body.appointments : []).map((item) => sanitizeBooking(item, tenantId)).filter(Boolean);
    const idToken = await firebaseAnonymousToken(env);
    let before = [];
    try { before = await loadPrivateAppointments(env, tenantId); } catch (_) { before = []; }
    acceptNewOwnerBookings(incoming, before);
    let saved;
    try {
      // Missing rosterRevision is a page from before this fix: still merge, never replace.
      saved = await persistTenantAppointments(env, idToken, tenantId, incoming, {
        requireRevision: clientRosterRevision(body.rosterRevision),
      });
    } catch (err) {
      if (err && err.code === 'stale_roster') {
        return respond(json, {
          ok: false,
          error: 'stale_roster',
          rosterRevision: Number(err.rosterRevision) || 0,
        }, 409, origin, isAllowedOrigin);
      }
      throw err;
    }
    // Owner/agency cancelled from the portal: alert the owner once per booking (gated in owner-notify).
    try {
      const wasLive = new Set((before || []).filter((a) => a && a.id && !isCancelled(a)).map((a) => String(a.id)));
      const newlyCancelled = (saved || []).filter((a) => a && a.id && wasLive.has(String(a.id)) && isCancelled(a))
        .map((a) => Object.assign({}, a, { cancelledBy: a.cancelledBy === 'client' ? 'client' : 'owner' }));
      if (newlyCancelled.length) {
        let tenant = null;
        try { tenant = await deps.getTenantById(env, idToken, tenantId); } catch (_) { tenant = null; }
        if (tenant) await runOwnerCancelNotify(deps, env, tenant, newlyCancelled, ctx);
      }
      const was = new Map((before || []).filter((a) => a && a.id).map((a) => [String(a.id), a]));
      const freed = [];
      const fresh = [];
      for (const row of saved || []) {
        if (!row || !row.id) continue;
        const prev = was.get(String(row.id));
        if (!prev) {
          if (!isCancelled(row)) fresh.push(row);
          continue;
        }
        if (!isCancelled(prev) && isCancelled(row)) freed.push(slotFromBooking(prev));
        else if (!isCancelled(prev) && !isCancelled(row) && (prev.date !== row.date || prev.time !== row.time)) freed.push(slotFromBooking(prev));
      }
      if (freed.length || fresh.length) {
        let tenant = null;
        try { tenant = await deps.getTenantById(env, idToken, tenantId); } catch (_) { tenant = null; }
        if (tenant) {
          if (fresh.length) await settleWaitlistBooked(env, tenant, fresh);
          if (freed.length) await offerWaitlistSlots(env, tenant, freed, deps.sendResend);
        }
      }
    } catch (errN) {
      console.warn('owner-cancel sync diff failed', errN && errN.message ? errN.message : errN);
    }
    return respond(json, {
      ok: true,
      count: saved.length,
      rosterRevision: publishedRosterRevision(saved),
    }, 200, origin, isAllowedOrigin);
  }

  if (action === 'client') {
    const slug = clip(body.slug, 48).toLowerCase();
    const token = clip(body.token, 128);
    if (!slug || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
      return respond(json, { ok: false, error: 'not_found' }, 404, origin, isAllowedOrigin);
    }
    const idToken = await firebaseAnonymousToken(env);
    const tenant = await findTenantBySlug(env, idToken, slug, deps.getTenantById, deps.listAllTenants);
    if (!tenant) return respond(json, { ok: false, error: 'not_found' }, 404, origin, isAllowedOrigin);
    const appts = (tenant.appointments || []).slice();
    const idx = appts.findIndex((a) => a && String(a.manageToken || '') === token);
    if (idx < 0) return respond(json, { ok: false, error: 'not_found' }, 404, origin, isAllowedOrigin);
    const next = Object.assign({}, appts[idx]);
    const prevSlot = slotFromBooking(next);
    let clientWasCancelled = false;
    if (body.cancel === true) {
      const already = next.cancelled === true || String(next.status || '').toLowerCase() === 'cancelled' || String(next.status || '').toLowerCase() === 'canceled';
      clientWasCancelled = already;
      if (!already) {
        let feePatch = {};
        try {
          if (typeof deps.applyCancellationFee === 'function') {
            feePatch = await deps.applyCancellationFee(env, tenant, next) || {};
          }
        } catch (_) {
          feePatch = {
            cancellationFeeStatus: 'not_collected',
            cancellationFeeReason: 'charge_failed',
            cancellationFeeAt: new Date().toISOString(),
          };
        }
        next.cancelled = true;
        next.status = 'cancelled';
        next.cancelledAt = new Date().toISOString();
        next.cancelledBy = 'client';
        if (feePatch && typeof feePatch === 'object') Object.assign(next, feePatch);
      }
    } else if (body.date || body.time) {
      const proposed = Object.assign({}, next, {
        date: body.date ? clip(body.date, 10) : next.date,
        time: body.time ? clip(body.time, 15) : next.time,
      });
      const windowErr = publicWindowReject(tenant, proposed, new Date());
      if (windowErr) return respond(json, { ok: false, error: windowErr.error, message: windowErr.message }, 409, origin, isAllowedOrigin);
      if (await externalBusyReject(env, tenant, proposed)) {
        return respond(json, { ok: false, error: 'slot_taken', message: BUSY_MESSAGE }, 409, origin, isAllowedOrigin);
      }
      if (slotTaken(appts, proposed, next.id, appointmentBufferMins(tenant))) {
        return respond(json, { ok: false, error: 'slot_taken' }, 409, origin, isAllowedOrigin);
      }
      next.date = proposed.date;
      next.time = proposed.time;
    } else {
      return respond(json, { ok: false, error: 'no_change' }, 400, origin, isAllowedOrigin);
    }
    appts[idx] = next;
    const feePi = validServerId(next.cancellationFeePaymentIntentId, 'pi');
    delete next.cancellationFeePaymentIntentId;
    const persisted = await persistTenantAppointments(env, idToken, tenant.id, appts, {
      trustFee: body.cancel === true,
      feeBookingId: next.id,
      feePaymentIntentId: feePi,
    });
    const saved = (await loadPrivateAppointments(env, tenant.id)).find((a) => a && a.id === next.id) || next;
    if (body.cancel === true && !clientWasCancelled && isCancelled(saved)) {
      try {
        await runOwnerCancelNotify(deps, env, tenant, [Object.assign({}, saved, { cancelledBy: 'client' })], ctx);
      } catch (_) {}
      try { await offerWaitlistSlots(env, tenant, [slotFromBooking(saved)], deps.sendResend); } catch (_) {}
    } else if ((body.date || body.time) && prevSlot && (prevSlot.date !== saved.date || prevSlot.time !== saved.time)) {
      try { await offerWaitlistSlots(env, tenant, [prevSlot], deps.sendResend); } catch (_) {}
    }
    return respond(json, {
      ok: true,
      appointment: bookingForClient(saved),
      rosterRevision: publishedRosterRevision(persisted),
      cancellationFee: saved.cancellationFeeStatus ? {
        status: saved.cancellationFeeStatus,
        amount: Number(saved.cancellationFeeAmount) || 0,
        reason: saved.cancellationFeeReason || '',
      } : null,
    }, 200, origin, isAllowedOrigin);
  }


  if (action === 'delete') {
    const tenantId = clip(body.tenantId, 48);
    const bookingId = clip(body.bookingId, 40);
    const access = await sessionCanAccess(env, body.session, tenantId);
    if (!access.ok) return respond(json, { ok: false, error: access.error }, access.status, origin, isAllowedOrigin);
    if (!tenantId || !bookingId) {
      return respond(json, { ok: false, error: 'invalid_booking' }, 400, origin, isAllowedOrigin);
    }
    const idToken = await firebaseAnonymousToken(env);
    const existing = await loadPrivateAppointments(env, tenantId);
    if (!(existing || []).some((a) => a && String(a.id) === String(bookingId))) {
      return respond(json, { ok: false, error: 'not_found' }, 404, origin, isAllowedOrigin);
    }
    // Union this read with the read inside the write, then drop only this id.
    const next = await persistTenantAppointments(env, idToken, tenantId, existing, { removeIds: [bookingId] });
    try { await deleteSlotDoc(env, tenantId, slotDocId(bookingId)); } catch (errSlot) {
      console.warn('delete slot cleanup', errSlot && errSlot.message ? errSlot.message : errSlot);
    }
    try { await deleteReminderDoc(env, tenantId, bookingId); } catch (errRem) {
      console.warn('delete reminder cleanup', errRem && errRem.message ? errRem.message : errRem);
    }
    return respond(json, {
      ok: true,
      deleted: bookingId,
      count: next.length,
      rosterRevision: publishedRosterRevision(next),
    }, 200, origin, isAllowedOrigin);
  }

  if (action === 'create') {
    const createIp = String(request.headers.get('CF-Connecting-IP') || 'unknown').slice(0, 64);
    if (!(await rateLimitOk(env.RL_BOOKING_CREATE, 'ip:' + createIp, 12, 'create'))) {
      return respond(json, { ok: false, error: 'rate_limited' }, 429, origin, isAllowedOrigin);
    }
    const tenantId = clip(body.tenantId, 48);
    if (!tenantId) return respond(json, { ok: false, error: 'invalid_tenant' }, 400, origin, isAllowedOrigin);
    // A repeating series is at most 12 visits. Refuse a bigger one instead of quietly dropping visits.
    if (Array.isArray(body.bookings) && body.bookings.length > 12) {
      return respond(json, { ok: false, error: 'too_many_visits' }, 400, origin, isAllowedOrigin);
    }
    const incoming = Array.isArray(body.bookings) ? body.bookings.slice(0, 12) : [];
    if (!incoming.length) return respond(json, { ok: false, error: 'invalid_booking' }, 400, origin, isAllowedOrigin);
    const idToken = await firebaseAnonymousToken(env);
    const tenant = await deps.getTenantById(env, idToken, tenantId);
    if (!tenant) return respond(json, { ok: false, error: 'tenant_not_found' }, 404, origin, isAllowedOrigin);
    const existing = (tenant.appointments || []).slice();
    const created = [];
    // Dashboard manual appointments sync the roster. A signed-in owner or agency
    // posting create may also book outside hours and inside the notice window.
    const staff = await sessionCanAccess(env, body.session, tenant.id);
    for (const raw of incoming) {
      const booking = sanitizeBooking(Object.assign({}, raw, {
        id: raw && raw.id ? raw.id : randomBookingId(),
        manageToken: raw && raw.manageToken ? raw.manageToken : randomToken(),
      }), tenant.id);
      if (!booking) return respond(json, { ok: false, error: 'invalid_booking' }, 400, origin, isAllowedOrigin);
      delete booking.invoiceOpen;
      const slotErr = selfBookingCreateError(booking);
      if (slotErr) {
        return respond(json, { ok: false, error: slotErr === 'use_request' ? 'use_request' : 'invalid_booking' }, 400, origin, isAllowedOrigin);
      }
      // Online bookings must carry a real email: it's where the confirmation, pay link and manage link go.
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(booking.clientEmail).trim())) {
        return respond(json, { ok: false, error: 'email_required' }, 400, origin, isAllowedOrigin);
      }
      const itemsErr = normalizeBookingItems(tenant, booking);
      if (itemsErr) return respond(json, { ok: false, error: itemsErr }, 400, origin, isAllowedOrigin);
      if (!staff.ok) {
        const depositErr = applyDepositToNewBooking(tenant, booking);
        if (depositErr) return respond(json, { ok: false, error: depositErr }, 400, origin, isAllowedOrigin);
      }
      const planErr = proOnlyBookingError(tenant, booking);
      if (planErr) return respond(json, { ok: false, error: planErr }, 403, origin, isAllowedOrigin);
      const squareErr = squareClientBookingError(booking, tenant);
      if (squareErr) return respond(json, { ok: false, error: squareErr }, 400, origin, isAllowedOrigin);
      if (existing.some((a) => a && a.id === booking.id) || created.some((a) => a.id === booking.id)) {
        return respond(json, { ok: false, error: 'duplicate_booking' }, 409, origin, isAllowedOrigin);
      }
      const withNew = existing.concat(created);
      // sessionCanAccess returns { ok } even when nobody is signed in. Only a real
      // owner or agency session may skip hours and the notice window.
      if (!staff.ok) {
        const windowErr = publicWindowReject(tenant, booking, new Date());
        if (windowErr) return respond(json, { ok: false, error: windowErr.error, message: windowErr.message }, 409, origin, isAllowedOrigin);
      }
      if (await externalBusyReject(env, tenant, booking)) {
        return respond(json, { ok: false, error: 'slot_taken', message: BUSY_MESSAGE }, 409, origin, isAllowedOrigin);
      }
      if (slotTaken(withNew, booking, '', appointmentBufferMins(tenant))) {
        return respond(json, { ok: false, error: 'slot_taken' }, 409, origin, isAllowedOrigin);
      }
      if (staff.ok) acceptNewOwnerBookings([booking], withNew);
      created.push(booking);
    }
    const saved = existing.concat(created);
    const persisted = await persistTenantAppointments(env, idToken, tenant.id, saved);
    try { await settleWaitlistBooked(env, tenant, created); } catch (_) {}
    if (typeof deps.notifyOwnerOfNewBookings === 'function') {
      const notifyTask = Promise.resolve()
        .then(() => deps.notifyOwnerOfNewBookings(env, tenant, created))
        .catch((err) => {
          console.warn('owner-notify batch failed', err && err.message ? err.message : err);
        });
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(notifyTask);
      else await notifyTask.catch(() => {});
    }
    return respond(json, {
      ok: true,
      bookings: created,
      rosterRevision: publishedRosterRevision(persisted),
    }, 200, origin, isAllowedOrigin);
  }

  if (action === 'send_card_link') {
    const tenantId = clip(body.tenantId, 48);
    const bookingId = clip(body.bookingId, 40);
    const access = await sessionCanAccess(env, body.session, tenantId);
    if (!access.ok) return respond(json, { ok: false, error: access.error }, access.status, origin, isAllowedOrigin);
    if (!tenantId || !bookingId) return respond(json, { ok: false, error: 'invalid_booking' }, 400, origin, isAllowedOrigin);
    if (!(await rateLimitOk(env.RL_MAIL, 'cardlink:' + tenantId, 20, 'cardlink'))) {
      return respond(json, { ok: false, error: 'rate_limited' }, 429, origin, isAllowedOrigin);
    }
    const cents = quoteAmountCents(body.amount);
    if (!cents) return respond(json, { ok: false, error: 'amount_too_small' }, 400, origin, isAllowedOrigin);
    const idToken = await firebaseAnonymousToken(env);
    const tenant = await deps.getTenantById(env, idToken, tenantId);
    if (!tenant) return respond(json, { ok: false, error: 'tenant_not_found' }, 404, origin, isAllowedOrigin);
    if (tenantPlanName(tenant) !== 'pro') return respond(json, { ok: false, error: 'card_checkout_pro_only' }, 400, origin, isAllowedOrigin);
    const gateways = tenant.paymentGateways && typeof tenant.paymentGateways === 'object' ? tenant.paymentGateways : {};
    if (gateways.card !== true) return respond(json, { ok: false, error: 'card_checkout_off' }, 400, origin, isAllowedOrigin);
    const appts = Array.isArray(tenant.appointments) ? tenant.appointments.slice() : [];
    const idx = appts.findIndex((row) => row && String(row.id) === bookingId);
    if (idx < 0) return respond(json, { ok: false, error: 'booking_not_found' }, 404, origin, isAllowedOrigin);
    const booking = appts[idx];
    if (!awaitingCardQuote(booking) || catalogChargeDollars(tenant, booking) !== null) {
      return respond(json, { ok: false, error: 'not_card_quote' }, 400, origin, isAllowedOrigin);
    }
    const email = String(booking.clientEmail || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return respond(json, { ok: false, error: 'email_required' }, 400, origin, isAllowedOrigin);
    }
    if (tenant.stripeConnectReady !== true) {
      return respond(json, {
        ok: false,
        error: 'connect_not_ready',
        message: 'Card payments are not ready for this business. Nothing was charged.',
      }, 409, origin, isAllowedOrigin);
    }
    const dollars = cents / 100;
    const slug = String((tenant.slug || tenant.id || tenantId) || '').trim().toLowerCase();
    const fetchImpl = typeof deps.fetchImpl === 'function' ? deps.fetchImpl : fetch;
    const link = await createQuotedPayLink(fetchImpl, {
      slug,
      tenantId,
      bookingId,
      email,
      serviceName: booking.serviceName || 'Appointment',
      amountCents: cents,
    });
    if (!link.url) {
      return respond(json, {
        ok: false,
        error: 'connect_not_ready',
        message: 'Card payments are not ready for this business. Nothing was charged.',
      }, 409, origin, isAllowedOrigin);
    }
    appts[idx] = Object.assign({}, booking, {
      amount: dollars,
      paymentMethod: 'card',
      paymentStatus: 'AWAITING CARD CHECKOUT',
      paymentOptionLabel: 'Card',
    });
    const persisted = await persistTenantAppointments(env, idToken, tenantId, appts);
    if (typeof deps.sendResend !== 'function') {
      return respond(json, { ok: false, error: 'email_unavailable', url: link.url, amount: dollars }, 500, origin, isAllowedOrigin);
    }
    const when = [booking.date, booking.time].filter(Boolean).join(' at ');
    const mail = quotedPayEmail({
      businessName: tenant.name || 'Schedi',
      serviceName: booking.serviceName || 'Appointment',
      amount: dollars,
      url: link.url,
      when,
    });
    const notes = tenant.notifications && typeof tenant.notifications === 'object' ? tenant.notifications : {};
    const replyTo = String(notes.replyTo || tenant.ownerEmail || '').trim();
    const sent = await deps.sendResend(env, {
      to: email,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      replyTo: replyTo.indexOf('@') > 0 ? replyTo : undefined,
      fromName: String(tenant.name || 'Schedi'),
      fromAddress: 'bookings@schedi.app',
    });
    if (!sent || sent.ok !== true) {
      return respond(json, {
        ok: false,
        error: 'email_failed',
        amount: dollars,
        url: link.url,
        rosterRevision: publishedRosterRevision(persisted),
      }, 502, origin, isAllowedOrigin);
    }
    return respond(json, {
      ok: true,
      amount: dollars,
      url: link.url,
      via: link.via,
      connectStatus: link.connectStatus,
      rosterRevision: publishedRosterRevision(persisted),
    }, 200, origin, isAllowedOrigin);
  }

  if (action === 'request' || action === 'schedule_request' || action === 'decline_request') {
    return handleOwnerScheduleAction(action, request, env, origin, body, deps, ctx);
  }

  return respond(json, { ok: false, error: 'not_found' }, 404, origin, isAllowedOrigin);
}

async function sendScheduleMail(env, deps, tenant, to, content) {
  if (!to || typeof deps.sendResend !== 'function') return { ok: false, error: 'email_unavailable' };
  const notes = tenant && tenant.notifications && typeof tenant.notifications === 'object' ? tenant.notifications : {};
  const replyTo = String((notes && notes.replyTo) || (tenant && tenant.ownerEmail) || '').trim();
  return deps.sendResend(env, {
    to,
    subject: content.subject,
    text: content.text,
    html: content.html,
    replyTo: replyTo.indexOf('@') > 0 ? replyTo : undefined,
    fromName: clip(tenant && tenant.name, 80) || 'Schedi',
    fromAddress: 'bookings@schedi.app',
  });
}

async function handleOwnerScheduleAction(action, request, env, origin, body, deps, ctx) {
  const { json, isAllowedOrigin } = deps;
  if (action === 'request') {
    const createIp = String(request.headers.get('CF-Connecting-IP') || 'unknown').slice(0, 64);
    if (!(await rateLimitOk(env.RL_BOOKING_CREATE, 'req:' + createIp, 12, 'request'))) {
      return respond(json, { ok: false, error: 'rate_limited' }, 429, origin, isAllowedOrigin);
    }
    const tenantId = clip(body.tenantId, 48);
    if (!tenantId) return respond(json, { ok: false, error: 'invalid_tenant' }, 400, origin, isAllowedOrigin);
    const idToken = await firebaseAnonymousToken(env);
    const tenant = await deps.getTenantById(env, idToken, tenantId);
    if (!tenant) return respond(json, { ok: false, error: 'tenant_not_found' }, 404, origin, isAllowedOrigin);
    const prepared = prepareOwnerScheduleRequest(tenant, body.booking || body, new Date());
    if (prepared.error) return respond(json, { ok: false, error: prepared.error }, prepared.status || 400, origin, isAllowedOrigin);
    const booking = sanitizeBooking(Object.assign({}, prepared.booking, {
      id: body.booking && body.booking.id ? body.booking.id : randomBookingId(),
      manageToken: randomToken(),
    }), tenant.id);
    if (!booking) return respond(json, { ok: false, error: 'invalid_booking' }, 400, origin, isAllowedOrigin);
    booking.status = STATUS_PENDING_SCHEDULE;
    booking.date = '';
    booking.time = '';
    delete booking.invoiceOpen;
    const itemsErr = normalizeBookingItems(tenant, booking);
    if (itemsErr) return respond(json, { ok: false, error: itemsErr }, 400, origin, isAllowedOrigin);
    const planErr = proOnlyBookingError(tenant, booking);
    if (planErr) return respond(json, { ok: false, error: planErr }, 403, origin, isAllowedOrigin);
    const squareErr = squareClientBookingError(booking, tenant);
    if (squareErr) return respond(json, { ok: false, error: squareErr }, 400, origin, isAllowedOrigin);
    const existing = (tenant.appointments || []).slice();
    if (existing.some((row) => row && row.id === booking.id)) {
      return respond(json, { ok: false, error: 'duplicate_booking' }, 409, origin, isAllowedOrigin);
    }
    const persisted = await persistTenantAppointments(env, idToken, tenant.id, existing.concat(booking));
    const mailTask = deliverRequestEmails(env, deps, tenant, booking);
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(mailTask);
    else await mailTask.catch(() => {});
    return respond(json, {
      ok: true,
      booking: bookingForClient(booking),
      rosterRevision: publishedRosterRevision(persisted),
    }, 200, origin, isAllowedOrigin);
  }

  const tenantId = clip(body.tenantId, 48);
  const bookingId = clip(body.bookingId, 40);
  const access = await sessionCanAccess(env, body.session, tenantId);
  if (!access.ok) return respond(json, { ok: false, error: access.error }, access.status, origin, isAllowedOrigin);
  if (!tenantId || !bookingId) return respond(json, { ok: false, error: 'invalid_booking' }, 400, origin, isAllowedOrigin);
  const idToken = await firebaseAnonymousToken(env);
  const tenant = await deps.getTenantById(env, idToken, tenantId);
  if (!tenant) return respond(json, { ok: false, error: 'tenant_not_found' }, 404, origin, isAllowedOrigin);
  const appts = Array.isArray(tenant.appointments) ? tenant.appointments.slice() : [];
  const idx = appts.findIndex((row) => row && String(row.id) === bookingId);
  if (idx < 0) return respond(json, { ok: false, error: 'booking_not_found' }, 404, origin, isAllowedOrigin);
  const current = appts[idx];
  const decided = action === 'schedule_request'
    ? confirmScheduledBooking(current, body, new Date())
    : declineScheduledBooking(current, body, new Date());
  if (decided.error) return respond(json, { ok: false, error: decided.error }, decided.status || 400, origin, isAllowedOrigin);
  if (action === 'schedule_request') {
    if (await externalBusyReject(env, tenant, decided.booking)) {
      return respond(json, { ok: false, error: 'slot_taken', message: BUSY_MESSAGE }, 409, origin, isAllowedOrigin);
    }
    if (slotTaken(appts, decided.booking, bookingId, appointmentBufferMins(tenant))) {
      return respond(json, { ok: false, error: 'slot_taken', message: 'That time overlaps another appointment.' }, 409, origin, isAllowedOrigin);
    }
  }
  appts[idx] = decided.booking;
  const persisted = await persistTenantAppointments(env, idToken, tenantId, appts);
  const content = action === 'schedule_request'
    ? scheduledClientEmail(tenant, decided.booking)
    : declinedRequestEmail(tenant, decided.booking);
  const mailed = await sendScheduleMail(env, deps, tenant, String(decided.booking.clientEmail || '').trim(), content);
  return respond(json, {
    ok: true,
    booking: bookingForClient(decided.booking),
    clientMailed: !!(mailed && mailed.ok),
    rosterRevision: publishedRosterRevision(persisted),
  }, 200, origin, isAllowedOrigin);
}

async function deliverRequestEmails(env, deps, tenant, booking) {
  const results = { client: false, owner: false };
  try {
    const client = await sendScheduleMail(env, deps, tenant, String(booking.clientEmail || '').trim(), requestReceivedEmail(tenant, booking));
    results.client = !!(client && client.ok);
  } catch (err) {
    console.warn('request-received mail failed', err && err.message ? err.message : err);
  }
  try {
    let priv = null;
    try { priv = await getPrivateTenant(env, tenant.id); } catch (_) { priv = null; }
    const to = resolveOwnerNotifyAddress(tenant, priv);
    const owner = await sendScheduleMail(env, deps, tenant, to, ownerNewRequestEmail(tenant, booking));
    results.owner = !!(owner && owner.ok);
  } catch (err) {
    console.warn('new-request mail failed', err && err.message ? err.message : err);
  }
  return results;
}
