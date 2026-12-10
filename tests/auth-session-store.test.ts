import { describe, expect, it, vi } from "vitest";
import { handleAuthRequest, readSession, saveOwnerSecret } from "../workers/schedi-email-worker/src/owner-auth.js";
import { memoryAuthLimits } from "./memory-auth-limit";

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// Reads succeed. Writes of session keys throw, the way a used-up KV write allowance does.
function kvThatRejectsSessionWrites() {
  const map = new Map<string, string>();
  return {
    map,
    async get(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    async put(key: string, value: string) {
      if (String(key).startsWith("session:")) throw new Error("KV put() limit exceeded for the day");
      map.set(key, value);
    },
    async delete(key: string) {
      map.delete(key);
    },
  };
}

async function post(env: Record<string, unknown>, email: string, password: string) {
  const response = await handleAuthRequest(new Request("https://schedi.app/auth/tenant", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://schedi.app" },
    body: JSON.stringify({ email, password }),
  }), env, "https://schedi.app", "/auth/tenant", json, {
    tenantExists: async () => true,
  });
  const data = await response.json() as { ok?: boolean; error?: string; session?: string; tenantId?: string };
  return { status: response.status, data };
}

describe("owner sign-in when KV writes fail", () => {
  const email = "owner@example.com";
  const password = "correct-horse";

  it("returns 401 for a wrong password and 200 for the right one", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const kv = kvThatRejectsSessionWrites();
    const limits = memoryAuthLimits();
    const env = { AUTH_KV: kv, AUTH_PEPPER: "pepper", AUTH_RATE_LIMIT: limits.namespace };
    expect((await saveOwnerSecret(env, email, "axeldelcidphotography", password)).ok).toBe(true);

    const wrong = await post(env, email, "not-the-password");
    expect(wrong.status).toBe(401);
    expect(wrong.data.error).toBe("invalid_login");

    const signedIn = await post(env, email, password);
    expect(signedIn.status).toBe(200);
    expect(signedIn.data.ok).toBe(true);
    expect(signedIn.data.tenantId).toBe("axeldelcidphotography");
    expect(signedIn.data.session).toMatch(/^[a-f0-9]{64}$/);
    expect(kv.map.has("session:" + signedIn.data.session)).toBe(false);

    const session = await readSession(env, signedIn.data.session);
    expect(session && session.role).toBe("owner");
    expect(session && session.tenantId).toBe("axeldelcidphotography");
    expect(session && session.email).toBe(email);
    vi.restoreAllMocks();
  });

  it("returns JSON 503 when neither store can keep the session", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const kv = kvThatRejectsSessionWrites();
    const env = {
      AUTH_KV: kv,
      AUTH_PEPPER: "pepper",
      AUTH_RATE_LIMIT: {
        getByName() {
          return { fetch: async () => { throw new Error("durable object down"); } };
        },
      },
    };
    expect((await saveOwnerSecret(env, email, "axeldelcidphotography", password)).ok).toBe(true);
    const signedIn = await post(env, email, password);
    expect(signedIn.status).toBe(503);
    expect(signedIn.data).toEqual({ ok: false, error: "session_store_unavailable" });
    vi.restoreAllMocks();
  });
});
