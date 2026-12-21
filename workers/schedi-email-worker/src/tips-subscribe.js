/**
 * Public "Schedi Booking Tips" opt-in.
 * POST /api/tips/subscribe adds the address to the Resend audience in
 * RESEND_TIPS_AUDIENCE_ID. No welcome email and no backfill of existing users.
 */
import { clientIp, rateLimitOk } from './rate-limit.js';

export const TIPS_SUBSCRIBE_PATH = '/api/tips/subscribe';
export const TIPS_LOCAL_LIMIT = 6;

const EMAIL_MAX = 254;
const NAME_MAX = 80;
const HONEYPOT_FIELDS = ['website', 'company'];

/**
 * Strict mailbox check: one @, a dotted domain, no spaces, and a 254-character cap.
 * Returns the lowercased address, or '' when the value is empty or invalid.
 */
export function normalizeTipsEmail(value) {
  const email = String(value == null ? '' : value).trim().toLowerCase();
  if (!email || email.length > EMAIL_MAX) return '';
  if (email.includes('..') || email.startsWith('.') || email.includes('.@') || email.includes('@.')) return '';
  if (!/^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(email)) {
    return '';
  }
  return email;
}

function honeypotFilled(body) {
  return HONEYPOT_FIELDS.some((key) => String((body && body[key]) || '').trim());
}

function alreadySubscribed(status, payload) {
  if (status === 409) return true;
  const message = String((payload && (payload.message || payload.error || payload.name)) || '').toLowerCase();
  return (status === 422 || status === 400) && (message.includes('already') || message.includes('exist'));
}

function firstName(body) {
  return String((body && (body.first_name || body.firstName)) || '').trim().slice(0, NAME_MAX);
}

export async function handleTipsSubscribeHttp(request, env, origin, deps) {
  const json = deps.json;
  if (request.method === 'OPTIONS') {
    if (origin && !deps.isAllowedOrigin(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: deps.corsHeaders(origin) });
  }
  if (origin && !deps.isAllowedOrigin(origin)) return json({ ok: false, error: 'origin_not_allowed' }, 403, origin);
  if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405, origin);

  const ip = clientIp(request);
  const allowed = await rateLimitOk(env && env.RL_TIPS, ip, TIPS_LOCAL_LIMIT, 'tips');
  if (!allowed) return json({ ok: false, error: 'rate_limited' }, 429, origin);

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ ok: false, error: 'invalid_json' }, 400, origin);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ ok: false, error: 'invalid_json' }, 400, origin);
  }

  // Bots that fill the hidden field get a quiet success and never reach Resend.
  if (honeypotFilled(body)) return json({ ok: true }, 200, origin);

  const email = normalizeTipsEmail(body.email);
  if (!email) return json({ ok: false, error: 'invalid_email' }, 400, origin);

  const audienceId = String((env && env.RESEND_TIPS_AUDIENCE_ID) || '').trim();
  const apiKey = String((env && env.RESEND_API_KEY) || '').trim();
  if (!audienceId || !apiKey) return json({ ok: false, error: 'subscribe_unavailable' }, 500, origin);

  const payload = { email, unsubscribed: false };
  const name = firstName(body);
  if (name) payload.first_name = name;

  let res;
  try {
    res = await fetch('https://api.resend.com/audiences/' + encodeURIComponent(audienceId) + '/contacts', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch (_) {
    return json({ ok: false, error: 'subscribe_failed' }, 502, origin);
  }

  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    data = null;
  }

  if (res.ok || alreadySubscribed(res.status, data)) return json({ ok: true }, 200, origin);
  return json({ ok: false, error: 'subscribe_failed' }, 502, origin);
}
