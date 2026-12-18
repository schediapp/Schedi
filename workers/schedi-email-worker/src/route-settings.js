/**
 * Private route-planning settings and server-owned booking geo fields.
 * routeSettings lives on the private tenant doc. Browsers cannot set coordinates.
 * A full-list roster save restores the previous row's geo fields, the same way
 * deposit stamps are kept. Geocode and drive-time caches are not stored here.
 */

export const TRAVEL_BUFFER_CHOICES = [0, 5, 10, 15, 20, 30];
export const ROUTE_GEO_KEYS = ['lat', 'lng', 'geocodeStatus', 'geocodedAt', 'geocodeProvider', 'geoAddressHash'];
export const ROUTE_PIN_KEYS = ['lockedFromReshuffle', 'reshuffledAt'];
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

function finiteCoord(value, places) {
  const n = roundCoord(value, places);
  if (n === null || n < -180 || n > 180) return null;
  return n;
}

/**
 * Owner-sent route settings. Coordinates always come from the stored row
 * unless the home address text changed, which clears them for a later geocode.
 */
export function sanitizeRouteSettings(raw, stored) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const prev = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  const homeAddress = clip(src.homeAddress != null ? src.homeAddress : '', 240);
  const prevAddress = clip(prev.homeAddress, 240);
  const addressSame = normalizeAddress(homeAddress) === normalizeAddress(prevAddress) && normalizeAddress(homeAddress) !== '';
  const buffer = Number(src.travelBufferMin);
  const travelBufferMin = TRAVEL_BUFFER_CHOICES.indexOf(buffer) >= 0 ? buffer : (
    TRAVEL_BUFFER_CHOICES.indexOf(Number(prev.travelBufferMin)) >= 0 ? Number(prev.travelBufferMin) : 10
  );
  let maxRadiusMiles = null;
  if (src.maxRadiusMiles !== null && src.maxRadiusMiles !== undefined && src.maxRadiusMiles !== '') {
    const miles = Number(src.maxRadiusMiles);
    if (Number.isFinite(miles) && miles > 0 && miles <= 500) maxRadiusMiles = Math.round(miles * 10) / 10;
  }
  const lock = Number(prev.reshuffleLockHours);
  return {
    enabled: src.enabled === true,
    homeAddress,
    homeLat: addressSame ? finiteCoord(prev.homeLat, 5) : null,
    homeLng: addressSame ? finiteCoord(prev.homeLng, 5) : null,
    homeGeocodedAt: addressSame ? clip(prev.homeGeocodedAt, 40) : '',
    travelBufferMin,
    maxRadiusMiles,
    returnHome: src.returnHome === true,
    reshuffleLockHours: lock === 12 || lock === 24 || lock === 48 ? lock : 24,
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
 * Drop browser-supplied geo fields, then copy the previous row's server fields.
 * An edited service address drops coordinates so the next suggestion re-geocodes.
 */
export function preserveRouteServerFields(booking, prev) {
  if (!booking || typeof booking !== 'object') return booking;
  for (const key of ROUTE_SERVER_KEYS) delete booking[key];
  if (!prev || typeof prev !== 'object') return booking;
  const addressSame = normalizeAddress(booking.serviceAddress) === normalizeAddress(prev.serviceAddress);
  if (addressSame) {
    for (const key of ROUTE_GEO_KEYS) {
      if (!keepServerValue(prev[key]) && prev[key] !== 0) continue;
      if (key === 'lat' || key === 'lng') {
        const coord = finiteCoord(prev[key], 5);
        if (coord === null) continue;
        booking[key] = coord;
        continue;
      }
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
  if (prev.lockedFromReshuffle === true || prev.lockedFromReshuffle === false) {
    booking.lockedFromReshuffle = prev.lockedFromReshuffle === true;
  }
  if (keepServerValue(prev.reshuffledAt)) booking.reshuffledAt = String(prev.reshuffledAt).slice(0, 40);
  return booking;
}

export function stripRouteServerFields(booking) {
  if (!booking || typeof booking !== 'object') return booking;
  for (const key of ROUTE_SERVER_KEYS) delete booking[key];
  return booking;
}
