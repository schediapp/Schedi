/**
 * Phase 2 owner-approved route reshuffles.
 * The solver only proposes moves. Nothing is written until the owner applies
 * a before/after preview. Geocoding stays temporary and in memory.
 */
import { tenantPlanName } from './entitlements.js';
import { bookingOverlapsBusy, busyBlocksForTenant } from './calendar-sync.js';
import {
  clockToMinutes,
  confirmScheduledBooking,
  normalizeClockTime,
  normalizeIsoDate,
  rescheduledClientEmail,
  scheduledClientEmail,
  sanitizePreferredDays,
  sanitizeTimeWindows,
} from './owner-schedule.js';
import { resolveHoursForDate, slotAvailabilityProblem, timeWithinResolvedRanges } from './slot-availability.js';
import { overRouteQuota, readUsage } from './route-cache.js';
import { mapboxToken } from './route-maps.js';
import { normalizeAddress, roundCoord } from './route-settings.js';
import {
  appointmentBufferMins,
  persistTenantAppointments,
  slotTaken,
} from './private-bookings.js';
import {
  bookingStops,
  driveLookup,
  driveTable,
  geocodeAddresses,
  isRouteStop,
  minutesToClock,
  minutesToTimeValue,
  respond,
  samePoint,
  sessionCanAccess,
  WINDOW_RANGES,
  zonedParts,
} from './route-suggest.js';

const STEP_MINS = 15;
const COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;
const WINDOW_LABELS = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };
const WINDOW_HOURS = {
  morning: '5 AM-12 PM',
  afternoon: '12-5 PM',
  evening: '5-10 PM',
};

function clip(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function durationOf(booking) {
  return Number(booking && booking.durationMins) > 0 ? Math.round(Number(booking.durationMins)) : 60;
}

function clientKey(booking) {
  const email = clip(booking && booking.clientEmail, 160).toLowerCase();
  if (email) return 'e:' + email;
  const phone = clip(booking && booking.clientPhone, 40).replace(/\D/g, '');
  if (phone) return 'p:' + phone;
  const name = clip(booking && booking.clientName, 120).toLowerCase();
  return name ? 'n:' + name : '';
}

function lockHoursOf(settings) {
  const lock = Number(settings && settings.reshuffleLockHours);
  return lock === 12 || lock === 24 || lock === 48 ? lock : 24;
}

function daysBetween(fromIso, toIso) {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(fromIso || ''));
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(toIso || ''));
  if (!a || !b) return null;
  const left = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const right = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.round((right - left) / 86400000);
}

export function startsWithinLock(booking, clock, lockHours) {
  if (!booking || !clock || !clock.today) return true;
  const start = clockToMinutes(booking.time);
  if (start === null) return true;
  const days = daysBetween(clock.today, booking.date);
  if (days === null) return true;
  const nowMins = Number.isFinite(Number(clock.nowMins)) ? Number(clock.nowMins) : 0;
  const until = days * 24 * 60 + start - nowMins;
  return until < lockHours * 60;
}

export function clientReshuffledRecently(appointments, booking, nowMs) {
  const key = clientKey(booking);
  if (!key) return false;
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  for (const row of appointments || []) {
    if (!row || clientKey(row) !== key) continue;
    const at = Date.parse(row.reshuffledAt || '');
    if (Number.isFinite(at) && now - at < COOLDOWN_MS) return true;
  }
  return false;
}

export function bookingHasPaidDeposit(booking) {
  return !!(booking && booking.depositPaid === true);
}

function windowIds(booking) {
  return sanitizeTimeWindows(booking && booking.preferredWindows);
}

function windowLabelFor(windows, startMins) {
  const ids = sanitizeTimeWindows(windows);
  for (const id of ids) {
    const range = WINDOW_RANGES[id];
    if (range && startMins >= range.startMins && startMins < range.endMins) {
      return {
        id,
        label: WINDOW_LABELS[id],
        hours: WINDOW_HOURS[id],
        text: 'Inside saved window: ' + WINDOW_LABELS[id] + ' (' + WINDOW_HOURS[id] + ')',
      };
    }
  }
  return null;
}

function startInWindows(startMins, windows) {
  const ids = sanitizeTimeWindows(windows);
  if (!ids.length) return false;
  return ids.some((id) => {
    const range = WINDOW_RANGES[id];
    return range && startMins >= range.startMins && startMins < range.endMins;
  });
}

function preferredOnDate(booking, date) {
  const days = sanitizePreferredDays(booking && booking.preferredDays);
  if (!days.length) return false;
  return days.indexOf(date) >= 0;
}

export function reshuffleBlockReason(booking, date, appointments, clock, settings, includePaidDeposits) {
  if (!booking) return 'missing';
  if (booking.lockedFromReshuffle === true) return 'pinned';
  if (!windowIds(booking).length) return 'no_windows';
  if (!preferredOnDate(booking, date)) return 'no_days';
  if (startsWithinLock(booking, clock, lockHoursOf(settings))) return 'lock_hours';
  if (clientReshuffledRecently(appointments, booking, clock && clock.nowMs)) return 'cooldown';
  if (bookingHasPaidDeposit(booking) && includePaidDeposits !== true) return 'paid_deposit';
  return '';
}

export function dayDriveMinutes(stops, home, returnHome, driveMinutes) {
  const ordered = (stops || []).slice().sort((a, b) => a.startMins - b.startMins);
  const chain = [];
  if (home && home.hasCoords) chain.push(home);
  ordered.forEach((stop) => chain.push(stop));
  if (home && home.hasCoords && returnHome) chain.push(home);
  if (chain.length < 2) return { minutes: 0, unknown: false };
  let total = 0;
  let unknown = false;
  for (let i = 0; i < chain.length - 1; i += 1) {
    const leg = driveLookup(driveMinutes, chain[i], chain[i + 1]);
    if (leg === null) unknown = true;
    else total += leg;
  }
  return { minutes: total, unknown };
}

function travelFeasible(stops, travelBuffer, driveMinutes) {
  const ordered = (stops || []).slice().sort((a, b) => a.startMins - b.startMins);
  for (let i = 0; i < ordered.length - 1; i += 1) {
    const prior = ordered[i];
    const next = ordered[i + 1];
    if (!prior.hasCoords || !next.hasCoords) continue;
    const leg = driveLookup(driveMinutes, prior, next);
    if (leg === null) return false;
    if (prior.endMins + leg + travelBuffer > next.startMins) return false;
  }
  return true;
}

function overlapsBusy(busy, date, startMins, duration, zone) {
  if (!busy || !busy.length) return false;
  return bookingOverlapsBusy(busy, {
    date,
    time: minutesToClock(startMins),
    durationMins: duration,
  }, { timeZone: zone, bufferMins: 0 });
}

const MAX_RESHUFFLE_EVALS = 2500;

function startHitsStops(startMins, duration, stops, ignoreIds, buffer) {
  const endMins = startMins + duration;
  for (const stop of stops || []) {
    if (!stop || ignoreIds.has(String(stop.id))) continue;
    if (startMins < stop.endMins + buffer && stop.startMins < endMins + buffer) return true;
  }
  return false;
}

function candidateStarts(booking, date, hours, nowMins) {
  const duration = durationOf(booking);
  const windows = windowIds(booking);
  const out = [];
  if (!hours || hours.closed || !windows.length) return out;
  for (const range of hours.ranges || []) {
    for (const id of windows) {
      const win = WINDOW_RANGES[id];
      if (!win) continue;
      const startBand = Math.max(range.startMins, win.startMins);
      const endBand = Math.min(range.endMins, win.endMins);
      for (let start = Math.ceil(startBand / STEP_MINS) * STEP_MINS; start < endBand; start += STEP_MINS) {
        if (nowMins !== null && start <= nowMins) continue;
        if (!timeWithinResolvedRanges(start, start + duration, hours)) continue;
        if (!startInWindows(start, windows)) continue;
        out.push(start);
      }
    }
  }
  return Array.from(new Set(out)).sort((a, b) => a - b);
}

function cloneStops(stops) {
  return (stops || []).map((stop) => Object.assign({}, stop));
}

function applyMovesToStops(stops, moves) {
  const next = cloneStops(stops);
  for (const move of moves || []) {
    const stop = next.find((row) => String(row.id) === String(move.bookingId));
    if (!stop) continue;
    const duration = stop.endMins - stop.startMins;
    stop.startMins = move.startMins;
    stop.endMins = move.startMins + duration;
  }
  return next;
}

function scheduleFeasible(input) {
  const {
    date, stops, hours, buffer, travelBuffer, driveMinutes, busy, zone, tenant, nowMins,
  } = input;
  const ordered = (stops || []).slice().sort((a, b) => a.startMins - b.startMins);
  for (const stop of ordered) {
    if (nowMins !== null && stop.startMins <= nowMins) return false;
    if (!timeWithinResolvedRanges(stop.startMins, stop.endMins, hours)) return false;
    const probe = { date, time: minutesToClock(stop.startMins), durationMins: stop.endMins - stop.startMins };
    if (slotAvailabilityProblem(tenant, probe)) return false;
    if (busy && busy.length && overlapsBusy(busy, date, stop.startMins, stop.endMins - stop.startMins, zone)) return false;
  }
  for (let i = 0; i < ordered.length; i += 1) {
    for (let j = i + 1; j < ordered.length; j += 1) {
      const a = ordered[i];
      const b = ordered[j];
      if (a.startMins < b.endMins + buffer && b.startMins < a.endMins + buffer) return false;
    }
  }
  return travelFeasible(ordered, travelBuffer, driveMinutes);
}

function combinations(list, size) {
  const out = [];
  function walk(start, picked) {
    if (picked.length === size) {
      out.push(picked.slice());
      return;
    }
    for (let i = start; i < list.length; i += 1) {
      picked.push(list[i]);
      walk(i + 1, picked);
      picked.pop();
    }
  }
  walk(0, []);
  return out;
}

function moveRows(bookingsById, moves) {
  return (moves || []).map((move) => {
    const booking = bookingsById.get(String(move.bookingId));
    const window = windowLabelFor(booking && booking.preferredWindows, move.startMins);
    return {
      bookingId: move.bookingId,
      clientName: clip(booking && booking.clientName, 80) || 'Client',
      fromTime: booking && booking.time || '',
      toTime: minutesToClock(move.startMins),
      toTimeValue: minutesToTimeValue(move.startMins),
      windowId: window ? window.id : '',
      windowLabel: window ? window.label : '',
      windowHours: window ? window.hours : '',
      insideWindow: !!window,
      windowText: window ? window.text : '',
      paidDeposit: bookingHasPaidDeposit(booking),
    };
  });
}

function betterPlan(next, best) {
  if (!best) return true;
  if (next.afterDriveMins !== best.afterDriveMins) return next.afterDriveMins < best.afterDriveMins;
  if (next.moves.length !== best.moves.length) return next.moves.length < best.moves.length;
  const shift = (plan) => plan.moves.reduce((sum, move) => sum + Math.abs(move.startMins - move.fromStartMins), 0);
  return shift(next) < shift(best);
}

/**
 * Search 1–2 same-day moves inside each client's saved windows.
 * Ranking prefers the lowest resulting day drive time, then fewer moves.
 */
export function solveDayReshuffle(input) {
  const date = String(input && input.date || '');
  const stops = Array.isArray(input && input.stops) ? input.stops : [];
  const bookings = Array.isArray(input && input.bookings) ? input.bookings : [];
  const bookingsById = new Map(bookings.map((row) => [String(row.id), row]));
  const hours = input && input.hours;
  const home = input && input.home && input.home.hasCoords ? input.home : null;
  const returnHome = input && input.returnHome === true;
  const driveMinutes = input && input.driveMinutes;
  const travelBuffer = Number(input && input.travelBufferMin) >= 0 ? Number(input.travelBufferMin) : 10;
  const buffer = Number(input && input.appointmentBufferMins) >= 0 ? Number(input.appointmentBufferMins) : 15;
  const clock = input && input.clock || {};
  const settings = input && input.settings || {};
  const includePaidDeposits = input && input.includePaidDeposits === true;
  const appointments = input && input.appointments || bookings;
  const mode = String(input && input.mode || 'optimize');
  const primary = input && input.primary || null;
  const nowMins = date === clock.today && Number.isFinite(Number(clock.nowMins)) ? Number(clock.nowMins) : null;
  const beforeStops = cloneStops(stops);
  if (primary && mode === 'reschedule') {
    const existing = beforeStops.find((stop) => String(stop.id) === String(primary.bookingId));
    if (existing) {
      // Before picture is the current day, including the booking at its old time.
    }
  }
  const beforeDrive = dayDriveMinutes(beforeStops, home, returnHome, driveMinutes);
  const eligible = [];
  for (const stop of stops) {
    if (primary && String(stop.id) === String(primary.bookingId)) continue;
    const booking = bookingsById.get(String(stop.id));
    if (!booking) continue;
    if (reshuffleBlockReason(booking, date, appointments, clock, settings, includePaidDeposits)) continue;
    eligible.push(booking);
  }

  let workingStops = cloneStops(stops);
  let primaryPlacement = null;
  if (primary && (mode === 'fit' || mode === 'reschedule')) {
    const start = clockToMinutes(primary.time);
    if (start === null) return { ok: true, proposal: null, reason: 'invalid_time', beforeDriveMins: beforeDrive.minutes };
    const duration = durationOf(primary);
    const original = (Array.isArray(appointments) ? appointments : []).find((row) => row && String(row.id) === String(primary.bookingId || ''))
      || bookingsById.get(String(primary.bookingId || ''));
    const fromStart = original ? clockToMinutes(original.time) : null;
    primaryPlacement = {
      bookingId: primary.bookingId || '',
      clientName: clip(primary.clientName, 80) || 'Client',
      date,
      time: minutesToClock(start),
      timeValue: minutesToTimeValue(start),
      startMins: start,
      fromDate: mode === 'reschedule' ? String((original && original.date) || '') : '',
      fromTime: mode === 'reschedule' ? (fromStart == null ? String((original && original.time) || '') : minutesToClock(fromStart)) : '',
    };
    const withoutPrimary = workingStops.filter((stop) => String(stop.id) !== String(primary.bookingId));
    const point = primary.point || {};
    withoutPrimary.push({
      id: primary.bookingId || 'primary',
      startMins: start,
      endMins: start + duration,
      lat: point.lat,
      lng: point.lng,
      hasCoords: !!point.hasCoords,
      label: point.label || '',
    });
    workingStops = withoutPrimary;
  }

  const baseFeasible = scheduleFeasible({
    date,
    stops: workingStops,
    hours,
    buffer,
    travelBuffer,
    driveMinutes,
    busy: input.busy || [],
    zone: input.zone,
    tenant: input.tenant,
    nowMins,
  });
  const baseDrive = dayDriveMinutes(workingStops, home, returnHome, driveMinutes);

  let best = null;
  let evaluations = 0;
  const maxMoves = Math.min(2, eligible.length);
  for (let count = 1; count <= maxMoves; count += 1) {
    for (const group of combinations(eligible, count)) {
      const movingIds = new Set(group.map((booking) => String(booking.id)));
      const options = group.map((booking) => {
        const current = clockToMinutes(booking.time);
        const duration = durationOf(booking);
        return candidateStarts(booking, date, hours, nowMins).filter((start) => (
          start !== current && !startHitsStops(start, duration, workingStops, movingIds, buffer)
        ));
      });
      if (options.some((list) => !list.length)) continue;
      const assign = (index, chosen) => {
        if (evaluations >= MAX_RESHUFFLE_EVALS) return;
        if (index === group.length) {
          evaluations += 1;
          const moves = group.map((booking, i) => ({
            bookingId: booking.id,
            startMins: chosen[i],
            fromStartMins: clockToMinutes(booking.time),
          }));
          const movedStops = applyMovesToStops(workingStops, moves);
          if (!scheduleFeasible({
            date,
            stops: movedStops,
            hours,
            buffer,
            travelBuffer,
            driveMinutes,
            busy: input.busy || [],
            zone: input.zone,
            tenant: input.tenant,
            nowMins,
          })) return;
          for (const move of moves) {
            const booking = bookingsById.get(String(move.bookingId));
            if (!startInWindows(move.startMins, booking && booking.preferredWindows)) return;
          }
          const after = dayDriveMinutes(movedStops, home, returnHome, driveMinutes);
          if (after.unknown) return;
          const saves = beforeDrive.minutes - after.minutes;
          if (mode === 'optimize' && !(saves > 0)) return;
          if ((mode === 'fit' || mode === 'reschedule') && !baseFeasible && after.unknown) return;
          if ((mode === 'fit' || mode === 'reschedule') && baseFeasible && !(after.minutes < baseDrive.minutes)) return;
          const plan = {
            afterDriveMins: after.minutes,
            moves,
            savedMins: beforeDrive.minutes - after.minutes,
          };
          if (betterPlan(plan, best)) best = plan;
          return;
        }
        for (const start of options[index]) {
          if (evaluations >= MAX_RESHUFFLE_EVALS) return;
          chosen[index] = start;
          assign(index + 1, chosen);
        }
      };
      assign(0, []);
    }
  }

  if (!best) {
    return {
      ok: true,
      proposal: null,
      reason: mode === 'optimize' ? 'no_savings' : (baseFeasible ? 'no_better_plan' : 'no_fit'),
      beforeDriveMins: beforeDrive.unknown ? null : beforeDrive.minutes,
      baseFeasible,
    };
  }

  const afterDrive = best.afterDriveMins;
  return {
    ok: true,
    reason: '',
    proposal: {
      mode,
      date,
      beforeDriveMins: beforeDrive.unknown ? null : beforeDrive.minutes,
      afterDriveMins: afterDrive,
      savedMins: beforeDrive.unknown ? null : beforeDrive.minutes - afterDrive,
      primary: primaryPlacement,
      moves: moveRows(bookingsById, best.moves),
      includePaidDeposits,
      hasPaidDepositMoves: best.moves.some((move) => bookingHasPaidDeposit(bookingsById.get(String(move.bookingId)))),
    },
  };
}

function quiet(reason) {
  return { ok: true, proposal: null, reason, rosterRevision: null };
}

function geoFailure(result) {
  if (result && result.ok) return '';
  const error = result && result.error;
  if (error === 'quota') return 'quota';
  if (error === 'no_token' || error === 'timeout' || error === 'maps_error') return 'maps_unavailable';
  return 'geocode_failed';
}

async function loadDriveContext(env, tenant, date, extraAddresses, deps) {
  const settings = tenant && tenant.routeSettings && typeof tenant.routeSettings === 'object' ? tenant.routeSettings : {};
  const zone = (tenant && (tenant.timezone || tenant.timeZone)) || 'America/New_York';
  const clock = zonedParts(zone, deps && deps.now ? deps.now : new Date());
  clock.nowMs = (deps && deps.now ? deps.now : new Date()).getTime();
  const appointments = Array.isArray(tenant.appointments) ? tenant.appointments : [];
  const homeAddress = clip(settings.homeAddress, 240);
  const addresses = [];
  if (normalizeAddress(homeAddress).length >= 5) addresses.push(homeAddress);
  for (const booking of appointments) {
    if (!isRouteStop(booking, date, '')) continue;
    addresses.push(booking.serviceAddress || '');
  }
  let usage = { geocodes: 0, elements: 0 };
  try { usage = await readUsage(env, tenant.id, clock.today); } catch (_) {}
  const coordsByAddress = new Map();
  if (extraAddresses.length) {
    const primaryGeocoded = await geocodeAddresses(env, extraAddresses, usage, clock.today, tenant.id, deps);
    for (const address of extraAddresses) {
      const geo = primaryGeocoded.results.get(normalizeAddress(address));
      const fail = geoFailure(geo);
      if (fail) return { error: fail };
      if (geo) coordsByAddress.set(normalizeAddress(address), geo);
    }
  }
  const geocoded = await geocodeAddresses(env, addresses, usage, clock.today, tenant.id, deps);
  for (const [key, value] of geocoded.results) coordsByAddress.set(key, value);
  let home = null;
  if (normalizeAddress(homeAddress).length >= 5) {
    const homeGeo = coordsByAddress.get(normalizeAddress(homeAddress));
    const homeFail = geoFailure(homeGeo);
    if (homeFail === 'quota' || homeFail === 'maps_unavailable') return { error: homeFail };
    if (homeGeo && homeGeo.ok) home = { lat: homeGeo.lat, lng: homeGeo.lng, hasCoords: true };
  }
  const stops = bookingStops(appointments, date, '', coordsByAddress);
  const points = [];
  const pushPoint = (point) => {
    if (!point || !point.hasCoords) return;
    if (points.some((item) => samePoint(item, point))) return;
    points.push({ lat: point.lat, lng: point.lng });
  };
  stops.forEach(pushPoint);
  if (home) pushPoint(home);
  for (const address of extraAddresses) {
    const geo = coordsByAddress.get(normalizeAddress(address));
    if (geo && geo.ok) pushPoint({ lat: geo.lat, lng: geo.lng, hasCoords: true });
  }
  if (points.length >= 2 && overRouteQuota(usage, { elements: points.length * points.length })) {
    return { error: 'quota' };
  }
  const drive = await driveTable(env, tenant.id, clock.today, points, usage, deps);
  if (!drive) return { error: overRouteQuota(usage, { elements: 1 }) ? 'quota' : 'maps_unavailable' };
  const busyFn = deps && deps.busyBlocksForTenant ? deps.busyBlocksForTenant : busyBlocksForTenant;
  let busy = [];
  try { busy = await busyFn(env, tenant.id, { timeoutMs: 1500 }); } catch (_) { busy = []; }
  return {
    settings,
    zone,
    clock,
    appointments,
    coordsByAddress,
    home,
    stops,
    drive,
    busy,
  };
}

function bookingPoint(booking, coordsByAddress) {
  const geo = coordsByAddress && coordsByAddress.get(normalizeAddress(booking && booking.serviceAddress));
  const lat = geo && geo.ok ? roundCoord(geo.lat, 5) : null;
  const lng = geo && geo.ok ? roundCoord(geo.lng, 5) : null;
  return {
    lat,
    lng,
    hasCoords: lat !== null && lng !== null,
    label: booking && booking.serviceAddress || '',
  };
}

export async function buildReshufflePreview(env, tenant, body, deps) {
  const settings = tenant && tenant.routeSettings && typeof tenant.routeSettings === 'object' ? tenant.routeSettings : {};
  if (tenantPlanName(tenant) !== 'pro' || settings.enabled !== true) {
    return quiet(tenantPlanName(tenant) !== 'pro' ? 'plan' : 'disabled');
  }
  const mode = clip(body && body.mode, 20) || 'optimize';
  if (mode !== 'fit' && mode !== 'reschedule' && mode !== 'optimize') return quiet('invalid_mode');
  const date = normalizeIsoDate(body && body.date);
  if (!date) return quiet('invalid_date');
  const includePaidDeposits = body && body.includePaidDeposits === true;
  const appointments = Array.isArray(tenant.appointments) ? tenant.appointments : [];
  const bookingId = clip(body && body.bookingId, 40);
  let primary = null;
  const extraAddresses = [];
  if (mode === 'fit' || mode === 'reschedule') {
    const booking = appointments.find((row) => row && String(row.id) === bookingId);
    if (!booking) return quiet('booking_not_found');
    const time = normalizeClockTime(body && body.time);
    if (!time) return quiet('invalid_time');
    if (mode === 'fit' && String(booking.status || '').toLowerCase() !== 'pending_schedule') return quiet('not_pending');
    if (mode === 'reschedule' && !isRouteStop(Object.assign({}, booking, { date: booking.date || date }), booking.date || date, '')) {
      const status = String(booking.status || '').toLowerCase();
      if (status === 'cancelled' || status === 'canceled' || status === 'denied' || status === 'pending_schedule') {
        return quiet('not_accepted');
      }
    }
    primary = {
      bookingId: booking.id,
      clientName: booking.clientName,
      date,
      time,
      durationMins: durationOf(booking),
      serviceAddress: booking.serviceAddress || '',
      preferredDays: booking.preferredDays,
      preferredWindows: booking.preferredWindows,
    };
    extraAddresses.push(booking.serviceAddress || '');
  }
  const ctx = await loadDriveContext(env, tenant, date, extraAddresses, deps);
  if (ctx.error) return quiet(ctx.error);
  if (primary) primary.point = bookingPoint(primary, ctx.coordsByAddress);
  const hours = resolveHoursForDate(tenant, date);
  if (!hours || hours.closed) return quiet('closed');
  const dayBookings = appointments.filter((row) => isRouteStop(row, date, ''));
  const solved = solveDayReshuffle({
    mode,
    date,
    stops: ctx.stops,
    bookings: dayBookings.concat(primary && mode === 'fit' ? [appointments.find((row) => row && String(row.id) === bookingId)] : []),
    hours,
    home: ctx.home,
    returnHome: settings.returnHome === true,
    driveMinutes: ctx.drive,
    travelBufferMin: settings.travelBufferMin,
    appointmentBufferMins: appointmentBufferMins(tenant),
    clock: ctx.clock,
    settings,
    includePaidDeposits,
    appointments,
    primary,
    busy: ctx.busy,
    zone: ctx.zone,
    tenant,
  });
  return {
    ok: true,
    proposal: solved.proposal,
    reason: solved.reason || '',
    rosterRevision: Number.isFinite(Number(tenant.rosterRevision)) ? Math.floor(Number(tenant.rosterRevision)) : null,
    beforeDriveMins: solved.beforeDriveMins,
  };
}

function proposedMoves(body) {
  const list = Array.isArray(body && body.moves) ? body.moves : [];
  const out = [];
  for (const row of list.slice(0, 2)) {
    const bookingId = clip(row && row.bookingId, 40);
    const time = normalizeClockTime(row && (row.time || row.toTime));
    if (!bookingId || !time) return null;
    out.push({ bookingId, time, startMins: clockToMinutes(time) });
  }
  return out;
}

function mailKeyFor(bookingId, date, time, kind) {
  return clip(bookingId, 40) + '|' + clip(date, 10) + '|' + clip(time, 15) + '|' + clip(kind, 20);
}

function bookingAtTime(booking, date, time) {
  return !!(booking && String(booking.date || '') === date && normalizeClockTime(booking.time) === time);
}

function mailAlreadySent(booking, key) {
  return !!(booking && booking.reshuffleMailedAt && String(booking.reshuffleMailKey || '') === key);
}

function planAlreadyApplied(appointments, mode, date, moves, primary, primaryTime) {
  for (const move of moves || []) {
    const booking = (appointments || []).find((row) => row && String(row.id) === move.bookingId);
    if (!bookingAtTime(booking, date, move.time)) return false;
  }
  if (primary && (mode === 'fit' || mode === 'reschedule')) {
    if (!bookingAtTime(primary, date, primaryTime)) return false;
    if (mode === 'fit') {
      const status = String(primary.status || '').toLowerCase();
      if (status === 'pending_schedule') return false;
    }
  }
  return true;
}

async function deliverReshuffleMail(env, tenant, deps, mail) {
  const mailed = [];
  for (const item of mail) {
    const booking = item && item.booking;
    const bookingId = booking && booking.id;
    const key = item && item.mailKey;
    if (mailAlreadySent(booking, key)) {
      mailed.push({ bookingId, ok: true, skipped: true });
      continue;
    }
    const to = clip(booking && booking.clientEmail, 160);
    if (!to || typeof deps.sendResend !== 'function') {
      mailed.push({ bookingId, ok: false });
      continue;
    }
    const content = item.kind === 'scheduled'
      ? scheduledClientEmail(tenant, booking)
      : rescheduledClientEmail(tenant, booking, item.prev);
    try {
      const notes = tenant && tenant.notifications && typeof tenant.notifications === 'object' ? tenant.notifications : {};
      const replyTo = String((notes && notes.replyTo) || (tenant && tenant.ownerEmail) || '').trim();
      const sent = await deps.sendResend(env, {
        to,
        subject: content.subject,
        text: content.text,
        html: content.html,
        replyTo: replyTo.indexOf('@') > 0 ? replyTo : undefined,
        fromName: clip(tenant && tenant.name, 80) || 'Schedi',
        fromAddress: 'bookings@schedi.app',
        idempotencyKey: key,
      });
      mailed.push({ bookingId, ok: !!(sent && sent.ok) });
    } catch (_) {
      mailed.push({ bookingId, ok: false });
    }
  }
  return mailed;
}

async function stampMailResults(env, deps, tenant, appointments, mailed, mail, stampedAt) {
  const byId = new Map((mail || []).map((item) => [String(item.booking && item.booking.id), item]));
  const routeStamps = {};
  let changed = false;
  for (const row of mailed || []) {
    const item = byId.get(String(row && row.bookingId));
    if (!item) continue;
    if (row.ok) {
      routeStamps[String(row.bookingId)] = {
        reshuffleMailedAt: stampedAt,
        reshuffleMailKey: item.mailKey,
      };
      changed = true;
    } else {
      routeStamps[String(row.bookingId)] = {
        reshuffleMailPendingAt: stampedAt,
        reshuffleMailKey: item.mailKey,
      };
      changed = true;
    }
  }
  if (!changed) return appointments;
  const idToken = await deps.firebaseAnonymousToken(env);
  if (!String(idToken || '').trim()) return appointments;
  try {
    return await persistTenantAppointments(env, idToken, tenant.id, appointments, { routeStamps });
  } catch (_) {
    return appointments;
  }
}

export async function applyReshufflePlan(env, tenant, body, deps) {
  const settings = tenant && tenant.routeSettings && typeof tenant.routeSettings === 'object' ? tenant.routeSettings : {};
  if (tenantPlanName(tenant) !== 'pro' || settings.enabled !== true) {
    return { ok: false, error: tenantPlanName(tenant) !== 'pro' ? 'plan' : 'disabled', status: 403 };
  }
  const mode = clip(body && body.mode, 20) || 'optimize';
  const date = normalizeIsoDate(body && body.date);
  const moves = proposedMoves(body);
  if (!date || !moves || !moves.length) return { ok: false, error: 'invalid_plan', status: 400 };
  const includePaidDeposits = body && body.includePaidDeposits === true;
  const appointments = Array.isArray(tenant.appointments) ? tenant.appointments.slice() : [];
  const zone = (tenant && (tenant.timezone || tenant.timeZone)) || 'America/New_York';
  const clock = zonedParts(zone, deps && deps.now ? deps.now : new Date());
  clock.nowMs = (deps && deps.now ? deps.now : new Date()).getTime();
  const bookingId = clip(body && body.bookingId, 40);
  let primary = null;
  if (mode === 'fit' || mode === 'reschedule') {
    const booking = appointments.find((row) => row && String(row.id) === bookingId);
    if (!booking) return { ok: false, error: 'booking_not_found', status: 404 };
    const time = normalizeClockTime(body && body.time);
    if (!time) return { ok: false, error: 'invalid_time', status: 400 };
    primary = booking;
  }
  const primaryTime = primary ? normalizeClockTime(body && body.time) : '';
  const retryMailOnly = planAlreadyApplied(appointments, mode, date, moves, primary, primaryTime);
  const seen = new Set();
  for (const move of moves) {
    if (seen.has(move.bookingId)) return { ok: false, error: 'invalid_plan', status: 400 };
    seen.add(move.bookingId);
    if (primary && move.bookingId === String(primary.id)) return { ok: false, error: 'invalid_plan', status: 400 };
    const booking = appointments.find((row) => row && String(row.id) === move.bookingId);
    if (!booking || String(booking.date || '') !== date) return { ok: false, error: 'booking_not_found', status: 404 };
    if (retryMailOnly) continue;
    const blocked = reshuffleBlockReason(booking, date, appointments, clock, settings, includePaidDeposits);
    if (blocked) return { ok: false, error: blocked, status: 409 };
    if (!startInWindows(move.startMins, booking.preferredWindows)) return { ok: false, error: 'outside_window', status: 409 };
    if (normalizeClockTime(booking.time) === move.time) return { ok: false, error: 'invalid_plan', status: 400 };
  }

  if (retryMailOnly) {
    const stampedAt = new Date(clock.nowMs).toISOString();
    const mail = [];
    if (primary && (mode === 'fit' || mode === 'reschedule')) {
      const kind = mode === 'fit' ? 'scheduled' : 'reschedule';
      mail.push({
        kind,
        booking: primary,
        prev: primary,
        mailKey: clip(primary.reshuffleMailKey, 120) || mailKeyFor(primary.id, date, primaryTime, kind),
      });
    }
    for (const move of moves) {
      const booking = appointments.find((row) => row && String(row.id) === move.bookingId);
      mail.push({
        kind: 'reschedule',
        booking,
        prev: booking,
        mailKey: clip(booking && booking.reshuffleMailKey, 120) || mailKeyFor(move.bookingId, date, move.time, 'reschedule'),
      });
    }
    const pending = mail.filter((item) => !mailAlreadySent(item.booking, item.mailKey));
    if (!pending.length) {
      return {
        ok: true,
        rosterRevision: Number.isFinite(Number(tenant.rosterRevision)) ? Math.floor(Number(tenant.rosterRevision)) : null,
        mailed: mail.map((item) => ({ bookingId: item.booking.id, ok: true, skipped: true })),
        moved: moves.map((move) => move.bookingId),
        retried: true,
      };
    }
    const mailed = await deliverReshuffleMail(env, tenant, deps, pending);
    const saved = await stampMailResults(env, deps, tenant, appointments, mailed, pending, stampedAt);
    const failed = mailed.some((row) => !row.ok);
    return {
      ok: !failed,
      error: failed ? 'mail_failed' : undefined,
      status: failed ? 502 : 200,
      rosterRevision: saved && Number.isFinite(Number(saved.rosterRevision)) ? Math.floor(Number(saved.rosterRevision)) : null,
      mailed,
      moved: moves.map((move) => move.bookingId),
      mailPending: failed,
      retried: true,
    };
  }

  const extraAddresses = primary ? [primary.serviceAddress || ''] : [];
  const ctx = await loadDriveContext(env, tenant, date, extraAddresses, deps);
  if (ctx.error) return { ok: false, error: ctx.error, status: 503 };
  const hours = resolveHoursForDate(tenant, date);
  let stops = ctx.stops.slice();
  if (primary) {
    const time = normalizeClockTime(body && body.time);
    const start = clockToMinutes(time);
    const point = bookingPoint(primary, ctx.coordsByAddress);
    stops = stops.filter((stop) => String(stop.id) !== String(primary.id));
    stops.push({
      id: primary.id,
      startMins: start,
      endMins: start + durationOf(primary),
      lat: point.lat,
      lng: point.lng,
      hasCoords: point.hasCoords,
      label: point.label,
    });
  }
  stops = applyMovesToStops(stops, moves);
  const feasible = scheduleFeasible({
    date,
    stops,
    hours,
    buffer: appointmentBufferMins(tenant),
    travelBuffer: Number(settings.travelBufferMin) >= 0 ? Number(settings.travelBufferMin) : 10,
    driveMinutes: ctx.drive,
    busy: ctx.busy,
    zone,
    tenant,
    nowMins: date === clock.today ? clock.nowMins : null,
  });
  if (!feasible) return { ok: false, error: 'not_feasible', status: 409 };

  const beforeById = new Map(appointments.map((row) => [String(row.id), Object.assign({}, row)]));
  const next = appointments.map((row) => Object.assign({}, row));
  const stampedAt = new Date(clock.nowMs).toISOString();
  const routeStamps = {};
  const mail = [];

  if (primary && mode === 'fit') {
    const decided = confirmScheduledBooking(primary, { date, time: normalizeClockTime(body.time), note: body.note }, new Date(clock.nowMs));
    if (decided.error) return { ok: false, error: decided.error, status: decided.status || 400 };
    const idx = next.findIndex((row) => row && String(row.id) === String(primary.id));
    next[idx] = decided.booking;
    const key = mailKeyFor(primary.id, date, normalizeClockTime(body.time), 'scheduled');
    routeStamps[String(primary.id)] = { reshuffleMailPendingAt: stampedAt, reshuffleMailKey: key };
    mail.push({ kind: 'scheduled', booking: decided.booking, mailKey: key });
  } else if (primary && mode === 'reschedule') {
    const idx = next.findIndex((row) => row && String(row.id) === String(primary.id));
    const updated = Object.assign({}, next[idx], { date, time: normalizeClockTime(body.time) });
    next[idx] = updated;
    const key = mailKeyFor(primary.id, date, normalizeClockTime(body.time), 'reschedule');
    routeStamps[String(primary.id)] = { reshuffleMailPendingAt: stampedAt, reshuffleMailKey: key };
    mail.push({ kind: 'reschedule', booking: updated, prev: beforeById.get(String(primary.id)), mailKey: key });
  }

  for (const move of moves) {
    const idx = next.findIndex((row) => row && String(row.id) === move.bookingId);
    const prev = beforeById.get(move.bookingId);
    next[idx] = Object.assign({}, next[idx], { time: move.time });
    const key = mailKeyFor(move.bookingId, date, move.time, 'reschedule');
    routeStamps[move.bookingId] = { reshuffledAt: stampedAt, reshuffleMailPendingAt: stampedAt, reshuffleMailKey: key };
    mail.push({ kind: 'reschedule', booking: next[idx], prev, mailKey: key });
  }

  for (const row of next) {
    if (!row || String(row.date || '') !== date) continue;
    if (!isRouteStop(row, date, '')) continue;
    if (slotTaken(next, row, row.id, appointmentBufferMins(tenant))) {
      return { ok: false, error: 'slot_taken', status: 409 };
    }
  }

  const idToken = await deps.firebaseAnonymousToken(env);
  if (!String(idToken || '').trim()) return { ok: false, error: 'tenant_not_found', status: 404 };
  let saved;
  try {
    saved = await persistTenantAppointments(env, idToken, tenant.id, next, {
      requireRevision: body.rosterRevision,
      routeStamps,
    });
  } catch (err) {
    if (err && err.code === 'stale_roster') {
      return { ok: false, error: 'stale_roster', status: 409, rosterRevision: Number(err.rosterRevision) || 0 };
    }
    throw err;
  }

  const mailed = await deliverReshuffleMail(env, tenant, deps, mail);
  const stamped = await stampMailResults(env, deps, tenant, saved, mailed, mail, stampedAt);
  const failed = mailed.some((row) => !row.ok);
  return {
    ok: !failed,
    error: failed ? 'mail_failed' : undefined,
    status: failed ? 502 : 200,
    rosterRevision: stamped && Number.isFinite(Number(stamped.rosterRevision))
      ? Math.floor(Number(stamped.rosterRevision))
      : (saved && Number.isFinite(Number(saved.rosterRevision)) ? Math.floor(Number(saved.rosterRevision)) : null),
    mailed,
    moved: moves.map((move) => move.bookingId),
    mailPending: failed,
  };
}

async function readTenant(env, deps, tenantId) {
  const idToken = await deps.firebaseAnonymousToken(env);
  if (!String(idToken || '').trim()) throw new Error('missing_id_token');
  return deps.getTenantById(env, idToken, tenantId);
}

async function handleRouteOwnerPost(request, env, origin, deps, runner, failBody) {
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
    tenant = await readTenant(env, deps, tenantId);
  } catch (_) {
    tenant = null;
  }
  if (!tenant) return respond(json, { ok: false, error: 'tenant_not_found' }, 404, origin, isAllowedOrigin);
  try {
    const result = await runner(env, tenant, body, deps);
    const status = result && result.status ? result.status : 200;
    const payload = Object.assign({}, result);
    delete payload.status;
    return respond(json, payload, status, origin, isAllowedOrigin);
  } catch (_) {
    return respond(json, failBody || { ok: false, error: 'apply_failed' }, failBody ? 200 : 500, origin, isAllowedOrigin);
  }
}

export async function handleRouteReshuffle(request, env, origin, deps) {
  return handleRouteOwnerPost(request, env, origin, deps, async (env2, tenant, body, deps2) => {
    const result = await buildReshufflePreview(env2, tenant, body, deps2);
    return Object.assign({ status: 200 }, result);
  }, quiet('maps_unavailable'));
}

export async function handleRouteApplyReshuffle(request, env, origin, deps) {
  return handleRouteOwnerPost(request, env, origin, deps, applyReshufflePlan);
}
