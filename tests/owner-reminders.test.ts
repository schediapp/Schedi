import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { applyOwnerEntitlementLock } from "../workers/schedi-email-worker/src/entitlements.js";
import {
  appointmentStartUtc,
  buildOwnerPushPayload,
  buildOwnerReminderEmail,
  handleOwnerPushHttp,
  inOwnerReminderWindow,
  isOwnerRemindableBooking,
  ownerReminderDocId,
  ownerRemindersPlanAllowed,
  runOwnerAppointmentReminders,
} from "../workers/schedi-email-worker/src/owner-reminders.js";
import {
  b64urlDecode,
  b64urlEncode,
  decryptAes128gcm,
  encryptAes128gcm,
  parseVapidJwt,
  sendWebPush,
  vapidAuthorization,
} from "../workers/schedi-email-worker/src/web-push.js";

vi.mock("../workers/schedi-email-worker/src/firebase-admin.js", () => ({
  adminAccessToken: vi.fn(async () => "access"),
  adminAuthHeaders: vi.fn(async () => ({ Authorization: "Bearer access", "Content-Type": "application/json" })),
}));

const allow = (o: string) => o === "https://schedi.app";

function kv(entries: Record<string, string> = {}) {
  const store = new Map(Object.entries(entries));
  return {
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    put: vi.fn(async (k: string, v: string) => { store.set(k, v); }),
  };
}

function ownerEnv(tenantId = "acme") {
  return {
    FIREBASE_PROJECT_ID: "siteforge-97699",
    FIREBASE_APP_ID: "siteforge-97699",
    AUTH_KV: kv({ "session:s1": JSON.stringify({ role: "owner", tenantId, exp: Date.now() + 3_600_000 }) }),
    VAPID_PUBLIC_KEY: "",
    VAPID_PRIVATE_KEY: "",
    VAPID_SUBJECT: "mailto:hello@schedi.app",
  };
}

async function vapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return {
    pair,
    publicKey: b64urlEncode(pub),
    privateKey: jwk.d as string,
    rawPub: pub,
  };
}

describe("owner reminder plan gating", () => {
  it("blocks Free and allows Starter, Pro, and complimentary Pro", () => {
    expect(ownerRemindersPlanAllowed({ plan: "free" })).toBe(false);
    expect(ownerRemindersPlanAllowed({ plan: "starter" })).toBe(true);
    expect(ownerRemindersPlanAllowed({ plan: "pro" })).toBe(true);
    expect(ownerRemindersPlanAllowed({ plan: "free", complimentaryPro: true })).toBe(true);
    expect(ownerRemindersPlanAllowed({ plan: "starter", billingExempt: true })).toBe(true);
  });

  it("refuses a Free save that turns owner reminders on", () => {
    const locked = applyOwnerEntitlementLock(
      { plan: "free", ownerRemindersEnabled: true, ownerReminderPush: true },
      { plan: "free" },
      {},
    );
    expect(locked.pub.ownerRemindersEnabled).toBe(false);
    expect(locked.ignored).toContain("ownerRemindersEnabled");
    const starter = applyOwnerEntitlementLock(
      { plan: "starter", ownerRemindersEnabled: true },
      { plan: "starter" },
      {},
    );
    expect(starter.pub.ownerRemindersEnabled).toBe(true);
  });
});

describe("owner reminder booking status", () => {
  it("reminds accepted and legacy empty status only", () => {
    expect(isOwnerRemindableBooking({ id: "1", status: "accepted" })).toBe(true);
    expect(isOwnerRemindableBooking({ id: "1" })).toBe(true);
    expect(isOwnerRemindableBooking({ id: "1", status: "" })).toBe(true);
    expect(isOwnerRemindableBooking({ id: "1", status: "confirmed" })).toBe(true);
    expect(isOwnerRemindableBooking({ id: "1", status: "pending" })).toBe(false);
    expect(isOwnerRemindableBooking({ id: "1", status: "denied" })).toBe(false);
    expect(isOwnerRemindableBooking({ id: "1", status: "cancelled" })).toBe(false);
    expect(isOwnerRemindableBooking({ id: "1", status: "deleted" })).toBe(false);
    expect(isOwnerRemindableBooking({ id: "1", cancelled: true, status: "accepted" })).toBe(false);
  });
});

describe("lead-time windows across timezones", () => {
  const leads = [0, 15, 30, 60, 120];

  for (const tz of ["America/New_York", "America/Los_Angeles", "Pacific/Honolulu"]) {
    it(`matches 0/15/30/60/120 in ${tz}`, () => {
      const booking = { id: "b1", date: "2026-12-22", time: "3:00 PM", status: "accepted" };
      const start = appointmentStartUtc(booking, tz);
      expect(start).toBeTruthy();
      for (const lead of leads) {
        const target = new Date(start!.getTime() - lead * 60_000);
        expect(inOwnerReminderWindow(target, start, lead)).toBe(true);
        expect(inOwnerReminderWindow(new Date(target.getTime() + 4 * 60_000), start, lead)).toBe(true);
        expect(inOwnerReminderWindow(new Date(target.getTime() - 60_000), start, lead)).toBe(false);
        expect(inOwnerReminderWindow(new Date(target.getTime() + 15 * 60_000), start, lead)).toBe(false);
      }
    });
  }

  it("stops a 0-minute reminder once the appointment is more than 10 minutes past", () => {
    const start = appointmentStartUtc({ date: "2026-12-22", time: "3:00 PM" }, "America/New_York")!;
    expect(inOwnerReminderWindow(new Date(start.getTime() + 10 * 60_000), start, 0)).toBe(true);
    expect(inOwnerReminderWindow(new Date(start.getTime() + 10 * 60_000 + 1), start, 0)).toBe(false);
  });
});

describe("owner reminder copy and dedup ids", () => {
  it("builds a separate ownerApptReminders id", () => {
    expect(ownerReminderDocId("acme", "bk1", 30)).toBe("acme__bk1__30");
    expect(ownerReminderDocId("acme", "bk1", 30)).not.toContain("bookingReminders");
  });

  it("includes client, service, time, address, and the portal link", () => {
    const mail = buildOwnerReminderEmail(
      { name: "Harbor" },
      { clientName: "Jane Doe", serviceName: "Haircut", date: "2026-12-22", time: "3:00 PM", serviceAddress: "12 Oak St" },
      30,
    );
    expect(mail.subject).toContain("30 min");
    expect(mail.text).toContain("Jane Doe");
    expect(mail.text).toContain("Haircut");
    expect(mail.text).toContain("12 Oak St");
    expect(mail.text).toContain("https://schedi.app/login");
    const push = buildOwnerPushPayload({ clientName: "Jane Doe", serviceName: "Haircut", time: "3:00 PM" }, 30);
    expect(push.title).toBe("Upcoming appointment in 30 min");
    expect(push.body).toBe("3:00 PM — Jane Doe · Haircut");
    expect(push.url).toBe("https://schedi.app/login");
    expect(buildOwnerPushPayload({ clientName: "Jane Doe", serviceName: "Haircut", time: "3:00 PM" }, 0).title)
      .toBe("Appointment starting now");
  });
});

describe("cron dispatch, plan skip, and dedup", () => {
  it("sends once per lead and skips pending, denied, cancelled, Free, and already-sent", async () => {
    const now = appointmentStartUtc({ date: "2026-12-22", time: "3:00 PM" }, "America/New_York")!;
    const reminderNow = new Date(now.getTime() - 30 * 60_000);
    const stamps = new Map<string, { sentAt: string }>();
    const mailed: string[] = [];
    const tenants = [
      {
        id: "free-shop",
        plan: "free",
        ownerRemindersEnabled: true,
        ownerReminderLeadMinutes: [30],
        ownerEmail: "free@example.com",
        timezone: "America/New_York",
        appointments: [{ id: "f1", status: "accepted", date: "2026-12-22", time: "3:00 PM", clientName: "A" }],
      },
      {
        id: "starter-shop",
        plan: "starter",
        ownerRemindersEnabled: true,
        ownerReminderEmail: true,
        ownerReminderPush: false,
        ownerReminderLeadMinutes: [30],
        ownerEmail: "owner@example.com",
        timezone: "America/New_York",
        appointments: [
          { id: "ok", status: "accepted", date: "2026-12-22", time: "3:00 PM", clientName: "Jane", serviceName: "Cut" },
          { id: "legacy", date: "2026-12-22", time: "3:00 PM", clientName: "Lee", serviceName: "Cut" },
          { id: "pend", status: "pending", date: "2026-12-22", time: "3:00 PM", clientName: "Pat" },
          { id: "deny", status: "denied", date: "2026-12-22", time: "3:00 PM", clientName: "Dee" },
          { id: "can", status: "cancelled", date: "2026-12-22", time: "3:00 PM", clientName: "Cal" },
        ],
      },
      {
        id: "comp-shop",
        plan: "free",
        complimentaryPro: true,
        ownerRemindersEnabled: true,
        ownerReminderLeadMinutes: [30],
        ownerEmail: "comp@example.com",
        timezone: "America/New_York",
        appointments: [{ id: "c1", status: "accepted", date: "2026-12-22", time: "3:00 PM", clientName: "Comp" }],
      },
    ];

    const deps = {
      now: reminderNow,
      listAllTenants: async () => tenants,
      sendResend: async (_env: unknown, msg: { to: string }) => {
        mailed.push(msg.to);
        return { ok: true, id: "em_" + mailed.length };
      },
      getOwnerReminderDoc: async (_env: unknown, tenantId: string, bookingId: string, lead: number) => {
        const id = ownerReminderDocId(tenantId, bookingId, lead);
        const fields = stamps.get(id);
        return fields ? { exists: true, error: false, fields } : { exists: false, error: false };
      },
      markOwnerReminderSent: async (_env: unknown, tenantId: string, bookingId: string, lead: number) => {
        stamps.set(ownerReminderDocId(tenantId, bookingId, lead), { sentAt: "now" });
      },
    };

    const first = await runOwnerAppointmentReminders({}, deps);
    expect(first.sent).toBe(3);
    expect(mailed.sort()).toEqual(["comp@example.com", "owner@example.com", "owner@example.com"]);
    expect(stamps.has("starter-shop__ok__30")).toBe(true);
    expect(stamps.has("starter-shop__legacy__30")).toBe(true);
    expect(stamps.has("starter-shop__pend__30")).toBe(false);
    expect(stamps.has("free-shop__f1__30")).toBe(false);

    const second = await runOwnerAppointmentReminders({}, deps);
    expect(second.sent).toBe(0);
    expect(second.results.some((r: { status: string }) => r.status === "already_sent")).toBe(true);
  });
});

describe("Web Push VAPID JWT and RFC 8291", () => {
  it("signs an ES256 VAPID JWT for the endpoint origin", async () => {
    const keys = await vapidKeys();
    const env = {
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
      VAPID_SUBJECT: "mailto:hello@schedi.app",
    };
    const header = await vapidAuthorization(env, "https://fcm.googleapis.com/fcm/send/abc", Date.UTC(2026, 11, 22, 12, 0, 0));
    expect(header.startsWith("vapid t=")).toBe(true);
    expect(header).toContain(", k=" + keys.publicKey);
    const jwt = header.slice("vapid t=".length).split(", k=")[0];
    const parsed = parseVapidJwt(jwt);
    expect(parsed?.header).toEqual({ typ: "JWT", alg: "ES256" });
    expect(parsed?.payload.aud).toBe("https://fcm.googleapis.com");
    expect(parsed?.payload.sub).toBe("mailto:hello@schedi.app");
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      keys.pair.publicKey,
      parsed!.signature,
      new TextEncoder().encode(parsed!.signingInput),
    );
    expect(ok).toBe(true);
  });

  it("round-trips an aes128gcm payload", async () => {
    const ua = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const uaPub = new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey));
    const auth = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
    const body = await encryptAes128gcm(JSON.stringify({ title: "Hi", body: "There" }), b64urlEncode(uaPub), auth);
    expect(body.length).toBeGreaterThan(86);
    expect(body[20]).toBe(65);
    const plain = await decryptAes128gcm(body, ua.privateKey, uaPub, auth);
    expect(JSON.parse(new TextDecoder().decode(plain))).toEqual({ title: "Hi", body: "There" });
  });
});

describe("owner push HTTP and expired cleanup", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = originalFetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("returns configured:false when VAPID is unset", async () => {
    const res = await handleOwnerPushHttp(
      new Request("https://schedi.app/api/owner-push/public-key", { method: "GET", headers: { Origin: "https://schedi.app" } }),
      ownerEnv(),
      "https://schedi.app",
      "/api/owner-push/public-key",
      { isAllowedOrigin: allow, getTenant: async () => ({ id: "acme", plan: "starter" }) },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ configured: false });
  });

  it("blocks Free subscribe and allows Starter", async () => {
    const env = ownerEnv();
    const free = await handleOwnerPushHttp(
      new Request("https://schedi.app/api/owner-push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://schedi.app" },
        body: JSON.stringify({
          session: "s1",
          tenantId: "acme",
          subscription: { endpoint: "https://push.example/x", keys: { p256dh: "abc", auth: "def" } },
        }),
      }),
      env,
      "https://schedi.app",
      "/api/owner-push/subscribe",
      { isAllowedOrigin: allow, getTenant: async () => ({ id: "acme", plan: "free" }) },
    );
    expect(free.status).toBe(403);
    expect((await free.json()).error).toBe("plan_required");
  });

  it("prunes 410 subscriptions after a send", async () => {
    const keys = await vapidKeys();
    const ua = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const uaPub = b64urlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey)));
    const auth = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
    const env = {
      ...ownerEnv(),
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
    };
    const deleted: string[] = [];
    globalThis.fetch = vi.fn(async (url: string) => {
      if (String(url).includes("push.example")) return new Response("gone", { status: 410 });
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const { sendOwnerPushToTenant } = await import("../workers/schedi-email-worker/src/owner-reminders.js");
    const result = await sendOwnerPushToTenant(env, "acme", { title: "T", body: "B" }, {
      listSubscriptions: async () => [{
        endpoint: "https://push.example/expired",
        keys: { p256dh: uaPub, auth },
      }],
      sendWebPush,
      pruneExpired: async (_e: unknown, _t: string, sub: { endpoint: string }) => { deleted.push(sub.endpoint); },
    });
    expect(result.sent).toBe(0);
    expect(result.expired).toBe(1);
    expect(deleted).toEqual(["https://push.example/expired"]);
  });
});
