import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { handleRequest, type SchediEnv } from "../worker/handler";
import { MARKETING_PAGES } from "../worker/content";
import { renderMarketingPage } from "../worker/render";
import {
  DEMO_MOBILE_CANONICAL,
  DEMO_MOBILE_DESCRIPTION,
  DEMO_MOBILE_HOME,
  DEMO_MOBILE_LEDE,
  DEMO_MOBILE_MONDAY,
  DEMO_MOBILE_REQUEST,
  DEMO_MOBILE_RESHUFFLE,
  DEMO_MOBILE_SUGGESTIONS,
  DEMO_MOBILE_TITLE,
  DEMO_MOBILE_TODAY,
  DEMO_SCRIPT_PATH,
  DEMO_SIGNUP_HREF,
  renderDemoBookingScript,
} from "../worker/demo-booking";
import { signupAttributionRef } from "../workers/schedi-email-worker/src/signup-ref.js";
import { buildDayRouteLinks } from "../workers/schedi-email-worker/src/route-links.js";

const chrome = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((path) => existsSync(path));

const SHELL = "<!DOCTYPE html><html><head><title>Schedi</title></head><body>app</body></html>";

function ctx() {
  return { waitUntil() {} };
}

function env(): SchediEnv {
  return {
    FIREBASE_PROJECT_ID: "siteforge-97699",
    ASSETS: {
      async fetch(request: Request) {
        const path = new URL(request.url).pathname;
        if (path === "/index.html" || path === "/booking.html") {
          return new Response(SHELL, { headers: { "content-type": "text/html; charset=utf-8" } });
        }
        return new Response("missing", { status: 404, headers: { "content-type": "text/plain" } });
      },
    },
  };
}

type FakeEl = {
  id: string;
  innerHTML: string;
  attrs: Record<string, string>;
  parentNode: FakeEl | null;
  listeners: Record<string, (event: { target: FakeEl }) => void>;
  children: FakeEl[];
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, fn: (event: { target: FakeEl }) => void): void;
  querySelectorAll(selector: string): FakeEl[];
};

function element(id = ""): FakeEl {
  const el: FakeEl = {
    id,
    innerHTML: "",
    attrs: {},
    parentNode: null,
    listeners: {},
    children: [],
    getAttribute(name: string) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    setAttribute(name: string, value: string) {
      this.attrs[name] = value;
    },
    removeAttribute(name: string) {
      delete this.attrs[name];
    },
    addEventListener(type: string, fn: (event: { target: FakeEl }) => void) {
      this.listeners[type] = fn;
    },
    querySelectorAll(selector: string) {
      const name = selector.replace(/[\[\]]/g, "");
      return this.children.filter((child) => child.getAttribute(name.split("=")[0]) != null);
    },
  };
  return el;
}

function click(panel: FakeEl, name: string, value: string) {
  const target = element();
  target.parentNode = panel;
  target.setAttribute(name, value);
  const listener = panel.listeners.click;
  if (!listener) throw new Error("demo panel has no click listener");
  listener({ target });
}

function clockMins(label: string): number {
  const match = /^\s*(\d{1,2}):(\d{2})\s*(AM|PM)\s*$/i.exec(label);
  if (!match) return 0;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const suffix = match[3].toUpperCase();
  if (suffix === "PM" && hour !== 12) hour += 12;
  if (suffix === "AM" && hour === 12) hour = 0;
  return hour * 60 + minute;
}

function mondayAddresses(confirmedTime = "", reshuffled = false): string[] {
  const stops = DEMO_MOBILE_MONDAY.map((stop) => ({
    time: reshuffled ? DEMO_MOBILE_RESHUFFLE.monday.times[stop.id] : stop.time,
    address: stop.address,
  }));
  if (confirmedTime) stops.push({ time: confirmedTime, address: DEMO_MOBILE_REQUEST.address });
  stops.sort((a, b) => clockMins(a.time) - clockMins(b.time));
  return stops.map((stop) => stop.address);
}

function todayAddresses(reshuffled = false): string[] {
  const stops = DEMO_MOBILE_TODAY.map((stop) => ({
    time: reshuffled ? DEMO_MOBILE_RESHUFFLE.today.times[stop.id] : stop.time,
    address: stop.address,
  }));
  stops.sort((a, b) => clockMins(a.time) - clockMins(b.time));
  return stops.map((stop) => stop.address);
}

function unescapeHtml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function daySection(html: string, day: string): string {
  const marker = `data-day-route="${day}"`;
  const start = html.indexOf(marker);
  if (start < 0) throw new Error(`missing ${day} route section`);
  const rest = html.slice(start + marker.length);
  const next = rest.search(/data-day-route="/);
  return next === -1 ? rest : rest.slice(0, next);
}

function routeHref(html: string, day: string, which: "google" | "apple"): string {
  const section = daySection(html, day);
  const match = section.match(new RegExp(`data-route="${which}" href="([^"]+)"`));
  if (!match) throw new Error(`missing ${day} ${which} link`);
  return unescapeHtml(match[1]);
}

function expectDayLinks(html: string, day: "monday" | "today", addresses: string[]) {
  const built = buildDayRouteLinks(
    addresses.map((serviceAddress) => ({ serviceAddress })),
    { homeAddress: DEMO_MOBILE_HOME, mobile: false },
  );
  expect(built.legs).toHaveLength(1);
  expect(routeHref(html, day, "google")).toBe(built.legs[0].googleHref);
  expect(routeHref(html, day, "apple")).toBe(built.legs[0].appleHref);
  const section = unescapeHtml(daySection(html, day));
  expect(section).toContain(built.legs[0].googleLabel);
  expect(section).toContain(built.legs[0].appleLabel);
  expect(section).toContain('target="_blank"');
  expect(section).toContain('rel="noopener noreferrer"');
}

function openTag(html: string, id: string): string {
  const match = html.match(new RegExp(`<(?:div|a) id="${id}"[^>]*>`));
  return match ? match[0] : "";
}

function bootDemo(search: string, hash = "") {
  const root = element("demo-book");
  const panel = element("demo-panel");
  panel.parentNode = root;
  for (const step of ["service", "time", "confirm"]) {
    const item = element();
    item.setAttribute("data-step", step);
    item.parentNode = root;
    root.children.push(item);
  }
  const shell = element("demo-shell");
  const standard = element("demo-standard");
  const mobile = element("demo-mobile");
  const routePanel = element("demo-route-panel");
  const tabStandard = element("demo-mode-standard");
  const tabMobile = element("demo-mode-mobile");
  const viewOwner = element("demo-view-owner");
  const viewClient = element("demo-view-client");
  const ids: Record<string, FakeEl> = {
    "demo-book": root,
    "demo-panel": panel,
    "demo-shell": shell,
    "demo-standard": standard,
    "demo-mobile": mobile,
    "demo-route-panel": routePanel,
    "demo-mode-standard": tabStandard,
    "demo-mode-mobile": tabMobile,
    "demo-view-owner": viewOwner,
    "demo-view-client": viewClient,
  };
  const document = {
    readyState: "complete",
    getElementById(id: string) {
      return ids[id] || null;
    },
    addEventListener() {},
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { configurable: true, writable: true, value: { search, hash } });
  try {
    // The script is a string built for the browser. Run that string, not a second copy of the flow.
    // eslint-disable-next-line no-new-func
    new Function("document", renderDemoBookingScript())(document);
  } finally {
    if (previous) Object.defineProperty(globalThis, "location", previous);
    else delete (globalThis as { location?: Location }).location;
  }
  return { root, panel, shell, standard, mobile, routePanel, tabStandard, tabMobile, viewOwner, viewClient };
}

describe("sample booking demo", () => {
  it("puts a sample-booking call to action on the homepage", () => {
    const home = renderMarketingPage(MARKETING_PAGES.find((page) => page.path === "/")!);
    expect(home).toContain('href="/demo">See a sample booking page</a>');
    expect(home).toContain("Free plan, $0");
    expect(home).not.toContain(DEMO_SIGNUP_HREF);
  });

  it("serves /demo as a public sample and keeps signup attribution", async () => {
    const page = await handleRequest(new Request("https://schedi.app/demo"), env(), ctx());
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("Try a sample booking page");
    expect(html).toContain("Fresh Cuts Studio");
    expect(html).toContain('id="demo-panel"');
    expect(html).toContain(`src="${DEMO_SCRIPT_PATH}"`);
    expect(html).toContain(`href="${DEMO_SIGNUP_HREF}"`);
    expect(html).toContain("Nothing you pick is booked.");
    expect(html).not.toContain("$29");
    expect(html).not.toContain("$49");

    const scriptRes = await handleRequest(new Request(`https://schedi.app${DEMO_SCRIPT_PATH}`), env(), ctx());
    expect(scriptRes.status).toBe(200);
    expect(scriptRes.headers.get("content-type")).toMatch(/javascript/);
    const script = await scriptRes.text();
    expect(script).toBe(renderDemoBookingScript());
    expect(script).toContain(DEMO_SIGNUP_HREF);
    expect(script).not.toContain("/api/bookings");
    expect(script).not.toContain("fetch(");

    const signup = await handleRequest(new Request(`https://schedi.app${DEMO_SIGNUP_HREF}`), env(), ctx());
    expect(signup.status).toBe(200);
    expect(signup.headers.get("location")).toBeNull();
  });

  it("walks service, time, and confirm without booking", () => {
    const root = element("demo-book");
    const panel = element("demo-panel");
    panel.parentNode = root;
    for (const step of ["service", "time", "confirm"]) {
      const item = element();
      item.setAttribute("data-step", step);
      item.parentNode = root;
      root.children.push(item);
    }
    const ids: Record<string, FakeEl> = { "demo-book": root, "demo-panel": panel };
    const document = {
      readyState: "complete",
      getElementById(id: string) {
        return ids[id] || null;
      },
      addEventListener() {},
    };
    // The script is a string built for the browser. Run that string, not a second copy of the flow.
    // eslint-disable-next-line no-new-func
    new Function("document", renderDemoBookingScript())(document);

    expect(panel.innerHTML).toContain("Classic cut");
    expect(panel.innerHTML).toContain("Beard trim");
    expect(panel.innerHTML).toContain("Cut and beard");
    expect(panel.innerHTML).not.toContain(DEMO_SIGNUP_HREF);

    click(panel, "data-service", "cut");
    expect(panel.innerHTML).toContain("2. Pick a day and time");
    const dates = [...panel.innerHTML.matchAll(/data-date="([^"]+)"/g)].map((match) => match[1]);
    expect(dates.length).toBeGreaterThan(0);
    for (const iso of dates) {
      const day = new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))).getDay();
      expect(day === 0 || day === 1).toBe(false);
    }

    let picked = "";
    for (const iso of dates) {
      click(panel, "data-date", iso);
      const times = [...panel.innerHTML.matchAll(/data-time="([^"]+)"/g)].map((match) => match[1]);
      if (times.length) {
        picked = times[0];
        break;
      }
    }
    expect(picked).not.toBe("");
    click(panel, "data-time", picked);
    expect(panel.innerHTML).toContain("3. Confirm");
    expect(panel.innerHTML).toContain("This sample stops here. Nothing is booked.");
    expect(panel.innerHTML).toContain(`href="${DEMO_SIGNUP_HREF}"`);
    expect(panel.innerHTML).toContain("Create your booking page");
    expect(panel.innerHTML).toContain("Classic cut");
    expect(panel.innerHTML).toContain(picked);
    expect(root.children.find((item) => item.getAttribute("data-step") === "confirm")?.getAttribute("aria-current")).toBe("step");
  });

  it("links the mobile route sample from /demo and keeps ?mode=mobile", async () => {
    const standard = await handleRequest(new Request("https://schedi.app/demo"), env(), ctx());
    expect(standard.status).toBe(200);
    const standardHtml = await standard.text();
    expect(standardHtml).toContain("Mobile / Route Business");
    expect(standardHtml).toContain('href="/demo?mode=mobile"');
    expect(standardHtml).toContain("Apex Mobile Detailing");
    expect(openTag(standardHtml, "demo-mobile")).toContain("hidden");
    expect(openTag(standardHtml, "demo-standard")).not.toContain("hidden");
    expect(openTag(standardHtml, "demo-mode-mobile")).toContain('aria-selected="false"');

    const mobile = await handleRequest(new Request("https://schedi.app/demo?mode=mobile"), env(), ctx());
    expect(mobile.status).toBe(200);
    expect(mobile.headers.get("location")).toBeNull();
    const html = await mobile.text();
    expect(html).toContain(DEMO_MOBILE_LEDE);
    expect(html).toContain("Apex Mobile Detailing");
    expect(html).toContain("Fresh Cuts Studio");
    expect(openTag(html, "demo-standard")).toContain("hidden");
    expect(openTag(html, "demo-mobile")).not.toContain("hidden");
    expect(openTag(html, "demo-mode-mobile")).toContain('aria-selected="true"');

    const scriptRes = await handleRequest(new Request(`https://schedi.app${DEMO_SCRIPT_PATH}`), env(), ctx());
    const script = await scriptRes.text();
    expect(script).not.toContain("fetch(");
    expect(script).not.toContain("/api/bookings");
    expect(script).not.toContain("/api/route");
    expect(script).not.toContain("mapbox");
    expect(script).not.toContain("firestore");
    expect(script).not.toContain("googleapis");
    expect(script).toContain("Check route reshuffle");
    expect(script).toContain("Apply &amp; notify");
    expect(script).not.toContain("Apply without emailing");

    const messy = await handleRequest(new Request("https://schedi.app/demo?mode=Mobile&utm_source=outreach"), env(), ctx());
    expect(messy.status).toBe(301);
    expect(messy.headers.get("location")).toBe("https://schedi.app/demo?mode=mobile");

    const www = await handleRequest(new Request("https://www.schedi.app/demo?mode=mobile"), env(), ctx());
    expect(www.status).toBe(301);
    expect(www.headers.get("location")).toBe("https://schedi.app/demo?mode=mobile");

    const pricing = await handleRequest(new Request("https://schedi.app/pricing?mode=mobile"), env(), ctx());
    expect(pricing.status).toBe(301);
    expect(pricing.headers.get("location")).toBe("https://schedi.app/pricing");
  });

  it("uses mobile-route metadata on /demo?mode=mobile and keeps barbershop metadata on /demo", async () => {
    const mobile = await handleRequest(new Request("https://schedi.app/demo?mode=mobile"), env(), ctx());
    expect(mobile.status).toBe(200);
    const mobileHtml = await mobile.text();
    expect(mobileHtml).toContain(`<title>${DEMO_MOBILE_TITLE}</title>`);
    expect(mobileHtml).toContain(`<meta name="description" content="${DEMO_MOBILE_DESCRIPTION}">`);
    expect(mobileHtml).toContain(`<meta property="og:title" content="${DEMO_MOBILE_TITLE}">`);
    expect(mobileHtml).toContain(`<meta property="og:description" content="${DEMO_MOBILE_DESCRIPTION}">`);
    expect(mobileHtml).toContain(`<meta name="twitter:title" content="${DEMO_MOBILE_TITLE}">`);
    expect(mobileHtml).toContain(`<meta name="twitter:description" content="${DEMO_MOBILE_DESCRIPTION}">`);
    expect(mobileHtml).toContain(`<meta property="og:url" content="${DEMO_MOBILE_CANONICAL}">`);
    expect(mobileHtml).toContain(`<link rel="canonical" href="${DEMO_MOBILE_CANONICAL}">`);
    const mobileHead = mobileHtml.slice(0, mobileHtml.indexOf("</head>"));
    expect(mobileHead.toLowerCase()).not.toContain("barbershop");

    const standard = await handleRequest(new Request("https://schedi.app/demo"), env(), ctx());
    expect(standard.status).toBe(200);
    const standardHtml = await standard.text();
    const demoPage = MARKETING_PAGES.find((page) => page.path === "/demo")!;
    expect(standardHtml).toContain(`<title>${demoPage.title}</title>`);
    expect(standardHtml).toContain(`<meta name="description" content="${demoPage.description}">`);
    expect(standardHtml).toContain(`<meta property="og:title" content="${demoPage.title}">`);
    expect(standardHtml).toContain(`<meta property="og:description" content="${demoPage.description}">`);
    expect(standardHtml).toContain(`<meta name="twitter:description" content="${demoPage.description}">`);
    expect(standardHtml).toContain("barbershop");
    expect(standardHtml).toContain('<link rel="canonical" href="https://schedi.app/demo">');
  });

  it("places the pending stop on Monday and rebuilds the day route", () => {
    const demo = bootDemo("?mode=mobile");
    expect(demo.standard.getAttribute("hidden")).toBe("");
    expect(demo.mobile.getAttribute("hidden")).toBeNull();
    expect(demo.tabMobile.getAttribute("aria-selected")).toBe("true");
    expect(demo.routePanel.innerHTML).toContain("Riley Santos");
    expect(demo.routePanel.innerHTML).toContain("East Providence");
    expect(demo.routePanel.innerHTML).toContain("Morning, Afternoon");
    expect(demo.routePanel.innerHTML).toContain("Schedule time");
    expect(demo.routePanel.innerHTML).toContain("25 Dorrance St, Providence, RI 02903");
    expect(demo.routePanel.innerHTML).toContain("Try rescheduling a client");
    expect(demo.routePanel.innerHTML).toContain("Pinned");
    expect(demo.routePanel.innerHTML).toContain("Morgan Ellis");
    expectDayLinks(demo.routePanel.innerHTML, "monday", mondayAddresses());
    expectDayLinks(demo.routePanel.innerHTML, "today", todayAddresses());
    expect(routeHref(demo.routePanel.innerHTML, "monday", "google")).not.toContain(encodeURIComponent(DEMO_MOBILE_REQUEST.address));

    click(demo.routePanel, "data-schedule", DEMO_MOBILE_REQUEST.id);
    expect(demo.routePanel.innerHTML).toContain("Best route fit");
    expect(demo.routePanel.innerHTML).toContain(`${DEMO_MOBILE_SUGGESTIONS[0].time} · ${DEMO_MOBILE_SUGGESTIONS[0].summary}`);
    expect(demo.routePanel.innerHTML).toContain("2:15 PM");
    expect(demo.routePanel.innerHTML).toContain("5:00 PM");
    expect(demo.routePanel.innerHTML).toContain("Confirm &amp; notify client");

    click(demo.routePanel, "data-confirm", "schedule");
    expect(demo.routePanel.innerHTML).toContain("Pick a suggested time.");
    expect(demo.routePanel.innerHTML).not.toContain("Client notified");

    click(demo.routePanel, "data-suggest", "10:30 AM");
    expect(demo.routePanel.innerHTML).toContain('aria-pressed="true"');
    expect(demo.routePanel.innerHTML).toContain('value="10:30"');

    click(demo.routePanel, "data-confirm", "schedule");
    expect(demo.routePanel.innerHTML).toContain("Confirmed for Monday 10:30 AM · Client notified");
    expect(demo.routePanel.innerHTML).not.toContain(">Schedule time<");
    expectDayLinks(demo.routePanel.innerHTML, "monday", mondayAddresses("10:30 AM"));
    const google = new URL(routeHref(demo.routePanel.innerHTML, "monday", "google"));
    expect(google.searchParams.get("origin")).toBe(DEMO_MOBILE_HOME);
    expect(google.searchParams.get("destination")).toBe("50 Kennedy Plaza, Providence, RI 02903");
    expect(google.searchParams.get("waypoints")).toBe(
      ["25 Dorrance St, Providence, RI 02903", DEMO_MOBILE_REQUEST.address, "100 Westminster St, Providence, RI 02903", "45 Broad St, Pawtucket, RI 02860"].join("|"),
    );
    expect(google.searchParams.get("travelmode")).toBe("driving");
    const apple = new URL(routeHref(demo.routePanel.innerHTML, "monday", "apple"));
    expect(apple.searchParams.get("source")).toBe(DEMO_MOBILE_HOME);
    expect(apple.searchParams.get("destination")).toBe("50 Kennedy Plaza, Providence, RI 02903");
    expect(apple.searchParams.getAll("waypoint")).toEqual([
      "25 Dorrance St, Providence, RI 02903",
      DEMO_MOBILE_REQUEST.address,
      "100 Westminster St, Providence, RI 02903",
      "45 Broad St, Pawtucket, RI 02860",
    ]);
    expectDayLinks(demo.routePanel.innerHTML, "today", todayAddresses());

    click(demo.routePanel, "data-demo-reset", "1");
    expect(demo.routePanel.innerHTML).not.toContain("Client notified");
    expect(demo.routePanel.innerHTML).toContain("Schedule time");
    expectDayLinks(demo.routePanel.innerHTML, "monday", mondayAddresses());
    expect(routeHref(demo.routePanel.innerHTML, "monday", "google")).not.toContain(encodeURIComponent(DEMO_MOBILE_REQUEST.address));
  });

  it("reschedules a Monday stop and applies the route reshuffle", () => {
    const demo = bootDemo("?mode=mobile");
    expect(demo.routePanel.innerHTML).toContain('data-reschedule="dana"');
    expect(demo.routePanel.innerHTML).toContain('data-reschedule="jordan"');
    expect(demo.routePanel.innerHTML).toContain('data-reschedule="chris"');
    expect(demo.routePanel.innerHTML).toContain("Pinned");

    click(demo.routePanel, "data-reschedule", "dana");
    expect(demo.routePanel.innerHTML).toContain("Reschedule appointment");
    expect(demo.routePanel.innerHTML).toContain("Currently Monday 3:30 PM");
    expect(demo.routePanel.innerHTML).toContain('value="09:00"');
    expect(demo.routePanel.innerHTML).toContain("Check route reshuffle");
    expect(demo.routePanel.innerHTML).not.toContain("Review before and after");

    click(demo.routePanel, "data-reshuffle-check", "1");
    expect(demo.routePanel.innerHTML).toContain("Review before and after");
    expect(demo.routePanel.innerHTML).toContain("Day drive time");
    expect(demo.routePanel.innerHTML).toContain("86 min → 61 min (saves 25 min)");
    expect(demo.routePanel.innerHTML).toContain("9:00 AM");
    expect(demo.routePanel.innerHTML).toContain("Jordan Hale");
    expect(demo.routePanel.innerHTML).toContain("8:30 AM");
    expect(demo.routePanel.innerHTML).toContain("11:15 AM");
    expect(demo.routePanel.innerHTML).toContain("Sam Ortiz");
    expect(demo.routePanel.innerHTML).toContain("1:00 PM");
    expect(demo.routePanel.innerHTML).toContain("2:15 PM");
    expect(demo.routePanel.innerHTML).toContain("Inside saved window: Morning (5 AM-12 PM)");
    expect(demo.routePanel.innerHTML).toContain("Inside saved window: Afternoon (12-5 PM)");
    expect(demo.routePanel.innerHTML).toContain("Pinned time — untouched");
    expect(demo.routePanel.innerHTML).toContain("Apply &amp; notify");
    expect(demo.routePanel.innerHTML).toContain(">Cancel<");
    expect(demo.routePanel.innerHTML).not.toContain("Apply without emailing");

    click(demo.routePanel, "data-close", "reshuffle");
    expect(demo.routePanel.innerHTML).not.toContain("Review before and after");
    expectDayLinks(demo.routePanel.innerHTML, "monday", mondayAddresses());

    click(demo.routePanel, "data-reschedule", "dana");
    click(demo.routePanel, "data-reshuffle-check", "1");
    click(demo.routePanel, "data-reshuffle-apply", "1");
    expect(demo.routePanel.innerHTML).toContain("Reshuffle applied · Moved clients were emailed their updated times");
    expect(demo.routePanel.innerHTML).toContain("Rescheduled");
    expect(demo.routePanel.innerHTML).toContain("Moved to fit the route");
    expect(demo.routePanel.innerHTML).not.toContain("Try rescheduling a client");
    expectDayLinks(demo.routePanel.innerHTML, "monday", mondayAddresses("", true));
    const google = new URL(routeHref(demo.routePanel.innerHTML, "monday", "google"));
    expect(google.searchParams.get("origin")).toBe(DEMO_MOBILE_HOME);
    expect(google.searchParams.get("destination")).toBe("50 Kennedy Plaza, Providence, RI 02903");
    expect(google.searchParams.get("waypoints")).toBe(
      ["45 Broad St, Pawtucket, RI 02860", "25 Dorrance St, Providence, RI 02903", "100 Westminster St, Providence, RI 02903"].join("|"),
    );
    const apple = new URL(routeHref(demo.routePanel.innerHTML, "monday", "apple"));
    expect(apple.searchParams.getAll("waypoint")).toEqual([
      "45 Broad St, Pawtucket, RI 02860",
      "25 Dorrance St, Providence, RI 02903",
      "100 Westminster St, Providence, RI 02903",
    ]);
    expectDayLinks(demo.routePanel.innerHTML, "today", todayAddresses());

    click(demo.routePanel, "data-demo-reset", "1");
    expect(demo.routePanel.innerHTML).not.toContain("Reshuffle applied");
    expect(demo.routePanel.innerHTML).toContain("Try rescheduling a client");
    expect(demo.routePanel.innerHTML).toContain("Schedule time");
    expectDayLinks(demo.routePanel.innerHTML, "monday", mondayAddresses());
  });

  it("opens the route demo from the hash and previews a client request", () => {
    const demo = bootDemo("", "#mobile");
    expect(demo.mobile.getAttribute("hidden")).toBeNull();
    expect(demo.routePanel.innerHTML).toContain("Riley Santos");

    click(demo.shell, "data-demo-mode", "standard");
    expect(demo.standard.getAttribute("hidden")).toBeNull();
    expect(demo.mobile.getAttribute("hidden")).toBe("");
    expect(demo.tabStandard.getAttribute("aria-selected")).toBe("true");
    expect(demo.panel.innerHTML).toContain("Classic cut");

    click(demo.shell, "data-demo-mode", "mobile");
    click(demo.shell, "data-demo-view", "client");
    expect(demo.viewClient.getAttribute("aria-selected")).toBe("true");
    expect(demo.routePanel.innerHTML).toContain("Street address");
    click(demo.routePanel, "data-client-send", "1");
    expect(demo.routePanel.innerHTML).toContain("Enter the street address.");
    click(demo.routePanel, "data-client-sample", "1");
    click(demo.routePanel, "data-client-send", "1");
    expect(demo.routePanel.innerHTML).toContain(DEMO_MOBILE_REQUEST.address);
    expect(demo.routePanel.innerHTML).toContain("No time is locked.");
    expect(demo.routePanel.innerHTML).toContain("Nothing is booked.");
    expect(demo.routePanel.innerHTML).not.toContain("fetch(");
  });

  it("keeps only a short signup ref", () => {
    expect(signupAttributionRef("demo")).toBe("demo");
    expect(signupAttributionRef(" Demo ")).toBe("demo");
    expect(signupAttributionRef("../demo")).toBe("");
    expect(signupAttributionRef("utm_source")).toBe("");
    expect(signupAttributionRef("spring-ad")).toBe("spring-ad");
    expect(signupAttributionRef("")).toBe("");
    expect(signupAttributionRef("demo demo")).toBe("");
  });
});

describe.skipIf(!chrome)("sample booking demo in the browser", () => {
  it("goes from the homepage to confirm, then to signup with ref=demo", async () => {
    const server = createServer(async (req, res) => {
      const response = await handleRequest(new Request(`https://schedi.app${req.url || "/"}`), env(), ctx());
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        if (key === "strict-transport-security") return;
        headers[key] = value;
      });
      res.writeHead(response.status, headers);
      res.end(Buffer.from(await response.arrayBuffer()));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const puppeteer = await import("puppeteer-core");
    const browser = await puppeteer.default.launch({
      executablePath: chrome,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 900 });
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle0", timeout: 20000 });
      await page.click('a.btn[href="/demo"]');
      await page.waitForSelector("#demo-panel button[data-service='cut']", { timeout: 5000 });
      expect(page.url()).toContain("/demo");
      expect(await page.$eval("h1", (el) => el.textContent)).toBe("Try a sample booking page");
      await page.click("button[data-service='cut']");
      await page.waitForSelector("[data-date]", { timeout: 5000 });
      const dates = await page.$$eval("[data-date]", (els) => els.map((el) => el.getAttribute("data-date") || ""));
      let picked = false;
      for (const iso of dates) {
        await page.click(`[data-date="${iso}"]`);
        const count = await page.$$eval("[data-time]", (els) => els.length);
        if (count > 0) {
          await page.click("[data-time]");
          picked = true;
          break;
        }
      }
      expect(picked).toBe(true);
      await page.waitForSelector(`a[href="${DEMO_SIGNUP_HREF}"]`, { timeout: 5000 });
      const gate = await page.$eval("#demo-panel", (el) => el.textContent || "");
      expect(gate).toContain("This sample stops here. Nothing is booked.");
      expect(gate).toContain("Classic cut");
      const href = await page.$eval(`#demo-panel a[href="${DEMO_SIGNUP_HREF}"]`, (el) => el.getAttribute("href"));
      expect(href).toBe(DEMO_SIGNUP_HREF);
      await page.click(`#demo-panel a[href="${DEMO_SIGNUP_HREF}"]`);
      await page.waitForFunction(() => location.pathname === "/signup", { timeout: 5000 });
      const landed = new URL(page.url());
      expect(landed.pathname).toBe("/signup");
      expect(landed.searchParams.get("ref")).toBe("demo");
    } finally {
      await browser.close();
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  }, 90000);

  it("schedules a route stop and applies a reshuffle on desktop and on a phone width", async () => {
    const server = createServer(async (req, res) => {
      const response = await handleRequest(new Request(`https://schedi.app${req.url || "/"}`), env(), ctx());
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        if (key === "strict-transport-security") return;
        headers[key] = value;
      });
      res.writeHead(response.status, headers);
      res.end(Buffer.from(await response.arrayBuffer()));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const puppeteer = await import("puppeteer-core");
    const browser = await puppeteer.default.launch({
      executablePath: chrome,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    const page = await browser.newPage();
    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    try {
      for (const width of [1280, 390]) {
        await page.setViewport({ width, height: 900 });
        await page.goto(`http://127.0.0.1:${port}/demo?mode=mobile`, { waitUntil: "networkidle0", timeout: 20000 });
        await page.waitForSelector("button[data-schedule]", { timeout: 5000 });
        expect(await overflow()).toBeLessThanOrEqual(1);
        expect(await page.$eval("#demo-mode-mobile", (el) => el.getAttribute("aria-selected"))).toBe("true");
        expect(await page.$eval("#demo-standard", (el) => el.hasAttribute("hidden"))).toBe(true);
        const before = await page.$eval('[data-day-route="monday"] a[data-route="google"]', (el) => el.getAttribute("href") || "");
        expect(before).not.toContain(encodeURIComponent(DEMO_MOBILE_REQUEST.address));
        await page.click("button[data-schedule]");
        await page.waitForSelector('button[data-suggest="10:30 AM"]', { timeout: 5000 });
        expect(await overflow()).toBeLessThanOrEqual(1);
        const fit = await page.$eval(".demo-fit-summary", (el) => el.textContent || "");
        expect(fit).toContain("10:30 AM · 10 min from prior stop (25 Dorrance St) · adds 14 min driving");
        await page.click('button[data-suggest="10:30 AM"]');
        await page.click('button[data-confirm="schedule"]');
        await page.waitForSelector(".demo-banner", { timeout: 5000 });
        const banner = await page.$eval(".demo-banner", (el) => el.textContent || "");
        expect(banner).toBe("Confirmed for Monday 10:30 AM · Client notified");
        expect(await overflow()).toBeLessThanOrEqual(1);
        const after = await page.$eval('[data-day-route="monday"] a[data-route="google"]', (el) => el.getAttribute("href") || "");
        const apple = await page.$eval('[data-day-route="monday"] a[data-route="apple"]', (el) => el.getAttribute("href") || "");
        const googleUrl = new URL(after);
        expect(googleUrl.searchParams.get("origin")).toBe(DEMO_MOBILE_HOME);
        expect(googleUrl.searchParams.get("waypoints")).toContain("430 Waterman Ave, East Providence, RI 02914");
        expect(apple).toContain("maps.apple.com");
        expect(new URL(apple).searchParams.getAll("waypoint")).toContain(DEMO_MOBILE_REQUEST.address);
        const target = await page.$eval('[data-day-route="monday"] a[data-route="google"]', (el) => el.getAttribute("target"));
        expect(target).toBe("_blank");
        await page.click("[data-demo-reset]");
        await page.waitForSelector("button[data-schedule]", { timeout: 5000 });
        expect(await page.$(".demo-banner")).toBeNull();

        await page.click('button[data-reschedule="dana"]');
        await page.waitForSelector('button[data-reshuffle-check="1"]', { timeout: 5000 });
        expect(await overflow()).toBeLessThanOrEqual(1);
        const rescheduleModal = await page.$eval(".demo-modal", (el) => el.textContent || "");
        expect(rescheduleModal).toContain("Currently Monday 3:30 PM");
        expect(rescheduleModal).toContain("Check route reshuffle");
        await page.click('button[data-reshuffle-check="1"]');
        await page.waitForSelector("#demo-reshuffle-title", { timeout: 5000 });
        expect(await overflow()).toBeLessThanOrEqual(1);
        const review = await page.$eval(".demo-modal-review", (el) => el.textContent || "");
        expect(review).toContain("86 min → 61 min (saves 25 min)");
        expect(review).toContain("Jordan Hale");
        expect(review).toContain("Sam Ortiz");
        expect(review).toContain("Inside saved window: Morning (5 AM-12 PM)");
        expect(review).toContain("Inside saved window: Afternoon (12-5 PM)");
        expect(review).toContain("Pinned time — untouched");
        expect(review).toContain("Apply & notify");
        expect(review).not.toContain("Apply without emailing");
        await page.click('button[data-reshuffle-apply="1"]');
        await page.waitForSelector(".demo-banner", { timeout: 5000 });
        const reshuffleBanner = await page.$eval(".demo-banner", (el) => el.textContent || "");
        expect(reshuffleBanner).toBe("Reshuffle applied · Moved clients were emailed their updated times");
        expect(await overflow()).toBeLessThanOrEqual(1);
        const reshuffledGoogle = await page.$eval('[data-day-route="monday"] a[data-route="google"]', (el) => el.getAttribute("href") || "");
        const reshuffledApple = await page.$eval('[data-day-route="monday"] a[data-route="apple"]', (el) => el.getAttribute("href") || "");
        expect(new URL(reshuffledGoogle).searchParams.get("waypoints")).toBe(
          ["45 Broad St, Pawtucket, RI 02860", "25 Dorrance St, Providence, RI 02903", "100 Westminster St, Providence, RI 02903"].join("|"),
        );
        expect(new URL(reshuffledApple).searchParams.getAll("waypoint")).toEqual([
          "45 Broad St, Pawtucket, RI 02860",
          "25 Dorrance St, Providence, RI 02903",
          "100 Westminster St, Providence, RI 02903",
        ]);
        await page.click("[data-demo-reset]");
        await page.waitForSelector("button[data-schedule]", { timeout: 5000 });
        expect(await page.$(".demo-banner")).toBeNull();
        expect(await page.$eval("#demo-route-panel", (el) => el.textContent || "")).toContain("Try rescheduling a client");
      }
      await page.click("#demo-view-client");
      await page.waitForSelector("#demo-client-address", { timeout: 5000 });
      await page.type("#demo-client-address", "430 Waterman Ave, East Providence, RI 02914");
      await page.click("[data-client-send]");
      const preview = await page.$eval("#demo-route-panel", (el) => el.textContent || "");
      expect(preview).toContain("No time is locked.");
      expect(preview).toContain("Nothing is booked.");
      await page.click("#demo-mode-standard");
      await page.waitForSelector("button[data-service='cut']", { timeout: 5000 });
      expect(page.url()).toContain("/demo");
      expect(page.url()).not.toContain("mode=mobile");
      expect(await page.$eval("#demo-panel", (el) => el.textContent || "")).toContain("Classic cut");
    } finally {
      await browser.close();
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  }, 90000);
});
