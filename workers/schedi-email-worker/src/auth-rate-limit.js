/**
 * Sign-in limits for /auth/tenant and /auth/agency (also the reset routes that
 * call the same helper). One Durable Object named "auth" holds every counter,
 * so the counts are the same in every data centre. The Workers ratelimit
 * binding is per location and was returning success for every attempt.
 *
 * Keys: route + IP (10 / 60s) and route + sha256(normalized email) (5 / 60s).
 * The email itself is never stored or logged. If the object is missing or
 * throws, the check fails open and logs a fixed line.
 */
const WINDOW_MS = 60 * 1000;
const AUTH_IP_LIMIT = 10;
const AUTH_EMAIL_LIMIT = 5;
const OBJECT_NAME = 'auth';

function normalizeChecks(checks) {
  const out = [];
  const seen = new Set();
  const list = Array.isArray(checks) ? checks : [];
  for (const check of list) {
    const dimension = check && check.dimension === 'email' ? 'email' : (check && check.dimension === 'ip' ? 'ip' : '');
    if (!dimension) continue;
    const key = String(check.key || '').slice(0, 200);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      dimension,
      limit: dimension === 'email' ? AUTH_EMAIL_LIMIT : AUTH_IP_LIMIT,
    });
  }
  return out.slice(0, 4);
}

function freshTimes(raw, nowMs) {
  const prev = Array.isArray(raw) ? raw : [];
  return prev.filter((t) => {
    const n = Number(t);
    return Number.isFinite(n) && nowMs - n < WINDOW_MS;
  });
}

export async function hitAuthLimits(storage, checks, now) {
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const run = async (txn) => {
    const blocked = [];
    let retryAfter = 1;
    for (const check of normalizeChecks(checks)) {
      const prev = await txn.get(check.key);
      const times = freshTimes(prev, nowMs);
      if (times.length >= check.limit) {
        const oldest = times.reduce((min, t) => Math.min(min, Number(t)), nowMs);
        const wait = Math.min(60, Math.max(1, Math.ceil((oldest + WINDOW_MS - nowMs) / 1000)));
        if (wait > retryAfter) retryAfter = wait;
        blocked.push(check.dimension);
        if (times.length) await txn.put(check.key, times);
        else await txn.delete(check.key);
      } else {
        times.push(nowMs);
        await txn.put(check.key, times);
      }
    }
    if (blocked.length) return { ok: false, retryAfter, limits: blocked };
    return { ok: true };
  };
  if (storage && typeof storage.transaction === 'function') return storage.transaction(run);
  return run(storage);
}

async function pruneExpired(storage, nowMs) {
  if (!storage || typeof storage.list !== 'function') return;
  let cursor = '';
  try {
    const saved = await storage.get('pruneCursor');
    cursor = typeof saved === 'string' ? saved : '';
  } catch (e) {
    return;
  }
  let listed;
  try {
    const opts = { limit: 100 };
    if (cursor) opts.startAfter = cursor;
    listed = await storage.list(opts);
  } catch (e) {
    return;
  }
  if (!listed || typeof listed[Symbol.iterator] !== 'function') return;
  const entries = [];
  for (const entry of listed) entries.push(entry);
  let last = '';
  for (const entry of entries) {
    const key = entry && entry[0];
    const value = entry && entry[1];
    if (!key || key === 'pruneCursor') continue;
    last = String(key);
    if (String(key).startsWith('session:')) {
      const exp = value && typeof value === 'object' ? Number(value.exp) : 0;
      if (!exp || exp <= nowMs) {
        try { await storage.delete(key); } catch (e) { /* keep going */ }
      }
      continue;
    }
    if (!freshTimes(value, nowMs).length) {
      try { await storage.delete(key); } catch (e) { /* keep going */ }
    }
  }
  try {
    if (entries.length < 100) await storage.put('pruneCursor', '');
    else if (last) await storage.put('pruneCursor', last);
  } catch (e) { /* ignore */ }
}

export class AuthRateLimit {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const storage = this.ctx && this.ctx.storage;
    const url = new URL(request.url);
    if (url.pathname === '/session') return handleSession(storage, request);
    const now = Date.now();
    await pruneExpired(storage, now);
    let body = {};
    try { body = await request.json(); } catch (e) { body = {}; }
    const result = await hitAuthLimits(storage, body && body.checks, now);
    return Response.json(result);
  }
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function routeScope(route) {
  return String(route || 'auth').replace(/[^a-z0-9/_-]/gi, '').slice(0, 40) || 'auth';
}

export function withRetryAfter(response, retryAfter) {
  const headers = new Headers(response.headers);
  const seconds = Math.min(60, Math.max(1, Math.round(Number(retryAfter) || 60)));
  headers.set('Retry-After', String(seconds));
  return new Response(response.body, { status: response.status, headers });
}

/**
 * Returns { ok: true } or { ok: false, retryAfter }. Fails open when the
 * Durable Object binding is missing or the call throws. Callers must not
 * log the email or the password.
 */
export async function authRateLimit(env, { route, ip, email }) {
  const scope = routeScope(route);
  const ns = env && env.AUTH_RATE_LIMIT;
  if (!ns || typeof ns.getByName !== 'function') {
    console.warn('auth rate limit unavailable');
    return { ok: true };
  }
  const checks = [{
    key: scope + '|ip:' + String(ip || 'unknown').slice(0, 64),
    dimension: 'ip',
  }];
  const normalized = String(email || '').trim().toLowerCase();
  if (normalized) {
    const hash = await sha256Hex(normalized);
    checks.push({ key: scope + '|email:' + hash, dimension: 'email' });
  }
  try {
    const stub = ns.getByName(OBJECT_NAME);
    const response = await stub.fetch('https://auth-rate-limit/hit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ checks }),
    });
    if (!response || !response.ok) {
      console.warn('auth rate limit unavailable');
      return { ok: true };
    }
    const result = await response.json();
    if (!result || typeof result.ok !== 'boolean') {
      console.warn('auth rate limit unavailable');
      return { ok: true };
    }
    if (result.ok) return { ok: true };
    const dimensions = Array.isArray(result.limits)
      ? result.limits.filter((dimension) => dimension === 'ip' || dimension === 'email')
      : [];
    if (!dimensions.length) console.log('auth rate limit ' + scope);
    for (const dimension of dimensions) console.log('auth rate limit ' + scope + ' ' + dimension);
    const retryAfter = Math.min(60, Math.max(1, Math.round(Number(result.retryAfter) || 60)));
    return { ok: false, retryAfter };
  } catch (e) {
    console.warn('auth rate limit unavailable');
    return { ok: true };
  }
}

function durableNamespace(env) {
  const ns = env && env.AUTH_RATE_LIMIT;
  if (!ns || typeof ns.getByName !== 'function') return null;
  return ns;
}

function sessionRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const role = raw.role === 'agency' ? 'agency' : (raw.role === 'owner' ? 'owner' : '');
  if (!role) return null;
  const exp = Number(raw.exp);
  if (!Number.isFinite(exp)) return null;
  const email = String(raw.email || '').trim().toLowerCase().slice(0, 200);
  const tenantId = String(raw.tenantId || '').trim().slice(0, 80);
  if (role === 'owner' && !tenantId) return null;
  return { exp: exp, role: role, email: email, tenantId: tenantId };
}

async function sessionStub(env, body) {
  const ns = durableNamespace(env);
  if (!ns) return null;
  try {
    const stub = ns.getByName(OBJECT_NAME);
    const response = await stub.fetch('https://auth-rate-limit/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response || !response.ok) return null;
    return await response.json();
  } catch (e) {
    return null;
  }
}

// Used when AUTH_KV refuses writes (daily write limit). The same Durable Object
// that counts sign-in attempts stores the session. Rate-limit keys stay arrays
// of timestamps; session keys are skipped by that pruner until they expire.
export async function putDurableSession(env, token, record) {
  const saved = sessionRecord(record);
  if (!saved || !/^[a-f0-9]{64}$/.test(String(token || ''))) return false;
  const result = await sessionStub(env, { op: 'put', token: token, record: saved });
  return !!(result && result.ok);
}

export async function readDurableSession(env, token) {
  if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return null;
  const result = await sessionStub(env, { op: 'get', token: token });
  if (!result || !result.ok) return null;
  return sessionRecord(result.record);
}

export async function deleteDurableSession(env, token) {
  if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return;
  await sessionStub(env, { op: 'delete', token: token });
}

async function handleSession(storage, request) {
  const now = Date.now();
  await pruneExpired(storage, now);
  let body = {};
  try { body = await request.json(); } catch (e) { body = {}; }
  const token = String(body.token || '');
  if (!/^[a-f0-9]{64}$/.test(token) || !storage) {
    return Response.json({ ok: false }, { status: 400 });
  }
  const key = 'session:' + token;
  if (body.op === 'delete') {
    try { await storage.delete(key); } catch (e) { /* already gone */ }
    return Response.json({ ok: true });
  }
  if (body.op === 'get') {
    let row = null;
    try { row = await storage.get(key); } catch (e) { row = null; }
    const record = sessionRecord(row);
    if (!record || record.exp <= now) return Response.json({ ok: false });
    return Response.json({ ok: true, record: record });
  }
  const record = sessionRecord(body.record);
  if (!record || record.exp <= now) return Response.json({ ok: false }, { status: 400 });
  try {
    await storage.put(key, record);
  } catch (e) {
    return Response.json({ ok: false }, { status: 500 });
  }
  return Response.json({ ok: true });
}

export async function rejectIfAuthLimited(env, json, origin, input) {
  const decision = await authRateLimit(env, input);
  if (decision.ok) return null;
  return withRetryAfter(json({ ok: false, error: 'rate_limited' }, 429, origin), decision.retryAfter);
}
