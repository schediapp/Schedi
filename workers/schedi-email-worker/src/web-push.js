/**
 * Web Push (RFC 8030) with VAPID (RFC 8292) and aes128gcm payload encryption (RFC 8291 / RFC 8188).
 * Uses the Cloudflare Workers Web Crypto API only. No Node packages.
 * Never log subscription keys, VAPID private keys, or payload plaintext.
 */

const te = new TextEncoder();
const td = new TextDecoder();

export function b64urlEncode(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < view.length; i++) bin += String.fromCharCode(view[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function b64urlDecode(value) {
  const raw = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = raw.length % 4 === 0 ? '' : '='.repeat(4 - (raw.length % 4));
  const bin = atob(raw + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function u32be(n) {
  return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
}

async function hkdf(ikm, salt, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8
  );
  return new Uint8Array(bits);
}

function vapidConfigured(env) {
  const pub = String((env && env.VAPID_PUBLIC_KEY) || '').trim();
  const priv = String((env && env.VAPID_PRIVATE_KEY) || '').trim();
  return !!(pub && priv);
}

export function vapidPublicKey(env) {
  return String((env && env.VAPID_PUBLIC_KEY) || '').trim();
}

export function vapidSubject(env) {
  const raw = String((env && env.VAPID_SUBJECT) || '').trim();
  if (raw) return raw;
  return 'mailto:hello@schedi.app';
}

function uncompressedPublic(raw) {
  const bytes = raw instanceof Uint8Array ? raw : b64urlDecode(raw);
  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error('invalid_p256_public');
  return bytes;
}

async function importEcdhPrivateFromVapid(publicKeyB64, privateKeyB64) {
  const pub = uncompressedPublic(publicKeyB64);
  const d = b64urlDecode(privateKeyB64);
  if (d.length !== 32) throw new Error('invalid_vapid_private');
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    d: b64urlEncode(d),
    x: b64urlEncode(pub.slice(1, 33)),
    y: b64urlEncode(pub.slice(33, 65)),
    ext: true,
  };
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

/**
 * Build a VAPID Authorization header for one push endpoint.
 * JWT: ES256, aud = origin of the endpoint, exp ~12h, sub = VAPID subject.
 */
export async function vapidAuthorization(env, endpoint, nowMs) {
  if (!vapidConfigured(env)) throw new Error('vapid_not_configured');
  const publicKey = vapidPublicKey(env);
  const origin = new URL(String(endpoint)).origin;
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const header = b64urlEncode(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = b64urlEncode(te.encode(JSON.stringify({
    aud: origin,
    exp: Math.floor(now / 1000) + 12 * 60 * 60,
    sub: vapidSubject(env),
  })));
  const signingInput = header + '.' + payload;
  const key = await importEcdhPrivateFromVapid(publicKey, env.VAPID_PRIVATE_KEY);
  const sig = new Uint8Array(await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    te.encode(signingInput)
  ));
  const jwt = signingInput + '.' + b64urlEncode(sig);
  return 'vapid t=' + jwt + ', k=' + publicKey;
}

export function parseVapidJwt(jwt) {
  const parts = String(jwt || '').split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(td.decode(b64urlDecode(parts[0])));
    const payload = JSON.parse(td.decode(b64urlDecode(parts[1])));
    return { header, payload, signature: b64urlDecode(parts[2]), signingInput: parts[0] + '.' + parts[1] };
  } catch (_) {
    return null;
  }
}

/**
 * RFC 8291 aes128gcm encryption.
 * subscription.keys.p256dh and .auth are base64url.
 * Returns the raw body (salt || rs || idlen || as_public || ciphertext).
 */
export async function encryptAes128gcm(plaintext, p256dh, auth, opts) {
  const uaPublic = uncompressedPublic(p256dh);
  const authSecret = b64urlDecode(auth);
  if (authSecret.length < 16) throw new Error('invalid_auth_secret');
  const asKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: uaKey },
    asKeys.privateKey,
    256
  ));
  const keyInfo = concatBytes([
    te.encode('WebPush: info'),
    new Uint8Array([0]),
    uaPublic,
    asPublic,
  ]);
  const ikm = await hkdf(ecdhSecret, authSecret, keyInfo, 32);
  const salt = (opts && opts.salt) ? opts.salt : crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, salt, concatBytes([te.encode('Content-Encoding: aes128gcm'), new Uint8Array([0])]), 16);
  const nonce = await hkdf(ikm, salt, concatBytes([te.encode('Content-Encoding: nonce'), new Uint8Array([0])]), 12);
  const plain = typeof plaintext === 'string' ? te.encode(plaintext) : new Uint8Array(plaintext);
  const padded = concatBytes([plain, new Uint8Array([2])]);
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, padded));
  const rs = (opts && opts.recordSize) || 4096;
  return concatBytes([salt, u32be(rs), new Uint8Array([asPublic.length]), asPublic, cipher]);
}

/** Decrypt an aes128gcm body with the subscriber private key. Used by tests. */
export async function decryptAes128gcm(body, uaPrivateKey, uaPublicRaw, auth) {
  const buf = body instanceof Uint8Array ? body : new Uint8Array(body);
  if (buf.length < 16 + 4 + 1 + 65 + 16) throw new Error('truncated');
  const salt = buf.slice(0, 16);
  const idlen = buf[20];
  const asPublic = buf.slice(21, 21 + idlen);
  const cipher = buf.slice(21 + idlen);
  const uaPublic = uncompressedPublic(uaPublicRaw);
  const authSecret = b64urlDecode(auth);
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: asKey },
    uaPrivateKey,
    256
  ));
  const keyInfo = concatBytes([
    te.encode('WebPush: info'),
    new Uint8Array([0]),
    uaPublic,
    asPublic,
  ]);
  const ikm = await hkdf(ecdhSecret, authSecret, keyInfo, 32);
  const cek = await hkdf(ikm, salt, concatBytes([te.encode('Content-Encoding: aes128gcm'), new Uint8Array([0])]), 16);
  const nonce = await hkdf(ikm, salt, concatBytes([te.encode('Content-Encoding: nonce'), new Uint8Array([0])]), 12);
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const padded = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aesKey, cipher));
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  if (end < 0 || padded[end] !== 2) throw new Error('bad_padding');
  return padded.slice(0, end);
}

export function isExpiredPushStatus(status) {
  return status === 404 || status === 410;
}

/**
 * Encrypt and POST one Web Push message.
 * Returns { ok, status, expired }.
 */
export async function sendWebPush(env, subscription, payload, opts) {
  if (!vapidConfigured(env)) return { ok: false, status: 0, expired: false, error: 'vapid_not_configured' };
  const endpoint = String((subscription && subscription.endpoint) || '').trim();
  const keys = (subscription && subscription.keys) || {};
  const p256dh = String(keys.p256dh || '').trim();
  const auth = String(keys.auth || '').trim();
  if (!endpoint || !p256dh || !auth) return { ok: false, status: 0, expired: false, error: 'invalid_subscription' };
  const bodyText = typeof payload === 'string' ? payload : JSON.stringify(payload || {});
  let encrypted;
  try {
    encrypted = await encryptAes128gcm(bodyText, p256dh, auth);
  } catch (err) {
    return { ok: false, status: 0, expired: false, error: 'encrypt_failed' };
  }
  let authorization;
  try {
    authorization = await vapidAuthorization(env, endpoint, opts && opts.nowMs);
  } catch (err) {
    return { ok: false, status: 0, expired: false, error: 'vapid_sign_failed' };
  }
  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String((opts && opts.ttl) || 86400),
        Urgency: (opts && opts.urgency) || 'high',
      },
      body: encrypted,
    });
  } catch (err) {
    return { ok: false, status: 0, expired: false, error: 'network' };
  }
  const expired = isExpiredPushStatus(res.status);
  return { ok: res.ok || res.status === 201, status: res.status, expired };
}

export { vapidConfigured };
