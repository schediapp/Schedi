import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../workers/schedi-email-worker/src/firebase-admin.js", () => ({
  adminAccessToken: vi.fn(async () => "access"),
  adminAuthHeaders: vi.fn(async () => ({ Authorization: "Bearer access", "Content-Type": "application/json" })),
}));

import { readSession } from "../workers/schedi-email-worker/src/owner-auth.js";
import { persistTenantAppointments } from "../workers/schedi-email-worker/src/private-bookings.js";
import {
  buildDecisionMail,
  buildGlassesFeed,
  formatWhen,
  handleGlassesHttp,
  hashGlassesToken,
} from "../workers/schedi-email-worker/src/glasses-api.js";

const TENANT = "axeldelcidphotography";
const PEPPER = "test-pepper";

function kv(entries: Record<string, string> = {}) {
  const store = new Map(Object.entries(entries));
  return {
    store,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => { store.set(key, value); }),
    delete: vi.fn(async (key: string) => { store.delete(key); }),
  };
}

function booking(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    tenantId: TENANT,
    manageToken: ("mt" + id + "xxxxxxxxxxxxxxxx").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24),
    clientName: "Luis Ortega",
    clientEmail: "luis.ortega@example.com",
    clientPhone: "555-0100",
    serviceName: "Portrait session",
    date: "2026-12-09",
    time: "3:00 PM",
    status: "pending",
    durationMins: 60,
    paymentMethod: "later",
    paymentStatus: "UNPAID",
    notes: "Outdoor light, bring the navy backdrop",
    createdAt: "2026-12-01T15:00:00.000Z",
    ...extra,
  };
}

function tenant(appointments: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  return {
    id: TENANT,
    name: "Axel Del Cid Photography",
    slug: "axeldelcidphotography",
    timezone: "America/New_York",
    plan: "pro",
    ownerEmail: "axel@example.com",
    notifications: { emailConfirmations: true, replyTo: "axel@example.com" },
    appointments,
    ...extra,
  };
}

function sessionEnv(store = kv()) {
  store.store.set("session:owner-session", JSON.stringify({
    role: "owner",
    tenantId: TENANT,
    exp: Date.now() + 60 * 60 * 1000,
  }));
  return {
    AUTH_KV: store,
    AUTH_PEPPER: PEPPER,
    FIREBASE_API_KEY: "test-key",
    FIREBASE_PROJECT_ID: "siteforge-97699",
  };
}

function request(path: string, opts: { method?: string; origin?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers = new Headers(opts.headers || {});
  if (opts.origin) headers.set("Origin", opts.origin);
  if (opts.token) headers.set("Authorization", "Bearer " + opts.token);
  if (opts.body !== undefined) headers.set("Content-Type", "application/json");
  return new Request("https://schedi.app" + path, {
    method: opts.method || (opts.body === undefined ? "GET" : "POST"),
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

describe("glasses owner token and booking decisions", () => {
  let sent: { to: string; subject: string; text: string }[];
  let sms: string[];
  let slotBodies: string[];
  let restoreFetch: typeof fetch;

  beforeEach(() => {
    sent = [];
    sms = [];
    slotBodies = [];
    restoreFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const method = (init && init.method) || "GET";
      if (target.includes("/slots") && method === "PATCH") slotBodies.push(String(init && init.body || ""));
      if (target.includes("/slots") && method === "GET") {
        return new Response(JSON.stringify({ documents: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = restoreFetch;
  });

  function deps(state: { appointments: Record<string, unknown>[] }, extra: Record<string, unknown> = {}) {
    const envHolder = extra;
    return {
      readSession,
      now: () => new Date("2026-12-09T18:00:00.000Z"),
      getTenant: async () => tenant(state.appointments, extra.tenant as Record<string, unknown> || {}),
      persist: async (_env: unknown, _id: string, appointments: Record<string, unknown>[]) => {
        state.appointments = appointments.map((item) => ({ ...item }));
        return state.appointments;
      },
      sendResend: async (_env: unknown, msg: { to: string; subject: string; text: string }) => {
        sent.push({ to: msg.to, subject: msg.subject, text: msg.text });
        if (envHolder.failMail) return { ok: false, error: "send_failed" };
        return { ok: true, id: "mail-" + sent.length };
      },
      sendSms: async (_env: unknown, hint: { bookingId: string }) => {
        sms.push(hint.bookingId);
        return { ok: true };
      },
    };
  }

  async function createToken(env: ReturnType<typeof sessionEnv>, storeDeps = deps({ appointments: [] })) {
    const res = await handleGlassesHttp(
      request("/api/glasses/token", {
        origin: "https://schedi.app",
        body: { action: "create", session: "owner-session", tenantId: TENANT },
      }),
      env,
      "/api/glasses/token",
      storeDeps,
    );
    const data = await res.json() as { ok: boolean; token: string; id: string; last4: string };
    return { res, data };
  }

  it("stores only a hash and scopes the token to the owner session", async () => {
    const store = kv();
    const env = sessionEnv(store);
    const created = await createToken(env);
    expect(created.res.status).toBe(200);
    expect(created.data.token).toMatch(/^sch_[a-f0-9]{64}$/);
    expect(created.data.last4).toBe(created.data.token.slice(-4));
    const dumped = Array.from(store.store.values()).join("\n");
    expect(dumped).not.toContain(created.data.token);
    const hash = await hashGlassesToken(created.data.token, PEPPER);
    expect(dumped).toContain(hash);

    const other = await handleGlassesHttp(
      request("/api/glasses/token", {
        origin: "https://schedi.app",
        body: { action: "create", session: "owner-session", tenantId: "someone-else" },
      }),
      env,
      "/api/glasses/token",
      deps({ appointments: [] }),
    );
    expect(other.status).toBe(403);

    const anon = await handleGlassesHttp(
      request("/api/glasses/token", {
        origin: "https://schedi.app",
        body: { action: "list", tenantId: TENANT },
      }),
      env,
      "/api/glasses/token",
      deps({ appointments: [] }),
    );
    expect(anon.status).toBe(401);

    const listed = await handleGlassesHttp(
      request("/api/glasses/token", {
        origin: "https://schedi.app",
        body: { action: "list", session: "owner-session", tenantId: TENANT },
      }),
      env,
      "/api/glasses/token",
      deps({ appointments: [] }),
    );
    const listBody = await listed.json() as { tokens: { id: string; last4: string; hash?: string }[] };
    expect(listBody.tokens.map((row) => row.last4)).toEqual([created.data.last4]);
    expect(JSON.stringify(listBody)).not.toContain(hash);

    const revoked = await handleGlassesHttp(
      request("/api/glasses/token", {
        origin: "https://schedi.app",
        body: { action: "revoke", session: "owner-session", tenantId: TENANT, id: created.data.id },
      }),
      env,
      "/api/glasses/token",
      deps({ appointments: [] }),
    );
    expect(revoked.status).toBe(200);
    const again = await handleGlassesHttp(
      request("/api/glasses/token", {
        origin: "https://schedi.app",
        body: { action: "revoke", session: "owner-session", tenantId: TENANT, id: created.data.id },
      }),
      env,
      "/api/glasses/token",
      deps({ appointments: [] }),
    );
    expect(again.status).toBe(200);
    const after = await handleGlassesHttp(
      request("/api/glasses/token", {
        origin: "https://schedi.app",
        body: { action: "list", session: "owner-session", tenantId: TENANT },
      }),
      env,
      "/api/glasses/token",
      deps({ appointments: [] }),
    );
    const afterBody = await after.json() as { tokens: { id: string; revokedAt?: string }[] };
    expect(afterBody.tokens.filter((row) => !row.revokedAt)).toEqual([]);
    expect(afterBody.tokens.some((row) => row.id === created.data.id && row.revokedAt)).toBe(true);
    expect(store.store.has("glassesTok:" + hash)).toBe(false);
    const feed = await handleGlassesHttp(
      request("/api/glasses/feed", { origin: "http://127.0.0.1:5173", token: created.data.token }),
      env,
      "/api/glasses/feed",
      deps({ appointments: [booking("BK-PEND0001")] }),
    );
    expect(feed.status).toBe(401);
  });

  it("lists compact pending requests and refuses a public http origin", async () => {
    const when = formatWhen("2026-12-09", "3:00 PM");
    expect(when.when).toContain("Dec 9");
    expect(when.when).toContain("3:00 PM");
    expect(when.dateLabel).not.toContain("Dec 8");
    expect(when.dateLabel).not.toContain("Dec 10");

    const env = sessionEnv();
    const created = await createToken(env);
    const state = {
      appointments: [
        booking("BK-PEND0001"),
        booking("BK-LATER001", { clientName: "Ana Ruiz", date: "2026-12-10", time: "1:00 PM", notes: "short" }),
        booking("BK-OLDACCPT", { status: "accepted", clientEmail: "hidden.accepted@example.com", createdAt: "2026-01-01T00:00:00.000Z" }),
      ],
    };
    const res = await handleGlassesHttp(
      request("/api/glasses/feed", { origin: "http://192.168.1.20:5173", token: created.data.token }),
      env,
      "/api/glasses/feed",
      deps(state),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("http://192.168.1.20:5173");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const body = await res.json() as {
      business: string;
      timezone: string;
      pending: { id: string; client: string; service: string; when: string; note: string }[];
    };
    expect(body.business).toBe("Axel Del Cid Photography");
    expect(body.timezone).toBe("America/New_York");
    expect(body.pending.map((row) => row.id)).toEqual(["BK-PEND0001", "BK-LATER001"]);
    expect(body.pending[0]).toMatchObject({
      client: "Luis Ortega",
      service: "Portrait session",
      note: "Outdoor light, bring the navy backdrop",
    });
    expect(body.pending[0].when).toContain("3:00 PM");
    expect(JSON.stringify(body)).not.toContain("luis.ortega@example.com");
    expect(JSON.stringify(body)).not.toContain("555-0100");

    const blocked = await handleGlassesHttp(
      request("/api/glasses/feed", { method: "OPTIONS", origin: "http://evil.example" }),
      env,
      "/api/glasses/feed",
      deps(state),
    );
    expect(blocked.status).toBe(403);
    const preflight = await handleGlassesHttp(
      request("/api/glasses/feed", { method: "OPTIONS", origin: "http://127.0.0.1:5173" }),
      env,
      "/api/glasses/feed",
      deps(state),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
    const dashboardPreflight = await handleGlassesHttp(
      request("/api/glasses/token", { method: "OPTIONS", origin: "https://evil.example" }),
      env,
      "/api/glasses/token",
      deps(state),
    );
    expect(dashboardPreflight.status).toBe(403);
  });

  it("accepts through the roster save, emails once, and holds mail for an unpaid deposit", async () => {
    const store = kv();
    store.store.set("privateAppts:" + TENANT, JSON.stringify({
      appointments: [booking("BK-PEND0001"), booking("BK-KEEP0001", { status: "accepted", time: "9:00 AM" })],
      revision: 2,
    }));
    const env = sessionEnv(store);
    const created = await createToken(env);
    const realDeps = {
      readSession,
      now: () => new Date("2026-12-09T18:00:00.000Z"),
      getTenant: async () => {
        const raw = store.store.get("privateAppts:" + TENANT);
        const parsed = raw ? JSON.parse(raw) as { appointments: Record<string, unknown>[] } : { appointments: [] };
        return tenant(parsed.appointments);
      },
      persist: (env2: typeof env, id: string, appointments: Record<string, unknown>[]) => persistTenantAppointments(env2, "tok", id, appointments),
      sendResend: async (_env: unknown, msg: { to: string; subject: string; text: string }) => {
        sent.push(msg);
        return { ok: true, id: "mail-1" };
      },
      sendSms: async (_env: unknown, hint: { bookingId: string }) => {
        sms.push(hint.bookingId);
        return { ok: true };
      },
    };
    const res = await handleGlassesHttp(
      request("/api/glasses/decide", {
        origin: "https://hub.evenrealities.com",
        token: created.data.token,
        body: { id: "BK-PEND0001", decision: "approve" },
      }),
      env,
      "/api/glasses/decide",
      realDeps,
    );
    const body = await res.json() as { ok: boolean; status: string; already: boolean; email: { sent: boolean } };
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "accepted", already: false, email: { sent: true } });
    expect(sms).toEqual(["BK-PEND0001"]);
    expect(sent[0].to).toBe("luis.ortega@example.com");
    expect(sent[0].subject).toContain("You're booked!");
    expect(sent[0].subject).toContain("Axel Del Cid Photography");
    const saved = JSON.parse(store.store.get("privateAppts:" + TENANT) || "{}") as { appointments: { id: string; status: string }[] };
    expect(saved.appointments.find((row) => row.id === "BK-PEND0001")?.status).toBe("accepted");
    expect(saved.appointments.find((row) => row.id === "BK-KEEP0001")?.status).toBe("accepted");
    expect(slotBodies.some((raw) => raw.includes("accepted"))).toBe(true);
    expect(store.store.get("privateClients:" + TENANT) || "").toContain("Luis Ortega");

    const second = await handleGlassesHttp(
      request("/api/glasses/decide", {
        origin: "https://hub.evenrealities.com",
        token: created.data.token,
        body: { id: "BK-PEND0001", decision: "accept" },
      }),
      env,
      "/api/glasses/decide",
      realDeps,
    );
    const again = await second.json() as { already: boolean; email: { reason: string } };
    expect(again.already).toBe(true);
    expect(again.email.reason).toBe("already");
    expect(sent).toHaveLength(1);

    const depositState = { appointments: [booking("BK-DEP000001", { depositAmount: 50, depositPaid: false })] };
    const deposit = await handleGlassesHttp(
      request("/api/glasses/decide", {
        origin: "https://schedi.app",
        token: created.data.token,
        body: { id: "BK-DEP000001", decision: "approve" },
      }),
      env,
      "/api/glasses/decide",
      deps(depositState),
    );
    const depositBody = await deposit.json() as { status: string; email: { reason: string } };
    expect(depositBody.status).toBe("accepted");
    expect(depositBody.email.reason).toBe("deposit_unpaid");
    expect(sent).toHaveLength(1);
    expect(depositState.appointments[0].status).toBe("accepted");
  });

  it("denies with the same client email and does not refund", async () => {
    const env = sessionEnv();
    const created = await createToken(env);
    const state = { appointments: [booking("BK-PEND0001", { depositPaid: true, paymentMethod: "card", depositAmount: 40 })] };
    const res = await handleGlassesHttp(
      request("/api/glasses/decide", {
        origin: "https://schedi.app",
        token: created.data.token,
        body: { id: "BK-PEND0001", decision: "deny" },
      }),
      env,
      "/api/glasses/decide",
      deps(state),
    );
    const body = await res.json() as { status: string; email: { sent: boolean } };
    expect(body).toMatchObject({ status: "denied", email: { sent: true } });
    expect(state.appointments[0].status).toBe("denied");
    expect(sent[0].subject.startsWith("Request not accepted")).toBe(true);
    expect(sent[0].text).toContain("contact Axel Del Cid Photography to get it back");
    expect(sent[0].text).not.toContain("refunded");
    expect(sms).toEqual([]);

    const repeat = await handleGlassesHttp(
      request("/api/glasses/decide", {
        origin: "https://schedi.app",
        token: created.data.token,
        body: { id: "BK-PEND0001", decision: "decline" },
      }),
      env,
      "/api/glasses/decide",
      deps(state),
    );
    const repeatBody = await repeat.json() as { already: boolean };
    expect(repeatBody.already).toBe(true);
    expect(sent).toHaveLength(1);

    const blocked = await handleGlassesHttp(
      request("/api/glasses/decide", {
        origin: "https://schedi.app",
        token: created.data.token,
        body: { id: "BK-PEND0001", decision: "approve" },
      }),
      env,
      "/api/glasses/decide",
      deps(state),
    );
    expect(blocked.status).toBe(409);
  });

  it("retries a failed client email without sending a second one after success", async () => {
    const env = sessionEnv();
    const created = await createToken(env);
    const state = { appointments: [booking("BK-PEND0001", { paymentMethod: "later", depositPaid: false, depositAmount: 0 })] };
    let fail = true;
    const local = deps(state);
    local.sendResend = async (_env: unknown, msg: { to: string; subject: string; text: string }) => {
      sent.push(msg);
      if (fail) return { ok: false, error: "send_failed" };
      return { ok: true, id: "mail-ok" };
    };
    const first = await handleGlassesHttp(
      request("/api/glasses/decide", {
        origin: "https://schedi.app",
        token: created.data.token,
        body: { id: "BK-PEND0001", decision: "approve" },
      }),
      env,
      "/api/glasses/decide",
      local,
    );
    const firstBody = await first.json() as { status: string; email: { sent: boolean; reason: string } };
    expect(firstBody.status).toBe("accepted");
    expect(firstBody.email.sent).toBe(false);
    expect(firstBody.email.reason).toBe("send_failed");
    fail = false;
    const second = await handleGlassesHttp(
      request("/api/glasses/decide", {
        origin: "https://schedi.app",
        token: created.data.token,
        body: { id: "BK-PEND0001", decision: "approve" },
      }),
      env,
      "/api/glasses/decide",
      local,
    );
    const secondBody = await second.json() as { already: boolean; retried: boolean; email: { sent: boolean } };
    expect(secondBody.already).toBe(true);
    expect(secondBody.retried).toBe(true);
    expect(secondBody.email.sent).toBe(true);
    const third = await handleGlassesHttp(
      request("/api/glasses/decide", {
        origin: "https://schedi.app",
        token: created.data.token,
        body: { id: "BK-PEND0001", decision: "approve" },
      }),
      env,
      "/api/glasses/decide",
      local,
    );
    const thirdBody = await third.json() as { email: { reason: string } };
    expect(thirdBody.email.reason).toBe("already");
    expect(sent).toHaveLength(2);
  });

  it("does not accept a free-plan request and skips confirmation mail when email is off", async () => {
    const env = sessionEnv();
    const created = await createToken(env);
    const freeState = { appointments: [booking("BK-FREE0001")] };
    const free = await handleGlassesHttp(
      request("/api/glasses/decide", {
        origin: "https://schedi.app",
        token: created.data.token,
        body: { id: "BK-FREE0001", decision: "approve" },
      }),
      env,
      "/api/glasses/decide",
      deps(freeState, { tenant: { plan: "free" } }),
    );
    expect(free.status).toBe(409);
    expect(freeState.appointments[0].status).toBe("pending");

    const quiet = { appointments: [booking("BK-QUIET001")] };
    const off = await handleGlassesHttp(
      request("/api/glasses/decide", {
        origin: "https://schedi.app",
        token: created.data.token,
        body: { id: "BK-QUIET001", decision: "approve" },
      }),
      env,
      "/api/glasses/decide",
      deps(quiet, { tenant: { notifications: { emailConfirmations: false } } }),
    );
    const offBody = await off.json() as { status: string; email: { reason: string }; sms: { sent: boolean } };
    expect(offBody.status).toBe("accepted");
    expect(offBody.email.reason).toBe("email_off");
    expect(offBody.sms.sent).toBe(true);
    expect(sent).toHaveLength(0);
  });

  it("queues a glasses notification and acknowledges it once", async () => {
    const env = sessionEnv();
    const created = await createToken(env);
    const state = {
      appointments: [
        booking("BK-PEND0001"),
        booking("BK-CANC0001", {
          status: "cancelled",
          cancelled: true,
          cancelledAt: "2026-12-08T12:00:00.000Z",
          clientName: "Mina Cole",
        }),
      ],
    };
    const widget = await handleGlassesHttp(
      request("/api/glasses/widget", {
        origin: "https://schedi.app",
        headers: { "X-EvenHub-Recipient-Id": "recipient-abc-123" },
        body: { token: created.data.token },
      }),
      env,
      "/api/glasses/widget",
      deps(state),
    );
    const widgetBody = await widget.json() as { summary: string; detail: string };
    expect(widgetBody.summary).toBe("1 request");
    expect(widgetBody.detail).toContain("Luis Ortega");

    const first = await handleGlassesHttp(
      request("/api/glasses/notify", {
        headers: { "X-EvenHub-Recipient-Id": "recipient-abc-123" },
        body: { receivedIds: [] },
      }),
      env,
      "/api/glasses/notify",
      deps(state),
    );
    const note = await first.json() as { notification: { available: boolean; id: string; title: string; description: string } };
    expect(note.notification.available).toBe(true);
    expect(note.notification.title).toBe("New request");
    expect(note.notification.description).toContain("Luis Ortega");
    expect(note.notification.id).toBe("req-BK-PEND0001");

    const acked = await handleGlassesHttp(
      request("/api/glasses/notify", {
        headers: { "X-EvenHub-Recipient-Id": "recipient-abc-123" },
        body: { receivedIds: [note.notification.id] },
      }),
      env,
      "/api/glasses/notify",
      deps(state),
    );
    const next = await acked.json() as { notification: { available: boolean; id?: string; title?: string } };
    expect(next.notification.available).toBe(true);
    expect(next.notification.title).toBe("Cancelled");

    const done = await handleGlassesHttp(
      request("/api/glasses/notify", {
        headers: { "X-EvenHub-Recipient-Id": "recipient-abc-123" },
        body: { receivedIds: [next.notification.id] },
      }),
      env,
      "/api/glasses/notify",
      deps(state),
    );
    const empty = await done.json() as { notification: { available: boolean } };
    expect(empty.notification.available).toBe(false);

    const repeated = await handleGlassesHttp(
      request("/api/glasses/notify", {
        headers: { "X-EvenHub-Recipient-Id": "recipient-abc-123" },
        body: { receivedIds: [note.notification.id, next.notification.id] },
      }),
      env,
      "/api/glasses/notify",
      deps(state),
    );
    const still = await repeated.json() as { notification: { available: boolean } };
    expect(still.notification.available).toBe(false);

    const stranger = await handleGlassesHttp(
      request("/api/glasses/notify", {
        headers: { "X-EvenHub-Recipient-Id": "someone-else-999" },
        body: { receivedIds: [] },
      }),
      env,
      "/api/glasses/notify",
      deps(state),
    );
    const strangerBody = await stranger.json() as { notification: { available: boolean } };
    expect(strangerBody.notification.available).toBe(false);
  });

  it("does not spend another KV write when a glasses poll is unchanged", async () => {
    const store = kv();
    const env = sessionEnv(store);
    const created = await createToken(env);
    const state = { appointments: [booking("BK-PEND0001")] };
    const pollPuts = () => store.put.mock.calls.filter((call) => {
      const key = String(call[0]);
      return key.startsWith("glassesQueue:") || key.startsWith("glassesBind:");
    }).length;

    const widget = () => handleGlassesHttp(
      request("/api/glasses/widget", {
        origin: "https://schedi.app",
        headers: { "X-EvenHub-Recipient-Id": "recipient-abc-123" },
        body: { token: created.data.token },
      }),
      env,
      "/api/glasses/widget",
      deps(state),
    );
    expect((await widget()).status).toBe(200);
    const afterFirst = pollPuts();
    expect(afterFirst).toBeGreaterThan(0);
    expect((await widget()).status).toBe(200);
    expect(pollPuts()).toBe(afterFirst);

    const notify = () => handleGlassesHttp(
      request("/api/glasses/notify", {
        headers: { "X-EvenHub-Recipient-Id": "recipient-abc-123" },
        body: { receivedIds: [] },
      }),
      env,
      "/api/glasses/notify",
      deps(state),
    );
    expect((await notify()).status).toBe(200);
    const afterNotify = pollPuts();
    expect((await notify()).status).toBe(200);
    expect(pollPuts()).toBe(afterNotify);
  });

  it("matches the dashboard denial copy when a payment may already have been sent", () => {
    const mail = buildDecisionMail(
      tenant([booking("BK-PEND0001", { depositPaid: true, paymentMethod: "card" })]),
      booking("BK-PEND0001", { depositPaid: true, paymentMethod: "card" }),
      "deny",
    );
    expect(mail.subject.startsWith("Request not accepted")).toBe(true);
    expect(mail.text).toContain("If you already sent a payment");
    const unpaid = buildDecisionMail(tenant([]), booking("BK-PEND0001"), "deny");
    expect(unpaid.text).not.toContain("If you already sent a payment");
    const feed = buildGlassesFeed(tenant([
      booking("BK-PEND0001"),
      booking("BK-ASKED001", { status: "requested", clientName: "Requested Client", time: "4:00 PM" }),
    ]), new Date("2026-12-09T18:00:00.000Z"));
    expect(feed.pending.map((row) => row.client)).toEqual(["Luis Ortega", "Requested Client"]);
  });

  it("points the owner portal at the token route", async () => {
    const { readFileSync } = await import("node:fs");
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    expect(html).toContain('id="glassesTokenCard"');
    expect(html).toContain("https://schedi.app/api/glasses/token");
    expect(html).toContain("schediGlassesCreate");
    expect(html).toContain("schediGlassesRevoke");
    const start = html.indexOf("function jsArg(v)");
    const end = html.indexOf("function uid(prefix)");
    const jsArgSrc = html.slice(start, end);
    const line = html.split("\n").find((row) => row.includes("schediGlassesRevoke("));
    expect(line).toBeTruthy();
    const expr = String(line).trim().replace(/\s*\+\s*$/, "");
    const row = { id: "a1b2c3d4e5f60718", last4: "0718", createdAt: "2026-12-09T16:00:00.000Z" };
    const built = new Function("row", "esc", `${jsArgSrc}\nreturn ${expr};`)(row, (value: unknown) => String(value ?? ""));
    const attr = /onclick="([^"]*)"/.exec(built);
    expect(attr).toBeTruthy();
    let received = "";
    new Function("schediGlassesRevoke", String(attr && attr[1]))((id: string) => { received = id; });
    expect(received).toBe(row.id);
  });
});
