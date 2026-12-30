/**
 * Private route-planning settings and server-owned booking fields.
 * routeSettings lives on the private tenant doc. Browsers cannot set coordinates.
 * Mapbox temporary geocoding forbids storing lat/lng, so home coordinates and
 * booking coordinates are never written. A full-list roster save still restores
 * reshuffle pins and non-coordinate geo metadata. Geocode results are not stored here.
 */

export const TRAVEL_BUFFER_CHOICES = [0, 5, 10, 15, 20, 30];
export const ROUTE_GEO_KEYS = ['lat', 'lng', 'geocodeStatus', 'geocodedAt', 'geocodeProvider', 'geoAddressHash'];
export const ROUTE_PIN_KEYS = ['lockedFromReshuffle', 'reshuffledAt', 'reshuffleMailPendingAt', 'reshuffleMailedAt', 'reshuffleMailKey'];
export const ROUTE_SERVER_KEYS = ROUTE_GEO_KEYS.concat(ROUTE_PIN_KEYS);

const GEO_STATUS = { ok: true, failed: true, approx: true, none: true };

export function normalizeAddress(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function roundCoord(value, places) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const factor = 10 ** places;
  return Math.round(n * factor) / factor;
}

function clip(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

const STORED_COORD_KEYS = ['lat', 'lng', 'homeLat', 'homeLng', 'homeGeocodedAt'];

/**
 * Drop geocoded coordinates. Temporary geocoding results must not be stored.
 */
export function omitGeocodedCoordinates(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const next = Object.assign({}, value);
  for (const key of STORED_COORD_KEYS) delete next[key];
  return next;
}

/**
 * Owner-sent route settings. The home address is text only. Coordinates from
 * Mapbox are resolved in memory during a suggest call and are not saved.
 */
export function sanitizeRouteSettings(raw, stored) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const prev = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  const homeAddress = clip(src.homeAddress != null ? src.homeAddress : '', 240);
  const buffer = Number(src.travelBufferMin);
  const travelBufferMin = TRAVEL_BUFFER_CHOICES.indexOf(buffer) >= 0 ? buffer : (
    TRAVEL_BUFFER_CHOICES.indexOf(Number(prev.travelBufferMin)) >= 0 ? Number(prev.travelBufferMin) : 10
  );
  let maxRadiusMiles = null;
  if (src.maxRadiusMiles !== null && src.maxRadiusMiles !== undefined && src.maxRadiusMiles !== '') {
    const miles = Number(src.maxRadiusMiles);
    if (Number.isFinite(miles) && miles > 0 && miles <= 500) maxRadiusMiles = Math.round(miles * 10) / 10;
  }
  const incomingLock = Number(src.reshuffleLockHours);
  const storedLock = Number(prev.reshuffleLockHours);
  const lock = incomingLock === 12 || incomingLock === 24 || incomingLock === 48
    ? incomingLock
    : (storedLock === 12 || storedLock === 24 || storedLock === 48 ? storedLock : 24);
  return {
    enabled: src.enabled === true,
    homeAddress,
    travelBufferMin,
    maxRadiusMiles,
    returnHome: src.returnHome === true,
    reshuffleLockHours: lock,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Pro can edit route settings. Other plans can turn suggestions off and cannot
 * turn them on or replace a saved home address.
 */
export function applyRouteSettingsOnSave(priv, storedPriv, plan) {
  const nextPriv = Object.assign({}, priv || {});
  if (!Object.prototype.hasOwnProperty.call(nextPriv, 'routeSettings')) return { priv: nextPriv, ignored: [] };
  const stored = storedPriv && storedPriv.routeSettings;
  const hasStored = !!(stored && typeof stored === 'object' && !Array.isArray(stored));
  const incoming = sanitizeRouteSettings(nextPriv.routeSettings, stored);
  const ignored = [];
  if (plan !== 'pro') {
    if (incoming.enabled && !(hasStored && stored.enabled === true)) ignored.push('routeSettings.enabled');
    if (!hasStored) {
      delete nextPriv.routeSettings;
      return { priv: nextPriv, ignored };
    }
    const kept = sanitizeRouteSettings(stored, stored);
    if (incoming.enabled !== true) kept.enabled = false;
    kept.updatedAt = incoming.updatedAt;
    nextPriv.routeSettings = kept;
    return { priv: nextPriv, ignored };
  }
  nextPriv.routeSettings = incoming;
  return { priv: nextPriv, ignored };
}

function keepServerValue(value) {
  if (value === undefined || value === null || value === '') return false;
  return true;
}

/**
 * Drop browser-supplied geo fields, then copy the previous row's non-coordinate
 * server fields. lat/lng are never copied: temporary geocodes are not stored.
 * An edited service address drops the remaining geo metadata.
 */
export function preserveRouteServerFields(booking, prev) {
  if (!booking || typeof booking !== 'object') return booking;
  const incomingPin = booking.lockedFromReshuffle;
  for (const key of ROUTE_SERVER_KEYS) delete booking[key];
  if (incomingPin === true || incomingPin === false) {
    booking.lockedFromReshuffle = incomingPin === true;
  } else if (prev && (prev.lockedFromReshuffle === true || prev.lockedFromReshuffle === false)) {
    booking.lockedFromReshuffle = prev.lockedFromReshuffle === true;
  }
  if (!prev || typeof prev !== 'object') return booking;
  const addressSame = normalizeAddress(booking.serviceAddress) === normalizeAddress(prev.serviceAddress);
  if (addressSame) {
    for (const key of ROUTE_GEO_KEYS) {
      if (key === 'lat' || key === 'lng') continue;
      if (!keepServerValue(prev[key]) && prev[key] !== 0) continue;
      if (key === 'geocodeStatus') {
        const status = String(prev[key] || '');
        if (GEO_STATUS[status]) booking[key] = status;
        continue;
      }
      if (key === 'geocodeProvider') {
        const provider = String(prev[key] || '');
        if (provider === 'mapbox' || provider === 'google' || provider === 'ors') booking[key] = provider;
        continue;
      }
      booking[key] = prev[key];
    }
  }
  if (keepServerValue(prev.reshuffledAt)) booking.reshuffledAt = String(prev.reshuffledAt).slice(0, 40);
  if (keepServerValue(prev.reshuffleMailPendingAt)) booking.reshuffleMailPendingAt = String(prev.reshuffleMailPendingAt).slice(0, 40);
  if (keepServerValue(prev.reshuffleMailedAt)) booking.reshuffleMailedAt = String(prev.reshuffleMailedAt).slice(0, 40);
  if (keepServerValue(prev.reshuffleMailKey)) booking.reshuffleMailKey = String(prev.reshuffleMailKey).slice(0, 120);
  return booking;
}

export function stripRouteServerFields(booking) {
  if (!booking || typeof booking !== 'object') return booking;
  for (const key of ROUTE_GEO_KEYS) delete booking[key];
  return booking;
}
