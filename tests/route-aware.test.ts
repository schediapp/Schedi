import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../workers/schedi-email-worker/src/firebase-admin.js", () => ({
  adminAccessToken: vi.fn(async () => "access"),
  adminAuthHeaders: vi.fn(async () => ({ Authorization: "Bearer access", "Content-Type": "application/json" })),
}));

import { buildDayRouteLinks, chunkRouteAddresses } from "../workers/schedi-email-worker/src/route-links.js";
import { mapboxGeocode, mapboxMatrix } from "../workers/schedi-email-worker/src/route-maps.js";
import {
  applyRouteSettingsOnSave,
  normalizeAddress,
  preserveRouteServerFields,
  sanitizeRouteSettings,
} from "../workers/schedi-email-worker/src/route-settings.js";
import { GEOCODE_CONCURRENCY, rankRouteSuggestions, suggestForDay } from "../workers/schedi-email-worker/src/route-suggest.js";
import { handleRouteSuggest } from "../workers/schedi-email-worker/src/route-suggest.js";
import { publicSlotFromBooking, persistTenantAppointments, loadPrivateRoster } from "../workers/schedi-email-worker/src/private-bookings.js";
import { patchPrivateTenant, shapePublicBookingFields } from "../workers/schedi-email-worker/src/tenant-private.js";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const hqHtml = readFileSync(new URL("../site/hq.html", import.meta.url), "utf8");
const workerIndex = readFileSync(new URL("../workers/schedi-email-worker/src/index.js", import.meta.url), "utf8");
const mapsSource = readFileSync(new URL("../workers/schedi-email-worker/src/route-maps.js", import.meta.url), "utf8");

const OPEN = { open: true, start: "09:00 AM", end: "05:00 PM" };
const WEEK = { Sun: OPEN, Mon: OPEN, Tue: OPEN, Wed: OPEN, Thu: OPEN, Fri: OPEN, Sat: OPEN };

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

function pageLinks(html: string) {
  const src = [extractFunction(html, "schediChunkRouteAddresses"), extractFunction(html, "schediBuildDayRouteLinks")].join("\n");
  return new Function(`${src}\nreturn { schediChunkRouteAddresses, schediBuildDayRouteLinks };`)() as {
    schediChunkRouteAddresses: (addresses: string[], max: number) => string[][];
    schediBuildDayRouteLinks: (stops: { serviceAddress?: string }[], options?: Record<string, unknown>) => {
      legs: { googleHref: string; appleHref: string; googleLabel: string; appleLabel: string }[];
    };
  };
}

describe("route feasibility", () => {
  const home = { lat: 37.77, lng: -122.42, hasCoords: true };
  const candidate = { lat: 37.79, lng: -122.41, hasCoords: true };
  const hours = [{ startMins: 9 * 60, endMins: 17 * 60 }];

  function drive(table: Record<string, number>) {
    return (origin: { lat: number; lng: number }, destination: { lat: number; lng: number }) => {
      const key = origin.lat + "," + origin.lng + ">" + destination.lat + "," + destination.lng;
      return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null;
    };
  }

  it("requires prior drive, travel buffer, duration, and the drive to the next stop", () => {
    const prior = { id: "a", startMins: 9 * 60, endMins: 10 * 60, lat: 37.78, lng: -122.41, label: "10 Maple St", hasCoords: true };
    const next = { id: "b", startMins: 13 * 60, endMins: 14 * 60, lat: 37.8, lng: -122.4, label: "20 Oak Ave", hasCoords: true };
    const table = drive({
      "37.78,-122.41>37.79,-122.41": 20,
      "37.79,-122.41>37.8,-122.4": 15,
      "37.78,-122.41>37.8,-122.4": 25,
      "37.8,-122.4>37.79,-122.41": 15,
      "37.8,-122.4>37.78,-122.41": 25,
      "37.79,-122.41>37.78,-122.41": 20,
    });
    const rows = suggestForDay({
      date: "2026-12-22",
      durationMins: 60,
      windows: ["morning"],
      hourRanges: hours,
      stops: [prior, next],
      home: null,
      returnHome: false,
      travelBufferMin: 10,
      appointmentBufferMins: 0,
      candidate,
      driveMinutes: table,
      nowMins: null,
    });
    const feasible = rows.filter((row) => row.feasible);
    expect(feasible.some((row) => row.time === "10:15 AM")).toBe(false);
    const fit = feasible.find((row) => row.time === "10:30 AM");
    expect(fit).toBeTruthy();
    expect(fit?.addedDriveMins).toBe(10);
    expect(fit?.priorMins).toBe(20);
    expect(fit?.priorLabel).toBe("10 Maple St");
    expect(feasible.some((row) => row.startMins + 60 + 15 + 10 > 13 * 60)).toBe(false);
  });

  it("rejects times outside business hours, existing visits, and iCal busy blocks", () => {
    const rows = suggestForDay({
      date: "2026-12-22",
      durationMins: 60,
      windows: ["morning", "afternoon", "evening"],
      hourRanges: hours,
      stops: [{ id: "a", startMins: 10 * 60, endMins: 11 * 60, lat: 1, lng: 1, label: "1 Main", hasCoords: true }],
      home: null,
      returnHome: false,
      travelBufferMin: 0,
      appointmentBufferMins: 15,
      candidate,
      driveMinutes: () => 0,
      nowMins: null,
      unavailable: (start: number) => start === 12 * 60,
    });
    expect(rows.some((row) => row.time === "8:00 AM")).toBe(false);
    expect(rows.some((row) => row.time === "10:00 AM")).toBe(false);
    expect(rows.some((row) => row.time === "10:45 AM")).toBe(false);
    expect(rows.some((row) => row.time === "12:00 PM")).toBe(false);
    expect(rows.some((row) => row.feasible && row.time === "11:30 AM")).toBe(true);
  });

  it("counts the drive from home and back, and flags a radius without blocking it", () => {
    const far = { lat: 37.9, lng: -122.42, hasCoords: true };
    const rows = suggestForDay({
      date: "2026-12-23",
      durationMins: 30,
      windows: ["morning"],
      hourRanges: [{ startMins: 9 * 60, endMins: 12 * 60 }],
      stops: [],
      home,
      returnHome: true,
      travelBufferMin: 0,
      appointmentBufferMins: 0,
      candidate: far,
      maxRadiusMiles: 1,
      driveMinutes: () => 12,
      nowMins: null,
    });
    const first = rows.find((row) => row.feasible && row.time === "9:00 AM");
    expect(first?.fromHome).toBe(true);
    expect(first?.addedDriveMins).toBe(24);
    expect(first?.outsideServiceArea).toBe(true);
    expect(first?.summary).toContain("home base");
    expect(first?.summary).toContain("Outside your service area");
  });

  it("ranks by added drive, then closeness to the window, then earlier date, and keeps at most five", () => {
    const many = suggestForDay({
      date: "2026-12-22",
      durationMins: 15,
      windows: ["morning"],
      hourRanges: [{ startMins: 8 * 60, endMins: 12 * 60 }],
      stops: [],
      home: null,
      returnHome: false,
      travelBufferMin: 0,
      appointmentBufferMins: 0,
      candidate,
      driveMinutes: () => 0,
      nowMins: null,
    });
    const later = suggestForDay({
      date: "2026-12-23",
      durationMins: 15,
      windows: ["morning"],
      hourRanges: [{ startMins: 8 * 60, endMins: 12 * 60 }],
      stops: [],
      home: null,
      returnHome: false,
      travelBufferMin: 0,
      appointmentBufferMins: 0,
      candidate,
      driveMinutes: () => 0,
      nowMins: null,
    }).map((row) => ({ ...row, addedDriveMins: row.time === "8:00 AM" ? 1 : 40 }));
    const ranked = rankRouteSuggestions(many.map((row) => (
      row.time === "8:00 AM" ? { ...row, addedDriveMins: 4 } : row
    )).concat(later));
    expect(ranked.suggestions).toHaveLength(5);
    expect(ranked.suggestions[0].date).toBe("2026-12-22");
    expect(ranked.suggestions[0].time).toBe("8:30 AM");
    expect(ranked.suggestions.every((row) => row.addedDriveMins === 0)).toBe(true);
    expect(ranked.worstAddedMins).toBe(40);
    const ordered = rankRouteSuggestions([
      { date: "2026-12-23", time: "9:00 AM", timeValue: "09:00", startMins: 540, addedDriveMins: 5, windowDistance: 10, feasible: true, driveUnknown: false, summary: "closer" },
      { date: "2026-12-22", time: "1:00 PM", timeValue: "13:00", startMins: 780, addedDriveMins: 30, windowDistance: 0, feasible: true, driveUnknown: false, summary: "long" },
      { date: "2026-12-22", time: "10:00 AM", timeValue: "10:00", startMins: 600, addedDriveMins: 5, windowDistance: 40, feasible: true, driveUnknown: false, summary: "same drive" },
    ]);
    expect(ordered.suggestions.map((row) => row.date + " " + row.time)).toEqual([
      "2026-12-23 9:00 AM",
      "2026-12-22 10:00 AM",
      "2026-12-22 1:00 PM",
    ]);
  });
});

describe("mapbox fallback", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("does not call Mapbox when the token is missing", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;
    const result = await mapboxGeocode({}, "123 Main Street, Austin TX");
    expect(result).toEqual({ ok: false, error: "no_token" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns no match and a timeout without throwing", async () => {
    const empty = await mapboxGeocode({ MAPBOX_ACCESS_TOKEN: "test-token" }, "123 Main Street", {
      fetchImpl: async () => new Response(JSON.stringify({ features: [] }), { status: 200 }),
    });
    expect(empty).toMatchObject({ ok: false, error: "no_match" });
    const timed = await mapboxGeocode({ MAPBOX_ACCESS_TOKEN: "test-token" }, "123 Main Street", {
      timeoutMs: 20,
      fetchImpl: (_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
        const signal = init && init.signal;
        const fail = () => {
          const err = new Error("timeout");
          err.name = "TimeoutError";
          reject(err);
        };
        if (signal) signal.addEventListener("abort", fail);
        else setTimeout(fail, 20);
      }),
    });
    expect(timed.error).toBe("timeout");
  });

  it("reads a temporary geocode and a drive matrix from Mapbox", async () => {
    const geo = await mapboxGeocode({ MAPBOX_ACCESS_TOKEN: "test-token" }, "30 Pine St", {
      fetchImpl: async (url: string) => {
        expect(String(url)).not.toContain("permanent=");
        expect(String(url)).toContain("access_token=test-token");
        expect(mapsSource).not.toMatch(/searchParams\.set\(\s*['"]permanent['"]/);
        expect(mapsSource).not.toMatch(/pk\.ey|sk\./);
        return new Response(JSON.stringify({
          features: [{ geometry: { coordinates: [-122.405, 37.79] }, properties: { match_code: { confidence: "high" } } }],
        }), { status: 200 });
      },
    });
    expect(geo).toMatchObject({ ok: true, lat: 37.79, lng: -122.405, provider: "mapbox" });
    const matrix = await mapboxMatrix({ MAPBOX_ACCESS_TOKEN: "test-token" }, [
      { lng: -122.41, lat: 37.78 },
      { lng: -122.405, lat: 37.79 },
    ], {
      fetchImpl: async () => new Response(JSON.stringify({
        durations: [[0, 600], [600, 0]],
        distances: [[0, 1000], [1000, 0]],
      }), { status: 200 }),
    });
    expect(matrix.ok).toBe(true);
    if (matrix.ok) expect(matrix.minutes[0][1]).toBe(10);
  });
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

describe("suggest endpoint", () => {
  const realFetch = globalThis.fetch;
  let mapboxCalls = 0;

  beforeEach(() => {
    mapboxCalls = 0;
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("api.mapbox.com/search/geocode")) {
        mapboxCalls += 1;
        if (u.includes("nowhere")) return new Response(JSON.stringify({ features: [] }), { status: 200 });
        return new Response(JSON.stringify({
          features: [{ geometry: { coordinates: [-122.405, 37.79] }, properties: { match_code: { confidence: "high" } } }],
        }), { status: 200 });
      }
      if (u.includes("directions-matrix")) {
        mapboxCalls += 1;
        const path = decodeURIComponent(u.split("/driving/")[1].split("?")[0]);
        const n = path.split(";").filter(Boolean).length;
        const row = Array.from({ length: n }, (_, j) => (j === 0 ? 0 : 600));
        return new Response(JSON.stringify({
          durations: Array.from({ length: n }, () => row.slice()),
          distances: Array.from({ length: n }, () => row.slice()),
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

  function tenant(plan: string, extra: Record<string, unknown> = {}) {
    return {
      id: "acme",
      plan,
      timezone: "America/New_York",
      operatingHours: WEEK,
      appointmentBufferMins: 0,
      bookingMode: "owner",
      routeSettings: {
        enabled: true,
        homeAddress: "",
        travelBufferMin: 0,
        maxRadiusMiles: null,
        returnHome: false,
      },
      appointments: [
        {
          id: "BK-REQ00001",
          status: "pending_schedule",
          serviceAddress: "30 Pine St, San Francisco",
          durationMins: 60,
          preferredDays: ["2026-12-22"],
          preferredWindows: ["morning"],
          clientName: "Ada",
        },
        {
          id: "BK-STOP0001",
          status: "accepted",
          date: "2026-12-22",
          time: "9:00 AM",
          durationMins: 60,
          serviceAddress: "10 Maple St",
          lat: 37.78,
          lng: -122.41,
          geocodeStatus: "ok",
          geocodeProvider: "mapbox",
        },
      ],
      ...extra,
    };
  }

  async function post(
    store: ReturnType<typeof env>,
    body: Record<string, unknown>,
    current = tenant("pro"),
    extraDeps: Record<string, unknown> = {},
  ) {
    store.AUTH_KV.store.set("session:owner-token", JSON.stringify({ role: "owner", tenantId: "acme", exp: Date.now() + 3600_000 }));
    store.AUTH_KV.store.set("privateAppts:acme", JSON.stringify({ appointments: current.appointments, revision: 3 }));
    const res = await handleRouteSuggest(new Request("https://schedi.app/api/route/suggest", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://schedi.app" },
      body: JSON.stringify({ session: "owner-token", tenantId: "acme", ...body }),
    }), store, "https://schedi.app", {
      json,
      isAllowedOrigin: () => true,
      getTenantById: async () => current,
      busyBlocksForTenant: async () => [],
      now: new Date("2026-12-22T13:00:00.000Z"),
      ...extraDeps,
    });
    return { status: res.status, data: await res.json() as Record<string, unknown> };
  }

  function firestoreBodies() {
    return (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map((call) => {
      const url = String(call[0]);
      const init = call[1] as { body?: string } | undefined;
      return { url, body: init && init.body ? String(init.body) : "" };
    }).filter((call) => call.url.includes("firestore.googleapis.com") || call.url.includes("routeCache"));
  }

  it("suggests a route fit for a Pro business without storing geocoded coordinates", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T13:00:00.000Z"));
    const store = env();
    const result = await post(store, { bookingId: "BK-REQ00001" });
    vi.useRealTimers();
    expect(result.status).toBe(200);
    expect(result.data.ok).toBe(true);
    expect(result.data.reason).toBe("");
    const suggestions = result.data.suggestions as { time: string; addedDriveMins: number; summary: string }[];
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.length).toBeLessThanOrEqual(5);
    expect(suggestions[0].addedDriveMins).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(result.data)).not.toMatch(/"lat"|"lng"|serviceAddress/);
    const urls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map((call) => String(call[0]));
    const geocodeUrls = urls.filter((url) => url.includes("api.mapbox.com/search/geocode"));
    expect(geocodeUrls.length).toBeGreaterThan(0);
    expect(geocodeUrls.every((url) => !url.includes("permanent="))).toBe(true);
    expect(urls.some((url) => url.includes("/private/data/routeCache"))).toBe(true);
    for (const call of firestoreBodies()) {
      expect(call.body).not.toMatch(/"lat"|"lng"|homeLat|homeLng/);
    }
    expect(store.AUTH_KV.put).not.toHaveBeenCalled();
    const kvKeys = [...store.AUTH_KV.store.keys()];
    expect(kvKeys.some((key) => key.startsWith("g_") || key.startsWith("d_") || key.includes("routeCache"))).toBe(false);
    expect(mapboxCalls).toBeGreaterThan(0);
  });

  it("geocodes each normalized address once per suggest call and caps concurrency", async () => {
    vi.useRealTimers();
    const calls: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const timer = setTimeout(release, 1000);
    const geocode = async (_env: unknown, address: string) => {
      calls.push(normalizeAddress(address));
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      if (inFlight >= GEOCODE_CONCURRENCY) release();
      await gate;
      inFlight -= 1;
      return { ok: true, lat: 37.7 + calls.length / 100, lng: -122.4, status: "ok" as const };
    };
    const current = tenant("pro", {
      routeSettings: {
        enabled: true,
        homeAddress: "1 Home Rd, Austin TX",
        travelBufferMin: 0,
        maxRadiusMiles: null,
        returnHome: false,
        homeLat: 1,
        homeLng: 2,
      },
      appointments: [
        {
          id: "BK-REQ00001",
          status: "pending_schedule",
          serviceAddress: "30 Pine St, San Francisco",
          durationMins: 60,
          preferredDays: ["2026-12-22"],
          preferredWindows: ["morning"],
        },
        {
          id: "BK-STOP0001",
          status: "accepted",
          date: "2026-12-22",
          time: "9:00 AM",
          durationMins: 60,
          serviceAddress: "10 Maple St",
          lat: 37.78,
          lng: -122.41,
        },
        {
          id: "BK-STOP0002",
          status: "accepted",
          date: "2026-12-22",
          time: "11:00 AM",
          durationMins: 60,
          serviceAddress: "10  maple st!",
          lat: 99,
          lng: 99,
        },
        {
          id: "BK-STOP0003",
          status: "accepted",
          date: "2026-12-22",
          time: "1:00 PM",
          durationMins: 60,
          serviceAddress: "20 Oak Ave",
        },
        {
          id: "BK-STOP0004",
          status: "accepted",
          date: "2026-12-22",
          time: "2:00 PM",
          durationMins: 60,
          serviceAddress: "40 Elm Street",
        },
        {
          id: "BK-STOP0005",
          status: "accepted",
          date: "2026-12-22",
          time: "3:00 PM",
          durationMins: 60,
          serviceAddress: "50 Cedar Road",
        },
      ],
    });
    const store = env();
    const result = await post(store, { bookingId: "BK-REQ00001" }, current, { geocode });
    clearTimeout(timer);
    expect(result.status).toBe(200);
    expect(result.data.ok).toBe(true);
    const unique = [
      "30 pine st san francisco",
      "10 maple st",
      "20 oak ave",
      "40 elm street",
      "50 cedar road",
      "1 home rd austin tx",
    ];
    expect(calls.slice().sort()).toEqual(unique.slice().sort());
    expect(maxInFlight).toBe(GEOCODE_CONCURRENCY);
    expect(maxInFlight).toBeLessThanOrEqual(GEOCODE_CONCURRENCY);
    for (const call of firestoreBodies()) {
      expect(call.body).not.toMatch(/"lat"|"lng"|homeLat|homeLng/);
    }
    expect(store.AUTH_KV.put).not.toHaveBeenCalled();
    const saved = JSON.parse(store.AUTH_KV.store.get("privateAppts:acme") || "{}") as {
      revision: number;
      appointments: { id: string; lat?: number }[];
    };
    expect(saved.revision).toBe(3);
    expect(saved.appointments.find((row) => row.id === "BK-REQ00001")?.lat).toBeUndefined();
    expect(saved.appointments.find((row) => row.id === "BK-STOP0003")?.lat).toBeUndefined();
  });

  it("falls back when the token is missing, Mapbox errors, or geocoding finds nothing", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T13:00:00.000Z"));
    const missing = env();
    missing.MAPBOX_ACCESS_TOKEN = "";
    const noToken = await post(missing, { bookingId: "BK-REQ00001" });
    expect(noToken.data.reason).toBe("maps_unavailable");
    expect(noToken.data.suggestions).toEqual([]);

    const errored = env();
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("api.mapbox.com")) return new Response("nope", { status: 500 });
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const failed = await post(errored, { bookingId: "BK-REQ00001" });
    expect(failed.data.ok).toBe(true);
    expect(failed.data.reason).toBe("maps_unavailable");

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("api.mapbox.com/search/geocode")) return new Response(JSON.stringify({ features: [] }), { status: 200 });
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const none = await post(env(), { bookingId: "BK-REQ00001" });
    expect(none.data.reason).toBe("geocode_failed");
    vi.useRealTimers();
  });

  it("gates suggestions and route settings to Pro, and still allows the manual picker response", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T13:00:00.000Z"));
    const starter = await post(env(), { bookingId: "BK-REQ00001" }, tenant("starter"));
    expect(starter.status).toBe(200);
    expect(starter.data.reason).toBe("plan");
    expect(starter.data.suggestions).toEqual([]);
    const off = await post(env(), { bookingId: "BK-REQ00001" }, tenant("pro", {
      routeSettings: { enabled: false, travelBufferMin: 10, returnHome: false, homeAddress: "" },
    }));
    expect(off.data.reason).toBe("disabled");
    const stranger = env();
    stranger.AUTH_KV.store.set("session:owner-token", JSON.stringify({ role: "owner", tenantId: "other", exp: Date.now() + 3600_000 }));
    const res = await handleRouteSuggest(new Request("https://schedi.app/api/route/suggest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session: "owner-token", tenantId: "acme", bookingId: "BK-REQ00001" }),
    }), stranger, "https://schedi.app", {
      json,
      isAllowedOrigin: () => true,
      getTenantById: async () => tenant("pro"),
    });
    expect(res.status).toBe(403);
    vi.useRealTimers();

    const stored = { enabled: false, homeAddress: "1 Home Rd", homeLat: 1, homeLng: 2, travelBufferMin: 10, returnHome: false, reshuffleLockHours: 24 };
    const starterSaved = applyRouteSettingsOnSave({ routeSettings: { enabled: true, homeAddress: "9 Other St" } }, { routeSettings: stored }, "starter").priv.routeSettings;
    expect(starterSaved).toMatchObject({
      enabled: false,
      homeAddress: "1 Home Rd",
    });
    expect(starterSaved?.homeLat).toBeUndefined();
    expect(starterSaved?.homeLng).toBeUndefined();
    const proSaved = applyRouteSettingsOnSave({ routeSettings: { enabled: true, homeAddress: "9 Other St", homeLat: 99, homeLng: 88 } }, { routeSettings: stored }, "pro").priv.routeSettings;
    expect(proSaved).toMatchObject({
      enabled: true,
      homeAddress: "9 Other St",
    });
    expect(proSaved?.homeLat).toBeUndefined();
    expect(proSaved?.homeLng).toBeUndefined();
    const sameAddress = applyRouteSettingsOnSave({ routeSettings: { enabled: true, homeAddress: "1 Home Rd", homeLat: 5, homeLng: 6 } }, { routeSettings: stored }, "pro").priv.routeSettings;
    expect(sameAddress?.homeAddress).toBe("1 Home Rd");
    expect(sameAddress?.homeLat).toBeUndefined();
    expect(sameAddress?.homeLng).toBeUndefined();
    expect(sanitizeRouteSettings({ enabled: true }, null).enabled).toBe(true);
    expect(sanitizeRouteSettings({}, null).enabled).toBe(false);
  });
});

describe("privacy and roster preservation", () => {
  it("keeps addresses and coordinates off public slots and the public tenant doc", () => {
    const slot = publicSlotFromBooking({
      id: "BK-1",
      date: "2026-12-22",
      time: "10:30 AM",
      durationMins: 60,
      status: "accepted",
      serviceName: "Detail",
      serviceAddress: "30 Pine St",
      lat: 37.79,
      lng: -122.405,
      geocodeStatus: "ok",
      preferredDays: ["2026-12-22"],
      preferredWindows: ["morning"],
      clientName: "Ada",
      clientEmail: "ada@example.com",
    });
    expect(slot).toEqual({
      date: "2026-12-22",
      time: "10:30 AM",
      durationMins: 60,
      status: "accepted",
      cancelled: false,
      serviceName: "Detail",
    });
    expect(publicSlotFromBooking({ status: "pending_schedule", serviceAddress: "30 Pine St", lat: 1, lng: 2 })).toBeNull();
    const shaped = shapePublicBookingFields({
      id: "acme",
      name: "Acme",
      plan: "pro",
      bookingMode: "owner",
      routeSettings: { enabled: true, homeAddress: "1 Home Rd", homeLat: 37.7, homeLng: -122.4 },
    });
    expect(shaped.pub.routeSettings).toBeUndefined();
    expect(JSON.stringify(shaped.pub)).not.toMatch(/homeAddress|homeLat|1 Home Rd/);
    expect(shaped.priv.routeSettings).toMatchObject({ homeAddress: "1 Home Rd" });
    expect(shaped.priv.routeSettings.homeLat).toBeUndefined();
    expect(shaped.priv.routeSettings.homeLng).toBeUndefined();
  });

  it("does not write geocoded coordinates onto the private tenant doc", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    const prev = globalThis.fetch;
    globalThis.fetch = fetchMock as typeof fetch;
    await patchPrivateTenant({
      FIREBASE_PROJECT_ID: "siteforge-97699",
      FIREBASE_APP_ID: "siteforge-97699",
    }, "acme", {
      routeSettings: {
        enabled: true,
        homeAddress: "1 Home Rd",
        homeLat: 37.7,
        homeLng: -122.4,
        homeGeocodedAt: "2026-12-01T00:00:00.000Z",
        lat: 1,
        lng: 2,
      },
    });
    globalThis.fetch = prev;
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    const fields = body.fields.routeSettings.mapValue.fields;
    expect(fields.homeAddress.stringValue).toBe("1 Home Rd");
    expect(fields.homeLat).toBeUndefined();
    expect(fields.homeLng).toBeUndefined();
    expect(fields.homeGeocodedAt).toBeUndefined();
    expect(fields.lat).toBeUndefined();
    expect(fields.lng).toBeUndefined();
    expect(JSON.stringify(body)).not.toMatch(/37\.7|-122\.4/);
  });

  it("restores server geo fields across a full-list save and drops them when the address changes", async () => {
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
      serviceAddress: "30 Pine St",
      lat: 37.79,
      lng: -122.405,
      geocodeStatus: "ok",
      geocodedAt: "2026-12-01T00:00:00.000Z",
      geocodeProvider: "mapbox",
      geoAddressHash: "abc",
      lockedFromReshuffle: true,
      reshuffledAt: "2026-11-01T00:00:00.000Z",
      createdAt: "2026-11-01T00:00:00.000Z",
    };
    await env.AUTH_KV.put("privateAppts:acme", JSON.stringify({ appointments: [previous], revision: 1 }));
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200 })) as typeof fetch;
    const saved = await persistTenantAppointments(env, "tok", "acme", [{
      ...previous,
      lat: 1,
      lng: 2,
      geocodeStatus: "failed",
      lockedFromReshuffle: false,
      clientName: "Ada Edited",
    }]);
    globalThis.fetch = realFetch;
    const kept = saved.find((row: { id: string }) => row.id === "BK-KEEP0001");
    expect(kept.clientName).toBe("Ada Edited");
    expect(kept.lat).toBeUndefined();
    expect(kept.lng).toBeUndefined();
    expect(kept.geocodeStatus).toBe("ok");
    expect(kept.geoAddressHash).toBe("abc");
    expect(kept.lockedFromReshuffle).toBe(true);
    expect(kept.reshuffledAt).toBe("2026-11-01T00:00:00.000Z");

    const moved = preserveRouteServerFields({ ...previous, serviceAddress: "99 New St", lat: 1 }, previous);
    expect(moved.lat).toBeUndefined();
    expect(moved.lng).toBeUndefined();
    expect(moved.geocodeStatus).toBeUndefined();
    expect(moved.lockedFromReshuffle).toBe(true);
    expect(normalizeAddress(" 30  Pine St! ")).toBe("30 pine st");
    const roster = await loadPrivateRoster(env, "acme");
    expect(roster.appointments[0].lat).toBeUndefined();
    expect(roster.appointments[0].lng).toBeUndefined();
    expect(JSON.stringify(roster.appointments[0])).not.toMatch(/"lat"|"lng"/);
  });
});

describe("day route links", () => {
  const stops = [
    { serviceAddress: "10 Maple St, Austin" },
    { serviceAddress: "20 Oak Ave, Austin" },
    { serviceAddress: "30 Pine St, Austin" },
    { serviceAddress: "40 Elm St, Austin" },
    { serviceAddress: "50 Cedar St, Austin" },
    { serviceAddress: "60 Birch St, Austin" },
  ];

  it("builds Google and Apple links and splits mobile legs after three waypoints", () => {
    const desktop = buildDayRouteLinks(stops, { homeAddress: "1 Home Rd, Austin", mobile: false });
    expect(desktop.legs).toHaveLength(1);
    expect(desktop.legs[0].googleHref).toContain("https://www.google.com/maps/dir/?api=1");
    expect(desktop.legs[0].googleHref).toContain("travelmode=driving");
    expect(desktop.legs[0].googleHref).toContain(encodeURIComponent("1 Home Rd, Austin"));
    expect(desktop.legs[0].googleHref).toContain("waypoints=");
    expect(desktop.legs[0].googleLabel).toBe("Open day's route in Google Maps");
    expect(desktop.legs[0].appleHref).toContain("https://maps.apple.com/directions?");
    expect(desktop.legs[0].appleHref.split("waypoint=").length - 1).toBe(5);
    expect(desktop.legs[0].appleLabel).toBe("Open in Apple Maps");

    const mobile = buildDayRouteLinks(stops, { mobile: true });
    expect(mobile.legs.length).toBeGreaterThan(1);
    expect(mobile.legs[0].googleLabel).toBe("Leg 1 of " + mobile.legs.length + " · Open in Google Maps");
    expect(chunkRouteAddresses(mobile.addresses, 3)[0]).toHaveLength(5);
    expect(mobile.legs[0].addresses).toHaveLength(5);
    expect(mobile.legs[1].addresses[0]).toBe(mobile.legs[0].addresses[4]);
  });

  it("matches the link builder in both owner shells", () => {
    for (const html of [indexHtml, hqHtml]) {
      expect(html).toContain('id="routePlanningCard"');
      expect(html).toContain('id="scheduleRouteFit"');
      expect(html).toContain('id="schediDayRouteLinks"');
      expect(html).toContain("Route suggestions unavailable right now. Pick a time below.");
      expect(html).toContain("function schediBuildDayRouteLinks");
      expect(html).toContain('id="manServiceAddress"');
      expect(html).not.toMatch(/pk\.ey|MAPBOX_ACCESS_TOKEN\s*=\s*['\"]pk/);
      const page = pageLinks(html);
      const built = page.schediBuildDayRouteLinks(stops, { mobile: true });
      const server = buildDayRouteLinks(stops, { mobile: true });
      expect(built.legs.map((leg) => leg.googleHref)).toEqual(server.legs.map((leg) => leg.googleHref));
      expect(built.legs.map((leg) => leg.appleHref)).toEqual(server.legs.map((leg) => leg.appleHref));
      expect(built.legs.map((leg) => leg.googleLabel)).toEqual(server.legs.map((leg) => leg.googleLabel));
    }
    expect(hqHtml).toContain("SCHEDI_HQ_START");
    expect(hqHtml).toContain('id="agencyHqSection"');
    expect(indexHtml).not.toContain("SCHEDI_HQ_START");
    expect(indexHtml).not.toContain("hq-9h7p52");
    expect(workerIndex).toContain("path === '/api/route/suggest'");
    expect(workerIndex).toContain("cleanupExpiredRouteCache");
  });
});
