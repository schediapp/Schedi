import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { handleRequest, type SchediEnv } from "../worker/handler";
import { projectPublicBooking } from "../worker/booking-document";
import { renderMarketingPage } from "../worker/render";
import { MARKETING_PAGES } from "../worker/content";
import {
  applySignupAttribution,
  attributionFromPage,
  attributionSetCookieHeader,
  installSignupAttribution,
  mergeSignupAttribution,
  sanitizeSignupAttribution,
  signupAttributionScript,
} from "../worker/signup-attribution.js";
import { privateView, shapePublicBookingFields } from "../workers/schedi-email-worker/src/tenant-private.js";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const hqHtml = readFileSync(new URL("../site/hq.html", import.meta.url), "utf8");

function env(): SchediEnv {
  return { FIREBASE_PROJECT_ID: "siteforge-97699" };
}

function memoryStorage() {
  const data: Record<string, string> = {};
  return {
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key: string, value: string) {
      data[key] = String(value);
    },
  };
}

function page(href: string, referrer: string, storage: { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void }, cookie = "") {
  const url = new URL(href);
  const jar = { value: cookie };
  const root = {
    location: { search: url.search, pathname: url.pathname, origin: url.origin },
    document: {
      referrer,
      get cookie() {
        return jar.value;
      },
      set cookie(value: string) {
        jar.value = value;
      },
    },
    localStorage: storage,
    schediReadSignupAttribution: null as null | (() => unknown),
  };
  return root;
}

function extractFunction(source: string, name: string): string {
  const start = source.indexOf("function " + name);
  const brace = source.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error("could not extract " + name);
}

describe("signup attribution capture", () => {
  it("sanitizes UTM fields, drops control characters, and bounds length", () => {
    const clean = sanitizeSignupAttribution({
      utm_source: " x\u0000\n ",
      utm_medium: "email",
      utm_campaign: "c".repeat(200),
      utm_content: "hero",
      utm_term: "booking software",
      landing_path: "/pricing",
      referrer: "https://news.example/story",
      ownerEmail: "hidden@example.com",
    });
    expect(clean).toEqual({
      utm_source: "x",
      utm_medium: "email",
      utm_campaign: "c".repeat(128),
      utm_content: "hero",
      utm_term: "booking software",
      landing_path: "/pricing",
      referrer: "https://news.example/story",
    });
    expect(sanitizeSignupAttribution(null)).toBeNull();
    expect(sanitizeSignupAttribution("utm")).toBeNull();
    expect(sanitizeSignupAttribution({})).toBeNull();
    expect(sanitizeSignupAttribution({ landing_path: "javascript:alert(1)" })).toBeNull();
    expect(sanitizeSignupAttribution({ landing_path: "/pricing/../secret" })).toBeNull();
    expect(sanitizeSignupAttribution({ referrer: "https://schedi.app/pricing", landing_path: "/" })?.referrer).toBeUndefined();
    expect(sanitizeSignupAttribution({ referrer: "https://www.schedi.app/", landing_path: "/signup" })?.referrer).toBeUndefined();
    expect(sanitizeSignupAttribution({ referrer: "https://preview.example/", landing_path: "/" }, "https://preview.example")?.referrer).toBeUndefined();
  });

  it("reads campaign params and ignores a same-origin referrer", () => {
    expect(attributionFromPage("?utm_source=Ad&utm_campaign=spring", "/pricing", "https://schedi.app/", "https://schedi.app")).toEqual({
      utm_source: "Ad",
      utm_campaign: "spring",
      landing_path: "/pricing",
    });
    expect(attributionFromPage("", "/compare", "https://www.google.com/search?q=schedi", "https://schedi.app")).toMatchObject({
      landing_path: "/compare",
      referrer: "https://www.google.com/search?q=schedi",
    });
  });

  it("keeps the first touch across internal navigation and replaces UTM fields when a new campaign arrives", () => {
    const storage = memoryStorage();
    const first = page("https://schedi.app/?utm_source=newsletter&utm_medium=email&utm_campaign=march&utm_content=hero", "https://news.example/a", storage);
    expect(installSignupAttribution(first)).toEqual({
      utm_source: "newsletter",
      utm_medium: "email",
      utm_campaign: "march",
      utm_content: "hero",
      landing_path: "/",
      referrer: "https://news.example/a",
    });

    const pricing = page("https://schedi.app/pricing", "https://schedi.app/", storage);
    expect(installSignupAttribution(pricing)?.utm_campaign).toBe("march");
    expect(installSignupAttribution(pricing)?.landing_path).toBe("/");
    expect(JSON.parse(storage.getItem("schedi.signupAttribution") || "{}").utm_source).toBe("newsletter");

    const again = page("https://schedi.app/signup?utm_source=x&utm_campaign=launch", "https://x.com/schedi", storage);
    const updated = installSignupAttribution(again);
    expect(updated).toEqual({
      utm_source: "x",
      utm_campaign: "launch",
      landing_path: "/signup",
      referrer: "https://x.com/schedi",
    });
    expect(updated && "utm_content" in updated).toBe(false);
    expect(updated && "utm_medium" in updated).toBe(false);
  });

  it("copies a redirect cookie into localStorage and still works when storage throws", () => {
    const header = attributionSetCookieHeader(
      new URL("https://schedi.app/pricing?utm_source=ad&utm_campaign=spring"),
      "https://ads.example/click",
    );
    expect(header.startsWith("schedi_attr=")).toBe(true);
    expect(header).toContain("Secure");
    expect(header).not.toContain("HttpOnly");
    const storage = memoryStorage();
    const landed = page("https://schedi.app/pricing", "https://schedi.app/pricing?utm_source=ad", storage, header.split(";")[0]);
    expect(installSignupAttribution(landed)).toMatchObject({
      utm_source: "ad",
      utm_campaign: "spring",
      landing_path: "/pricing",
      referrer: "https://ads.example/click",
    });
    expect(landed.document.cookie).toContain("Max-Age=0");

    const blocked = page("https://schedi.app/?utm_source=seo", "https://www.google.com/", memoryStorage());
    Object.defineProperty(blocked, "localStorage", { get() { throw new Error("blocked"); } });
    expect(() => installSignupAttribution(blocked)).not.toThrow();
    expect(installSignupAttribution(blocked)).toMatchObject({ utm_source: "seo" });
  });

  it("merges an empty follow-up visit without erasing the stored campaign", () => {
    const stored = sanitizeSignupAttribution({ utm_source: "outreach", utm_campaign: "list-a", landing_path: "/", referrer: "https://mail.example/m" });
    expect(mergeSignupAttribution(stored, { landing_path: "/demo" })).toEqual(stored);
    expect(mergeSignupAttribution(null, null)).toBeNull();
  });
});

describe("signup attribution script and pages", () => {
  it("serves a classic external script with no inline capture on marketing pages", async () => {
    const script = signupAttributionScript();
    expect(script).not.toContain("export ");
    expect(script).not.toContain("import ");
    expect(script).toContain("schedi.signupAttribution");
    const storage = memoryStorage();
    const root = page("https://schedi.app/?utm_source=seo&utm_medium=organic", "https://www.google.com/search?q=schedi", storage);
    const context = { URL, URLSearchParams, JSON, window: root };
    vm.createContext(context);
    vm.runInContext(script, context);
    expect(JSON.parse(storage.getItem("schedi.signupAttribution") || "{}")).toMatchObject({
      utm_source: "seo",
      utm_medium: "organic",
      referrer: "https://www.google.com/search?q=schedi",
    });

    const response = await handleRequest(new Request("https://schedi.app/signup-attribution.js"), env(), { waitUntil() {} });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("javascript");
    const body = await response.text();
    expect(body).toContain("installSignupAttribution");
    expect(body).not.toContain("<script");

    const home = renderMarketingPage(MARKETING_PAGES.find((page) => page.path === "/")!);
    expect(home).toContain('<script src="/signup-attribution.js"></script>');
    expect(home).not.toContain("schedi.signupAttribution");
    expect(indexHtml).toContain('<script src="/signup-attribution.js"></script>');
    expect(hqHtml).toContain('<script src="/signup-attribution.js"></script>');
    expect(indexHtml).toContain("signupAttribution: signupAttribution");
    expect(hqHtml).toContain("signupAttribution: signupAttribution");
  });

  it("stashes stripped UTM parameters on the canonical redirect", async () => {
    const response = await handleRequest(
      new Request("https://schedi.app/pricing?utm_source=ad&utm_campaign=spring", {
        headers: { Referer: "https://x.com/schedi" },
      }),
      env(),
      { waitUntil() {} },
    );
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("https://schedi.app/pricing");
    const cookie = response.headers.get("set-cookie") || "";
    expect(cookie).toContain("schedi_attr=");
    expect(cookie).toContain("utm_source=ad");
    expect(cookie).toContain("utm_campaign=spring");
    expect(cookie).toContain("referrer=");
    expect(decodeURIComponent(cookie)).toContain("https://x.com/schedi");

    const internal = await handleRequest(
      new Request("https://schedi.app/pricing/", { headers: { Referer: "https://schedi.app/" } }),
      env(),
      { waitUntil() {} },
    );
    expect(internal.status).toBe(301);
    expect(internal.headers.get("set-cookie")).toBeNull();
  });
});

describe("signup attribution storage and HQ", () => {
  const sample = {
    utm_source: "outreach",
    utm_campaign: "list-a",
    referrer: "https://mail.example/thread",
    landing_path: "/pricing",
  };

  it("stores the map on the private tenant record and returns it to HQ", () => {
    const tenant = applySignupAttribution({ id: "bright-cuts", name: "Bright Cuts", plan: "free" }, {
      ...sample,
      utm_source: " outreach\u0007 ",
      utm_campaign: "list-a".padEnd(300, "x"),
      referrer: "https://schedi.app/pricing",
      extra: "nope",
    });
    expect(tenant.signupAttribution.utm_source).toBe("outreach");
    expect(tenant.signupAttribution.utm_campaign).toHaveLength(128);
    expect(tenant.signupAttribution.referrer).toBeUndefined();
    expect(tenant.signupAttribution.extra).toBeUndefined();
    const kept = applySignupAttribution({ id: "bright-cuts", name: "Bright Cuts", plan: "free" }, sample);
    expect(kept.signupAttribution).toEqual(sample);

    const shaped = shapePublicBookingFields(kept);
    expect(shaped.pub.signupAttribution).toBeUndefined();
    expect(shaped.priv.signupAttribution).toEqual(sample);
    expect(privateView("bright-cuts", shaped.priv, "agency").signupAttribution).toEqual(sample);
    expect(privateView("bright-cuts", shaped.priv).signupAttribution).toBeUndefined();
    expect(privateView("bright-cuts", shaped.priv, "owner").signupAttribution).toBeUndefined();
    expect(projectPublicBooking(kept).signupAttribution).toBeUndefined();
    expect(applySignupAttribution({ id: "plain" }, null).signupAttribution).toBeUndefined();
  });

  it("renders source, campaign, and referrer on the HQ business card", () => {
    const source = extractFunction(hqHtml, "hqDashSource");
    const html = extractFunction(hqHtml, "hqDashSourceHtml");
    const sandbox = {
      esc(value: string) { return String(value); },
      tenant: { signupAttribution: sample },
      line: "",
      card: "",
    };
    vm.createContext(sandbox);
    vm.runInContext(source + "\n" + html + "\nline = hqDashSource(tenant);\ncard = hqDashSourceHtml(tenant);", sandbox);
    expect(sandbox.line).toBe("outreach · list-a · https://mail.example/thread");
    expect(sandbox.card).toContain("From outreach · list-a · https://mail.example/thread");
    expect(hqHtml).toContain("hqDashSourceHtml(t)");
    expect(hqHtml).toContain("Signup source");
    expect(indexHtml).toContain("'signupAttribution'");
    expect(hqHtml).toContain("'signupAttribution'");
  });
});
