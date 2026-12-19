/**
 * Owner-scheduled booking mode.
 * Clients ask for a visit and name preferred days and time windows.
 * The business confirms the exact start time later.
 * Client email, phone, and service address stay on the private booking.
 * They are not written to the world-readable slot document.
 */
import { formatFriendlyLocalDate } from './owner-notify.js';

export const BOOKING_MODE_CLIENT = 'client';
export const BOOKING_MODE_OWNER = 'owner';
export const STATUS_PENDING_SCHEDULE = 'pending_schedule';
export const TIME_WINDOWS = ['morning', 'afternoon', 'evening'];
export const WINDOW_LABELS = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };

const MARK = 'https://schedi.app/assets/homescreen-icon.png';
const PORTAL = 'https://schedi.app/login';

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

export function readBookingMode(tenant) {
  const owner = String(tenant && tenant.bookingMode || '').toLowerCase() === BOOKING_MODE_OWNER;
  return {
    mode: owner ? BOOKING_MODE_OWNER : BOOKING_MODE_CLIENT,
    requireServiceAddress: owner ? tenant.requireServiceAddress !== false : false,
  };
}

export function normalizeIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clip(value, 10));
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return '';
  return match[0];
}

export function normalizeClockTime(value) {
  const raw = clip(value, 15);
  const ampm = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(raw);
  if (ampm) {
    let hour = Number(ampm[1]);
    const minute = Number(ampm[2]);
    const suffix = ampm[3].toUpperCase();
    if (hour < 1 || hour > 12 || minute > 59) return '';
    if (suffix === 'AM' && hour === 12) hour = 0;
    if (suffix === 'PM' && hour !== 12) hour += 12;
    return formatClock(hour, minute);
  }
  const plain = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!plain) return '';
  const hour = Number(plain[1]);
  const minute = Number(plain[2]);
  if (hour > 23 || minute > 59) return '';
  return formatClock(hour, minute);
}

function formatClock(hour, minute) {
  const suffix = hour >= 12 ? 'PM' : 'AM';
  let shown = hour % 12;
  if (shown === 0) shown = 12;
  return shown + ':' + String(minute).padStart(2, '0') + ' ' + suffix;
}

export function clockToMinutes(label) {
  const time = normalizeClockTime(label);
  const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/.exec(time);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (match[3] === 'PM' && hour !== 12) hour += 12;
  if (match[3] === 'AM' && hour === 12) hour = 0;
  return hour * 60 + minute;
}

function todayIso(now) {
  const date = now instanceof Date ? now : new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

function addIsoDays(iso, days) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return '';
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  date.setDate(date.getDate() + days);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return date.getFullYear() + '-' + month + '-' + day;
}

export function sanitizePreferredDays(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',');
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const iso = normalizeIsoDate(raw);
    if (!iso || seen.has(iso)) continue;
    seen.add(iso);
    out.push(iso);
    if (out.length >= 7) break;
  }
  out.sort();
  return out;
}

function upcomingPreferredDays(value, now) {
  const today = addIsoDays(todayIso(now || new Date()), -1);
  const last = addIsoDays(todayIso(now || new Date()), 90);
  return sanitizePreferredDays(value).filter((iso) => iso >= today && iso <= last);
}

export function sanitizeTimeWindows(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',');
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const id = clip(raw, 20).toLowerCase();
    if (!TIME_WINDOWS.includes(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function windowLabels(windows) {
  return sanitizeTimeWindows(windows).map((id) => WINDOW_LABELS[id]).join(', ');
}

export function formatPreferredDays(days) {
  const list = Array.isArray(days) ? days : [];
  return list.map((day) => formatFriendlyLocalDate(normalizeIsoDate(day))).filter(Boolean).join(', ');
}

function emailOk(value) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clip(value, 160));
}

/**
 * Self-booking create still needs a real date and time.
 * Owner-scheduled requests use action "request" instead.
 */
export function selfBookingCreateError(booking) {
  if (!booking || !booking.clientName || !booking.clientEmail || !booking.date || !booking.time) return 'invalid_booking';
  if (String(booking.status || '').toLowerCase() === STATUS_PENDING_SCHEDULE) return 'use_request';
  return '';
}

export function prepareOwnerScheduleRequest(tenant, raw, now) {
  const mode = readBookingMode(tenant);
  if (mode.mode !== BOOKING_MODE_OWNER) return { error: 'booking_mode_off', status: 400 };
  const input = raw && typeof raw === 'object' ? raw : {};
  const clientName = clip(input.clientName, 120);
  const clientEmail = clip(input.clientEmail, 160);
  const clientPhone = clip(input.clientPhone, 40);
  const serviceAddress = clip(input.serviceAddress, 240);
  const notes = clip(input.notes, 500);
  const preferredDays = upcomingPreferredDays(input.preferredDays, now);
  const preferredWindows = sanitizeTimeWindows(input.preferredWindows);
  if (!clientName || !clientPhone || !clientEmail) return { error: 'invalid_booking', status: 400 };
  if (!emailOk(clientEmail)) return { error: 'email_required', status: 400 };
  if (!preferredDays.length) return { error: 'preferred_day_required', status: 400 };
  if (!preferredWindows.length) return { error: 'preferred_window_required', status: 400 };
  if (mode.requireServiceAddress && serviceAddress.length < 5) return { error: 'address_required', status: 400 };
  const booking = {
    clientName,
    clientEmail,
    clientPhone,
    serviceName: clip(input.serviceName, 160),
    notes,
    preferredDays,
    preferredWindows,
    status: STATUS_PENDING_SCHEDULE,
    date: '',
    time: '',
    paymentStatus: clip(input.paymentStatus, 60) || 'PAY AT APPOINTMENT',
    paymentMethod: clip(input.paymentMethod, 40),
    paymentOptionLabel: clip(input.paymentOptionLabel, 60),
    durationMins: input.durationMins,
    items: input.items,
    createdAt: new Date(now || Date.now()).toISOString(),
  };
  if (serviceAddress) booking.serviceAddress = serviceAddress;
  if (input.amount !== undefined && input.amount !== null && input.amount !== '') booking.amount = input.amount;
  return { booking };
}

export function confirmScheduledBooking(booking, input, now) {
  if (!booking || String(booking.status || '').toLowerCase() !== STATUS_PENDING_SCHEDULE) {
    return { error: 'not_pending', status: 409 };
  }
  const date = normalizeIsoDate(input && input.date);
  const time = normalizeClockTime(input && input.time);
  if (!date || !time) return { error: 'invalid_time', status: 400 };
  const next = Object.assign({}, booking, {
    date,
    time,
    status: 'accepted',
    acceptedAt: new Date(now || Date.now()).toISOString(),
  });
  const note = clip(input && input.note, 500);
  if (note) next.scheduleNote = note;
  return { booking: next };
}

export function declineScheduledBooking(booking, input, now) {
  if (!booking || String(booking.status || '').toLowerCase() !== STATUS_PENDING_SCHEDULE) {
    return { error: 'not_pending', status: 409 };
  }
  const next = Object.assign({}, booking, {
    status: 'denied',
    deniedAt: new Date(now || Date.now()).toISOString(),
  });
  const note = clip(input && input.note, 500);
  if (note) next.scheduleNote = note;
  return { booking: next };
}

export function visitsOverlap(left, right, bufferMins) {
  if (!left || !right || left.date !== right.date) return false;
  const start = clockToMinutes(left.time);
  const other = clockToMinutes(right.time);
  if (start === null || other === null) return false;
  const gap = Number.isFinite(Number(bufferMins)) && Number(bufferMins) >= 0 ? Number(bufferMins) : 15;
  const end = start + (Number(left.durationMins) > 0 ? Math.round(Number(left.durationMins)) : 60);
  const otherEnd = other + (Number(right.durationMins) > 0 ? Math.round(Number(right.durationMins)) : 60);
  return start < otherEnd + gap && other < end + gap;
}

function businessName(tenant) {
  return clip(tenant && tenant.name, 120) || 'the business';
}

function slug(tenant) {
  return clip(tenant && (tenant.slug || tenant.id), 80).toLowerCase();
}

function bookUrl(tenant) {
  const id = slug(tenant);
  return id ? ('https://schedi.app/' + id + '/') : 'https://schedi.app/';
}

function manageUrl(tenant, booking) {
  const id = slug(tenant);
  const token = clip(booking && booking.manageToken, 128);
  if (!id || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) return '';
  return 'https://schedi.app/' + id + '/manage/' + token;
}

function mapsUrl(address) {
  const query = clip(address, 240);
  if (!query) return '';
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
}

function shell(opts) {
  const accent = opts.accent || '#059669';
  const subColor = opts.subColor || '#ecfdf5';
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'
    + '<body style="margin:0;padding:0;background-color:#020617;">'
    + '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#020617;"><tr><td align="center" style="padding:24px 12px;">'
    + '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:560px;width:100%;background-color:#0b1325;border:1px solid #334155;border-radius:24px;overflow:hidden;">'
    + '<tr><td align="center" bgcolor="' + accent + '" style="background-color:' + accent + ';padding:36px 28px 40px;">'
    + '<img src="' + MARK + '" width="72" height="72" alt="" style="display:block;width:72px;height:72px;border:0;border-radius:20px;margin:0 auto 16px;">'
    + '<div style="font-family:Arial,Helvetica,sans-serif;font-size:28px;font-weight:700;color:#ffffff;letter-spacing:-0.5px;line-height:1.2;">' + esc(opts.headline || '') + '</div>'
    + (opts.sub ? ('<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:' + subColor + ';margin-top:8px;line-height:1.4;">' + esc(opts.sub) + '</div>') : '')
    + '</td></tr>'
    + (opts.bodyHtml || '')
    + '<tr><td style="padding:18px 28px 24px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr>'
    + '<td style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#64748b;vertical-align:middle;">' + (opts.footerLeft || '') + '</td>'
    + '<td align="right" style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#94a3b8;font-weight:600;vertical-align:middle;">'
    + '<img src="' + MARK + '" width="16" height="16" alt="" style="display:inline-block;width:16px;height:16px;border:0;vertical-align:middle;margin-right:4px;">Schedi</td>'
    + '</tr></table></td></tr></table>'
    + '<div style="font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#475569;padding:16px 8px 0;">Powered by Schedi</div>'
    + '</td></tr></table></body></html>';
}

function rowsHtml(pairs) {
  const rows = pairs.filter((row) => row && row[1]);
  let out = '';
  rows.forEach((row, index) => {
    const border = index === rows.length - 1 ? 'border-bottom:none;' : 'border-bottom:1px dashed #334155;';
    out += '<tr><td style="padding:13px 0;' + border + 'font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#94a3b8;vertical-align:middle;">' + esc(row[0]) + '</td>'
      + '<td style="padding:13px 0;' + border + 'font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#f1f5f9;font-weight:600;text-align:right;vertical-align:middle;">' + row[1] + '</td></tr>';
  });
  return '<tr><td style="padding:8px 28px 6px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">' + out + '</table></td></tr>';
}

function buttonHtml(url, label, hint) {
  if (!url) return '';
  const href = String(url).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return '<tr><td align="center" style="padding:18px 28px 8px;">'
    + '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr>'
    + '<td align="center" bgcolor="#059669" style="background-color:#059669;border-radius:14px;">'
    + '<a href="' + href + '" style="display:block;padding:14px 18px;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;">' + esc(label) + '</a>'
    + '</td></tr></table>'
    + (hint ? ('<p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#64748b;line-height:1.4;">' + esc(hint) + '</p>') : '')
    + '</td></tr>';
}

function dateCard(date, time) {
  const iso = normalizeIsoDate(date);
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const mon = match ? months[Number(match[2]) - 1] : '';
  const day = match ? String(Number(match[3])) : '';
  return '<tr><td style="padding:0 24px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-top:-22px;background-color:#111c33;border:1px solid #334155;border-radius:18px;"><tr>'
    + '<td width="62" valign="middle" style="padding:14px 0 14px 16px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="62">'
    + '<tr><td align="center" bgcolor="#059669" style="background-color:#059669;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:11px;font-weight:700;letter-spacing:1.5px;padding:4px 0;">' + esc(mon) + '</td></tr>'
    + '<tr><td align="center" bgcolor="#ffffff" style="background-color:#ffffff;color:#020617;font-family:Arial,Helvetica,sans-serif;font-size:24px;font-weight:700;padding:4px 0 6px;">' + esc(day) + '</td></tr>'
    + '</table></td>'
    + '<td valign="middle" style="padding:14px 16px;font-family:Arial,Helvetica,sans-serif;">'
    + '<div style="color:#94a3b8;font-size:11px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;margin-bottom:4px;">Appointment</div>'
    + '<div style="color:#ffffff;font-size:16px;font-weight:600;">' + esc(formatFriendlyLocalDate(iso)) + '</div>'
    + '<div style="color:#94a3b8;font-size:14px;margin-top:4px;"><strong style="color:#34d399;">' + esc(time || '') + '</strong></div>'
    + '</td></tr></table></td></tr>';
}

function preferenceLine(booking) {
  const days = formatPreferredDays(booking && booking.preferredDays);
  const windows = windowLabels(booking && booking.preferredWindows);
  return [days, windows].filter(Boolean).join(' · ');
}

export function requestReceivedEmail(tenant, booking) {
  const biz = businessName(tenant);
  const prefs = preferenceLine(booking);
  const subject = 'Request received — ' + biz;
  const text = [
    'Request received',
    biz + ' will review your location and preferred times and confirm the exact appointment time by email.',
    '',
    'Service: ' + (booking.serviceName || 'Appointment'),
    prefs ? ('Preferred: ' + prefs) : '',
    booking.serviceAddress ? ('Service address: ' + booking.serviceAddress) : '',
    booking.notes ? ('Notes: ' + booking.notes) : '',
    booking.id ? ('Reference: #' + booking.id) : '',
    '',
    '— ' + biz,
  ].filter((line, index, list) => line !== '' || list[index - 1] !== '').join('\n');
  const html = shell({
    headline: 'Request received',
    sub: biz + ' will confirm the exact time by email.',
    bodyHtml: rowsHtml([
      ['Service', esc(booking.serviceName || 'Appointment')],
      ['Preferred', esc(prefs)],
      ['Service address', esc(booking.serviceAddress || '')],
      ['Notes', esc(booking.notes || '')],
      ['Reference', esc(booking.id ? ('#' + booking.id) : '')],
    ]) + '<tr><td style="padding:8px 28px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.45;color:#94a3b8;">The business will review your location and preferred times, then email the exact appointment time. Nothing is locked on the calendar yet.</td></tr>',
    footerLeft: 'Questions? Reply to this email.',
  });
  return { subject: subject.slice(0, 200), text, html };
}

export function ownerNewRequestEmail(tenant, booking) {
  const biz = businessName(tenant);
  const client = clip(booking && booking.clientName, 120) || 'A client';
  const service = clip(booking && booking.serviceName, 160) || 'Appointment';
  const prefs = preferenceLine(booking);
  const map = mapsUrl(booking && booking.serviceAddress);
  const subject = 'New booking request: ' + client + ', ' + service;
  const text = [
    'New booking request',
    client + ' asked ' + biz + ' for a visit. Set the exact time in the Business Portal.',
    '',
    'Service: ' + service,
    prefs ? ('Preferred: ' + prefs) : '',
    booking.serviceAddress ? ('Service address: ' + booking.serviceAddress) : '',
    map ? ('Map: ' + map) : '',
    booking.clientPhone ? ('Phone: ' + booking.clientPhone) : '',
    booking.clientEmail ? ('Email: ' + booking.clientEmail) : '',
    booking.notes ? ('Notes: ' + booking.notes) : '',
    booking.id ? ('Reference: #' + booking.id) : '',
    '',
    'Review in Business Portal:',
    PORTAL,
  ].filter(Boolean).join('\n');
  const addressHtml = booking && booking.serviceAddress
    ? (map
      ? (esc(booking.serviceAddress) + '<br><a href="' + map.replace(/&/g, '&amp;') + '" style="color:#34d399;text-decoration:none;">Open map</a>')
      : esc(booking.serviceAddress))
    : '';
  const html = shell({
    accent: '#0ea5e9',
    subColor: '#e0f2fe',
    headline: 'New booking request',
    sub: 'Review the location and preferred times, then set the exact time.',
    bodyHtml: rowsHtml([
      ['Business', esc(biz)],
      ['Client', esc(client)],
      ['Phone', esc(booking && booking.clientPhone || '')],
      ['Email', esc(booking && booking.clientEmail || '')],
      ['Service', esc(service)],
      ['Preferred', esc(prefs)],
      ['Service address', addressHtml],
      ['Notes', esc(booking && booking.notes || '')],
      ['Reference', esc(booking && booking.id ? ('#' + booking.id) : '')],
    ]) + buttonHtml(PORTAL, 'Review in Business Portal', 'The visit is not on the calendar until you confirm a time.'),
    footerLeft: 'Schedi bookings',
  });
  return { subject: subject.slice(0, 200), text, html };
}

export function scheduledClientEmail(tenant, booking) {
  const biz = businessName(tenant);
  const when = formatFriendlyLocalDate(booking && booking.date) + ' at ' + (booking && booking.time || '');
  const manage = manageUrl(tenant, booking);
  const subject = "You're booked! — " + biz;
  const text = [
    "You're booked!",
    biz + ' confirmed your appointment.',
    '',
    'When: ' + when,
    'Service: ' + (booking.serviceName || 'Appointment'),
    booking.serviceAddress ? ('Service address: ' + booking.serviceAddress) : '',
    booking.scheduleNote ? ('Note: ' + booking.scheduleNote) : '',
    booking.id ? ('Reference: #' + booking.id) : '',
    manage ? ('Manage: ' + manage) : '',
    '',
    '— ' + biz,
  ].filter(Boolean).join('\n');
  const html = shell({
    headline: "You're booked!",
    sub: 'See you soon at ' + biz,
    bodyHtml: dateCard(booking && booking.date, booking && booking.time)
      + rowsHtml([
        ['Service', esc(booking.serviceName || 'Appointment')],
        ['Service address', esc(booking.serviceAddress || '')],
        ['Note from the business', esc(booking.scheduleNote || '')],
        ['Reference', esc(booking && booking.id ? ('#' + booking.id) : '')],
      ])
      + buttonHtml(manage, 'Manage appointment', 'Use this link to change or cancel.'),
    footerLeft: 'Questions? Reply to this email.',
  });
  return { subject: subject.slice(0, 200), text, html };
}

export function rescheduledClientEmail(tenant, booking, prev) {
  const biz = businessName(tenant);
  const when = formatFriendlyLocalDate(booking && booking.date) + ' at ' + (booking && booking.time || '');
  const manage = manageUrl(tenant, booking);
  const hasPrev = !!(prev && (prev.date || prev.time) && (prev.date !== (booking && booking.date) || prev.time !== (booking && booking.time)));
  const prevWhen = hasPrev
    ? ((prev.date ? formatFriendlyLocalDate(prev.date) : '') + ((prev.date && prev.time) ? ' at ' : '') + (prev.time || ''))
    : '';
  const subject = 'Booking rescheduled — ' + biz;
  const text = [
    'Booking rescheduled',
    'Your appointment with ' + biz + ' has a new date and time.',
    '',
    'New date: ' + formatFriendlyLocalDate(booking && booking.date),
    'New time: ' + (booking && booking.time || ''),
    hasPrev ? ('Was: ' + prevWhen) : '',
    'Service: ' + ((booking && booking.serviceName) || 'Appointment'),
    booking && booking.id ? ('Booking ref: #' + booking.id) : '',
    manage ? ('Manage / reschedule / cancel:\n' + manage) : '',
    '',
    '— ' + biz,
  ].filter(Boolean).join('\n');
  const html = shell({
    headline: 'Booking rescheduled',
    sub: 'Your appointment with ' + biz + ' has a new date and time.',
    bodyHtml: dateCard(booking && booking.date, booking && booking.time)
      + rowsHtml([
        ['When', esc(when)],
        hasPrev ? ['Was', esc(prevWhen)] : null,
        ['Service', esc((booking && booking.serviceName) || 'Appointment')],
        ['Reference', esc(booking && booking.id ? ('#' + booking.id) : '')],
      ])
      + buttonHtml(manage, 'Manage / reschedule / cancel', 'Cancel or reschedule without signing in.'),
    footerLeft: 'Questions? Reply to this email.',
  });
  return { subject: subject.slice(0, 200), text, html };
}

export function declinedRequestEmail(tenant, booking) {
  const biz = businessName(tenant);
  const prefs = preferenceLine(booking);
  const subject = 'Request not accepted — ' + biz;
  const text = [
    'Request not accepted',
    biz + ' could not take this request. You are welcome to send another one.',
    '',
    'Service: ' + (booking.serviceName || 'Appointment'),
    prefs ? ('Preferred: ' + prefs) : '',
    booking.scheduleNote ? ('Note: ' + booking.scheduleNote) : '',
    booking.id ? ('Reference: #' + booking.id) : '',
    '',
    'Request another time:',
    bookUrl(tenant),
    '',
    '— ' + biz,
  ].filter(Boolean).join('\n');
  const html = shell({
    accent: '#475569',
    subColor: '#e2e8f0',
    headline: 'Request not accepted',
    sub: biz + ' could not take this request.',
    bodyHtml: rowsHtml([
      ['Service', esc(booking.serviceName || 'Appointment')],
      ['Preferred', esc(prefs)],
      ['Note', esc(booking.scheduleNote || '')],
      ['Status', '<span style="display:inline-block;background-color:#1e293b;color:#cbd5e1;border-radius:999px;padding:4px 10px;font-size:12px;font-weight:600;">Not accepted</span>'],
      ['Reference', esc(booking && booking.id ? ('#' + booking.id) : '')],
    ]) + buttonHtml(bookUrl(tenant), 'Request another time', 'Pick different days or a different time of day.'),
    footerLeft: 'Questions? Reply to this email.',
  });
  return { subject: subject.slice(0, 200), text, html };
}
