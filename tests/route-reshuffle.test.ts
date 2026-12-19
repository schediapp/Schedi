import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../workers/schedi-email-worker/src/firebase-admin.js", () => ({
  adminAccessToken: vi.fn(async () => "access"),
  adminAuthHeaders: vi.fn(async () => ({ Authorization: "Bearer access", "Content-Type": "application/json" })),
}));

import {
  applyReshufflePlan,
  bookingHasPaidDeposit,
  buildReshufflePreview,
  clientReshuffledRecently,
  handleRouteApplyReshuffle,
  handleRouteReshuffle,
  reshuffleBlockReason,
  solveDayReshuffle,
  startsWithinLock,
} from "../workers/schedi-email-worker/src/route-reshuffle.js";
import { persistTenantAppointments, publicSlotFromBooking } from "../workers/schedi-email-worker/src/private-bookings.js";
import { encodeValue } from "../workers/schedi-email-worker/src/tenant-private.js";
import worker from "../workers/schedi-email-worker/src/index.js";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const siteIndexHtml = readFileSync(new URL("../site/index.html", import.meta.url), "utf8");
const hqHtml = readFileSync(new URL("../site/hq.html", import.meta.url), "utf8");
const workerIndex = readFileSync(new URL("../workers/schedi-email-worker/src/index.js", import.meta.url), "utf8");
const reshuffleSource = readFileSync(new URL("../workers/schedi-email-worker/src/route-reshuffle.js", import.meta.url), "utf8");

function extractFunction(source: string, name: string): string {
  const marker = "function " + name;
  const start = source.indexOf(marker);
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

function paintReshufflePreview(html: string, data: Record<string, unknown>, tenant?: { appointments?: Record<string, unknown>[] }) {
  const body = { innerHTML: "" };
  const applyBtn = { disabled: true };
  const api = new Function(
    "document",
    "esc",
    "getTenant",
    `${extractFunction(html, "esc")}
     ${extractFunction(html, "schediReshufflePrimaryBefore")}
     ${extractFunction(html, "schediPaintReshufflePreview")}
     return { schediPaintReshufflePreview, schediReshufflePrimaryBefore };`,
  )(
    {
      getElementById: (id: string) => (id === "routeReshuffleBody" ? body : id === "routeReshuffleApply" ? applyBtn : null),
    },
    (value: unknown) => String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] || ch)),
    () => tenant || { appointments: [] },
  ) as {
    schediPaintReshufflePreview: (payload: Record<string, unknown>) => void;
    schediReshufflePrimaryBefore: (proposal: Record<string, unknown>, primary: Record<string, unknown>) => string;
  };
  api.schediPaintReshufflePreview(data);
  return { html: body.innerHTML, applyDisabled: applyBtn.disabled, beforeLabel: api.schediReshufflePrimaryBefore };
}

const OPEN = { open: true, start: "09:00 AM", end: "05:00 PM" };
const WEEK = { Sun: OPEN, Mon: OPEN, Tue: OPEN, Wed: OPEN, Thu: OPEN, Fri: OPEN, Sat: OPEN };
const HOME = { lat: 37.77, lng: -122.42, hasCoords: true };
const NEAR = { lat: 37.78, lng: -122.41, hasCoords: true };
const FAR = { lat: 37.9, lng: -122.41, hasCoords: true };

function drive(table: Record<string, number>) {
  return (origin: { lat: number; lng: number }, destination: { lat: number; lng: number }) => {
    const key = origin.lat + "," + origin.lng + ">" + destination.lat + "," + destination.lng;
    if (origin.lat === destination.lat && origin.lng === destination.lng) return 0;
    return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : 10;
  };
}

const DRIVE = drive({
  "37.77,-122.42>37.78,-122.41": 5,
  "37.78,-122.41>37.77,-122.42": 5,
  "37.77,-122.42>37.9,-122.41": 30,
  "37.9,-122.41>37.77,-122.42": 30,
  "37.78,-122.41>37.9,-122.41": 28,
  "37.9,-122.41>37.78,-122.41": 28,
});

function kv(entries: Record<string, string> = {}) {
  const store = new Map(Object.entries(entries));
  return {
    store,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => { store.set(key, value); }),
    delete: vi.fn(async (key: string) => { store.delete(key); }),
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const CLOCK = { today: "2026-12-20", nowMins: 8 * 60, nowMs: Date.parse("2026-12-20T16:00:00.000Z") };

function dayBookings() {
  return [
    {
      id: "BK-FAR00001",
      clientName: "Jane D.",
      clientEmail: "jane@example.com",
      date: "2026-12-22",
      time: "9:00 AM",
      durationMins: 60,
      status: "accepted",
      preferredDays: ["2026-12-22"],
      preferredWindows: ["morning"],
      serviceAddress: "90 Far Rd",
    },
    {
      id: "BK-NEAR0001",
      clientName: "Bob N.",
      clientEmail: "bob@example.com",
      date: "2026-12-22",
      time: "11:00 AM",
      durationMins: 60,
      status: "accepted",
      preferredDays: ["2026-12-22"],
      preferredWindows: ["morning"],
      serviceAddress: "10 Near St",
    },
  ];
}

function dayStops() {
  return [
    { id: "BK-FAR00001", startMins: 9 * 60, endMins: 10 * 60, ...FAR, label: "90 Far Rd" },
    { id: "BK-NEAR0001", startMins: 11 * 60, endMins: 12 * 60, ...NEAR, label: "10 Near St" },
  ];
}

function solve(extra: Record<string, unknown> = {}) {
  return solveDayReshuffle({
    mode: "optimize",
    date: "2026-12-22",
    stops: dayStops(),
    bookings: dayBookings(),
    hours: { closed: false, ranges: [{ startMins: 9 * 60, endMins: 17 * 60 }] },
    home: HOME,
    returnHome: false,
    driveMinutes: DRIVE,
    travelBufferMin: 0,
    appointmentBufferMins: 0,
    clock: CLOCK,
    settings: { reshuffleLockHours: 24 },
    includePaidDeposits: false,
    appointments: dayBookings(),
    busy: [],
    zone: "America/New_York",
    tenant: { operatingHours: WEEK, appointmentBufferMins: 0 },
    ...extra,
  });
}

describe("reshuffle solver", () => {
  it("ranks a 1-2 stop reshuffle by the lowest resulting day drive time", () => {
    const result = solve();
    expect(result.proposal).toBeTruthy();
    expect(result.proposal?.moves.length).toBeGreaterThan(0);
    expect(result.proposal?.moves.length).toBeLessThanOrEqual(2);
    expect(result.proposal?.afterDriveMins).toBeLessThan(result.proposal?.beforeDriveMins || 0);
    expect(result.proposal?.savedMins).toBeGreaterThan(0);
    for (const move of result.proposal?.moves || []) {
      expect(move.insideWindow).toBe(true);
      expect(move.windowText).toMatch(/Inside saved window: Morning/);
    }
  });

  it("never moves a booking with no saved windows, a pin, a lock, a cooldown, or a paid deposit", () => {
    const clock = CLOCK;
    const settings = { reshuffleLockHours: 24 };
    const base = dayBookings()[0];
    expect(reshuffleBlockReason({ ...base, preferredWindows: [] }, "2026-12-22", [base], clock, settings, false)).toBe("no_windows");
    expect(reshuffleBlockReason({ ...base, lockedFromReshuffle: true }, "2026-12-22", [base], clock, settings, false)).toBe("pinned");
    expect(startsWithinLock({ date: "2026-12-20", time: "10:00 AM" }, clock, 24)).toBe(true);
    expect(reshuffleBlockReason({ ...base, date: "2026-12-20", time: "10:00 AM", preferredDays: ["2026-12-20"] }, "2026-12-20", [base], clock, settings, false)).toBe("lock_hours");
    const cooled = { ...base, reshuffledAt: "2026-12-18T12:00:00.000Z" };
    expect(clientReshuffledRecently([cooled], cooled, clock.nowMs)).toBe(true);
    expect(reshuffleBlockReason(cooled, "2026-12-22", [cooled], clock, settings, false)).toBe("cooldown");
    expect(bookingHasPaidDeposit({ depositPaid: true })).toBe(true);
    expect(reshuffleBlockReason({ ...base, depositPaid: true }, "2026-12-22", [base], clock, settings, false)).toBe("paid_deposit");
    expect(reshuffleBlockReason({ ...base, depositPaid: true }, "2026-12-22", [base], clock, settings, true)).toBe("");

    const pinned = solve({
      bookings: dayBookings().map((row) => ({ ...row, lockedFromReshuffle: true })),
      appointments: dayBookings().map((row) => ({ ...row, lockedFromReshuffle: true })),
    });
    expect(pinned.proposal).toBeNull();

    const noWindows = solve({
      bookings: dayBookings().map((row) => ({ ...row, preferredWindows: [] })),
      appointments: dayBookings().map((row) => ({ ...row, preferredWindows: [] })),
    });
    expect(noWindows.proposal).toBeNull();
  });

  it("keeps travel-time feasibility and saved windows after a move", () => {
    const tight = solve({ travelBufferMin: 40 });
    if (tight.proposal) {
      expect(tight.proposal.afterDriveMins).toBeGreaterThanOrEqual(0);
    }
    const moved = solve().proposal?.moves || [];
    expect(moved.every((row) => row.insideWindow)).toBe(true);
  });

  it("records the prior appointment date and time on a reschedule proposal", () => {
    const jane = dayBookings()[0];
    const result = solve({
      mode: "reschedule",
      primary: {
        bookingId: jane.id,
        clientName: jane.clientName,
        date: "2026-12-22",
        time: "10:30 AM",
        durationMins: 60,
        point: FAR,
      },
    });
    expect(result.proposal).toBeTruthy();
    expect(result.proposal?.primary).toMatchObject({
      bookingId: "BK-FAR00001",
      date: "2026-12-22",
      time: "10:30 AM",
      fromDate: "2026-12-22",
      fromTime: "9:00 AM",
    });
  });
});

describe("reshuffle endpoints", () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("api.mapbox.com/search/geocode")) {
        const far = decodeURIComponent(u).includes("Far");
        const home = decodeURIComponent(u).includes("Home");
        return new Response(JSON.stringify({
          features: [{
            geometry: { coordinates: home ? [-122.42, 37.77] : far ? [-122.41, 37.9] : [-122.41, 37.78] },
            properties: { match_code: { confidence: "high" } },
          }],
        }), { status: 200 });
      }
      if (u.includes("directions-matrix")) {
        const path = decodeURIComponent(u.split("/driving/")[1].split("?")[0]);
        const pts = path.split(";").filter(Boolean).map((pair) => pair.split(",").map(Number));
        const minutes = pts.map((a) => pts.map((b) => {
          if (a[0] === b[0] && a[1] === b[1]) return 0;
          const key = a[1] + "," + a[0] + ">" + b[1] + "," + b[0];
          const table: Record<string, number> = {
            "37.77,-122.42>37.78,-122.41": 5,
            "37.78,-122.41>37.77,-122.42": 5,
            "37.77,-122.42>37.9,-122.41": 30,
            "37.9,-122.41>37.77,-122.42": 30,
            "37.78,-122.41>37.9,-122.41": 28,
            "37.9,-122.41>37.78,-122.41": 28,
          };
          return table[key] ?? 10;
        }));
        return new Response(JSON.stringify({
          durations: minutes.map((row) => row.map((mins) => mins * 60)),
          distances: minutes.map((row) => row.map((mins) => mins * 100)),
        }), { status: 200 });
      }
      if (u.includes("/routeCache/")) return new Response("{}", { status: 404 });
      if (u.includes("routeCache")) return new Response("{}", { status: 200 });
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function env() {
    return {
      FIREBASE_API_KEY: "test-key",
      FIREBASE_PROJECT_ID: "siteforge-97699",
      FIREBASE_APP_ID: "siteforge-97699",
      MAPBOX_ACCESS_TOKEN: "test-token",
      AUTH_KV: kv(),
    };
  }

  function tenant(extra: Record<string, unknown> = {}) {
    return {
      id: "acme",
      name: "Acme Detail",
      plan: "pro",
      timezone: "America/New_York",
      operatingHours: WEEK,
      appointmentBufferMins: 0,
      bookingMode: "owner",
      rosterRevision: 3,
      routeSettings: {
        enabled: true,
        homeAddress: "1 Home Rd",
        travelBufferMin: 0,
        returnHome: false,
        reshuffleLockHours: 24,
      },
      appointments: dayBookings(),
      ...extra,
    };
  }

  async function preview(store: ReturnType<typeof env>, body: Record<string, unknown>, current = tenant()) {
    store.AUTH_KV.store.set("session:owner-token", JSON.stringify({ role: "owner", tenantId: "acme", exp: Date.now() + 3600_000 }));
    store.AUTH_KV.store.set("privateAppts:acme", JSON.stringify({ appointments: current.appointments, revision: 3 }));
    const res = await handleRouteReshuffle(new Request("https://schedi.app/api/route/reshuffle", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://schedi.app" },
      body: JSON.stringify({ session: "owner-token", tenantId: "acme", ...body }),
    }), store, "https://schedi.app", {
      json,
      isAllowedOrigin: () => true,
      getTenantById: async () => current,
      firebaseAnonymousToken: async () => "test-id-token",
      busyBlocksForTenant: async () => [],
      now: new Date("2026-12-20T16:00:00.000Z"),
    });
    return { status: res.status, data: await res.json() as Record<string, unknown> };
  }

  it("previews an optimize plan without storing coordinates", async () => {
    const store = env();
    const result = await preview(store, { mode: "optimize", date: "2026-12-22" });
    expect(result.status).toBe(200);
    expect(result.data.ok).toBe(true);
    expect(JSON.stringify(result.data)).not.toMatch(/"lat"|"lng"|serviceAddress/);
    const urls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map((call) => String(call[0]));
    expect(urls.filter((url) => url.includes("geocode")).every((url) => !url.includes("permanent="))).toBe(true);
    expect(store.AUTH_KV.put).not.toHaveBeenCalled();
  });

  it("includes the prior appointment time when previewing a reschedule", async () => {
    const store = env();
    const result = await preview(store, { mode: "reschedule", bookingId: "BK-FAR00001", date: "2026-12-22", time: "10:30 AM" });
    expect(result.status).toBe(200);
    expect(result.data.ok).toBe(true);
    const proposal = result.data.proposal as { primary?: { fromDate?: string; fromTime?: string; time?: string } } | null;
    expect(proposal?.primary).toMatchObject({
      fromDate: "2026-12-22",
      fromTime: "9:00 AM",
      time: "10:30 AM",
    });
    expect(JSON.stringify(result.data)).not.toMatch(/"lat"|"lng"|serviceAddress/);
    const urls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map((call) => String(call[0]));
    expect(urls.filter((url) => url.includes("geocode")).every((url) => !url.includes("permanent="))).toBe(true);
    expect(store.AUTH_KV.put).not.toHaveBeenCalled();
  });

  it("refuses a stale roster and emails every moved client on apply", async () => {
    const store = env();
    const current = tenant();
    store.AUTH_KV.store.set("privateAppts:acme", JSON.stringify({ appointments: current.appointments, revision: 3 }));
    const previewed = await buildReshufflePreview(env(), current, { mode: "optimize", date: "2026-12-22" }, {
      busyBlocksForTenant: async () => [],
      now: new Date("2026-12-20T16:00:00.000Z"),
    });
    expect(previewed.proposal).toBeTruthy();
    const stale = await applyReshufflePlan(store, current, {
      mode: "optimize",
      date: "2026-12-22",
      rosterRevision: 1,
      moves: (previewed.proposal?.moves || []).map((move: { bookingId: string; toTime: string }) => ({ bookingId: move.bookingId, time: move.toTime })),
    }, {
      firebaseAnonymousToken: async () => "tok",
      sendResend: async () => ({ ok: true }),
      busyBlocksForTenant: async () => [],
      now: new Date("2026-12-20T16:00:00.000Z"),
    });
    expect(stale.error).toBe("stale_roster");

    const mailed: { to: string; subject: string }[] = [];
    const applied = await applyReshufflePlan(store, current, {
      mode: "optimize",
      date: "2026-12-22",
      rosterRevision: 3,
      moves: (previewed.proposal?.moves || []).map((move: { bookingId: string; toTime: string }) => ({ bookingId: move.bookingId, time: move.toTime })),
    }, {
      firebaseAnonymousToken: async () => "tok",
      sendResend: async (_env: unknown, payload: { to: string; subject: string }) => {
        mailed.push(payload);
        return { ok: true };
      },
      busyBlocksForTenant: async () => [],
      now: new Date("2026-12-20T16:00:00.000Z"),
    });
    expect(applied.ok).toBe(true);
    expect(mailed.length).toBe((previewed.proposal?.moves || []).length);
    expect(mailed.every((row) => row.subject.indexOf("Booking rescheduled") === 0)).toBe(true);
    const saved = JSON.parse(store.AUTH_KV.store.get("privateAppts:acme") || "{}") as {
      appointments: { id: string; reshuffledAt?: string; lat?: number; time: string }[];
    };
    expect(saved.appointments.every((row) => row.lat === undefined)).toBe(true);
    expect(saved.appointments.some((row) => !!row.reshuffledAt)).toBe(true);
    const slot = publicSlotFromBooking(saved.appointments[0]);
    expect(slot).toEqual({
      date: "2026-12-22",
      time: saved.appointments[0].time,
      durationMins: 60,
      status: "accepted",
      cancelled: false,
      serviceName: "",
    });
    expect(JSON.stringify(slot)).not.toMatch(/address|lat|lng|preferred|window|route/i);
  });

  it("gates preview to Pro and an owner session", async () => {
    const starter = await preview(env(), { mode: "optimize", date: "2026-12-22" }, tenant({ plan: "starter" }));
    expect(starter.data.reason).toBe("plan");
    const stranger = env();
    stranger.AUTH_KV.store.set("session:owner-token", JSON.stringify({ role: "owner", tenantId: "other", exp: Date.now() + 3600_000 }));
    const res = await handleRouteApplyReshuffle(new Request("https://schedi.app/api/route/apply-reshuffle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session: "owner-token", tenantId: "acme", mode: "optimize", date: "2026-12-22", moves: [] }),
    }), stranger, "https://schedi.app", {
      json,
      isAllowedOrigin: () => true,
      getTenantById: async () => tenant(),
      firebaseAnonymousToken: async () => "test-id-token",
    });
    expect(res.status).toBe(403);
  });
});

describe("owner shells", () => {
  it("shows Apply & notify and the three reshuffle entry points, with no silent apply", () => {
    for (const html of [indexHtml, siteIndexHtml, hqHtml]) {
      expect(html).toContain("Apply &amp; notify");
      expect(html).not.toContain("Apply without emailing");
      expect(html).toContain("Check reshuffle options");
      expect(html).toContain("Check route reshuffle");
      expect(html).toContain("Optimize day\\'s route");
      expect(html).toContain("Pin this time");
      expect(html).toContain("Include appointments with paid deposits");
      expect(html).toContain("/api/route/apply-reshuffle");
      expect(html).toContain("Inside saved window");
    }
    expect(workerIndex).toContain("firebaseAnonymousToken");
    expect(reshuffleSource).toContain("firebaseAnonymousToken");
    expect(reshuffleSource).not.toContain("getTenantById(env, ''");
    expect(reshuffleSource).not.toContain('permanent=true');
  });

  it("stacks the reshuffle review modal above parent owner modals without relying on uncompiled z-[80]", () => {
    for (const html of [indexHtml, siteIndexHtml, hqHtml]) {
      const modal = html.match(/<div id="routeReshuffleModal"[^>]*>/);
      expect(modal?.[0]).toBeTruthy();
      expect(modal?.[0]).toContain('style="z-index:80"');
      expect(html).toContain('id="tenantRescheduleModal"');
      expect(html).toContain('id="scheduleRequestModal"');
    }
    expect(siteIndexHtml).toBe(indexHtml);
  });

  it("renders the actual prior appointment time in the Before column", () => {
    for (const html of [indexHtml, hqHtml]) {
      expect(html).not.toContain("'current time'");
      const sameDay = paintReshufflePreview(html, {
        proposal: {
          mode: "reschedule",
          date: "2026-12-22",
          beforeDriveMins: 40,
          afterDriveMins: 22,
          savedMins: 18,
          primary: {
            bookingId: "BK-FAR00001",
            date: "2026-12-22",
            time: "2:00 PM",
            fromDate: "2026-12-22",
            fromTime: "1:00 PM",
          },
          moves: [],
        },
      });
      expect(sameDay.html).toContain("This appointment");
      expect(sameDay.html).toContain(">1:00 PM</td>");
      expect(sameDay.html).toContain("2026-12-22 2:00 PM");
      expect(sameDay.html).not.toContain("current time");

      const crossDay = paintReshufflePreview(html, {
        proposal: {
          mode: "reschedule",
          date: "2026-12-23",
          beforeDriveMins: 40,
          afterDriveMins: 22,
          savedMins: 18,
          primary: {
            bookingId: "BK-FAR00001",
            date: "2026-12-23",
            time: "2:00 PM",
            fromDate: "2026-12-22",
            fromTime: "1:00 PM",
          },
          moves: [],
        },
      });
      expect(crossDay.html).toContain(">2026-12-22 1:00 PM</td>");
      expect(crossDay.html).toContain("2026-12-23 2:00 PM");

      const lookup = paintReshufflePreview(html, {
        proposal: {
          mode: "reschedule",
          date: "2026-12-22",
          beforeDriveMins: 40,
          afterDriveMins: 22,
          savedMins: 18,
          primary: { bookingId: "BK-FAR00001", date: "2026-12-22", time: "2:00 PM" },
          moves: [],
        },
      }, { appointments: [{ id: "BK-FAR00001", date: "2026-12-22", time: "1:00 PM" }] });
      expect(lookup.html).toContain(">1:00 PM</td>");

      const fit = paintReshufflePreview(html, {
        proposal: {
          mode: "fit",
          date: "2026-12-22",
          beforeDriveMins: 40,
          afterDriveMins: 22,
          savedMins: 18,
          primary: { bookingId: "BK-NEW00001", date: "2026-12-22", time: "1:00 PM" },
          moves: [],
        },
      });
      expect(fit.html).toContain("New request");
      expect(fit.html).toContain(">no fit</td>");
    }
  });
});

describe("reshuffle auth", () => {
  const anonToken = "anon-id-token-live";
  const adminToken = "access";
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function fsDoc(data: Record<string, unknown>) {
    const fields: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) fields[key] = encodeValue(value);
    return { fields };
  }

  function requestUrl(input: RequestInfo | URL) {
    if (typeof input === "string") return input;
    if (input instanceof URL) return input.toString();
    return input.url;
  }

  function requestAuth(input: RequestInfo | URL, init?: RequestInit) {
    const headers = new Headers(
      init && init.headers
        ? init.headers
        : (typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined),
    );
    return headers.get("Authorization") || "";
  }

  it("loads the tenant with a real token on the new route endpoints", async () => {
    const calls: { url: string; method: string; authorization: string; body: string }[] = [];
    const day = { open: true, start: "09:00 AM", end: "05:00 PM" };
    const publicDoc = fsDoc({
      id: "acme",
      name: "Acme",
      plan: "pro",
      timezone: "America/New_York",
      bookingMode: "owner",
      appointmentBufferMins: 0,
      operatingHours: { Sun: day, Mon: day, Tue: day, Wed: day, Thu: day, Fri: day, Sat: day },
    });
    const privateDoc = fsDoc({
      plan: "pro",
      routeSettings: {
        enabled: true,
        homeAddress: "1 Home Rd",
        travelBufferMin: 0,
        returnHome: false,
        reshuffleLockHours: 24,
      },
    });
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = String((init && init.method) || "GET").toUpperCase();
      if (url.includes("identitytoolkit.googleapis.com")) {
        return new Response(JSON.stringify({ idToken: anonToken }), { status: 200 });
      }
      if (url.includes("firestore.googleapis.com")) {
        const authorization = requestAuth(input, init);
        calls.push({ url, method, authorization, body: init && init.body ? String(init.body) : "" });
        if (!/^Bearer \S+$/.test(authorization)) {
          return new Response(JSON.stringify({ error: { status: "PERMISSION_DENIED", code: 403 } }), { status: 403 });
        }
        if (url.includes("/public/data/tenants/acme") && !url.includes("/slots")) {
          return new Response(JSON.stringify(publicDoc), { status: 200 });
        }
        if (url.includes("/private/data/tenants/acme")) {
          return new Response(JSON.stringify(privateDoc), { status: 200 });
        }
        if (method === "GET") return new Response("{}", { status: 404 });
        return new Response("{}", { status: 200 });
      }
      if (url.includes("api.mapbox.com/search/geocode")) {
        if (url.includes("permanent=")) throw new Error("temporary geocoding must not set permanent");
        const far = decodeURIComponent(url).includes("Far");
        const home = decodeURIComponent(url).includes("Home");
        return new Response(JSON.stringify({
          features: [{
            geometry: { coordinates: home ? [-122.42, 37.77] : far ? [-122.41, 37.9] : [-122.41, 37.78] },
            properties: { match_code: { confidence: "high" } },
          }],
        }), { status: 200 });
      }
      if (url.includes("directions-matrix")) {
        const path = decodeURIComponent(url.split("/driving/")[1].split("?")[0]);
        const n = path.split(";").filter(Boolean).length;
        const row = Array.from({ length: n }, (_, index) => (index === 0 ? 0 : 600));
        return new Response(JSON.stringify({
          durations: Array.from({ length: n }, () => row.slice()),
          distances: Array.from({ length: n }, () => row.slice()),
        }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const store = kv();
    store.store.set("session:owner-token", JSON.stringify({ role: "owner", tenantId: "acme", exp: Date.now() + 3600_000 }));
    store.store.set("privateAppts:acme", JSON.stringify({
      revision: 3,
      appointments: dayBookings(),
    }));
    const res = await worker.fetch(new Request("https://schedi.app/api/route/reshuffle", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://schedi.app" },
      body: JSON.stringify({ session: "owner-token", tenantId: "acme", mode: "optimize", date: "2026-12-22" }),
    }), {
      FIREBASE_API_KEY: "test-key",
      FIREBASE_PROJECT_ID: "siteforge-97699",
      FIREBASE_APP_ID: "siteforge-97699",
      MAPBOX_ACCESS_TOKEN: "test-token",
      AUTH_KV: store,
    }, { waitUntil() {} });
    const data = await res.json() as { ok?: boolean; error?: string };
    expect(res.status).toBe(200);
    expect(data.ok).toBe(true);
    expect(data.error).toBeUndefined();
    const firestore = calls.filter((call) => call.url.includes("firestore.googleapis.com"));
    expect(firestore.length).toBeGreaterThan(0);
    for (const call of firestore) {
      expect(call.authorization).not.toBe("Bearer");
      expect(call.authorization).not.toBe("Bearer ");
      const token = call.authorization.replace(/^Bearer\s+/, "");
      expect(token.length).toBeGreaterThan(0);
      expect([anonToken, adminToken]).toContain(token);
    }
    const tenantReads = firestore.filter((call) => call.method === "GET" && call.url.includes("/public/data/tenants/acme") && !call.url.includes("/slots"));
    expect(tenantReads.length).toBeGreaterThan(0);
    expect(tenantReads.every((call) => call.authorization === "Bearer " + anonToken)).toBe(true);
    const wired = workerIndex.slice(workerIndex.indexOf("path === '/api/route/reshuffle'"), workerIndex.indexOf("path === '/api/route/reshuffle'") + 350);
    expect(wired).toContain("firebaseAnonymousToken");
    const applyWired = workerIndex.slice(workerIndex.indexOf("path === '/api/route/apply-reshuffle'"), workerIndex.indexOf("path === '/api/route/apply-reshuffle'") + 400);
    expect(applyWired).toContain("firebaseAnonymousToken");
  });
});

describe("roster pin preservation", () => {
  it("keeps reshuffledAt across a full-list save and accepts an owner pin", async () => {
    const store = kv();
    const env = {
      FIREBASE_API_KEY: "test-key",
      FIREBASE_PROJECT_ID: "siteforge-97699",
      FIREBASE_APP_ID: "siteforge-97699",
      AUTH_KV: store,
    };
    const previous = {
      id: "BK-KEEP0001",
      tenantId: "acme",
      clientName: "Ada",
      clientEmail: "ada@example.com",
      serviceName: "Detail",
      date: "2026-12-22",
      time: "10:00 AM",
      status: "accepted",
      durationMins: 60,
      lockedFromReshuffle: false,
      reshuffledAt: "2026-11-01T00:00:00.000Z",
      createdAt: "2026-11-01T00:00:00.000Z",
    };
    await env.AUTH_KV.put("privateAppts:acme", JSON.stringify({ appointments: [previous], revision: 1 }));
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200 })) as typeof fetch;
    const saved = await persistTenantAppointments(env, "tok", "acme", [{
      ...previous,
      lockedFromReshuffle: true,
      reshuffledAt: "2026-12-19T00:00:00.000Z",
    }]);
    globalThis.fetch = realFetch;
    expect(saved[0].lockedFromReshuffle).toBe(true);
    expect(saved[0].reshuffledAt).toBe("2026-11-01T00:00:00.000Z");
  });
});
