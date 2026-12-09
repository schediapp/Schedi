/**
 * Voice booking for the Even Hub glasses.
 *
 * The plugin uploads a short WAV. Workers AI transcribes it and returns JSON
 * for the client, service, date, and time. This module matches a real service
 * and an open slot, then builds a confirmed booking the same way an owner
 * would add one. It never invents an email or phone.
 */
import { bookingAvailabilityError, resolveHoursForDate } from './slot-availability.js';
import { bookingNoticeError, parseClockMinutes } from './booking-notice.js';
import {
  acceptNewOwnerBookings,
  appointmentBufferMins,
  catalogDurationMins,
  normalizeBookingItems,
  sanitizeBooking,
} from './private-bookings.js';

export const WHISPER_MODEL = '@cf/openai/whisper';
// llama-3.1-8b-instruct was deprecated on 2026-05-30. Gemma 4 answered in prose
// with no JSON object, so extraction uses the tool-calling model.
export const VOICE_LLM_MODEL = '@cf/zai-org/glm-4.7-flash';

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function clip(value, max) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function norm(value) {
  return clip(value, 160).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function isoInZone(now, timeZone) {
  const tz = String(timeZone || 'America/New_York').trim() || 'America/New_York';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now instanceof Date ? now : new Date());
  } catch (_) {
    return new Date().toISOString().slice(0, 10);
  }
}

export function addDays(iso, days) {
  const parts = String(iso || '').split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !n)) return '';
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

function weekdayIndex(iso) {
  const parts = String(iso || '').split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3) return -1;
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
}

function weekdayShort(iso) {
  const idx = weekdayIndex(iso);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][idx] || '';
}

function monthDay(iso) {
  const parts = String(iso || '').split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3) return iso;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(dt);
}

export function formatAmPm(mins) {
  let h = Math.floor(mins / 60);
  const m = mins % 60;
  const ap = h >= 12 ? 'PM' : 'AM';
  h %= 12;
  if (h === 0) h = 12;
  return h + ':' + String(m).padStart(2, '0') + ' ' + ap;
}

export function clockFromLoose(value) {
  const direct = parseClockMinutes(value);
  if (direct != null) return direct;
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(a|p|am|pm)?\.?\s*$/i.exec(String(value || ''));
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = m[2] ? parseInt(m[2], 10) : 0;
  const ap = (m[3] || '').toLowerCase();
  if (!Number.isFinite(h) || !Number.isFinite(min) || min > 59) return null;
  if (ap.startsWith('p') && h < 12) h += 12;
  if (ap.startsWith('a') && h === 12) h = 0;
  if (!ap && h <= 7) h += 12;
  if (h > 23) return null;
  return h * 60 + min;
}

export function resolveWishDate(raw, todayIso) {
  const text = clip(raw, 40).toLowerCase();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text < todayIso ? todayIso : text;
  if (text === 'today') return todayIso;
  if (text === 'tomorrow') return addDays(todayIso, 1);
  const idx = WEEKDAYS.indexOf(text);
  if (idx < 0) return todayIso;
  const todayIdx = weekdayIndex(todayIso);
  const delta = (idx - todayIdx + 7) % 7;
  return addDays(todayIso, delta);
}

export function matchService(services, spoken) {
  const want = norm(spoken);
  if (!want) return null;
  const list = (services || []).filter((svc) => svc && svc.name);
  const exact = list.find((svc) => norm(svc.name) === want);
  if (exact) return exact;
  if (want.length >= 4) {
    const contains = list.find((svc) => {
      const name = norm(svc.name);
      return name.includes(want) || want.includes(name);
    });
    if (contains) return contains;
  }
  const words = want.split(' ').filter((word) => word.length > 2);
  let best = null;
  let score = 0;
  for (const svc of list) {
    const name = norm(svc.name);
    const hits = words.filter((word) => name.includes(word)).length;
    if (hits > score) {
      score = hits;
      best = svc;
    }
  }
  return score > 0 ? best : null;
}

function validEmail(value) {
  const email = clip(value, 160);
  return email.indexOf('@') > 0 ? email : '';
}

export function matchClient(name, clients, bookings) {
  const want = norm(name);
  if (want.length < 2) return null;
  const fromClients = (clients || []).find((row) => row && norm(row.name) === want) || null;
  const fromBookings = (bookings || []).filter((row) => row && norm(row.clientName) === want);
  const withContact = fromBookings.filter((row) => validEmail(row.clientEmail) || clip(row.clientPhone, 40));
  const latest = (withContact.length ? withContact : fromBookings).slice(-1)[0] || null;
  if (!fromClients && !latest) return null;
  const email = validEmail(fromClients && fromClients.email) || validEmail(latest && latest.clientEmail);
  const phone = clip((fromClients && fromClients.phone) || (latest && latest.clientPhone) || '', 40);
  const picked = clip((fromClients && fromClients.name) || (latest && latest.clientName) || name, 80);
  return { name: picked, email, phone };
}

function holdsSlot(booking) {
  if (!booking || booking.cancelled === true) return false;
  const status = String(booking.status || '').toLowerCase();
  return status !== 'cancelled' && status !== 'canceled' && status !== 'denied';
}

function overlaps(tenant, date, startMins, duration) {
  const gap = appointmentBufferMins(tenant);
  const end = startMins + duration;
  return (tenant.appointments || []).some((other) => {
    if (!holdsSlot(other) || other.date !== date) return false;
    const otherStart = clockFromLoose(other.time);
    if (otherStart == null) return false;
    const otherDur = Number(other.durationMins) > 0 ? Math.round(Number(other.durationMins)) : 60;
    const otherEnd = otherStart + otherDur;
    return startMins < otherEnd + gap && otherStart < end + gap;
  });
}

function slotsOn(tenant, date, duration) {
  const resolved = resolveHoursForDate(tenant, date);
  if (!resolved || resolved.closed) return [];
  const interval = [15, 30, 60].includes(Number(tenant.slotInterval)) ? Number(tenant.slotInterval) : 30;
  const out = [];
  for (const range of resolved.ranges || []) {
    let cursor = range.startMins;
    if (cursor % interval) cursor += interval - (cursor % interval);
    while (cursor + duration <= range.endMins) {
      out.push(cursor);
      cursor += interval;
    }
  }
  return out;
}

export function slotOk(tenant, date, timeLabel, duration, now) {
  const booking = { date, time: timeLabel, durationMins: duration };
  if (bookingAvailabilityError(tenant, booking)) return false;
  if (bookingNoticeError(tenant, booking, now)) return false;
  const start = clockFromLoose(timeLabel);
  if (start == null) return false;
  if (overlaps(tenant, date, start, duration)) return false;
  return true;
}

export function findNearestSlot(tenant, wish, now) {
  const tz = (tenant && (tenant.timezone || tenant.timeZone)) || 'America/New_York';
  const today = isoInZone(now, tz);
  let startDate = wish && wish.date && /^\d{4}-\d{2}-\d{2}$/.test(wish.date) ? wish.date : today;
  if (startDate < today) startDate = today;
  const duration = Number(wish && wish.durationMins) > 0 ? Math.round(Number(wish.durationMins)) : 60;
  const wanted = wish && wish.time ? clockFromLoose(wish.time) : null;
  if (wanted != null && slotOk(tenant, startDate, formatAmPm(wanted), duration, now)) {
    return { date: startDate, time: formatAmPm(wanted) };
  }
  let best = null;
  let bestScore = Infinity;
  const targetDay = startDate;
  for (let day = 0; day < 14; day++) {
    const date = addDays(startDate, day);
    if (!date || date < today) continue;
    for (const mins of slotsOn(tenant, date, duration)) {
      const label = formatAmPm(mins);
      if (!slotOk(tenant, date, label, duration, now)) continue;
      const score = wanted == null
        ? day * 100000 + mins
        : Math.abs((day * 24 * 60 + mins) - (targetDay === startDate ? wanted : wanted));
      const adjusted = wanted == null ? score : Math.abs(day * 24 * 60 + mins - wanted);
      if (adjusted < bestScore) {
        bestScore = adjusted;
        best = { date, time: label };
      }
    }
  }
  return best;
}

function whenLabel(date, time) {
  return [weekdayShort(date) + ', ' + monthDay(date), time].filter(Boolean).join(' · ');
}

export function draftFromExtraction(tenant, extracted, now) {
  const spoken = extracted || {};
  const service = matchService(tenant && tenant.services, spoken.service);
  if (!service) return { ok: false, reason: "I couldn't match that to a service." };
  const client = clip(spoken.client, 80);
  if (!client) return { ok: false, reason: "I didn't catch the client's name." };
  const tz = (tenant && (tenant.timezone || tenant.timeZone)) || 'America/New_York';
  const today = isoInZone(now, tz);
  const date = resolveWishDate(spoken.date || spoken.weekday || '', today);
  const mins = clockFromLoose(spoken.time);
  const slot = findNearestSlot(tenant, {
    date,
    time: mins == null ? '' : formatAmPm(mins),
    durationMins: catalogDurationMins(service),
  }, now);
  if (!slot) return { ok: false, reason: 'No open time in the next two weeks.' };
  return {
    ok: true,
    draft: {
      client,
      service: clip(service.name, 80),
      serviceId: String(service.id == null ? '' : service.id),
      date: slot.date,
      time: slot.time,
      day: weekdayShort(slot.date),
      when: whenLabel(slot.date, slot.time),
    },
  };
}

function firstJsonObject(text) {
  const start = String(text || '').indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); } catch (_) { return null; }
      }
    }
  }
  return null;
}

function modelWords(result) {
  if (!result) return '';
  if (typeof result === 'string') return result;
  const choice = Array.isArray(result.choices) ? result.choices[0] : null;
  if (!choice) return JSON.stringify(result);
  const text = typeof choice.text === 'string' ? choice.text : '';
  const content = messageText(choice.message);
  const reasoning = choice.message && (
    (typeof choice.message.reasoning === 'string' && choice.message.reasoning)
    || (typeof choice.message.reasoning_content === 'string' && choice.message.reasoning_content)
    || ''
  );
  const finish = choice.finish_reason ? 'finish:' + choice.finish_reason : '';
  return [finish, text, content, reasoning].filter(Boolean).join('\n');
}

function messageText(message) {
  if (!message) return '';
  const content = message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part.text === 'string') return part.text;
      if (part && typeof part.content === 'string') return part.content;
      return '';
    }).join('');
  }
  return typeof message.reasoning_content === 'string' ? message.reasoning_content : '';
}

export function parseModelJson(result) {
  let value = result && (result.response || result.result || result);
  if (value && typeof value === 'object' && typeof value.response === 'string') value = value.response;
  if (value && typeof value === 'object' && Array.isArray(value.choices) && value.choices[0]) {
    const choice = value.choices[0];
    const text = typeof choice.text === 'string' ? choice.text : '';
    const content = messageText(choice.message);
    const reasoning = choice.message && (
      (typeof choice.message.reasoning === 'string' && choice.message.reasoning)
      || (typeof choice.message.reasoning_content === 'string' && choice.message.reasoning_content)
      || ''
    );
    value = [text, content, reasoning].filter(Boolean).join('\n') || value;
  }
  if (typeof value === 'string') {
    const parsed = firstJsonObject(value);
    if (!parsed) return { client: '', service: '', date: '', time: '' };
    value = parsed;
  }
  if (!value || typeof value !== 'object') return { client: '', service: '', date: '', time: '' };
  return {
    client: clip(value.client || value.clientName, 80),
    service: clip(value.service || value.serviceName, 80),
    date: clip(value.date || value.day || value.weekday, 40),
    time: clip(value.time, 20),
  };
}

export async function transcribeWav(env, bytes) {
  if (!env || !env.AI || typeof env.AI.run !== 'function') {
    const err = new Error('ai_unconfigured');
    err.code = 'ai_unconfigured';
    throw err;
  }
  const result = await env.AI.run(WHISPER_MODEL, { audio: Array.from(bytes) });
  return clip(result && (result.text || result.transcription || (result.result && result.result.text)), 2000);
}

export async function extractFields(env, transcript, tenant, today) {
  if (!env || !env.AI || typeof env.AI.run !== 'function') {
    const err = new Error('ai_unconfigured');
    err.code = 'ai_unconfigured';
    throw err;
  }
  const services = (tenant.services || []).map((svc) => svc && svc.name).filter(Boolean).join(', ');
  const messages = [
    {
      role: 'system',
      content: 'Extract a booking from speech. Reply with JSON only: {"client":"","service":"","date":"","time":""}. date is YYYY-MM-DD or a weekday. time is h:mm AM/PM. Use a service from the list when one fits. Leave a field empty when unsure. Never invent an email or phone.',
    },
    {
      role: 'user',
      content: 'Today is ' + today + ' in ' + ((tenant && (tenant.timezone || tenant.timeZone)) || 'America/New_York')
        + '. Services: ' + services + '. Transcript: ' + clip(transcript, 2000),
    },
  ];
  // JSON mode first. A 200 that is prose, not fields, is not a usable extraction.
  const attempts = [
    { messages, response_format: { type: 'json_object' }, max_tokens: 1500 },
    { messages, max_tokens: 1500 },
  ];
  let last = 'extract_failed';
  for (const body of attempts) {
    try {
      const result = await env.AI.run(VOICE_LLM_MODEL, body);
      const parsed = parseModelJson(result);
      if (parsed.client || parsed.service || parsed.date || parsed.time) return parsed;
      last = clip(modelWords(result), 500) || 'empty_extraction';
    } catch (err) {
      last = clip(err && (err.message || err), 180) || last;
    }
  }
  const error = new Error(last);
  error.code = 'extract_failed';
  throw error;
}

export function buildConfirmedBooking(tenant, draft, contact) {
  const service = matchService(tenant && tenant.services, draft && (draft.serviceId || draft.service));
  const byId = (tenant.services || []).find((svc) => svc && String(svc.id) === String(draft && draft.serviceId));
  const picked = byId || service;
  if (!picked) return { error: 'invalid_service' };
  const email = validEmail(contact && contact.email);
  const phone = clip(contact && contact.phone, 40);
  const booking = sanitizeBooking({
    id: 'BK-' + randomHex(4).toUpperCase(),
    tenantId: tenant.id,
    manageToken: randomHex(18),
    clientName: clip((contact && contact.name) || (draft && draft.client), 80),
    clientEmail: email,
    clientPhone: phone,
    serviceName: picked.name,
    items: [{ serviceId: picked.id, name: picked.name, qty: 1 }],
    date: draft.date,
    time: draft.time,
    status: 'accepted',
    paymentMethod: 'later',
    paymentStatus: 'PAY AT APPOINTMENT',
    paymentOptionLabel: 'Pay at Appointment',
    notes: 'Booked by voice on glasses',
    createdAt: new Date().toISOString(),
    recurrence: { frequency: 'once', count: 1, index: 1, total: 1, dates: [draft.date], times: [draft.time] },
  }, tenant.id);
  if (!booking) return { error: 'invalid_booking' };
  const itemsErr = normalizeBookingItems(tenant, booking);
  if (itemsErr) return { error: itemsErr };
  if (!validEmail(booking.clientEmail)) delete booking.clientEmail;
  if (!clip(booking.clientPhone, 40)) delete booking.clientPhone;
  acceptNewOwnerBookings([booking], tenant.appointments || []);
  return { booking };
}
