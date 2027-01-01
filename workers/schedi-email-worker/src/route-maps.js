/**
 * Mapbox adapter. Geocoding v6 is temporary, so requests omit the permanent
 * flag and callers must not store the coordinates. The token is env.MAPBOX_ACCESS_TOKEN.
 * Nothing in this file is a credential.
 */

const GEOCODE_URL = 'https://api.mapbox.com/search/geocode/v6/forward';
const MATRIX_BASE = 'https://api.mapbox.com/directions-matrix/v1/mapbox/driving/';
export const MAPBOX_TIMEOUT_MS = 4000;

export function mapboxToken(env) {
  return String(env && env.MAPBOX_ACCESS_TOKEN || '').trim();
}

function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

async function mapboxFetch(url, timeoutMs, fetchImpl) {
  const run = typeof fetchImpl === 'function' ? fetchImpl : fetch;
  try {
    const res = await run(url, { method: 'GET', signal: timeoutSignal(timeoutMs) });
    return res;
  } catch (err) {
    const name = err && err.name;
    if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, error: 'timeout', status: 0 };
    return { ok: false, error: 'maps_error', status: 0 };
  }
}

function round5(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 1e5) / 1e5;
}

const PLACE_FEATURE_TYPES = {
  country: true,
  region: true,
  postcode: true,
  district: true,
  place: true,
  locality: true,
  neighborhood: true,
};

function queryTokens(address) {
  return String(address || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !/^\d+$/.test(token));
}

function featureText(feature) {
  const props = feature && feature.properties && typeof feature.properties === 'object' ? feature.properties : {};
  return [
    props.name,
    props.name_preferred,
    props.full_address,
    props.place_formatted,
    props.address,
    feature && feature.place_name,
  ].filter(Boolean).join(' ').toLowerCase();
}

function tokensOverlap(query, feature) {
  const tokens = queryTokens(query);
  if (!tokens.length) return true;
  const hay = featureText(feature);
  if (!hay) return true;
  const hayTokens = hay.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  return tokens.some((token) => {
    if (hay.indexOf(token) >= 0) return true;
    return hayTokens.some((part) => part.indexOf(token) === 0 || token.indexOf(part) === 0);
  });
}

/**
 * Temporary geocodes of garbage queries often come back as a distant real
 * place with low confidence, or as a city/region with no address match_code.
 * Exact/high/medium matches stay usable so minor typos still work.
 */
export function geocodeFeatureAccepted(feature, query) {
  if (!feature || typeof feature !== 'object') return false;
  const props = feature.properties && typeof feature.properties === 'object' ? feature.properties : {};
  const featureType = String(props.feature_type || props.featureType || '').toLowerCase();
  if (featureType && PLACE_FEATURE_TYPES[featureType]) return false;
  const match = props.match_code && typeof props.match_code === 'object' ? props.match_code : null;
  const confidence = String(match && match.confidence || '').toLowerCase();
  if (confidence === 'low') return false;
  if (match) {
    const street = String(match.street || '').toLowerCase();
    const number = String(match.address_number || match.addressNumber || '').toLowerCase();
    if (street === 'unmatched' && number === 'unmatched') return false;
    if (confidence && confidence !== 'exact' && confidence !== 'high' && confidence !== 'medium') return false;
    if (!confidence && street === 'unmatched') return false;
  } else if (featureType && featureType !== 'address' && featureType !== 'street' && featureType !== 'secondary_address' && featureType !== 'poi') {
    return false;
  } else if (!featureType) {
    // Older fixtures omit feature_type. Still require the result to resemble the query.
    if (!tokensOverlap(query, feature)) return false;
  }
  if (!tokensOverlap(query, feature)) return false;
  return true;
}

function readFeaturePoint(feature) {
  const coords = feature && feature.geometry && Array.isArray(feature.geometry.coordinates)
    ? feature.geometry.coordinates
    : null;
  if (!coords || coords.length < 2) return null;
  const lng = round5(coords[0]);
  const lat = round5(coords[1]);
  if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

export async function mapboxGeocode(env, address, options) {
  const opts = options || {};
  const token = mapboxToken(env);
  if (!token) return { ok: false, error: 'no_token' };
  const query = String(address || '').trim();
  if (query.length < 5) return { ok: false, error: 'no_match' };
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : MAPBOX_TIMEOUT_MS;
  const url = new URL(GEOCODE_URL);
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '5');
  url.searchParams.set('autocomplete', 'false');
  url.searchParams.set('access_token', token);
  const res = await mapboxFetch(url.toString(), timeoutMs, opts.fetchImpl);
  if (res && res.error) return { ok: false, error: res.error };
  if (!res || !res.ok) return { ok: false, error: 'maps_error' };
  const data = await res.json().catch(() => null);
  const features = data && Array.isArray(data.features) ? data.features : [];
  for (const feature of features) {
    if (!geocodeFeatureAccepted(feature, query)) continue;
    const point = readFeaturePoint(feature);
    if (!point) continue;
    const confidence = String(
      feature.properties && feature.properties.match_code && feature.properties.match_code.confidence || ''
    ).toLowerCase();
    const status = confidence === 'medium' ? 'approx' : 'ok';
    return { ok: true, lat: point.lat, lng: point.lng, status, provider: 'mapbox' };
  }
  return { ok: false, error: 'no_match' };
}

export function matrixMinutes(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.ceil(n / 60);
}

/**
 * points: [{ lat, lng }] in lng,lat path order. Returns minutes[i][j] and meters[i][j].
 * One call, at most 25 coordinates (Mapbox driving matrix limit).
 */
export async function mapboxMatrix(env, points, options) {
  const opts = options || {};
  const token = mapboxToken(env);
  if (!token) return { ok: false, error: 'no_token' };
  const list = Array.isArray(points) ? points : [];
  if (!list.length) return { ok: true, minutes: [], meters: [], elements: 0 };
  if (list.length > 25) return { ok: false, error: 'maps_error' };
  for (const point of list) {
    if (!point || !Number.isFinite(Number(point.lat)) || !Number.isFinite(Number(point.lng))) {
      return { ok: false, error: 'maps_error' };
    }
  }
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : MAPBOX_TIMEOUT_MS;
  const path = list.map((point) => Number(point.lng) + ',' + Number(point.lat)).join(';');
  const url = new URL(MATRIX_BASE + path);
  url.searchParams.set('annotations', 'duration,distance');
  url.searchParams.set('access_token', token);
  const res = await mapboxFetch(url.toString(), timeoutMs, opts.fetchImpl);
  if (res && res.error) return { ok: false, error: res.error };
  if (!res || !res.ok) return { ok: false, error: 'maps_error' };
  const data = await res.json().catch(() => null);
  const durations = data && Array.isArray(data.durations) ? data.durations : null;
  const distances = data && Array.isArray(data.distances) ? data.distances : null;
  if (!durations || durations.length !== list.length) return { ok: false, error: 'maps_error' };
  const minutes = durations.map((row) => (Array.isArray(row) ? row.map(matrixMinutes) : []));
  const meters = (distances || []).map((row) => (
    Array.isArray(row) ? row.map((value) => (Number.isFinite(Number(value)) ? Math.round(Number(value)) : null)) : []
  ));
  return { ok: true, minutes, meters, elements: list.length * list.length };
}
