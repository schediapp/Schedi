/**
 * Free turn-by-turn links from address text. No geocoding and no maps API.
 * Google allows 3 waypoints on mobile browsers and 9 otherwise
 * (origin + waypoints + destination). Longer days split into overlapping legs.
 */

const GOOGLE_MOBILE_WAYPOINTS = 3;
const GOOGLE_DESKTOP_WAYPOINTS = 9;

function cleanAddress(value) {
  return String(value == null ? '' : value).trim();
}

function sameAddress(left, right) {
  return cleanAddress(left).toLowerCase() === cleanAddress(right).toLowerCase();
}

export function routeAddresses(stops, options) {
  const opts = options || {};
  const addresses = [];
  const home = cleanAddress(opts.homeAddress);
  if (home) addresses.push(home);
  const list = Array.isArray(stops) ? stops : [];
  for (const stop of list) {
    const address = cleanAddress(stop && (stop.address || stop.serviceAddress));
    if (!address) continue;
    if (addresses.length && sameAddress(addresses[addresses.length - 1], address)) continue;
    addresses.push(address);
  }
  if (opts.returnHome && home) {
    if (!addresses.length || !sameAddress(addresses[addresses.length - 1], home)) addresses.push(home);
  }
  return addresses;
}

/** Each leg is origin + up to maxWaypoints + destination. The next leg starts where this one ends. */
export function chunkRouteAddresses(addresses, maxWaypoints) {
  const points = (addresses || []).map(cleanAddress).filter(Boolean);
  const waypoints = maxWaypoints === 0 || maxWaypoints > 0 ? Math.max(0, Math.floor(Number(maxWaypoints))) : GOOGLE_DESKTOP_WAYPOINTS;
  const capacity = waypoints + 2;
  if (points.length < 2) return [];
  if (points.length <= capacity) return [points.slice()];
  const legs = [];
  let index = 0;
  while (index < points.length - 1) {
    const end = Math.min(points.length, index + capacity);
    const leg = points.slice(index, end);
    if (leg.length < 2) break;
    legs.push(leg);
    if (end >= points.length) break;
    index = end - 1;
  }
  return legs;
}

function googleHref(leg) {
  const origin = leg[0];
  const destination = leg[leg.length - 1];
  const middle = leg.slice(1, -1);
  let href = 'https://www.google.com/maps/dir/?api=1'
    + '&origin=' + encodeURIComponent(origin)
    + '&destination=' + encodeURIComponent(destination)
    + '&travelmode=driving';
  if (middle.length) {
    href += '&waypoints=' + middle.map((item) => encodeURIComponent(item)).join('|');
  }
  return href;
}

function appleHref(leg) {
  const origin = leg[0];
  const destination = leg[leg.length - 1];
  const middle = leg.slice(1, -1);
  let href = 'https://maps.apple.com/directions?source=' + encodeURIComponent(origin)
    + '&destination=' + encodeURIComponent(destination)
    + '&mode=driving';
  for (const stop of middle) href += '&waypoint=' + encodeURIComponent(stop);
  return href;
}

function legLabel(provider, index, count) {
  const name = provider === 'apple' ? 'Apple Maps' : 'Google Maps';
  if (count > 1) return 'Leg ' + index + ' of ' + count + ' · Open in ' + name;
  if (provider === 'apple') return 'Open in Apple Maps';
  return "Open day's route in Google Maps";
}

export function buildDayRouteLinks(stops, options) {
  const opts = options || {};
  const addresses = routeAddresses(stops, opts);
  const maxWaypoints = opts.mobile ? GOOGLE_MOBILE_WAYPOINTS : GOOGLE_DESKTOP_WAYPOINTS;
  const chunks = chunkRouteAddresses(addresses, maxWaypoints);
  const count = chunks.length;
  const legs = chunks.map((leg, index) => ({
    index: index + 1,
    count,
    addresses: leg.slice(),
    googleHref: googleHref(leg),
    appleHref: appleHref(leg),
    googleLabel: legLabel('google', index + 1, count),
    appleLabel: legLabel('apple', index + 1, count),
  }));
  return { addresses, legs };
}
