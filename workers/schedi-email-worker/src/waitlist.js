/**
 * Cancellation list (waitlist).
 *
 * Pro only, and off until the owner turns it on. A client names a service,
 * the days and time windows that work, and an email. When a cancellation or
 * reschedule frees a slot, every matching person is emailed at once. The first
 * claim link opens the normal booking flow. Later clicks stay on the list.
 * Nothing is booked automatically. Entries drop off after 30 days, when that
 * client books, when they leave, or when the owner removes them.
 */
import { tenantPlanName } from './cancellation-fee.js';

const SCHEDI_EMAIL_MARK = 'https://schedi.app/assets/homescreen-icon.png';

function emailMark(tenant) {
  const raw = String((tenant && (tenant.logoUrl || tenant.logo || tenant.businessLogo)) || '').trim();
  if (!raw) return SCHEDI_EMAIL_MARK;
  let url;
  try { url = new URL(raw); } catch (_) { return SCHEDI_EMAIL_MARK; }
  if (url.protocol !== 'https:') return SCHEDI_EMAIL_MARK;
  const host = url.hostname.toLowerCase();
  if (host !== 'schedi.app' && host !== 'www.schedi.app') return SCHEDI_EMAIL_MARK;
  if (/^\/assets\/[A-Za-z0-9._/-]+\.(png|jpe?g)$/i.test(url.pathname)) return 'https://schedi.app' + url.pathname;
  const logo = url.pathname.match(/^\/logos\/([A-Za-z0-9_-]{1,80})(?:\/email\.png)?$/);
  if (!logo) return SCHEDI_EMAIL_MARK;
  const v = url.searchParams.get('v') || '';
  return 'https://schedi.app/logos/' + logo[1] + '/email.png' + (v && /^[a-f0-9]{18}$/.test(v) ? ('?v=' + v) : '');
}

export const WAITLIST_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const DEFAULT_CUTOFF_HOURS = 2;
export const WAITLIST_PREFIX = 'waitlist:';
export const MAX_ENTRIES = 200;
export const DAY_KEYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Local minutes. A slot start is inside [start, end). */
export const WAITLIST_WINDOWS = {
  morning: { id: 'morning', label: 'Morning', start: 5 * 60, end: 12 * 60 },
  afternoon: { id: 'afternoon', label: 'Afternoon', start: 12 * 60, end: 17 * 60 },
  evening: { id: 'evening', label: 'Evening', start: 17 * 60, end: 22 * 60 },
};

export const JUST_TAKEN_MESSAGE = "That time was just taken. You're still on the list.";

const WINDOW_IDS = Object.keys(WAITLIST_WINDOWS);

export function waitlistFeatureOn(tenant) {
  return tenantPlanName(tenant) === 'pro' && !!(tenant && tenant.waitlistEnabled === true);
}

/** Hours before a freed slot starts. Missing or invalid values stay at 2. 0 is allowed. */
export function waitlistCutoffHours(tenant) {
  if (!tenant || tenant.waitlistCutoffHours == null || tenant.waitlistCutoffHours === '') return DEFAULT_CUTOFF_HOURS;
  const n = Number(tenant.waitlistCutoffHours);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_CUTOFF_HOURS;
  return Math.min(72, Math.round(n * 2) / 2);
}

export function parseTimeToMinutes(label) {
  const s = String(label || '').trim();
  let match = /^(\d{1,2}):(\d{2})\s*([AaPp][Mm])$/.exec(s);
  if (match) {
    let h = Number(match[1]);
    const min = Number(match[2]);
    if (h < 1 || h > 12 || min > 59) return null;
    if (h === 12) h = 0;
    if (match[3].toLowerCase() === 'pm') h += 12;
    return h * 60 + min;
  }
  match = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!match) return null;
  const h = Number(match[1]);
  const min = Number(match[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function weekdayKey(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!match) return '';
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (dt.getUTCFullYear() !== Number(match[1]) || dt.getUTCMonth() !== Number(match[2]) - 1 || dt.getUTCDate() !== Number(match[3])) return '';
  return DAY_KEYS[dt.getUTCDay()];
}

/** Wall-clock date + minutes in a time zone, as a UTC timestamp. */
export function zonedWallTimeMs(dateStr, minutes, timeZone) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!match || !Number.isFinite(minutes)) return NaN;
  const y = Number(match[1]);
  const mo = Number(match[2]);
  const d = Number(match[3]);
  const hh = Math.floor(minutes / 60);
  const mm = minutes % 60;
  const zone = timeZone || 'UTC';
  let utc = Date.UTC(y, mo - 1, d, hh, mm, 0);
  for (let i = 0; i < 3; i++) {
    let parts;
    try {
      parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(new Date(utc)).map((p) => [p.type, p.value]));
    } catch (_) {
      return Date.UTC(y, mo - 1, d, hh, mm, 0);
    }
    let hour = Number(parts.hour);
    let day = Number(parts.day);
    let month = Number(parts.month);
    let year = Number(parts.year);
    if (hour === 24) hour = 0;
    const asUTC = Date.UTC(year, month - 1, day, hour, Number(parts.minute), Number(parts.second));
    const next = Date.UTC(y, mo - 1, d, hh, mm, 0) - (asUTC - utc);
    if (next === utc) break;
    utc = next;
  }
  return utc;
}

export function slotStartMs(slot, timeZone) {
  const mins = parseTimeToMinutes(slot && slot.time);
  if (mins == null) return NaN;
  return zonedWallTimeMs(slot && slot.date, mins, timeZone);
}

/** True when the slot starts in the past or sooner than the cutoff. Those slots are not offered. */
export function slotWithinCutoff(slot, now, cutoffHours, timeZone) {
  const start = slotStartMs(slot, timeZone);
  const at = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(start) || !Number.isFinite(at)) return true;
  if (start <= at) return true;
  const hours = cutoffHours == null ? DEFAULT_CUTOFF_HOURS : Number(cutoffHours);
  const gap = Number.isFinite(hours) && hours >= 0 ? hours : DEFAULT_CUTOFF_HOURS;
  return start - at < gap * 60 * 60 * 1000;
}

export function entryExpiresAt(createdAt) {
  const t = Date.parse(createdAt || '');
  const base = Number.isFinite(t) ? t : Date.now();
  return new Date(base + WAITLIST_TTL_MS).toISOString();
}

export function entryIsCurrent(entry, nowMs) {
  if (!entry || entry.status !== 'active') return false;
  const created = Date.parse(entry.createdAt || '');
  const exp = Date.parse(entry.expiresAt || '') || (Number.isFinite(created) ? created + WAITLIST_TTL_MS : 0);
  return exp > nowMs;
}

export function serviceMatches(entry, slot) {
  if (!entry || !slot) return false;
  const id = String(entry.serviceId == null ? '' : entry.serviceId);
  const slotId = String(slot.serviceId == null ? '' : slot.serviceId);
  if (id && slotId && id === slotId) return true;
  const a = String(entry.serviceName || '').trim().toLowerCase();
  const b = String(slot.serviceName || '').trim().toLowerCase();
  return !!(a && b && a === b);
}

export function formatMinutes(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return String(h12).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ' ' + ampm;
}

export function slotIntervalMins(tenant) {
  const n = Number(tenant && tenant.slotInterval);
  return n === 15 || n === 30 || n === 60 ? n : 30;
}

function dayOpenRange(tenant, day) {
  const hours = tenant && tenant.operatingHours && tenant.operatingHours[day];
  if (!hours || hours.open !== true) return null;
  const start = parseTimeToMinutes(hours.start);
  const end = parseTimeToMinutes(hours.end);
  if (start == null || end == null || end <= start) return null;
  return { start, end };
}

/**
 * Times and ranges a client can pick for the selected weekdays.
 * Closed days are left out. The list is the overlap of the open days,
 * stepped by the business's slot interval, so every choice fits those hours.
 */
export function waitlistHourChoices(tenant, days) {
  const selected = normalizeDays(days);
  const closed = [];
  const open = [];
  selected.forEach((day) => {
    const range = dayOpenRange(tenant, day);
    if (!range) closed.push(day);
    else open.push(range);
  });
  const closedNote = closed.length
    ? (closed.join(', ') + (closed.length === 1 ? ' is closed.' : ' are closed.'))
    : '';
  if (!selected.length) return { closed, times: [], ranges: [], note: 'Pick the days that work first.' };
  if (!open.length) return { closed, times: [], ranges: [], note: closedNote };
  let start = Math.max.apply(null, open.map((range) => range.start));
  let end = Math.min.apply(null, open.map((range) => range.end));
  if (end - start < 30) {
    return { closed, times: [], ranges: [], note: (closedNote ? closedNote + ' ' : '') + 'Those open days don’t share a bookable time.' };
  }
  const interval = slotIntervalMins(tenant);
  if (start % interval !== 0) start += interval - (start % interval);
  const times = [];
  for (let t = start; t < end; t += interval) times.push(formatMinutes(t));
  const full = { start: formatMinutes(start), end: formatMinutes(end), label: formatMinutes(start) + ' – ' + formatMinutes(end) };
  const ranges = [full];
  for (let t = start; t + 60 < end; t += 120) {
    const stop = Math.min(t + 120, end);
    if (stop - t < 60) continue;
    const piece = { start: formatMinutes(t), end: formatMinutes(stop), label: formatMinutes(t) + ' – ' + formatMinutes(stop) };
    if (piece.start === full.start && piece.end === full.end) continue;
    ranges.push(piece);
  }
  const note = closedNote ? (closedNote + ' Times below fit the open days you picked.') : '';
  return { closed, times, ranges, note };
}

export function entryMatchesSlot(entry, slot) {
  if (!serviceMatches(entry, slot)) return false;
  const day = weekdayKey(slot.date);
  const days = Array.isArray(entry.days) ? entry.days : [];
  if (!day || days.indexOf(day) === -1) return false;
  const mins = parseTimeToMinutes(slot.time);
  if (mins == null) return false;
  const windows = Array.isArray(entry.windows) ? entry.windows : [];
  if (windows.some((id) => {
    const win = WAITLIST_WINDOWS[id];
    return !!(win && mins >= win.start && mins < win.end);
  })) return true;
  const times = Array.isArray(entry.times) ? entry.times : [];
  if (times.some((label) => parseTimeToMinutes(label) === mins)) return true;
  const ranges = Array.isArray(entry.ranges) ? entry.ranges : [];
  return ranges.some((range) => {
    const start = parseTimeToMinutes(range && range.start);
    const end = parseTimeToMinutes(range && range.end);
    return start != null && end != null && mins >= start && mins < end;
  });
}

export function matchingEntries(entries, slot, now, cutoffHours, timeZone) {
  if (slotWithinCutoff(slot, now, cutoffHours, timeZone)) return [];
  const at = now instanceof Date ? now.getTime() : Number(now);
  return (entries || []).filter((entry) => entryIsCurrent(entry, at) && entryMatchesSlot(entry, slot));
}

function emailKey(value) {
  return String(value || '').trim().toLowerCase();
}

export function bookEntries(entries, email, nowIso) {
  const want = emailKey(email);
  if (!want) return { entries: entries || [], closed: [] };
  const closed = [];
  const next = (entries || []).map((entry) => {
    if (!entry || entry.status !== 'active' || emailKey(entry.email) !== want) return entry;
    const row = Object.assign({}, entry, { status: 'booked', bookedAt: nowIso || new Date().toISOString() });
    closed.push(row);
    return row;
  });
  return { entries: next, closed };
}

export function expireEntries(entries, nowMs) {
  return (entries || []).map((entry) => {
    if (!entry || entry.status !== 'active') return entry;
    if (entryIsCurrent(entry, nowMs)) return entry;
    return Object.assign({}, entry, { status: 'expired' });
  });
}

function clip(value, max) {
  return String(value == null ? '' : value).slice(0, max);
}

function validEmail(value) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(value || '').trim());
}

function normalizeDays(days) {
  const set = [];
  (Array.isArray(days) ? days : []).forEach((day) => {
    const key = DAY_KEYS.find((k) => k.toLowerCase() === String(day || '').trim().toLowerCase());
    if (key && set.indexOf(key) === -1) set.push(key);
  });
  return DAY_KEYS.filter((k) => set.indexOf(k) !== -1);
}

function normalizeWindows(windows) {
  const set = [];
  (Array.isArray(windows) ? windows : []).forEach((id) => {
    const key = String(id || '').trim().toLowerCase();
    if (WINDOW_IDS.indexOf(key) !== -1 && set.indexOf(key) === -1) set.push(key);
  });
  return WINDOW_IDS.filter((k) => set.indexOf(k) !== -1);
}

function serviceFromTenant(tenant, serviceId, serviceName) {
  const services = tenant && Array.isArray(tenant.services) ? tenant.services : [];
  const id = String(serviceId == null ? '' : serviceId);
  const name = String(serviceName || '').trim().toLowerCase();
  const hit = services.find((svc) => {
    if (!svc) return false;
    if (id && String(svc.id) === id) return true;
    return name && String(svc.name || '').trim().toLowerCase() === name;
  });
  if (!hit) return null;
  return { serviceId: hit.id, serviceName: clip(hit.name, 80) };
}

export function validateEntryInput(tenant, raw) {
  const service = serviceFromTenant(tenant, raw && raw.serviceId, raw && raw.serviceName);
  if (!service) return { error: 'service_required' };
  const name = clip(raw && raw.name, 120).trim();
  const email = clip(raw && raw.email, 160).trim();
  const phone = clip(raw && raw.phone, 40).trim();
  if (!name) return { error: 'name_required' };
  if (!validEmail(email)) return { error: 'email_required' };
  const days = normalizeDays(raw && raw.days);
  const windows = normalizeWindows(raw && raw.windows);
  if (!days.length) return { error: 'days_required' };
  const choices = waitlistHourChoices(tenant, days);
  const offeredTimes = new Set(choices.times || []);
  const offeredRanges = new Set((choices.ranges || []).map((range) => range.start + '|' + range.end));
  const times = [];
  (Array.isArray(raw && raw.times) ? raw.times : []).forEach((label) => {
    const mins = parseTimeToMinutes(label);
    if (mins == null) return;
    const formatted = formatMinutes(mins);
    if (times.indexOf(formatted) === -1) times.push(formatted);
  });
  const ranges = [];
  (Array.isArray(raw && raw.ranges) ? raw.ranges : []).forEach((range) => {
    const start = parseTimeToMinutes(range && range.start);
    const end = parseTimeToMinutes(range && range.end);
    if (start == null || end == null || end <= start) return;
    const next = { start: formatMinutes(start), end: formatMinutes(end) };
    if (!ranges.some((row) => row.start === next.start && row.end === next.end)) ranges.push(next);
  });
  if (times.some((label) => !offeredTimes.has(label)) || ranges.some((range) => !offeredRanges.has(range.start + '|' + range.end))) {
    return { error: 'time_outside_hours' };
  }
  if (!windows.length && !times.length && !ranges.length) return { error: 'windows_required' };
  return { name, email, phone, days, windows, times, ranges, serviceId: service.serviceId, serviceName: service.serviceName };
}

function blankState() {
  return { entries: [], offers: [], notices: [] };
}

function copyState(state) {
  const src = state && typeof state === 'object' ? state : blankState();
  return {
    entries: (src.entries || []).map((row) => Object.assign({}, row)),
    offers: (src.offers || []).map((row) => Object.assign({}, row, {
      slot: Object.assign({}, row.slot || {}),
      claims: (row.claims || []).map((c) => Object.assign({}, c)),
    })),
    notices: (src.notices || []).map((row) => Object.assign({}, row)),
  };
}

function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

function makeId(prefix) {
  return prefix + randomHex(6);
}

export function addEntry(state, fields, nowIso, source) {
  const next = copyState(state);
  const at = nowIso || new Date().toISOString();
  const active = next.entries.filter((entry) => entryIsCurrent(entry, Date.parse(at) || Date.now()));
  if (active.length >= MAX_ENTRIES) return { state: next, error: 'list_full' };
  const email = emailKey(fields.email);
  const dup = active.find((entry) => emailKey(entry.email) === email && String(entry.serviceId) === String(fields.serviceId));
  if (dup) return { state: next, error: 'already_listed', entry: dup };
  const entry = {
    id: makeId('WL-'),
    serviceId: fields.serviceId,
    serviceName: fields.serviceName,
    days: fields.days.slice(),
    windows: fields.windows.slice(),
    times: (fields.times || []).slice(),
    ranges: (fields.ranges || []).map((range) => ({ start: range.start, end: range.end })),
    name: fields.name,
    email: fields.email,
    phone: fields.phone || '',
    createdAt: at,
    expiresAt: entryExpiresAt(at),
    status: 'active',
    leaveToken: randomHex(16),
    source: source === 'owner' ? 'owner' : 'public',
  };
  next.entries.unshift(entry);
  return { state: next, entry };
}

export function removeEntry(state, id, nowIso) {
  const next = copyState(state);
  const hit = next.entries.find((entry) => entry && entry.id === id);
  if (!hit) return { state: next, error: 'not_found' };
  hit.status = 'removed';
  hit.removedAt = nowIso || new Date().toISOString();
  return { state: next, entry: hit };
}

export function leaveByToken(state, token, nowIso) {
  const next = copyState(state);
  const want = String(token || '');
  const hit = next.entries.find((entry) => entry && entry.leaveToken === want);
  if (!hit) return { state: next, error: 'not_found' };
  if (hit.status === 'active') {
    hit.status = 'left';
    hit.leftAt = nowIso || new Date().toISOString();
  }
  return { state: next, entry: publicEntry(hit) };
}

export function currentEntries(state, nowMs) {
  return expireEntries(state && state.entries, nowMs).filter((entry) => entryIsCurrent(entry, nowMs));
}

function publicEntry(entry) {
  if (!entry) return null;
  return {
    id: entry.id,
    name: entry.name,
    email: entry.email,
    phone: entry.phone || '',
    serviceId: entry.serviceId,
    serviceName: entry.serviceName,
    days: (entry.days || []).slice(),
    windows: (entry.windows || []).slice(),
    times: (entry.times || []).slice(),
    ranges: (entry.ranges || []).map((range) => ({ start: range.start, end: range.end })),
    status: entry.status,
    createdAt: entry.createdAt,
    expiresAt: entry.expiresAt,
    source: entry.source || 'public',
  };
}

export function slotFromBooking(booking) {
  if (!booking) return null;
  const item = Array.isArray(booking.items) ? booking.items[0] : null;
  return {
    date: clip(booking.date, 10),
    time: clip(booking.time, 20),
    serviceId: (item && item.serviceId != null) ? item.serviceId : (booking.serviceId || ''),
    serviceName: clip(booking.serviceName || (item && item.name) || '', 80),
    durationMins: Math.round(Number(booking.durationMins) || 0),
  };
}

function friendlyDate(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!match) return String(dateStr || '');
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  try {
    return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(dt);
  } catch (_) {
    return dateStr;
  }
}

function calParts(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!match) return { mon: 'LIST', day: '•' };
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const mon = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][dt.getUTCMonth()];
  return { mon, day: String(dt.getUTCDate()) };
}

function windowLabel(id) {
  const win = WAITLIST_WINDOWS[id];
  return win ? win.label : '';
}

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function hrefAttr(url) {
  return String(url || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

export function publicPageUrl(slug, query) {
  const safe = String(slug || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  const q = query ? ('?' + query) : '';
  return 'https://schedi.app/' + safe + q;
}

/**
 * Same card as the booking confirmation: green header, logo, overlapping
 * calendar chip, detail rows, one button, Schedi footer.
 */
export function buildWaitlistEmail(opts) {
  const kind = opts && opts.kind === 'opened' ? 'opened' : 'confirm';
  const biz = clip((opts && opts.businessName) || 'your business', 120) || 'your business';
  const entry = (opts && opts.entry) || {};
  const slot = (opts && opts.slot) || {};
  const url = String((opts && opts.url) || '');
  const mark = (opts && opts.markUrl) || SCHEDI_EMAIL_MARK;
  const days = (entry.days || []).join(', ');
  const windows = (entry.windows || []).map(windowLabel).filter(Boolean)
    .concat(entry.times || [])
    .concat((entry.ranges || []).map((range) => (range.start || '') + ' – ' + (range.end || '')))
    .filter(Boolean)
    .join(', ');
  const opened = kind === 'opened';
  const headline = opened ? 'A time opened up' : "You're on the list";
  const sub = opened
    ? ('Claim it with ' + biz + '. The first person to finish booking gets it.')
    : ('We will email you if a matching time opens at ' + biz + '.');
  const subject = headline + ' — ' + biz;
  const cal = opened ? calParts(slot.date) : { mon: 'LIST', day: String((entry.days || []).length || 1) };
  const when = opened
    ? (slot.time ? ('<strong style="color:#34d399;font-weight:600">' + esc(slot.time) + '</strong>') : '')
    : esc(windows || 'Any open window');
  const friendly = opened ? friendlyDate(slot.date) : (days || 'The days you picked');
  const button = opened ? 'Claim this time' : 'Leave the list';
  const rows = opened
    ? [
      ['Service', esc(slot.serviceName || entry.serviceName || 'Appointment')],
      ['When', esc((friendlyDate(slot.date) + (slot.time ? (' at ' + slot.time) : '')).trim())],
      ['Your windows', esc(windows || 'Any')],
    ]
    : [
      ['Service', esc(entry.serviceName || 'Appointment')],
      ['Days', esc(days)],
      ['Times', esc(windows)],
      ['On the list until', esc(friendlyDate(String(entry.expiresAt || '').slice(0, 10)) || '30 days')],
    ];
  let rowsHtml = '';
  rows.forEach((row, i) => {
    const border = i === rows.length - 1 ? 'border-bottom:none;' : 'border-bottom:1px dashed #334155;';
    rowsHtml += '<tr><td style="padding:13px 0;' + border + 'font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#94a3b8;vertical-align:middle;">' + esc(row[0]) + '</td>'
      + '<td style="padding:13px 0;' + border + 'font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#f1f5f9;font-weight:600;text-align:right;vertical-align:middle;">' + row[1] + '</td></tr>';
  });
  const text = headline + '\n' + sub + '\n\n'
    + 'Service: ' + (opened ? (slot.serviceName || entry.serviceName || 'Appointment') : (entry.serviceName || 'Appointment')) + '\n'
    + (opened
      ? ('Date: ' + friendlyDate(slot.date) + '\nTime: ' + (slot.time || '') + '\n')
      : ('Days: ' + days + '\nTimes: ' + windows + '\n'))
    + (url ? ('\n' + button + ':\n' + url + '\n') : '')
    + (opened ? ("\nIf someone else claims it first, you stay on the list.\n") : '\nYou can leave the list any time before it expires.\n')
    + '\n— ' + biz;

  const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'
    + '<body style="margin:0;padding:0;background-color:#020617;">'
    + '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#020617;"><tr><td align="center" style="padding:24px 12px;">'
    + '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:560px;width:100%;background-color:#0b1325;border:1px solid #334155;border-radius:24px;overflow:hidden;">'
    + '<tr><td align="center" bgcolor="#059669" style="background-color:#059669;padding:36px 28px 40px;">'
    + '<img src="' + esc(mark) + '" width="72" height="72" alt="" style="display:block;width:72px;height:72px;border:0;border-radius:20px;margin:0 auto 16px;">'
    + '<div style="font-family:Arial,Helvetica,sans-serif;font-size:28px;font-weight:700;color:#ffffff;letter-spacing:-0.5px;line-height:1.2;">' + esc(headline) + '</div>'
    + '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#ecfdf5;margin-top:8px;line-height:1.4;">' + esc(sub) + '</div>'
    + '</td></tr>'
    + '<tr><td style="padding:0 24px;">'
    + '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-top:-22px;background-color:#111c33;border:1px solid #334155;border-radius:18px;"><tr>'
    + '<td width="62" valign="middle" style="padding:14px 0 14px 16px;">'
    + '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="62" style="width:62px;border-radius:12px;overflow:hidden;">'
    + '<tr><td align="center" bgcolor="#059669" style="background-color:#059669;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:11px;font-weight:700;letter-spacing:1.5px;padding:4px 0;">' + esc(cal.mon) + '</td></tr>'
    + '<tr><td align="center" bgcolor="#ffffff" style="background-color:#ffffff;color:#020617;font-family:Arial,Helvetica,sans-serif;font-size:24px;font-weight:700;padding:4px 0 6px;">' + esc(cal.day) + '</td></tr>'
    + '</table></td>'
    + '<td valign="middle" style="padding:14px 16px 14px 12px;font-family:Arial,Helvetica,sans-serif;">'
    + '<div style="color:#ffffff;font-size:16px;font-weight:600;line-height:1.3;">' + esc(friendly) + '</div>'
    + '<div style="color:#94a3b8;font-size:14px;margin-top:4px;line-height:1.3;">' + when + '</div>'
    + '</td></tr></table></td></tr>'
    + '<tr><td style="padding:8px 28px 6px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">' + rowsHtml + '</table></td></tr>'
    + (url
      ? ('<tr><td align="center" style="padding:18px 28px 8px;">'
        + '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr>'
        + '<td align="center" bgcolor="#059669" style="background-color:#059669;border-radius:14px;">'
        + '<a href="' + hrefAttr(url) + '" style="display:block;padding:14px 18px;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;">' + esc(button) + '</a>'
        + '</td></tr></table>'
        + '<p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#64748b;line-height:1.4;">'
        + (opened ? 'Deposits and payment rules still apply. Nothing is booked until you finish.' : 'This link takes you off the list. It does not book a time.')
        + '</p></td></tr>')
      : '')
    + '<tr><td style="padding:18px 28px 24px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr>'
    + '<td style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#64748b;vertical-align:middle;">' + (opened ? 'If this time is gone, you stay on the list.' : 'The list drops you after 30 days, or when you book.') + '</td>'
    + '<td align="right" style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#94a3b8;font-weight:600;vertical-align:middle;">'
    + '<img src="' + SCHEDI_EMAIL_MARK + '" width="16" height="16" alt="" style="display:inline-block;width:16px;height:16px;border:0;vertical-align:middle;margin-right:4px;">Schedi</td>'
    + '</tr></table></td></tr>'
    + '</table>'
    + '<div style="font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#475569;padding:16px 8px 0;">Powered by Schedi</div>'
    + '</td></tr></table></body></html>';

  return { subject, text, html };
}

function markFor(tenant) {
  return emailMark(tenant);
}

function replyToFor(tenant) {
  const notes = tenant && tenant.notifications && typeof tenant.notifications === 'object' ? tenant.notifications : {};
  const reply = String(notes.replyTo || (tenant && tenant.ownerEmail) || '').trim();
  return reply.indexOf('@') > 0 ? reply : '';
}

export function openSlot(state, slot, opts) {
  const next = copyState(state);
  const now = (opts && opts.now) || new Date();
  const at = now instanceof Date ? now.getTime() : Number(now);
  next.entries = expireEntries(next.entries, at);
  const cutoff = opts && opts.cutoffHours != null ? opts.cutoffHours : DEFAULT_CUTOFF_HOURS;
  const zone = (opts && opts.timeZone) || 'America/New_York';
  const matches = matchingEntries(next.entries, slot, now, cutoff, zone);
  if (!matches.length) {
    return { state: next, skipped: slotWithinCutoff(slot, now, cutoff, zone) ? 'cutoff' : 'none', emails: [] };
  }
  const claims = matches.map((entry) => ({ entryId: entry.id, token: randomHex(16) }));
  const offer = {
    id: makeId('OF-'),
    slot: {
      date: clip(slot.date, 10),
      time: clip(slot.time, 20),
      serviceId: slot.serviceId || '',
      serviceName: clip(slot.serviceName, 80),
      durationMins: Math.round(Number(slot.durationMins) || 0),
    },
    claims,
    claimedBy: '',
    claimedAt: '',
    createdAt: new Date(at).toISOString(),
  };
  next.offers.unshift(offer);
  next.offers = next.offers.slice(0, 100);
  const slug = (opts && opts.slug) || '';
  const biz = (opts && opts.businessName) || 'your business';
  const mark = (opts && opts.markUrl) || SCHEDI_EMAIL_MARK;
  const emails = claims.map((claim) => {
    const entry = matches.find((row) => row.id === claim.entryId);
    const url = publicPageUrl(slug, 'claim=' + encodeURIComponent(claim.token));
    const mail = buildWaitlistEmail({ kind: 'opened', businessName: biz, entry, slot: offer.slot, url, markUrl: mark });
    return { to: entry.email, subject: mail.subject, text: mail.text, html: mail.html, entryId: entry.id };
  });
  return { state: next, offer, emails };
}

export function claimToken(state, token, nowIso) {
  const next = copyState(state);
  const want = String(token || '');
  const offer = next.offers.find((row) => row && (row.claims || []).some((c) => c && c.token === want));
  if (!offer) return { state: next, error: 'not_found' };
  const claim = offer.claims.find((c) => c && c.token === want);
  const entry = next.entries.find((row) => row && row.id === claim.entryId) || null;
  if (offer.claimedBy && offer.claimedBy !== claim.entryId) {
    return {
      state: next,
      error: 'just_taken',
      message: JUST_TAKEN_MESSAGE,
      stillOnList: !!(entry && entry.status === 'active'),
      entry: entry ? publicEntry(entry) : null,
    };
  }
  if (!offer.claimedBy) {
    offer.claimedBy = claim.entryId;
    offer.claimedAt = nowIso || new Date().toISOString();
    const who = entry ? entry.name : 'A client';
    next.notices.unshift({
      id: makeId('NT-'),
      at: offer.claimedAt,
      entryId: claim.entryId,
      name: who,
      serviceName: offer.slot.serviceName || '',
      date: offer.slot.date || '',
      time: offer.slot.time || '',
      text: who + ' claimed ' + friendlyDate(offer.slot.date) + (offer.slot.time ? (' at ' + offer.slot.time) : '') + (offer.slot.serviceName ? (' · ' + offer.slot.serviceName) : '') + '.',
    });
    next.notices = next.notices.slice(0, 20);
  }
  return {
    state: next,
    ok: true,
    slot: Object.assign({}, offer.slot),
    entry: entry ? { name: entry.name, email: entry.email, phone: entry.phone || '' } : null,
  };
}

async function loadState(env, tenantId) {
  if (!env || !env.AUTH_KV || !tenantId) return blankState();
  const raw = await env.AUTH_KV.get(WAITLIST_PREFIX + tenantId);
  if (!raw) return blankState();
  try {
    const parsed = JSON.parse(raw);
    return {
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      offers: Array.isArray(parsed.offers) ? parsed.offers : [],
      notices: Array.isArray(parsed.notices) ? parsed.notices : [],
    };
  } catch (_) {
    return blankState();
  }
}

async function saveState(env, tenantId, state) {
  if (!env || !env.AUTH_KV || !tenantId) throw new Error('waitlist_store_unavailable');
  await env.AUTH_KV.put(WAITLIST_PREFIX + tenantId, JSON.stringify({
    entries: state.entries || [],
    offers: state.offers || [],
    notices: state.notices || [],
  }));
}

async function sendMail(env, sendResend, tenant, mail) {
  if (typeof sendResend !== 'function' || !mail || !mail.to) return { ok: false, error: 'email_unavailable' };
  const replyTo = replyToFor(tenant);
  return sendResend(env, {
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    replyTo: replyTo || undefined,
    fromName: String((tenant && tenant.name) || 'Schedi').slice(0, 80),
    fromAddress: 'bookings@schedi.app',
  });
}

export async function settleWaitlistBooked(env, tenant, bookings) {
  if (!tenant || !tenant.id) return { closed: 0 };
  const state = await loadState(env, tenant.id);
  let entries = state.entries;
  let closed = 0;
  const nowIso = new Date().toISOString();
  (bookings || []).forEach((booking) => {
    const result = bookEntries(entries, booking && booking.clientEmail, nowIso);
    if (result.closed.length) closed += result.closed.length;
    entries = result.entries;
  });
  if (closed) await saveState(env, tenant.id, Object.assign({}, state, { entries }));
  return { closed };
}

export async function offerWaitlistSlots(env, tenant, slots, sendResend) {
  if (!waitlistFeatureOn(tenant) || !tenant.id) return { offered: 0 };
  let state = await loadState(env, tenant.id);
  const now = new Date();
  const zone = tenant.timezone || tenant.timeZone || 'America/New_York';
  const cutoff = waitlistCutoffHours(tenant);
  const slug = String(tenant.slug || tenant.id || '').trim().toLowerCase();
  let offered = 0;
  for (const slot of slots || []) {
    if (!slot || !slot.date || !slot.time) continue;
    const opened = openSlot(state, slot, {
      now,
      cutoffHours: cutoff,
      timeZone: zone,
      slug,
      businessName: tenant.name || 'your business',
      markUrl: markFor(tenant),
    });
    state = opened.state;
    if (!opened.emails || !opened.emails.length) continue;
    offered += 1;
    await saveState(env, tenant.id, state);
    for (const mail of opened.emails) {
      try { await sendMail(env, sendResend, tenant, mail); } catch (err) {
        console.warn('waitlist mail', err && err.message ? err.message : err);
      }
    }
  }
  if (offered) await saveState(env, tenant.id, state);
  return { offered };
}

function tenantRef(body) {
  return clip((body && (body.slug || body.tenantId)) || '', 80).trim();
}

export async function handleWaitlistAction(env, body, deps) {
  const action = String((body && body.action) || '');
  const now = deps && typeof deps.now === 'function' ? deps.now() : new Date();
  const nowIso = now.toISOString();
  const nowMs = now.getTime();

  async function tenantFrom(ref) {
    if (!ref || !deps || typeof deps.findTenant !== 'function') return null;
    return deps.findTenant(ref);
  }

  if (action === 'waitlist_join' || action === 'waitlist_add') {
    const ref = tenantRef(body);
    const tenant = await tenantFrom(ref);
    if (!tenant) return { status: 404, body: { ok: false, error: 'not_found' } };
    if (action === 'waitlist_add') {
      const access = await deps.sessionCanAccess(body.session, tenant.id);
      if (!access || !access.ok) return { status: access && access.status ? access.status : 401, body: { ok: false, error: (access && access.error) || 'session_required' } };
    }
    if (!waitlistFeatureOn(tenant)) return { status: 403, body: { ok: false, error: 'waitlist_unavailable' } };
    const fields = validateEntryInput(tenant, body);
    if (fields.error) return { status: 400, body: { ok: false, error: fields.error } };
    const loaded = await loadState(env, tenant.id);
    const added = addEntry(loaded, fields, nowIso, action === 'waitlist_add' ? 'owner' : 'public');
    if (added.error === 'list_full') return { status: 409, body: { ok: false, error: 'list_full' } };
    if (added.error === 'already_listed') return { status: 200, body: { ok: true, already: true, entry: publicEntry(added.entry) } };
    await saveState(env, tenant.id, added.state);
    let emailSent = false;
    if (action === 'waitlist_join') {
      const slug = String(tenant.slug || tenant.id || '').trim().toLowerCase();
      const url = publicPageUrl(slug, 'leave=' + encodeURIComponent(added.entry.leaveToken));
      const mail = buildWaitlistEmail({
        kind: 'confirm',
        businessName: tenant.name || 'your business',
        entry: added.entry,
        url,
        markUrl: markFor(tenant),
      });
      try {
        const sent = await sendMail(env, deps.sendResend, tenant, Object.assign({ to: added.entry.email }, mail));
        emailSent = !!(sent && sent.ok === true);
      } catch (_) { emailSent = false; }
    }
    return { status: 200, body: { ok: true, entry: publicEntry(added.entry), emailSent } };
  }

  if (action === 'waitlist_leave' || action === 'waitlist_claim') {
    const tenant = await tenantFrom(tenantRef(body));
    if (!tenant) return { status: 404, body: { ok: false, error: 'not_found' } };
    const loaded = await loadState(env, tenant.id);
    if (action === 'waitlist_leave') {
      const left = leaveByToken(loaded, body.token, nowIso);
      if (left.error) return { status: 404, body: { ok: false, error: 'not_found' } };
      await saveState(env, tenant.id, left.state);
      return { status: 200, body: { ok: true, entry: left.entry } };
    }
    const claimed = claimToken(loaded, body.token, nowIso);
    if (claimed.error === 'not_found') return { status: 404, body: { ok: false, error: 'not_found' } };
    if (claimed.error === 'just_taken') {
      return { status: 409, body: { ok: false, error: 'just_taken', message: JUST_TAKEN_MESSAGE, stillOnList: claimed.stillOnList } };
    }
    await saveState(env, tenant.id, claimed.state);
    return { status: 200, body: { ok: true, slot: claimed.slot, entry: claimed.entry } };
  }

  if (action === 'waitlist_list' || action === 'waitlist_remove') {
    const tenant = await tenantFrom(tenantRef(body));
    if (!tenant) return { status: 404, body: { ok: false, error: 'not_found' } };
    const access = await deps.sessionCanAccess(body.session, tenant.id);
    if (!access || !access.ok) return { status: access && access.status ? access.status : 401, body: { ok: false, error: (access && access.error) || 'session_required' } };
    const loaded = await loadState(env, tenant.id);
    if (action === 'waitlist_remove') {
      const removed = removeEntry(loaded, clip(body.entryId, 40), nowIso);
      if (removed.error) return { status: 404, body: { ok: false, error: 'not_found' } };
      await saveState(env, tenant.id, removed.state);
      return { status: 200, body: { ok: true } };
    }
    const expired = expireEntries(loaded.entries, nowMs);
    const changed = expired.some((entry, i) => entry !== loaded.entries[i] && entry.status === 'expired');
    if (changed) await saveState(env, tenant.id, Object.assign({}, loaded, { entries: expired }));
    const current = expired.filter((entry) => entryIsCurrent(entry, nowMs)).map(publicEntry);
    return {
      status: 200,
      body: {
        ok: true,
        enabled: waitlistFeatureOn(tenant),
        cutoffHours: waitlistCutoffHours(tenant),
        plan: tenantPlanName(tenant),
        entries: current,
        notices: (loaded.notices || []).slice(0, 8),
        updatedAt: nowIso,
      },
    };
  }

  return { status: 404, body: { ok: false, error: 'not_found' } };
}
