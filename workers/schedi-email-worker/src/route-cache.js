/**
 * Geocode and drive-time cache on the private Firestore path.
 * Rules deny all; only the Admin service account writes it.
 * Do not put this in AUTH_KV. KV write quotas have already taken sign-in down.
 */
import { adminAuthHeaders } from './firebase-admin.js';
import { decodeValue, encodeValue } from './tenant-private.js';

const GEOCODE_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const DRIVE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const FAIL_TTL_MS = 24 * 60 * 60 * 1000;
const USAGE_TTL_MS = 3 * 24 * 60 * 60 * 1000;
export const GEOCODE_DAILY_CAP = 50;
export const MATRIX_DAILY_CAP = 200;

function projectBits(env) {
  return {
    projectId: String((env && env.FIREBASE_PROJECT_ID) || 'siteforge-97699').trim(),
    appId: String((env && env.FIREBASE_APP_ID) || 'siteforge-97699').trim(),
  };
}

export function routeCacheCollection(env) {
  const { projectId, appId } = projectBits(env);
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/artifacts/${appId}/private/data/routeCache`;
}

function docUrl(env, key) {
  return routeCacheCollection(env) + '/' + encodeURIComponent(key);
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text || '')));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function roundKeyCoord(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return n.toFixed(4);
}

export async function geocodeCacheKey(address, provider) {
  const hash = await sha256Hex(String(address || '') + '|' + String(provider || 'mapbox'));
  return 'g_' + hash;
}

export function driveCacheKey(provider, origin, destination) {
  return 'd_' + String(provider || 'mapbox')
    + '_' + roundKeyCoord(origin && origin.lng)
    + '_' + roundKeyCoord(origin && origin.lat)
    + '__' + roundKeyCoord(destination && destination.lng)
    + '_' + roundKeyCoord(destination && destination.lat);
}

export function usageCacheKey(tenantId, day) {
  const id = String(tenantId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(day || '')) ? day : 'day';
  return 'u_' + id + '_' + date;
}

function notExpired(doc, nowMs) {
  if (!doc || !doc.expiresAt) return false;
  const at = Date.parse(doc.expiresAt);
  return Number.isFinite(at) && at > nowMs;
}

async function headers(env) {
  return adminAuthHeaders(env);
}

export async function readRouteCache(env, key, nowMs) {
  if (!key) return null;
  try {
    const res = await fetch(docUrl(env, key), { headers: await headers(env) });
    if (res.status === 404) return null;
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    const fields = (data && data.fields) || {};
    const doc = {};
    for (const name of Object.keys(fields)) doc[name] = decodeValue(fields[name]);
    if (!notExpired(doc, nowMs == null ? Date.now() : nowMs)) return null;
    return doc;
  } catch (_) {
    return null;
  }
}

async function writeRouteCache(env, key, doc) {
  if (!key || !doc) return;
  const fields = {};
  for (const name of Object.keys(doc)) {
    if (doc[name] !== undefined) fields[name] = encodeValue(doc[name]);
  }
  const auth = await headers(env);
  const body = JSON.stringify({ fields });
  let res = await fetch(docUrl(env, key), { method: 'PATCH', headers: auth, body });
  if (res.status === 404) {
    const parent = routeCacheCollection(env) + '?documentId=' + encodeURIComponent(key);
    res = await fetch(parent, { method: 'POST', headers: auth, body });
  }
  if (!res.ok && res.status !== 409) {
    const text = await res.text().catch(() => '');
    console.warn('route cache write failed', res.status, text.slice(0, 120));
  }
}

export async function writeGeocodeCache(env, key, record, nowMs) {
  const now = nowMs == null ? Date.now() : nowMs;
  const failed = !record || record.ok !== true;
  const doc = {
    kind: 'geocode',
    provider: 'mapbox',
    ok: !failed,
    expiresAt: new Date(now + (failed ? FAIL_TTL_MS : GEOCODE_TTL_MS)).toISOString(),
  };
  if (!failed) {
    doc.lat = record.lat;
    doc.lng = record.lng;
    doc.status = record.status || 'ok';
  } else {
    doc.status = 'failed';
  }
  await writeRouteCache(env, key, doc);
}

export async function writeDriveCache(env, key, minutes, meters, nowMs) {
  const now = nowMs == null ? Date.now() : nowMs;
  await writeRouteCache(env, key, {
    kind: 'drive',
    provider: 'mapbox',
    minutes,
    meters: Number.isFinite(Number(meters)) ? Math.round(Number(meters)) : null,
    expiresAt: new Date(now + DRIVE_TTL_MS).toISOString(),
  });
}

export async function readUsage(env, tenantId, day, nowMs) {
  const doc = await readRouteCache(env, usageCacheKey(tenantId, day), nowMs);
  return {
    geocodes: doc && Number(doc.geocodes) > 0 ? Math.floor(Number(doc.geocodes)) : 0,
    elements: doc && Number(doc.elements) > 0 ? Math.floor(Number(doc.elements)) : 0,
  };
}

export async function addUsage(env, tenantId, day, add, nowMs) {
  const now = nowMs == null ? Date.now() : nowMs;
  const current = await readUsage(env, tenantId, day, now);
  const geocodes = current.geocodes + (add && add.geocodes > 0 ? Math.floor(add.geocodes) : 0);
  const elements = current.elements + (add && add.elements > 0 ? Math.floor(add.elements) : 0);
  await writeRouteCache(env, usageCacheKey(tenantId, day), {
    kind: 'usage',
    geocodes,
    elements,
    expiresAt: new Date(now + USAGE_TTL_MS).toISOString(),
  });
  return { geocodes, elements };
}

export function overRouteQuota(usage, add) {
  const geo = (usage && usage.geocodes) || 0;
  const elements = (usage && usage.elements) || 0;
  const nextGeo = geo + ((add && add.geocodes) || 0);
  const nextElements = elements + ((add && add.elements) || 0);
  if (nextGeo > GEOCODE_DAILY_CAP) return true;
  if (nextElements > MATRIX_DAILY_CAP) return true;
  return false;
}

export async function cleanupExpiredRouteCache(env, nowMs) {
  const now = nowMs == null ? Date.now() : nowMs;
  const auth = await headers(env);
  let deleted = 0;
  let pageToken = '';
  let pages = 0;
  do {
    const url = routeCacheCollection(env) + '?pageSize=100' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    const res = await fetch(url, { headers: auth });
    if (res.status === 404) return { deleted };
    if (!res.ok) return { deleted, error: res.status };
    const data = await res.json().catch(() => ({}));
    for (const doc of data.documents || []) {
      const fields = doc.fields || {};
      const expires = decodeValue(fields.expiresAt);
      const at = Date.parse(expires || '');
      if (!doc.name || !Number.isFinite(at) || at > now) continue;
      const del = await fetch('https://firestore.googleapis.com/v1/' + doc.name, {
        method: 'DELETE',
        headers: { Authorization: auth.Authorization },
      });
      if (del.ok || del.status === 404) deleted += 1;
      if (deleted >= 200) return { deleted };
    }
    pageToken = data.nextPageToken || '';
    pages += 1;
  } while (pageToken && pages < 5);
  return { deleted };
}
