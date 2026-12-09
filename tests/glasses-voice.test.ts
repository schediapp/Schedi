import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../workers/schedi-email-worker/src/firebase-admin.js", () => ({
  adminAccessToken: vi.fn(async () => "access"),
  adminAuthHeaders: vi.fn(async () => ({ Authorization: "Bearer access", "Content-Type": "application/json" })),
}));

import { readSession } from "../workers/schedi-email-worker/src/owner-auth.js";
import { handleGlassesHttp } from "../workers/schedi-email-worker/src/glasses-api.js";
import { parseModelJson, VOICE_LLM_MODEL } from "../workers/schedi-email-worker/src/glasses-voice.js";

const TENANT = "sample-studio";
const PEPPER = "test-pepper";

function kv() {
  const store = new Map<string, string>();
  return {
    store,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => { store.set(key, value); }),
    delete: vi.fn(async (key: string) => { store.delete(key); }),
  };
}

function hours() {
  const day = { open: true, start: "9:00 AM", end: "5:00 PM" };
  return { Sun: day, Mon: day, Tue: day, Wed: day, Thu: day, Fri: day, Sat: day };
}

function voiceTenant(appointments: Record<string, unknown>[] = []) {
  return {
    id: TENANT,
    name: "Sample Studio",
    slug: TENANT,
    timezone: "America/New_York",
    plan: "pro",
    operatingHours: hours(),
    slotInterval: 30,
    minNoticeHours: 0,
    services: [{ id: 1, name: "Portrait session", durationMins: 60, price: 100 }],
    appointments,
    notifications: { emailConfirmations: true, replyTo: "owner@example.com" },
  };
}

function sessionEnv(store = kv()) {
  store.store.set("session:owner-session", JSON.stringify({
    role: "owner",
    tenantId: TENANT,
    exp: Date.now() + 60 * 60 * 1000,
  }));
  return { AUTH_KV: store, AUTH_PEPPER: PEPPER };
}

function wav(): Uint8Array {
  const bytes = new Uint8Array(64);
  bytes.set([82, 73, 70, 70], 0);
  return bytes;
}

function request(path: string, opts: { token?: string; body?: BodyInit; json?: unknown } = {}) {
  const headers = new Headers({ Origin: "https://schedi.app" });
  if (opts.token) headers.set("Authorization", "Bearer " + opts.token);
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(opts.json);
  } else if (opts.body) {
    headers.set("Content-Type", "audio/wav");
    body = opts.body;
  }
  return new Request("https://schedi.app" + path, { method: "POST", headers, body });
}

describe("glasses voice booking", () => {
  let sent: { to: string; subject: string }[];
  const now = new Date("2026-12-09T15:00:00.000Z");

  beforeEach(() => { sent = []; });
  afterEach(() => { vi.restoreAllMocks(); });

  function harness(appointments: Record<string, unknown>[] = [], clients: { name: string; email?: string; phone?: string }[] = []) {
    const store = kv();
    const env = sessionEnv(store);
    if (clients.length) store.store.set("privateClients:" + TENANT, JSON.stringify({ clients, removed: [] }));
    const saved: Record<string, unknown>[] = appointments.slice();
    const deps = {
      readSession,
      now: () => now,
      getTenant: async () => voiceTenant(saved.slice()),
      persist: async (_env: unknown, _id: string, next: Record<string, unknown>[]) => {
        saved.splice(0, saved.length, ...next.map((item) => ({ ...item })));
        return saved.slice();
      },
      sendResend: async (_env: unknown, msg: { to: string; subject: string }) => {
        sent.push({ to: msg.to, subject: msg.subject });
        return { ok: true, id: "mail-1" };
      },
      sendSms: async () => ({ skipped: true, reason: "sms_disabled" }),
      transcribe: async () => "Book Luis Ortega for a portrait tomorrow at 3",
      extract: async () => ({ client: "Luis Ortega", service: "Portrait session", date: "2026-12-10", time: "3:00 PM" }),
    };
    return { env, deps, saved, store };
  }

  async function token(env: ReturnType<typeof sessionEnv>, deps: ReturnType<typeof harness>["deps"]) {
    const res = await handleGlassesHttp(
      request("/api/glasses/token", { json: { action: "create", session: "owner-session", tenantId: TENANT } }),
      env,
      "/api/glasses/token",
      deps,
    );
    const data = await res.json() as { token: string };
    return data.token;
  }

  it("returns a draft and does not create a booking", async () => {
    const { env, deps, saved } = harness();
    const secret = await token(env, deps);
    const res = await handleGlassesHttp(
      request("/api/glasses/voice-booking", { token: secret, body: wav() }),
      env,
      "/api/glasses/voice-booking",
      deps,
    );
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean; transcript: string; draft: { client: string; service: string; date: string; time: string } };
    expect(body.ok).toBe(true);
    expect(body.transcript).toContain("Luis");
    expect(body.draft).toMatchObject({ client: "Luis Ortega", service: "Portrait session", date: "2026-12-10", time: "3:00 PM" });
    expect(saved).toHaveLength(0);
    expect(sent).toHaveLength(0);
    expect(JSON.stringify(body)).not.toContain("@");
  });

  it("moves to the nearest open slot when the asked time is taken", async () => {
    const { env, deps } = harness([{
      id: "BK-TAKEN",
      clientName: "Other",
      date: "2026-12-10",
      time: "3:00 PM",
      durationMins: 60,
      status: "accepted",
    }]);
    const secret = await token(env, deps);
    const res = await handleGlassesHttp(
      request("/api/glasses/voice-booking", { token: secret, body: wav() }),
      env,
      "/api/glasses/voice-booking",
      deps,
    );
    const body = await res.json() as { ok: boolean; draft: { time: string; date: string } };
    expect(body.ok).toBe(true);
    expect(body.draft.date).toBe("2026-12-10");
    expect(body.draft.time).not.toBe("3:00 PM");
  });

  it("creates a confirmed booking and emails only a real contact", async () => {
    const { env, deps, saved } = harness([], [{ name: "Luis Ortega", email: "luis@example.com", phone: "555-0100" }]);
    const secret = await token(env, deps);
    const drafted = await handleGlassesHttp(
      request("/api/glasses/voice-booking", { token: secret, body: wav() }),
      env,
      "/api/glasses/voice-booking",
      deps,
    );
    const draft = (await drafted.json() as { draft: { client: string; service: string; serviceId: string; date: string; time: string } }).draft;
    const res = await handleGlassesHttp(
      request("/api/glasses/voice-booking/confirm", { token: secret, json: draft }),
      env,
      "/api/glasses/voice-booking/confirm",
      deps,
    );
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean; status: string };
    expect(body.ok).toBe(true);
    expect(body.status).toBe("accepted");
    expect(saved).toHaveLength(1);
    expect(saved[0].clientEmail).toBe("luis@example.com");
    expect(saved[0].clientPhone).toBe("555-0100");
    expect(sent.map((msg) => msg.to)).toEqual(["luis@example.com"]);
    expect(sent[0].subject).toContain("You're booked");
  });

  it("does not invent an email when the name is new", async () => {
    const { env, deps, saved } = harness();
    const secret = await token(env, deps);
    const res = await handleGlassesHttp(
      request("/api/glasses/voice-booking/confirm", {
        token: secret,
        json: { client: "New Person", service: "Portrait session", serviceId: "1", date: "2026-12-10", time: "3:00 PM" },
      }),
      env,
      "/api/glasses/voice-booking/confirm",
      deps,
    );
    expect(res.status).toBe(200);
    expect(saved[0].clientEmail).toBeUndefined();
    expect(saved[0].clientPhone).toBeUndefined();
    expect(sent).toHaveLength(0);
  });

  it("reads JSON from a text completion choice", () => {
    const parsed = parseModelJson({
      object: "text_completion",
      choices: [{ text: '\n{"client":"Luis Ortega","service":"Portrait session","date":"2026-12-10","time":"3:00 PM"}' }],
    });
    expect(parsed).toMatchObject({ client: "Luis Ortega", service: "Portrait session", time: "3:00 PM" });
    const parts = parseModelJson({
      choices: [{ message: { content: [{ type: "text", text: '{"client":"Ana Ruiz","service":"Headshot","date":"2026-12-10","time":"1:00 PM"}' }] } }],
    });
    expect(parts.client).toBe("Ana Ruiz");
    const fenced = parseModelJson({
      choices: [{
        message: {
          content: '```json\n{"client":"","service":"Standard appointment","date":"2026-12-10","time":"3:00 PM"}\n```\nLater {not json',
        },
        finish_reason: "stop",
      }],
    });
    expect(fenced.service).toBe("Standard appointment");
    expect(fenced.time).toBe("3:00 PM");
  });

  it("uses a current Workers AI model and retries when the first call fails", async () => {
    expect(VOICE_LLM_MODEL).toBe("@cf/zai-org/glm-4.7-flash");
    const { env, deps, saved } = harness();
    delete deps.extract;
    let calls = 0;
    (env as { AI?: { run: (model: string, body: { response_format?: unknown }) => Promise<unknown> } }).AI = {
      run: async (_model, _body) => {
        calls += 1;
        if (calls === 1) return { response: "I think they want a portrait." };
        return { response: JSON.stringify({ client: "Luis Ortega", service: "Portrait session", date: "2026-12-10", time: "3:00 PM" }) };
      },
    };
    const secret = await token(env, deps);
    const res = await handleGlassesHttp(
      request("/api/glasses/voice-booking", { token: secret, body: wav() }),
      env,
      "/api/glasses/voice-booking",
      deps,
    );
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean; draft: { client: string; time: string } };
    expect(calls).toBe(2);
    expect(body.ok).toBe(true);
    expect(body.draft.client).toBe("Luis Ortega");
    expect(saved).toHaveLength(0);
  });

  it("keeps the transcript when parsing still fails", async () => {
    const { env, deps } = harness();
    deps.extract = async () => { throw new Error("model overloaded"); };
    const secret = await token(env, deps);
    const res = await handleGlassesHttp(
      request("/api/glasses/voice-booking", { token: secret, body: wav() }),
      env,
      "/api/glasses/voice-booking",
      deps,
    );
    const body = await res.json() as { ok: boolean; transcript: string; reason: string };
    expect(body.ok).toBe(false);
    expect(body.transcript).toContain("Luis");
    expect(body.reason).toBe("Couldn't parse the booking.");
  });

  it("refuses a tokenless upload and a slot that closed", async () => {
    const { env, deps, saved } = harness();
    const anon = await handleGlassesHttp(
      request("/api/glasses/voice-booking", { body: wav() }),
      env,
      "/api/glasses/voice-booking",
      deps,
    );
    expect(anon.status).toBe(401);
    const secret = await token(env, deps);
    const taken = await handleGlassesHttp(
      request("/api/glasses/voice-booking/confirm", {
        token: secret,
        json: { client: "Luis Ortega", service: "Portrait session", serviceId: "1", date: "2026-12-10", time: "3:00 PM" },
      }),
      env,
      "/api/glasses/voice-booking/confirm",
      deps,
    );
    expect(taken.status).toBe(200);
    const again = await handleGlassesHttp(
      request("/api/glasses/voice-booking/confirm", {
        token: secret,
        json: { client: "Luis Ortega", service: "Portrait session", serviceId: "1", date: "2026-12-10", time: "3:00 PM" },
      }),
      env,
      "/api/glasses/voice-booking/confirm",
      deps,
    );
    expect(again.status).toBe(409);
    expect(saved).toHaveLength(1);
  });
});
