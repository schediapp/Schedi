import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { handleRequest, type SchediEnv } from "../worker/handler";
import {
  UPGRADE_EVENTS_DATASET,
  UPGRADE_META,
  noteUpgradeEvent,
  parseUpgradeEvent,
  readUpgradeEventRequest,
} from "../src/lib/upgrade-event";

const require = createRequire(import.meta.url);
const engine = require("../src/lib/upgrade-prompt.js") as {
  FREE_WEEK_CAP: number;
  META: Record<string, { targetPlan: string; price: number; plans: string[]; presentation: string }>;
  COPY: { active: string; variants: Record<string, Record<string, { title: string; body: string }>> };
  prompt: (input: { facts: { plan?: string; complimentaryPro?: boolean; billingExempt?: boolean; demo?: boolean; hqManaged?: boolean }; location: string; variant?: string; weekCount?: number }) => {
    location: string;
    variant: string;
    plan: string;
    targetPlan: string;
    price: number;
    presentation: string;
    title: string;
    body: string;
    button: string;
    kicker: string;
  } | null;
  weekBanner: (facts: { plan?: string; complimentaryPro?: boolean; billingExempt?: boolean; demo?: boolean; hqManaged?: boolean }, count: number) => string;
  eventRecord: (kind: string, model: { location: string; variant: string; plan: string; targetPlan: string }, tenantId: string) => { event: string; price: number; tenantId: string } | null;
  audience: (facts: { plan?: string; complimentaryPro?: boolean; billingExempt?: boolean } | null) => string;
  activeVariant: (config: string, query: string) => string;
};

const ownerHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const bookingHtml = readFileSync(new URL("../site/booking.html", import.meta.url), "utf8");
const engineSource = readFileSync(new URL("../src/lib/upgrade-prompt.js", import.meta.url), "utf8").trim();

const FREE = { plan: "free" };
const STARTER = { plan: "starter" };
const PRO = { plan: "pro" };
const COMP = { plan: "free", complimentaryPro: true };
const EXEMPT = { plan: "starter", billingExempt: true };
const DEMO_FREE = { plan: "free", demo: true };
const HQ_FREE = { plan: "free", hqManaged: true };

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
  throw new Error("could not extract " + name);
}

function ctx() {
  return { waitUntil() {} };
}

describe("upgrade prompt copy", () => {
  it("keeps one engine in the owner portal and off the public booking page", () => {
    const start = ownerHtml.indexOf('<script id="schedi-upgrade-engine">');
    const end = ownerHtml.indexOf("</script>", start);
    expect(ownerHtml.slice(start, end).split(">", 1)[0]).toBe('<script id="schedi-upgrade-engine"');
    expect(ownerHtml.slice(start + '<script id="schedi-upgrade-engine">'.length, end).trim()).toBe(engineSource);
    expect(ownerHtml.match(/id="schediUpgradePrompt"/g)).toHaveLength(1);
    expect(ownerHtml.match(/id="schediUpgradeBanner"/g)).toHaveLength(1);
    expect(bookingHtml).not.toContain("schediUpgradePrompt");
    expect(bookingHtml).not.toContain("SchediUpgrade");
    expect(bookingHtml).not.toContain("upgrade-event");
    const bookingFn = ownerHtml.indexOf("function generateStandaloneHtmlForTenant");
    expect(ownerHtml.slice(bookingFn)).not.toContain("schediUpgradePrompt");
    expect(ownerHtml).toContain('COPY.active');
    expect(ownerHtml).toContain("window.startSchediCheckout(model.targetPlan)");
    expect(ownerHtml).not.toContain("multi-staff");
    expect(ownerHtml).not.toContain("Multi-staff");
  });

  it("uses the live plan prices and suppresses Pro, including complimentary Pro", () => {
    expect(engine.FREE_WEEK_CAP).toBe(5);
    expect(engine.COPY.active).toBe("b");
    for (const [location, meta] of Object.entries(UPGRADE_META)) {
      expect(engine.META[location]).toMatchObject({
        targetPlan: meta.targetPlan,
        price: meta.price,
        plans: [...meta.plans],
      });
      expect(meta.price === 29 || meta.price === 49).toBe(true);
    }
    expect(engine.audience(PRO)).toBe("");
    expect(engine.audience(COMP)).toBe("");
    expect(engine.audience(EXEMPT)).toBe("");
    expect(engine.audience(FREE)).toBe("free");
    expect(engine.audience(STARTER)).toBe("starter");
    for (const location of Object.keys(UPGRADE_META)) {
      expect(engine.prompt({ facts: PRO, location })).toBeNull();
      expect(engine.prompt({ facts: COMP, location })).toBeNull();
      expect(engine.prompt({ facts: EXEMPT, location })).toBeNull();
    }
    expect(engine.weekBanner(PRO, 5)).toBe("");
    expect(engine.weekBanner(COMP, 4)).toBe("");
    expect(engine.weekBanner(STARTER, 5)).toBe("");
    expect(engine.weekBanner(FREE, 0)).toBe("free_overview");
    expect(engine.weekBanner(FREE, 1)).toBe("free_overview");
    expect(engine.weekBanner(FREE, 2)).toBe("free_overview");
    expect(engine.weekBanner(FREE, 3)).toBe("free_overview");
    expect(engine.weekBanner(FREE, 4)).toBe("week_near");
    expect(engine.weekBanner(FREE, 5)).toBe("week_cap");
    expect(engine.weekBanner(FREE, 6)).toBe("week_cap");
    expect(engine.weekBanner(STARTER, 0)).toBe("");
    expect(engine.weekBanner(STARTER, 3)).toBe("");
    expect(engine.weekBanner(PRO, 0)).toBe("");
    expect(engine.weekBanner(PRO, 3)).toBe("");
    expect(engine.weekBanner(COMP, 0)).toBe("");
    expect(engine.weekBanner(COMP, 3)).toBe("");
    expect(engine.weekBanner(EXEMPT, 0)).toBe("");
    expect(engine.weekBanner(EXEMPT, 3)).toBe("");
    expect(engine.weekBanner(DEMO_FREE, 0)).toBe("");
    expect(engine.weekBanner(DEMO_FREE, 3)).toBe("");
    expect(engine.weekBanner(HQ_FREE, 0)).toBe("");
    expect(engine.weekBanner(HQ_FREE, 3)).toBe("");
    expect(engine.prompt({ facts: STARTER, location: "free_overview" })).toBeNull();
    expect(engine.prompt({ facts: PRO, location: "free_overview" })).toBeNull();
    expect(engine.prompt({ facts: COMP, location: "free_overview" })).toBeNull();
    expect(engine.prompt({ facts: EXEMPT, location: "free_overview" })).toBeNull();
  });

  it("names the limit, the plan, and the price, with a second wording variant", () => {
    const cases: Array<[string, object, string, number]> = [
      ["service", FREE, "starter", 29],
      ["free_overview", FREE, "starter", 29],
      ["week_near", FREE, "starter", 29],
      ["week_cap", FREE, "starter", 29],
      ["week_block", FREE, "starter", 29],
      ["payment_cashapp", FREE, "starter", 29],
      ["payment_venmo", FREE, "starter", 29],
      ["payment_zelle", FREE, "starter", 29],
      ["payment_paypal", FREE, "starter", 29],
      ["payment_card", FREE, "pro", 49],
      ["payment_card", STARTER, "pro", 49],
      ["deposit", STARTER, "pro", 49],
      ["recurring", FREE, "pro", 49],
      ["invoice", STARTER, "pro", 49],
      ["waitlist", FREE, "pro", 49],
      ["route", FREE, "pro", 49],
      ["route", STARTER, "pro", 49],
    ];
    for (const [location, facts, target, price] of cases) {
      for (const variant of ["a", "b"] as const) {
        const model = engine.prompt({ facts, location, variant });
        expect(model, location + variant).not.toBeNull();
        expect(model!.targetPlan).toBe(target);
        expect(model!.price).toBe(price);
        expect(model!.title.length).toBeGreaterThan(8);
        expect(model!.body).toContain(target === "pro" ? "Pro" : "Starter");
        expect(model!.body).toContain("$" + price);
        expect(model!.button).toBe((variant === "b" ? "Continue to " : "Upgrade to ") + (target === "pro" ? "Pro" : "Starter") + " · $" + price + "/mo");
        expect(model!.kicker).toContain("$" + price + "/mo");
        expect(model!.body.toLowerCase()).not.toContain("staff");
      }
    }
    expect(engine.prompt({ facts: STARTER, location: "service" })).toBeNull();
    expect(engine.prompt({ facts: STARTER, location: "payment_cashapp" })).toBeNull();
    expect(engine.prompt({ facts: STARTER, location: "week_cap" })).toBeNull();
    expect(engine.prompt({ facts: STARTER, location: "free_overview" })).toBeNull();
    const overview = engine.prompt({ facts: FREE, location: "free_overview" });
    expect(overview!.presentation).toBe("banner");
    expect(overview!.variant).toBe("b");
    expect(engine.activeVariant("a", "b")).toBe("b");
    expect(engine.activeVariant("b", "")).toBe("b");
    expect(engine.activeVariant("nope", "nope")).toBe("a");
    const near = engine.prompt({ facts: FREE, location: "week_near", variant: "a" });
    const cap = engine.prompt({ facts: FREE, location: "week_cap", variant: "a" });
    expect(near!.presentation).toBe("banner");
    expect(cap!.presentation).toBe("banner");
    expect(engine.prompt({ facts: FREE, location: "free_overview", variant: "a" })!.presentation).toBe("banner");
    expect(near!.title).not.toBe(cap!.title);
    expect(engine.prompt({ facts: FREE, location: "service", variant: "a" })!.title).not.toBe(
      engine.prompt({ facts: FREE, location: "service", variant: "b" })!.title,
    );
  });

  it("hooks each locked owner action and leaves the public booking document alone", () => {
    expect(ownerHtml).toContain("schediUpgradeOffer('service')");
    expect(ownerHtml).toContain("schediUpgradeOffer('week_block')");
    expect(ownerHtml).toContain("schediUpgradeOffer('payment_card')");
    expect(ownerHtml).toContain("schediUpgradeOffer('deposit')");
    expect(ownerHtml).toContain("schediUpgradeOffer('recurring')");
    expect(ownerHtml).toContain("schediUpgradeOffer('invoice')");
    expect(ownerHtml).toContain("schediUpgradeOffer('waitlist')");
    expect(ownerHtml).toContain("schediUpgradeOffer('owner_reminders')");
    expect(ownerHtml).toContain("schediUpgradeSyncBanner(tenant)");
    expect(ownerHtml).toContain("sendBeacon('/upgrade-event'");
    expect(ownerHtml).toContain("platformState.currentMode !== 'tenant'");
    expect(ownerHtml).toContain("demo: demo");
    expect(ownerHtml).toContain("hqManaged: hqManaged");
  });

  it("uses outcome-led Variant B copy for every location", () => {
    expect(engine.COPY.active).toBe("b");
    const expected: Record<string, string[]> = {
      service: ["every service you offer", "$29", "$0", "Cancel anytime"],
      free_overview: ["$29/mo", "$49/mo", "$0 booking fees", "Cash App", "Venmo", "Zelle", "PayPal", "deposits", "route planning", "Cancel anytime"],
      week_near: ["no weekly cap", "$29", "$0", "Cancel anytime"],
      week_cap: ["no weekly cap", "$29", "$0", "Cancel anytime"],
      week_block: ["no weekly cap", "$29", "$0", "Cancel anytime"],
      payment_cashapp: ["Cash App", "Venmo", "Zelle", "PayPal", "$0 commission", "$29"],
      payment_venmo: ["Cash App", "Venmo", "Zelle", "PayPal", "$0 commission", "$29"],
      payment_zelle: ["Cash App", "Venmo", "Zelle", "PayPal", "$0 commission", "$29"],
      payment_paypal: ["Cash App", "Venmo", "Zelle", "PayPal", "$0 commission", "$29"],
      payment_card: ["card payments", "$0 Schedi commission", "$49", "Cancel anytime"],
      deposit: ["no-shows", "deposits", "$49", "stays off until you turn it on"],
      recurring: ["repeat clients", "weekly, biweekly, or monthly", "$49"],
      invoice: ["payment-link invoice", "$49", "Nothing was sent"],
      waitlist: ["last-minute cancellations", "waitlist", "$49"],
      route: ["Spend less time driving", "reshuffles", "$49", "stays off until you turn it on", "Google/Apple Maps"],
      owner_reminders: ["appointment", "Starter", "$29", "$0", "Cancel anytime"],
    };
    for (const location of Object.keys(engine.META)) {
      const facts = engine.META[location].plans.includes("free") ? FREE : STARTER;
      const model = engine.prompt({ facts, location });
      expect(model, location).not.toBeNull();
      expect(model!.variant).toBe("b");
      const haystack = (model!.title + " " + model!.body).toLowerCase();
      for (const needle of expected[location]) {
        expect(haystack, location + " missing " + needle).toContain(needle.toLowerCase());
      }
      expect(model!.body).not.toContain("$99");
      expect(model!.body.toLowerCase()).not.toContain("staff");
      expect(engine.COPY.variants.a[location].title).not.toBe(engine.COPY.variants.b[location].title);
    }
    expect(engine.COPY.variants.a.service.title).toBe("Free includes one service");
    expect(engine.COPY.variants.a.week_near.title).toBe("4 of 5 bookings this week");
  });

  it("dismisses the Free overview banner for the rest of the week", () => {
    expect(ownerHtml).toContain('id="schediUpgradeBannerDismiss"');
    expect(ownerHtml).toContain("schediUpgradeBannerDismissed(tenant, location)");
    expect(ownerHtml).toContain("localStorage.setItem(schediUpgradeBannerKey(tenant, model.location), '1')");
    const store = new Map<string, string>();
    const banner = { hidden: false, removeAttribute() {} };
    const context = {
      localStorage: {
        getItem(key: string) { return store.has(key) ? store.get(key)! : null; },
        setItem(key: string, value: string) { store.set(key, String(value)); },
      },
      document: {
        getElementById(id: string) { return id === "schediUpgradeBanner" ? banner : null; },
      },
      rosterTodayIso() { return "2026-12-21"; },
      localISODate() { return "2026-12-21"; },
      weekStartKey() { return "2026-12-21"; },
      getTenant() { return { id: "northwind", slug: "northwind" }; },
      window: { __schediUpgradeBannerModel: { location: "free_overview" }, __schediUpgradeModalModel: null },
      schediUpgradeTrack() {},
      dismissedOverview: false,
      dismissedNear: false,
      key: "",
    };
    runInNewContext(
      [
        extractFunction(ownerHtml, "schediUpgradeTenantId"),
        extractFunction(ownerHtml, "schediUpgradeBannerKey"),
        extractFunction(ownerHtml, "schediUpgradeBannerDismissed"),
        extractFunction(ownerHtml, "schediUpgradeHideBanner"),
        extractFunction(ownerHtml, "schediUpgradeDismiss"),
        "schediUpgradeDismiss('banner');",
        "dismissedOverview = schediUpgradeBannerDismissed({ id: 'northwind', slug: 'northwind' }, 'free_overview');",
        "dismissedNear = schediUpgradeBannerDismissed({ id: 'northwind', slug: 'northwind' }, 'week_near');",
        "key = schediUpgradeBannerKey({ id: 'northwind', slug: 'northwind' }, 'free_overview');",
      ].join("\n"),
      context,
    );
    expect(context.key).toBe("schedi.upgrade.banner.v1.northwind.free_overview.2026-12-21");
    expect(context.dismissedOverview).toBe(true);
    expect(context.dismissedNear).toBe(false);
    expect(banner.hidden).toBe(true);
  });
});

describe("upgrade prompt events", () => {
  it("accepts an impression and ignores a bad or Pro record", () => {
    const model = engine.prompt({ facts: FREE, location: "invoice", variant: "b" })!;
    const row = engine.eventRecord("impression", model, "Harbor-Demo");
    expect(row).toMatchObject({ event: "impression", tenantId: "harbor-demo", price: 49, variant: "b" });
    expect(parseUpgradeEvent(row)).toEqual({
      event: "impression",
      location: "invoice",
      variant: "b",
      plan: "free",
      targetPlan: "pro",
      price: 49,
      tenantId: "harbor-demo",
    });
    expect(parseUpgradeEvent({ ...row, plan: "pro" })).toBeNull();
    expect(parseUpgradeEvent({ ...row, targetPlan: "starter" })).toBeNull();
    expect(parseUpgradeEvent({ ...row, location: "multi_staff" })).toBeNull();
    expect(parseUpgradeEvent({ ...row, tenantId: "not an id" })).toBeNull();
    expect(engine.eventRecord("hover", model, "harbor")).toBeNull();
  });

  it("writes one analytics point and skips a missing dataset", async () => {
    const points: Array<{ indexes?: string[]; blobs?: string[]; doubles?: number[] }> = [];
    const event = parseUpgradeEvent({
      event: "click",
      location: "service",
      variant: "a",
      plan: "free",
      targetPlan: "starter",
      price: 1,
      tenantId: "aura-exec",
    });
    expect(event?.price).toBe(29);
    expect(noteUpgradeEvent(undefined, event!)).toBe(false);
    expect(noteUpgradeEvent({ writeDataPoint(point) { points.push(point); } }, event!)).toBe(true);
    expect(points).toEqual([
      {
        indexes: ["service"],
        blobs: ["click", "service", "a", "free", "starter", "aura-exec"],
        doubles: [29],
      },
    ]);
    expect(UPGRADE_EVENTS_DATASET).toBe("schedi_upgrade_events");
    const request = new Request("https://schedi.app/upgrade-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    });
    expect(await readUpgradeEventRequest(request)).toMatchObject({ location: "service", price: 29 });
  });

  it("records through the site worker and stays off the booking page", async () => {
    const points: Array<{ blobs?: string[] }> = [];
    const env: SchediEnv = {
      FIREBASE_PROJECT_ID: "siteforge-97699",
      UPGRADE_EVENTS: { writeDataPoint(point) { points.push(point); } },
      ASSETS: {
        async fetch(request: Request) {
          const path = new URL(request.url).pathname;
          if (path === "/index.html") return new Response(ownerHtml, { headers: { "content-type": "text/html" } });
          if (path === "/booking.html") return new Response(bookingHtml, { headers: { "content-type": "text/html" } });
          if (path === "/hq.html") return new Response("hq", { headers: { "content-type": "text/html" } });
          return new Response("missing", { status: 404 });
        },
      },
    };
    const good = await handleRequest(
      new Request("https://schedi.app/upgrade-event", {
        method: "POST",
        body: JSON.stringify({
          event: "dismiss",
          location: "week_near",
          variant: "a",
          plan: "free",
          targetPlan: "starter",
          tenantId: "northwind",
        }),
      }),
      env,
      ctx(),
    );
    expect(good.status).toBe(200);
    expect(await good.json()).toEqual({ ok: true, stored: true });
    expect(points[0]?.blobs).toEqual(["dismiss", "week_near", "a", "free", "starter", "northwind"]);

    const bad = await handleRequest(
      new Request("https://schedi.app/upgrade-event", { method: "POST", body: "{\"event\":\"click\"}" }),
      env,
      ctx(),
    );
    expect(bad.status).toBe(400);

    const login = await handleRequest(new Request("https://schedi.app/login"), env, ctx());
    expect(login.status).toBe(200);
    const portal = await login.text();
    expect(portal).toContain("schediUpgradePrompt");
    expect(portal).toContain("id=\"schedi-upgrade-engine\"");
  });
});
