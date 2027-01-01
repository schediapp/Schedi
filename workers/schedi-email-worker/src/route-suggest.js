/**
 * Phase 1 "Fit me in" suggestions.
 * Advisory only. Confirming a time still goes through schedule_request.
 * Mapbox failures return an empty list and never block the manual picker.
 * Geocoding is temporary: coordinates stay in memory for this one request.
 */
import { readSession } from './owner-auth.js';
import { tenantPlanName } from './entitlements.js';
import { bookingOverlapsBusy, busyBlocksForTenant } from './calendar-sync.js';
import {
  clockToMinutes,
  sanitizePreferredDays,
  sanitizeTimeWindows,
  visitsOverlap,
} from './owner-schedule.js';
import { resolveHoursForDate, slotAvailabilityProblem } from './slot-availability.js';
import {
  addUsage,
  overRouteQuota,
  readUsage,
} from './route-cache.js';
import { mapboxGeocode, mapboxMatrix, mapboxToken } from './route-maps.js';
import { normalizeAddress, roundCoord } from './route-settings.js';

export const WINDOW_RANGES = {
  morning: { startMins: 5 * 60, endMins: 12 * 60 },
  afternoon: { startMins: 12 * 60, endMins: 17 * 60 },
  evening: { startMins: 17 * 60, endMins: 22 * 60 },
};
const SUGGESTION_LIMIT = 5;
const STEP_MINS = 15;
/** Parallel Mapbox lookups inside one suggest call. Not a persistence cache. */
export const GEOCODE_CONCURRENCY = 4;
/** Isolate-memory reuse only. Temporary geocodes are never written to disk. */
export const ROUTE_LOOKUP_TTL_MS = 5 * 60 * 1000;

const geocodeMemory = new Map();

export function clearRouteLookupMemory() {
  geocodeMemory.clear();
}

function memoryNow(deps) {
  if (deps && deps.now instanceof Date) return deps.now.getTime();
  if (deps && Number.isFinite(Number(deps.nowMs))) return Number(deps.nowMs);
  return Date.now();
}

function readGeocodeMemory(key, now) {
  const row = geocodeMemory.get(key);
  if (!row) return null;
  if (row.expires <= now) {
    geocodeMemory.delete(key);
    return null;
  }
  return row.value;
}

function writeGeocodeMemory(key, value, now) {
  if (!key || !value) return;
  if (value.ok === true || value.error === 'no_match') {
    geocodeMemory.set(key, { value, expires: now + ROUTE_LOOKUP_TTL_MS });
  }
}

function dayNeedsRouteLookup(tenant, date) {
  const hours = resolveHoursForDate(tenant, date);
  return !!(hours && !hours.closed);
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function clip(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

export function haversineMiles(a, b) {
  if (!a || !b) return null;
  const lat1 = Number(a.lat);
  const lng1 = Number(a.lng);
  const lat2 = Number(b.lat);
  const lng2 = Number(b.lng);
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return null;
  const toRad = (deg) => deg * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * 3958.7613 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function minutesToClock(mins) {
  const n = Math.round(Number(mins));
  if (!Number.isFinite(n) || n < 0 || n >= 24 * 60) return '';
  const suffix = n >= 12 * 60 ? 'PM' : 'AM';
  let hour = Math.floor(n / 60) % 12;
  if (hour === 0) hour = 12;
  return hour + ':' + String(n % 60).padStart(2, '0') + ' ' + suffix;
}

export function minutesToTimeValue(mins) {
  const n = Math.round(Number(mins));
  if (!Number.isFinite(n) || n < 0 || n >= 24 * 60) return '';
  return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
}

function prettyDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!match) return iso;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return DAY_NAMES[date.getUTCDay()] + ' ' + MONTH_NAMES[Number(match[2]) - 1] + ' ' + Number(match[3]);
}

function streetLabel(address) {
  const text = clip(address, 80);
  if (!text) return '';
  const street = text.split(',')[0].trim();
  return street.slice(0, 40);
}

function align15(mins) {
  return Math.ceil(mins / STEP_MINS) * STEP_MINS;
}

function windowList(windows) {
  const ids = sanitizeTimeWindows(windows);
  const source = ids.length ? ids : ['morning', 'afternoon', 'evening'];
  return source.map((id) => WINDOW_RANGES[id]).filter(Boolean);
}

function startWindows(hourRanges, windows) {
  const out = [];
  for (const hours of hourRanges || []) {
    for (const win of windowList(windows)) {
      const startMins = Math.max(hours.startMins, win.startMins);
      const endMins = Math.min(hours.endMins, win.endMins);
      if (endMins > startMins) out.push({ startMins, endMins, windowStart: win.startMins, windowEnd: win.endMins });
    }
  }
  out.sort((a, b) => a.startMins - b.startMins);
  return out;
}

export function pointKey(point) {
  if (!point) return '';
  const lat = roundCoord(point.lat, 4);
  const lng = roundCoord(point.lng, 4);
  if (lat === null || lng === null) return '';
  return lng + ',' + lat;
}

export function samePoint(a, b) {
  return pointKey(a) !== '' && pointKey(a) === pointKey(b);
}

export function driveLookup(driveMinutes, origin, destination) {
  if (!origin || !destination || !origin.hasCoords || !destination.hasCoords) return null;
  if (samePoint(origin, destination)) return 0;
  if (typeof driveMinutes !== 'function') return null;
  const minutes = driveMinutes(origin, destination);
  if (minutes === null || minutes === undefined || !Number.isFinite(Number(minutes))) return null;
  return Math.max(0, Math.round(Number(minutes)));
}

function addedDrive(prior, candidate, next, driveMinutes) {
  const priorLeg = prior ? driveLookup(driveMinutes, prior, candidate) : null;
  const nextLeg = next ? driveLookup(driveMinutes, candidate, next) : null;
  const skipped = prior && next ? driveLookup(driveMinutes, prior, next) : null;
  if (prior && next) {
    if (priorLeg === null || nextLeg === null || skipped === null) return { minutes: null, unknown: true, fromPrior: priorLeg };
    return { minutes: Math.max(0, priorLeg + nextLeg - skipped), unknown: false, fromPrior: priorLeg };
  }
  if (prior) {
    if (priorLeg === null) return { minutes: null, unknown: true, fromPrior: null };
    return { minutes: priorLeg, unknown: false, fromPrior: priorLeg };
  }
  if (next) {
    if (nextLeg === null) return { minutes: null, unknown: true, fromPrior: null };
    return { minutes: nextLeg, unknown: false, fromPrior: null };
  }
  return { minutes: 0, unknown: false, fromPrior: null };
}

function summaryFor(row) {
  let text = '';
  if (row.driveUnknown) text = 'Drive time unknown for a stop without an address';
  else if (row.fromHome && row.priorMins != null) {
    text = 'First stop from home base, ' + row.priorMins + ' min';
    if (row.addedDriveMins != null && row.addedDriveMins !== row.priorMins) {
      text += ' · adds ' + row.addedDriveMins + ' min driving';
    }
  } else {
    const parts = [];
    if (row.priorMins != null) {
      parts.push(row.priorMins + ' min from prior stop' + (row.priorLabel ? ' (' + row.priorLabel + ')' : ''));
    } else parts.push('First stop');
    if (row.addedDriveMins != null) parts.push('adds ' + row.addedDriveMins + ' min driving');
    text = parts.filter(Boolean).join(' · ');
  }
  if (row.outsideServiceArea) text += (text ? ' · ' : '') + 'Outside your service area';
  return text;
}

/**
 * Feasible start times for one day.
 * Added drive = prior→candidate + candidate→next − prior→next, floored at 0.
 * A missing home leg uses the one known leg. Travel buffer is feasibility only.
 */
export function suggestForDay(input) {
  const date = String(input && input.date || '');
  const duration = Number(input && input.durationMins) > 0 ? Math.round(Number(input.durationMins)) : 60;
  const travel = Number(input && input.travelBufferMin);
  const travelBuffer = Number.isFinite(travel) && travel >= 0 ? travel : 10;
  const gap = Number(input && input.appointmentBufferMins);
  const buffer = Number.isFinite(gap) && gap >= 0 ? gap : 0;
  const hourRanges = (input && input.hourRanges) || [];
  const stops = (Array.isArray(input && input.stops) ? input.stops : []).map((stop) => ({
    id: stop && stop.id,
    startMins: Number(stop && stop.startMins),
    endMins: Number(stop && stop.endMins),
    lat: stop && stop.lat,
    lng: stop && stop.lng,
    label: streetLabel(stop && stop.label),
    hasCoords: !!(stop && stop.hasCoords),
    kind: 'booking',
  })).filter((stop) => Number.isFinite(stop.startMins) && Number.isFinite(stop.endMins));
  const home = input && input.home && input.home.hasCoords ? {
    lat: input.home.lat,
    lng: input.home.lng,
    hasCoords: true,
    kind: 'home',
    label: 'Home base',
  } : null;
  const candidatePoint = {
    lat: input && input.candidate && input.candidate.lat,
    lng: input && input.candidate && input.candidate.lng,
    hasCoords: !!(input && input.candidate && input.candidate.hasCoords),
    kind: 'candidate',
  };
  const driveMinutes = input && input.driveMinutes;
  const unavailable = input && input.unavailable;
  const nowMins = input && Number.isFinite(Number(input.nowMins)) ? Number(input.nowMins) : null;
  const rows = [];
  for (const band of startWindows(hourRanges, input && input.windows)) {
    for (let start = align15(band.startMins); start < band.endMins; start += STEP_MINS) {
      const end = start + duration;
      const hoursOk = hourRanges.some((range) => start >= range.startMins && end <= range.endMins);
      if (!hoursOk) continue;
      if (nowMins !== null && start <= nowMins) continue;
      if (stops.some((stop) => start < stop.endMins + buffer && stop.startMins < end + buffer)) continue;
      if (typeof unavailable === 'function' && unavailable(start, end)) continue;
      const priorStop = stops.filter((stop) => stop.startMins < start).sort((a, b) => b.startMins - a.startMins)[0] || null;
      const nextStop = stops.filter((stop) => stop.startMins >= end).sort((a, b) => a.startMins - b.startMins)[0] || null;
      const prior = priorStop || (home ? home : null);
      const next = nextStop || (home && input.returnHome ? home : null);
      const drive = addedDrive(prior, candidatePoint, next, driveMinutes);
      let feasible = !drive.unknown;
      if (feasible && priorStop) {
        const leg = driveLookup(driveMinutes, priorStop, candidatePoint);
        if (leg === null || priorStop.endMins + leg + travelBuffer > start) feasible = false;
      }
      if (feasible && nextStop) {
        const leg = driveLookup(driveMinutes, candidatePoint, nextStop);
        if (leg === null || end + leg + travelBuffer > nextStop.startMins) feasible = false;
      }
      const miles = home ? haversineMiles(home, candidatePoint) : null;
      const cap = Number(input && input.maxRadiusMiles);
      const outsideServiceArea = !!(home && Number.isFinite(cap) && cap > 0 && miles !== null && miles > cap);
      const middle = (band.windowStart + band.windowEnd) / 2;
      const row = {
        date,
        time: minutesToClock(start),
        timeValue: minutesToTimeValue(start),
        startMins: start,
        addedDriveMins: drive.unknown ? null : drive.minutes,
        priorMins: drive.fromPrior,
        priorLabel: priorStop ? priorStop.label : '',
        fromHome: !priorStop && !!home,
        outsideServiceArea,
        milesFromHome: miles === null ? null : Math.round(miles * 10) / 10,
        driveUnknown: drive.unknown || !feasible && drive.unknown,
        feasible,
        windowDistance: Math.abs(start - middle),
      };
      if (!feasible && !drive.unknown) continue;
      if (!feasible) row.driveUnknown = true;
      row.summary = summaryFor(row);
      rows.push(row);
    }
  }
  return rows;
}

export function rankRouteSuggestions(rows) {
  const list = Array.isArray(rows) ? rows.slice() : [];
  const known = list.filter((row) => row && row.feasible && !row.driveUnknown && row.addedDriveMins !== null);
  const pool = known.length ? known : list.filter((row) => row && row.driveUnknown);
  pool.sort((a, b) => {
    const driveA = a.addedDriveMins === null ? 1e9 : a.addedDriveMins;
    const driveB = b.addedDriveMins === null ? 1e9 : b.addedDriveMins;
    if (driveA !== driveB) return driveA - driveB;
    if (a.windowDistance !== b.windowDistance) return a.windowDistance - b.windowDistance;
    if (a.date !== b.date) return String(a.date).localeCompare(String(b.date));
    return a.startMins - b.startMins;
  });
  const knownAdded = known.map((row) => row.addedDriveMins);
  const worstAddedMins = knownAdded.length ? Math.max.apply(null, knownAdded) : null;
  return {
    suggestions: pool.slice(0, SUGGESTION_LIMIT).map((row) => ({
      date: row.date,
      time: row.time,
      timeValue: row.timeValue,
      addedDriveMins: row.addedDriveMins,
      priorMins: row.priorMins,
      priorLabel: row.priorLabel,
      fromHome: row.fromHome === true,
      outsideServiceArea: row.outsideServiceArea === true,
      milesFromHome: row.milesFromHome,
      driveUnknown: row.driveUnknown === true,
      summary: row.summary || summaryFor(row),
      label: prettyDate(row.date) + ', ' + row.time,
    })),
    worstAddedMins,
  };
}

export function zonedParts(timeZone, now) {
  const zone = String(timeZone || 'America/New_York');
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const map = {};
  fmt.formatToParts(now instanceof Date ? now : new Date()).forEach((part) => {
    map[part.type] = part.value;
  });
  const hour = Number(map.hour);
  const minute = Number(map.minute);
  return {
    today: map.year + '-' + map.month + '-' + map.day,
    nowMins: Number.isFinite(hour) && Number.isFinite(minute) ? hour * 60 + minute : null,
  };
}

export function isRouteStop(booking, date, ignoreId) {
  if (!booking || String(booking.id || '') === String(ignoreId || '')) return false;
  if (String(booking.date || '') !== date) return false;
  if (booking.cancelled === true) return false;
  const status = String(booking.status || '').toLowerCase();
  if (status === 'cancelled' || status === 'canceled' || status === 'denied' || status === 'pending_schedule') return false;
  return clockToMinutes(booking.time) !== null;
}

export function bookingStops(appointments, date, ignoreId, coordsByAddress) {
  const stops = [];
  for (const booking of appointments || []) {
    if (!isRouteStop(booking, date, ignoreId)) continue;
    const start = clockToMinutes(booking.time);
    const duration = Number(booking.durationMins) > 0 ? Math.round(Number(booking.durationMins)) : 60;
    const geo = coordsByAddress && coordsByAddress.get(normalizeAddress(booking.serviceAddress));
    const lat = geo && geo.ok ? roundCoord(geo.lat, 5) : null;
    const lng = geo && geo.ok ? roundCoord(geo.lng, 5) : null;
    stops.push({
      id: booking.id,
      startMins: start,
      endMins: start + duration,
      lat,
      lng,
      label: booking.serviceAddress || '',
      hasCoords: lat !== null && lng !== null,
    });
  }
  return stops;
}

export async function sessionCanAccess(env, token, tenantId) {
  const session = await readSession(env, token);
  if (!session) return { ok: false, status: 401, error: 'session_required' };
  if (session.role === 'agency') return { ok: true, session };
  if (session.role === 'owner' && session.tenantId === tenantId) return { ok: true, session };
  return { ok: false, status: 403, error: 'forbidden' };
}

function quiet(reason) {
  return { ok: true, suggestions: [], worstAddedMins: null, reason };
}

function geoFailure(result) {
  if (result && result.ok) return '';
  const error = result && result.error;
  if (error === 'quota') return 'quota';
  if (error === 'no_token' || error === 'timeout' || error === 'maps_error') return 'maps_unavailable';
  return 'geocode_failed';
}

/**
 * Geocode each distinct normalized address once, in memory, for this request.
 * Nothing is written to Firestore. Independent lookups run together, capped
 * so a long day does not open dozens of Mapbox connections at once.
 */
export async function geocodeAddresses(env, addresses, usage, day, tenantId, deps) {
  const jobs = [];
  const seen = new Set();
  for (const address of addresses) {
    const raw = clip(address, 240);
    const normalized = normalizeAddress(raw);
    if (!normalized || normalized.length < 5 || seen.has(normalized)) continue;
    seen.add(normalized);
    jobs.push({ raw, normalized });
  }
  const results = new Map();
  if (!jobs.length) return { results, billed: 0 };
  if (!mapboxToken(env)) {
    for (const job of jobs) results.set(job.normalized, { ok: false, error: 'no_token' });
    return { results, billed: 0 };
  }
  const geocode = deps && deps.geocode ? deps.geocode : mapboxGeocode;
  const now = memoryNow(deps);
  let cursor = 0;
  let billed = 0;
  async function worker() {
    while (cursor < jobs.length) {
      const job = jobs[cursor];
      cursor += 1;
      const cached = readGeocodeMemory(job.normalized, now);
      if (cached) {
        results.set(job.normalized, cached);
        continue;
      }
      if (overRouteQuota(usage, { geocodes: billed + 1 })) {
        results.set(job.normalized, { ok: false, error: 'quota' });
        continue;
      }
      billed += 1;
      let result;
      try {
        result = await geocode(env, job.raw);
      } catch (_) {
        result = { ok: false, error: 'maps_error' };
      }
      if (!result || result.ok !== true) billed -= 1;
      const stored = result || { ok: false, error: 'maps_error' };
      writeGeocodeMemory(job.normalized, stored, now);
      results.set(job.normalized, stored);
    }
  }
  const workers = Math.min(GEOCODE_CONCURRENCY, jobs.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  if (billed > 0) {
    try {
      const next = await addUsage(env, tenantId, day, { geocodes: billed });
      usage.geocodes = next.geocodes;
      usage.elements = next.elements;
    } catch (_) {
      usage.geocodes += billed;
    }
  }
  return { results, billed };
}

export async function driveTable(env, tenantId, day, points, usage, deps) {
  const list = Array.isArray(points) ? points : [];
  if (list.length < 2) {
    return () => (list.length ? 0 : null);
  }
  if (!mapboxToken(env)) return null;
  const elements = list.length * list.length;
  if (overRouteQuota(usage, { elements })) return null;
  const matrix = deps && deps.matrix ? deps.matrix : mapboxMatrix;
  const result = await matrix(env, list);
  if (!result || !result.ok) return null;
  try {
    const next = await addUsage(env, tenantId, day, { elements: result.elements || elements });
    usage.geocodes = next.geocodes;
    usage.elements = next.elements;
  } catch (_) {
    usage.elements += result.elements || elements;
  }
  const table = new Map();
  for (let i = 0; i < list.length; i += 1) {
    for (let j = 0; j < list.length; j += 1) {
      const minutes = result.minutes && result.minutes[i] ? result.minutes[i][j] : null;
      if (minutes === null || minutes === undefined) continue;
      table.set(pointKey(list[i]) + '>' + pointKey(list[j]), minutes);
    }
  }
  return (origin, destination) => {
    const key = pointKey(origin) + '>' + pointKey(destination);
    return table.has(key) ? table.get(key) : null;
  };
}

export async function buildRouteSuggestions(env, tenant, target, deps) {
  const settings = tenant && tenant.routeSettings && typeof tenant.routeSettings === 'object' ? tenant.routeSettings : {};
  if (tenantPlanName(tenant) !== 'pro' || settings.enabled !== true) {
    return quiet(tenantPlanName(tenant) !== 'pro' ? 'plan' : 'disabled');
  }
  const address = clip(target && target.serviceAddress, 240);
  if (normalizeAddress(address).length < 5) return quiet('no_address');
  const zone = (tenant && (tenant.timezone || tenant.timeZone)) || 'America/New_York';
  const clock = zonedParts(zone, deps && deps.now ? deps.now : new Date());
  const days = sanitizePreferredDays(target.preferredDays).filter((day) => day >= clock.today).slice(0, 7);
  if (!days.length) return quiet('no_days');
  const openDays = days.filter((date) => dayNeedsRouteLookup(tenant, date));
  if (!openDays.length) return quiet('no_days');
  const appointments = Array.isArray(tenant.appointments) ? tenant.appointments : [];
  const homeAddress = clip(settings.homeAddress, 240);
  let usage = { geocodes: 0, elements: 0 };
  try { usage = await readUsage(env, tenant.id, clock.today); } catch (_) {}
  const candidateGeocoded = await geocodeAddresses(env, [address], usage, clock.today, tenant.id, deps);
  const candidateGeo = candidateGeocoded.results.get(normalizeAddress(address));
  const candidateFail = geoFailure(candidateGeo);
  if (candidateFail) return quiet(candidateFail);
  const addresses = [];
  if (normalizeAddress(homeAddress).length >= 5) addresses.push(homeAddress);
  for (const date of openDays) {
    for (const booking of appointments) {
      if (!isRouteStop(booking, date, target.bookingId)) continue;
      addresses.push(booking.serviceAddress || '');
    }
  }
  const geocoded = await geocodeAddresses(env, addresses, usage, clock.today, tenant.id, deps);
  const coordsByAddress = geocoded.results;
  coordsByAddress.set(normalizeAddress(address), candidateGeo);
  let home = null;
  if (normalizeAddress(homeAddress).length >= 5) {
    const homeGeo = coordsByAddress.get(normalizeAddress(homeAddress));
    const homeFail = geoFailure(homeGeo);
    if (homeFail === 'quota' || homeFail === 'maps_unavailable') return quiet(homeFail);
    if (homeGeo && homeGeo.ok) home = { lat: homeGeo.lat, lng: homeGeo.lng, hasCoords: true };
  }
  const busyFn = deps && deps.busyBlocksForTenant ? deps.busyBlocksForTenant : busyBlocksForTenant;
  let busy = [];
  try { busy = await busyFn(env, tenant.id, { timeoutMs: 1500 }); } catch (_) { busy = []; }
  const rows = [];
  let mapsFailed = false;
  let quotaHit = false;
  let unmatchedStops = 0;
  for (const date of openDays) {
    const hours = resolveHoursForDate(tenant, date);
    if (!hours || hours.closed) continue;
    const stops = bookingStops(appointments, date, target.bookingId, coordsByAddress);
    unmatchedStops += stops.filter((stop) => {
      const booking = appointments.find((row) => row && String(row.id) === String(stop.id));
      const raw = booking && booking.serviceAddress;
      return normalizeAddress(raw).length >= 5 && !stop.hasCoords;
    }).length;
    const points = [];
    const pushPoint = (point) => {
      if (!point || !point.hasCoords) return;
      if (points.some((item) => samePoint(item, point))) return;
      points.push({ lat: point.lat, lng: point.lng });
    };
    stops.forEach(pushPoint);
    if (home) pushPoint(home);
    pushPoint({ lat: candidateGeo.lat, lng: candidateGeo.lng, hasCoords: true });
    if (points.length >= 2 && overRouteQuota(usage, { elements: points.length * points.length })) {
      mapsFailed = true;
      quotaHit = true;
      break;
    }
    const drive = await driveTable(env, tenant.id, clock.today, points, usage, deps);
    if (!drive) {
      mapsFailed = true;
      if (overRouteQuota(usage, { elements: 1 })) quotaHit = true;
      break;
    }
    const dayRows = suggestForDay({
      date,
      durationMins: target.durationMins,
      windows: target.preferredWindows,
      hourRanges: hours.ranges || [],
      stops,
      home,
      returnHome: settings.returnHome === true,
      travelBufferMin: settings.travelBufferMin,
      appointmentBufferMins: Number(tenant.appointmentBufferMins) >= 0 ? Number(tenant.appointmentBufferMins) : 15,
      candidate: { lat: candidateGeo.lat, lng: candidateGeo.lng, hasCoords: true },
      driveMinutes: drive,
      maxRadiusMiles: settings.maxRadiusMiles,
      nowMins: date === clock.today ? clock.nowMins : null,
      unavailable: (start, end) => {
        const time = minutesToClock(start);
        const probe = { date, time, durationMins: target.durationMins };
        if (slotAvailabilityProblem(tenant, probe)) return true;
        if (visitsOverlap && stops.some((stop) => visitsOverlap(
          { date, time, durationMins: target.durationMins },
          { date, time: minutesToClock(stop.startMins), durationMins: stop.endMins - stop.startMins },
          Number(tenant.appointmentBufferMins) >= 0 ? Number(tenant.appointmentBufferMins) : 15,
        ))) return true;
        return bookingOverlapsBusy(busy, probe, { timeZone: zone, bufferMins: 0 });
      },
    });
    rows.push.apply(rows, dayRows);
  }
  if (mapsFailed && !rows.length) return quiet(quotaHit ? 'quota' : 'maps_unavailable');
  const ranked = rankRouteSuggestions(rows);
  return {
    ok: true,
    suggestions: ranked.suggestions,
    worstAddedMins: ranked.worstAddedMins,
    reason: ranked.suggestions.length ? (quotaHit ? 'quota' : '') : (quotaHit ? 'quota' : (mapsFailed ? 'maps_unavailable' : 'none')),
    unmatchedStops,
    rosterRevision: null,
  };
}

export function respond(json, body, status, origin, isAllowedOrigin) {
  const res = json(body, status, origin);
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'no-store');
  if (!origin || origin === 'null') headers.set('Access-Control-Allow-Origin', '*');
  else if (typeof isAllowedOrigin === 'function' && isAllowedOrigin(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
  } else headers.set('Access-Control-Allow-Origin', 'https://schedi.app');
  return new Response(res.body, { status: res.status, headers });
}

export async function handleRouteSuggest(request, env, origin, deps) {
  const { json, isAllowedOrigin } = deps;
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Origin': !origin || (typeof isAllowedOrigin === 'function' && isAllowedOrigin(origin)) ? (origin || '*') : 'https://schedi.app',
      },
    });
  }
  if (request.method !== 'POST') return respond(json, { ok: false, error: 'not_found' }, 404, origin, isAllowedOrigin);
  let body = {};
  try { body = await request.json(); } catch (_) { body = {}; }
  const tenantId = clip(body.tenantId, 80);
  const access = await sessionCanAccess(env, body.session, tenantId);
  if (!access.ok) return respond(json, { ok: false, error: access.error }, access.status, origin, isAllowedOrigin);
  if (!tenantId) return respond(json, { ok: false, error: 'invalid_tenant' }, 400, origin, isAllowedOrigin);
  let tenant = null;
  try {
    // Same anonymous ID token as owner-scheduled booking reads. Firestore rejects `Bearer ` with an empty token.
    const idToken = await deps.firebaseAnonymousToken(env);
    if (!String(idToken || '').trim()) throw new Error('missing_id_token');
    tenant = await deps.getTenantById(env, idToken, tenantId);
  } catch (_) {
    tenant = null;
  }
  if (!tenant) return respond(json, { ok: false, error: 'tenant_not_found' }, 404, origin, isAllowedOrigin);
  const bookingId = clip(body.bookingId, 40);
  let target = {
    bookingId,
    booking: null,
    serviceAddress: clip(body.serviceAddress, 240),
    durationMins: Number(body.durationMins) > 0 ? Math.min(480, Math.round(Number(body.durationMins))) : 60,
    preferredDays: sanitizePreferredDays(body.preferredDays),
    preferredWindows: sanitizeTimeWindows(body.preferredWindows),
  };
  if (bookingId) {
    const booking = (tenant.appointments || []).find((row) => row && String(row.id) === bookingId);
    if (!booking) return respond(json, { ok: false, error: 'booking_not_found' }, 404, origin, isAllowedOrigin);
    target = {
      bookingId,
      booking,
      serviceAddress: booking.serviceAddress || '',
      durationMins: Number(booking.durationMins) > 0 ? Math.round(Number(booking.durationMins)) : 60,
      preferredDays: sanitizePreferredDays(booking.preferredDays),
      preferredWindows: sanitizeTimeWindows(booking.preferredWindows),
    };
  }
  try {
    const result = await buildRouteSuggestions(env, tenant, target, deps);
    return respond(json, result, 200, origin, isAllowedOrigin);
  } catch (_) {
    return respond(json, quiet('maps_unavailable'), 200, origin, isAllowedOrigin);
  }
}
