import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../workers/schedi-email-worker/src/firebase-admin.js", () => ({
  adminAccessToken: vi.fn(async () => "access"),
  adminAuthHeaders: vi.fn(async () => ({ Authorization: "Bearer access", "Content-Type": "application/json" })),
}));

// @ts-expect-error plain JS worker module
import { handleTipsSubscribeHttp, normalizeTipsEmail } from "../workers/schedi-email-worker/src/tips-subscribe.js";
// @ts-expect-error plain JS worker module
import { resetLocalLimits } from "../workers/schedi-email-worker/src/rate-limit.js";
// @ts-expect-error plain JS worker module
import worker from "../workers/schedi-email-worker/src/index.js";
import { MARKETING_PAGES } from "../worker/content";
import { handleRequest, type SchediEnv } from "../worker/handler";
import { renderMarketingPage, renderTipsSubscribeScript, TIPS_SUBSCRIBE_SCRIPT_PATH } from "../worker/render";

const AUDIENCE = "6d0f2ae1-67e3-448c-acd8-b4d8ac198a33";
const ORIGIN = "https://schedi.app";

function json(body: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": origin },
  });
}

const deps = {
  json,
  isAllowedOrigin: (origin: string) => origin === ORIGIN || origin === "https://www.schedi.app",
  corsHeaders: (origin: string) => ({ "Access-Control-Allow-Origin": origin }),
};

function env(over: Record<string, unknown> = {}) {
  return {
    RESEND_API_KEY: "re_test",
    RESEND_TIPS_AUDIENCE_ID: AUDIENCE,
    ...over,
  };
}

function post(body: unknown, ip = "203.0.113.10") {
  return new Request("https://schedi.app/api/tips/subscribe", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      "CF-Connecting-IP": ip,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function ctx() {
  return { waitUntil() {} };
}

function webEnv(): SchediEnv {
  return {
    FIREBASE_PROJECT_ID: "siteforge-97699",
    ASSETS: {
      async fetch() {
        return new Response("missing", { status: 404 });
      },
    },
  };
}

beforeEach(() => {
  resetLocalLimits();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("tips email validation", () => {
  it("accepts a normal address and rejects empty or malformed values", () => {
    expect(normalizeTipsEmail("  Pat@Example.COM ")).toBe("pat@example.com");
    expect(normalizeTipsEmail("")).toBe("");
    expect(normalizeTipsEmail("not-an-email")).toBe("");
    expect(normalizeTipsEmail("a@b")).toBe("");
    expect(normalizeTipsEmail("a@b.c")).toBe("a@b.c");
    expect(normalizeTipsEmail("bad..dot@example.com")).toBe("");
    expect(normalizeTipsEmail("spaces in@example.com")).toBe("");
  });
});

describe("POST /api/tips/subscribe", () => {
  it("adds a valid address to the Schedi Booking Tips audience", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe(`https://api.resend.com/audiences/${AUDIENCE}/contacts`);
      expect(init?.method).toBe("POST");
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer re_test");
      expect(JSON.parse(String(init?.body))).toEqual({ email: "pat@example.com", unsubscribed: false });
      return new Response(JSON.stringify({ object: "contact", id: "c1" }), { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleTipsSubscribeHttp(post({ email: "Pat@Example.COM" }), env(), ORIGIN, deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends first_name when the caller provides one", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toEqual({
        email: "pat@example.com",
        unsubscribed: false,
        first_name: "Pat",
      });
      return new Response(JSON.stringify({ id: "c1" }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const response = await handleTipsSubscribeHttp(
      post({ email: "pat@example.com", first_name: "Pat" }),
      env(),
      ORIGIN,
      deps,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("rejects an empty or invalid email with 400 and does not call Resend", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const email of ["", "   ", "nope", "missing-domain@", "@example.com"]) {
      const response = await handleTipsSubscribeHttp(post({ email }), env(), ORIGIN, deps);
      expect(response.status, email).toBe(400);
      expect(await response.json()).toEqual({ ok: false, error: "invalid_email" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 200 for a filled honeypot and does not call Resend", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await handleTipsSubscribeHttp(
      post({ email: "pat@example.com", website: "https://spam.example" }),
      env(),
      ORIGIN,
      deps,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("treats an already-subscribed Resend contact as success", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "Contact already exists" }), { status: 409 })),
    );
    const response = await handleTipsSubscribeHttp(post({ email: "pat@example.com" }), env(), ORIGIN, deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("returns 502 when Resend fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "internal" }), { status: 500 })),
    );
    const response = await handleTipsSubscribeHttp(post({ email: "pat@example.com" }), env(), ORIGIN, deps);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ ok: false, error: "subscribe_failed" });
  });

  it("is wired on the email worker fetch handler", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "c1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await worker.fetch(post({ email: "wired@example.com" }, "203.0.113.44"), env(), ctx());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("booking tips opt-in card", () => {
  it("renders on /pricing and /demo above the footer, and not on the home page", async () => {
    for (const path of ["/pricing", "/demo"]) {
      const response = await handleRequest(new Request(`https://schedi.app${path}`), webEnv(), ctx());
      expect(response.status, path).toBe(200);
      const html = await response.text();
      expect(html, path).toContain("Not ready to sign up yet? Get one short booking tip a week");
      expect(html, path).toContain('id="tips-form"');
      expect(html, path).toContain('name="website"');
      expect(html, path).toContain(">Send me tips</button>");
      expect(html, path).toContain("From hello@schedi.app. Unsubscribe anytime.");
      expect(html, path).toContain(`<script src="${TIPS_SUBSCRIBE_SCRIPT_PATH}" defer></script>`);
      expect(html.indexOf('id="tips-form"'), path).toBeGreaterThan(html.indexOf("<main"));
      expect(html.indexOf('id="tips-form"'), path).toBeLessThan(html.indexOf('class="site-footer"'));
      expect(html.indexOf('class="site-header"'), path).toBeLessThan(html.indexOf('id="tips-form"'));
    }

    const home = renderMarketingPage(MARKETING_PAGES.find((page) => page.path === "/")!);
    expect(home).not.toContain('id="tips-form"');
    expect(home).not.toContain(TIPS_SUBSCRIBE_SCRIPT_PATH);

    const pricing = renderMarketingPage(MARKETING_PAGES.find((page) => page.path === "/pricing")!);
    expect(pricing).toContain(">Get started free</a>");
    expect(pricing.indexOf("Ready to stop booking by text?")).toBeLessThan(pricing.indexOf('id="tips-form"'));
  });

  it("serves the opt-in script from schedi-web", async () => {
    const response = await handleRequest(new Request(`https://schedi.app${TIPS_SUBSCRIBE_SCRIPT_PATH}`), webEnv(), ctx());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/javascript/);
    const js = await response.text();
    expect(js).toBe(renderTipsSubscribeScript());
    expect(js).toContain('fetch("/api/tips/subscribe"');
    expect(js).toContain("website");
  });
});
