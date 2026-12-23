import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleRequest, type SchediEnv } from "../worker/handler";
import { handleProfileRequest } from "../workers/schedi-email-worker/src/profile-store.js";
import {
  findSlugOwner,
  isReservedPublicSlug,
  nextPreviousSlugs,
  resolvePublicSegment,
  slugSaveError,
} from "../workers/schedi-email-worker/src/public-slug.js";
import { buildResetEmail } from "../workers/schedi-email-worker/src/owner-reset.js";

const hq = readFileSync(new URL("../site/hq.html", import.meta.url), "utf8");
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const bookingHtml = readFileSync(new URL("../site/booking.html", import.meta.url), "utf8");

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function extractFunction(source: string, name: string): string {
  const start = source.indexOf("function " + name);
  if (start < 0) throw new Error("missing " + name);
  const brace = source.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}

function firestoreDoc(fields: Record<string, unknown>) {
  const encoded: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === "string") encoded[key] = { stringValue: value };
    else if (typeof value === "boolean") encoded[key] = { booleanValue: value };
    else if (Array.isArray(value)) {
      encoded[key] = { arrayValue: { values: value.map((item) => ({ stringValue: String(item) })) } };
    }
  }
  return { fields: encoded };
}

function shellAssets(): SchediEnv["ASSETS"] {
  return {
    async fetch(request: Request) {
      const path = new URL(request.url).pathname;
      if (path === "/index.html" || path === "/booking.html") {
        return new Response("<!DOCTYPE html><html><head><title>Schedi</title></head><body>app</body></html>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      return new Response("missing", { status: 404 });
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("public slug helpers", () => {
  it("rejects reserved and colliding slugs, including previous aliases", () => {
    expect(slugSaveError("hq")).toBe("reserved_slug");
    expect(slugSaveError("a")).toBe("invalid_slug");
    expect(isReservedPublicSlug("billing")).toBe(true);
    const tenants = [
      { id: "harbor-cuts", slug: "downtown-cuts", previousSlugs: ["harbor-cuts"] },
      { id: "other-shop", slug: "other-shop" },
    ];
    expect(findSlugOwner(tenants, "downtown-cuts", "other-shop")?.id).toBe("harbor-cuts");
    expect(findSlugOwner(tenants, "harbor-cuts", "other-shop")?.id).toBe("harbor-cuts");
    expect(findSlugOwner(tenants, "other-shop", "other-shop")).toBeNull();
    expect(resolvePublicSegment(tenants, "harbor-cuts")).toMatchObject({ redirect: false, currentSlug: "downtown-cuts" });
    expect(resolvePublicSegment([{ id: "old-id", slug: "new-slug", previousSlugs: ["legacy-name"] }], "legacy-name")).toMatchObject({
      redirect: true,
      currentSlug: "new-slug",
    });
    expect(nextPreviousSlugs({ id: "harbor-cuts", slug: "harbor-cuts", previousSlugs: [] }, "downtown-cuts")).toEqual(["harbor-cuts"]);
  });
});

describe("HQ slug updates", () => {
  it("keeps the business id, skips /auth/rename, and records previousSlugs", () => {
    const submitAt = hq.indexOf("window.handleEditTenantSubmit");
    const submit = hq.slice(submitAt, hq.indexOf("window.toggleSubscriptionPause", submitAt));
    expect(submit).not.toContain("schediRenameOwnerSecret");
    expect(submit).not.toContain("/auth/rename");
    expect(submit).not.toContain("tenant.id = newSlug");
    expect(submit).not.toContain("Could not move the owner login");
    expect(submit).toContain("applyBusinessSlugChange(tenant, newSlug)");
    expect(submit).toContain("slugSaveErrorMessage");
    expect(hq).toContain("previousSlugs");
    expect(hq).not.toContain("Could not move the owner login to the new URL.");

    const context = { tenant: { id: "harbor-cuts", slug: "harbor-cuts", previousSlugs: [] as string[] } };
    runInNewContext(
      extractFunction(hq, "tenantPreviousSlugs") +
        "\n" +
        extractFunction(hq, "applyBusinessSlugChange") +
        "\napplyBusinessSlugChange(tenant, 'downtown-cuts');",
      context,
    );
    expect(context.tenant.id).toBe("harbor-cuts");
    expect(context.tenant.slug).toBe("downtown-cuts");
    expect(context.tenant.previousSlugs).toEqual(["harbor-cuts"]);
  });
});

describe("schedi-web slug resolution", () => {
  it("serves /new-slug for a tenant whose id is the old id, and redirects the previous slug", async () => {
    const tenant = firestoreDoc({
      id: "harbor-cuts",
      name: "Harbor Cuts",
      industry: "Barber",
      slug: "downtown-cuts",
      previousSlugs: ["harbor-cuts", "legacy-cuts"],
      seoPublic: true,
    });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const target = String(input);
      if (target.includes("/tenants/downtown-cuts")) return new Response("", { status: 404 });
      if (target.includes("/tenants/legacy-cuts")) return new Response("", { status: 404 });
      if (target.includes("/tenants/harbor-cuts?")) {
        return new Response(JSON.stringify(tenant), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (target.includes("/public/data/tenants?")) {
        return new Response(JSON.stringify({
          documents: [{
            name: "projects/siteforge-97699/databases/(default)/documents/artifacts/siteforge-97699/public/data/tenants/harbor-cuts",
            ...tenant,
          }],
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected fetch " + target);
    }));

    const env: SchediEnv = { FIREBASE_PROJECT_ID: "siteforge-97699", ASSETS: shellAssets() };
    const ctx = { waitUntil() {} };
    const live = await handleRequest(new Request("https://schedi.app/downtown-cuts"), env, ctx);
    expect(live.status).toBe(200);
    expect(await live.text()).toContain("Harbor Cuts");

    const redirected = await handleRequest(new Request("https://schedi.app/legacy-cuts?manage=keep"), env, ctx);
    expect(redirected.status).toBe(301);
    expect(redirected.headers.get("location")).toBe("https://schedi.app/downtown-cuts?manage=keep");

    const byId = await handleRequest(new Request("https://schedi.app/harbor-cuts"), env, ctx);
    expect(byId.status).toBe(200);
  });
});

describe("profile slug saves", () => {
  it("rejects reserved, colliding, and hijacked slugs and stores previousSlugs on a clean rename", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const kv = {
      store: new Map<string, string>([
        ["session:agency", JSON.stringify({ role: "agency", email: "hq@example.com", exp: Date.now() + 60_000 })],
      ]),
      async get(key: string) {
        return this.store.has(key) ? this.store.get(key)! : null;
      },
      async put(key: string, value: string) {
        this.store.set(key, value);
      },
    };
    const writes: Array<{ url: string; body: string }> = [];
    const tenants = [
      {
        name: "projects/p/databases/(default)/documents/artifacts/siteforge-97699/public/data/tenants/harbor-cuts",
        fields: {
          id: { stringValue: "harbor-cuts" },
          slug: { stringValue: "harbor-cuts" },
          name: { stringValue: "Harbor Cuts" },
        },
      },
      {
        name: "projects/p/databases/(default)/documents/artifacts/siteforge-97699/public/data/tenants/other-shop",
        fields: {
          id: { stringValue: "other-shop" },
          slug: { stringValue: "other-shop" },
          previousSlugs: { arrayValue: { values: [{ stringValue: "legacy-other" }] } },
        },
      },
    ];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = String(input);
      if (target.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "admin", expires_in: 3600 });
      if (target.includes("/public/data/tenants?") || /\/public\/data\/tenants\/?$/.test(target.split("?")[0])) {
        return Response.json({ documents: tenants });
      }
      if (target.includes("/public/data/tenants/harbor-cuts") && String(init?.method || "GET").toUpperCase() === "PATCH") {
        writes.push({ url: target, body: String(init?.body || "") });
        return Response.json({ name: "patched" });
      }
      if (target.includes("/public/data/tenants/harbor-cuts")) {
        return Response.json(tenants[0]);
      }
      if (target.includes("/private/data/tenants/") && String(init?.method || "GET").toUpperCase() === "PATCH") {
        return Response.json({ name: "private-patched" });
      }
      if (target.includes("/private/data/tenants/")) return new Response("{}", { status: 404 });
      throw new Error("unexpected fetch " + target);
    }));

    const env = {
      AUTH_KV: kv,
      FIREBASE_PROJECT_ID: "siteforge-97699",
      FIREBASE_APP_ID: "siteforge-97699",
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "admin@example.com", private_key: pem }),
    };

    async function save(slug: string) {
      return handleProfileRequest(new Request("https://schedi.app/api/profile", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          session: "agency",
          tenant: { id: "harbor-cuts", name: "Harbor Cuts", slug },
        }),
      }), env, "https://schedi.app", json);
    }

    expect((await save("hq")).status).toBe(400);
    expect(await (await save("hq")).json()).toEqual({ ok: false, error: "reserved_slug" });
    expect((await save("other-shop")).status).toBe(409);
    expect((await save("legacy-other")).status).toBe(409);

    const ok = await save("downtown-cuts");
    expect(ok.status).toBe(200);
    expect(writes.length).toBeGreaterThan(0);
    const patched = writes[writes.length - 1].body;
    expect(patched).toContain("downtown-cuts");
    expect(patched).toContain("harbor-cuts");
    expect(patched).toContain("previousSlugs");
  });
});

describe("public URL generation", () => {
  it("uses slug || id for booking links, QR codes, and emails while APIs keep tenant.id", () => {
    expect(indexHtml).toContain("return String(tenant.slug || tenant.id || '').trim();");
    expect(hq).toContain("return String(tenant.slug || tenant.id || '').trim();");
    expect(indexHtml).toContain("https://schedi.app/' + slug + '/'");
    expect(bookingHtml).toContain("tenantData.slug || tenantData.id");
    expect(bookingHtml).toContain("tenantId: tenantData.id");
    expect(bookingHtml).toContain("/logos/' + id");
    expect(bookingHtml).toContain("action: 'create', tenantId: tenantData.id");
    expect(indexHtml).toContain("function findTenantBySlug");
    expect(indexHtml).toContain("previousSlugs");
    expect(hq).toContain("getTenantPublicBookingUrl(tenant)");

    const reset = buildResetEmail({
      tenantId: "harbor-cuts",
      slug: "downtown-cuts",
      businessName: "Harbor Cuts",
      resetUrl: "https://schedi.app/reset?t=abc",
    });
    expect(reset.text).toContain("schedi.app/downtown-cuts");
    expect(reset.text).not.toContain("schedi.app/harbor-cuts");
  });
});
