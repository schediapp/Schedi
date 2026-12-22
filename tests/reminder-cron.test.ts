import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../workers/schedi-email-worker/src/firebase-admin.js", () => ({
  adminAccessToken: vi.fn(async () => "access"),
  adminAuthHeaders: vi.fn(async () => ({ Authorization: "Bearer access", "Content-Type": "application/json" })),
}));

// @ts-expect-error plain JS worker module
import worker from "../workers/schedi-email-worker/src/index.js";
// @ts-expect-error plain JS worker module
import {
  emailReminderAlreadySent,
  isReminderEligibleBooking,
  smsReminderAlreadySent,
} from "../workers/schedi-email-worker/src/reminders.js";

const TENANT = "acme";
const SECRET = "r".repeat(40);
const TZ = "America/New_York";

function todayInZone(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function kv(entries: Record<string, string> = {}) {
  const store = new Map(Object.entries(entries));
  return {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
  };
}

function booking(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    tenantId: TENANT,
    clientName: "Client " + id,
    clientEmail: id.toLowerCase() + "@example.com",
    clientPhone: "555-0100",
    serviceName: "Haircut",
    date: todayInZone(TZ),
    time: "10:00 AM",
    durationMins: 60,
    ...extra,
  };
}

function firestoreString(value: string) {
  return { stringValue: value };
}

function reminderDoc(fields: Record<string, string>) {
  const encoded: Record<string, { stringValue: string }> = {};
  for (const [key, value] of Object.entries(fields)) encoded[key] = firestoreString(value);
  return { fields: encoded };
}

function envWith(appointments: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  return {
    FIREBASE_API_KEY: "test-key",
    FIREBASE_PROJECT_ID: "siteforge-97699",
    FIREBASE_APP_ID: "siteforge-97699",
    WEBHOOK_SECRET: SECRET,
    AUTH_KV: kv({
      ["privateAppts:" + TENANT]: JSON.stringify({ appointments, revision: 1 }),
    }),
    ...extra,
  };
}

type ReminderResult = {
  bookingId?: string;
  status?: string;
  channel?: string;
  reason?: string;
};

async function runReminders(
  appointments: Record<string, unknown>[],
  reminderDocs: Record<string, Record<string, string> | null> = {},
  tenantExtra: Record<string, unknown> = {},
) {
  const tenantFields: Record<string, unknown> = {
    id: firestoreString(TENANT),
    name: firestoreString("Acme"),
    timezone: firestoreString(TZ),
    remindersEnabled: { booleanValue: true },
    ...tenantExtra,
  };

  vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes("identitytoolkit.googleapis.com")) {
      return new Response(JSON.stringify({ idToken: "tok" }), { status: 200 });
    }
    if (u.includes("/private/data/tenants")) {
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    }
    if (u.includes("/public/data/tenants?") || u.endsWith("/public/data/tenants")) {
      return new Response(JSON.stringify({
        documents: [{
          name: "projects/siteforge-97699/databases/(default)/documents/artifacts/siteforge-97699/public/data/tenants/" + TENANT,
          fields: tenantFields,
        }],
      }), { status: 200 });
    }
    if (u.includes("/bookingReminders/")) {
      const docId = decodeURIComponent(u.split("/bookingReminders/")[1] || "").split("?")[0];
      const bookingId = docId.includes("__") ? docId.slice(docId.indexOf("__") + 2) : docId;
      const fields = reminderDocs[bookingId];
      if (!fields) return new Response("{}", { status: 404 });
      return new Response(JSON.stringify(reminderDoc(fields)), { status: 200 });
    }
    return new Response("{}", { status: 200 });
  }));

  const response = await worker.fetch(
    new Request("https://schedi.app/", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://schedi.app",
        Authorization: "Bearer " + SECRET,
      },
      body: JSON.stringify({ action: "run_reminders", dryRun: true, force: true }),
    }),
    envWith(appointments),
    {},
  );
  const data = await response.json() as { ok?: boolean; results?: ReminderResult[]; skipped?: number };
  return { status: response.status, data };
}

function emailResults(results: ReminderResult[] | undefined, bookingId: string) {
  return (results || []).filter((row) => row.bookingId === bookingId && row.channel === "email");
}

describe("email reminder dedup markers", () => {
  it("does not treat an owner-notify-only reminder doc as already sent", () => {
    const rec = {
      exists: true,
      error: false,
      fields: {
        ownerNotifySentAt: "2026-12-22T12:00:00.000Z",
        ownerNotifyEmailId: "re_owner",
        ownerNotifyKind: "confirmed",
        tenantId: TENANT,
        bookingId: "BK-OWNER",
        date: "2026-12-22",
      },
    };
    expect(emailReminderAlreadySent({ id: "BK-OWNER" }, rec)).toBe(false);
    expect(smsReminderAlreadySent({ id: "BK-OWNER" }, rec)).toBe(false);
  });

  it("treats sentAt, emailId, or booking.reminderSentAt as already sent", () => {
    expect(emailReminderAlreadySent({ reminderSentAt: "2026-12-22T12:00:00.000Z" }, { exists: false })).toBe(true);
    expect(emailReminderAlreadySent({}, { exists: true, fields: { sentAt: "2026-12-22T12:00:00.000Z" } })).toBe(true);
    expect(emailReminderAlreadySent({}, { exists: true, fields: { emailId: "re_client" } })).toBe(true);
  });
});

describe("reminder booking eligibility", () => {
  it("skips pending, denied, cancelled, declined, and deleted bookings", () => {
    expect(isReminderEligibleBooking({ status: "pending" })).toBe(false);
    expect(isReminderEligibleBooking({ status: "denied" })).toBe(false);
    expect(isReminderEligibleBooking({ status: "cancelled" })).toBe(false);
    expect(isReminderEligibleBooking({ status: "canceled" })).toBe(false);
    expect(isReminderEligibleBooking({ status: "declined" })).toBe(false);
    expect(isReminderEligibleBooking({ status: "deleted" })).toBe(false);
    expect(isReminderEligibleBooking({ cancelled: true, status: "accepted" })).toBe(false);
  });

  it("allows accepted bookings and legacy bookings with empty or missing status", () => {
    expect(isReminderEligibleBooking({ status: "accepted" })).toBe(true);
    expect(isReminderEligibleBooking({ status: "" })).toBe(true);
    expect(isReminderEligibleBooking({})).toBe(true);
    expect(isReminderEligibleBooking({ status: "confirmed" })).toBe(true);
  });
});

describe("same-day reminder cron", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("unexpected network");
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("sends a reminder when the reminder doc only has owner-notify fields", async () => {
    const { status, data } = await runReminders(
      [booking("BK-OWNER", { status: "accepted" })],
      {
        "BK-OWNER": {
          ownerNotifySentAt: "2026-12-22T12:00:00.000Z",
          ownerNotifyEmailId: "re_owner",
          ownerNotifyKind: "confirmed",
          tenantId: TENANT,
          bookingId: "BK-OWNER",
          date: todayInZone(TZ),
        },
      },
      { smsEnabled: { booleanValue: true } },
    );
    expect(status).toBe(200);
    expect(data.ok).toBe(true);
    expect(emailResults(data.results, "BK-OWNER")).toEqual([
      expect.objectContaining({ bookingId: "BK-OWNER", status: "dry_run", channel: "email" }),
    ]);
    const sms = (data.results || []).find((row) => row.bookingId === "BK-OWNER" && !row.channel);
    expect(sms?.status).not.toBe("sms_already_sent");
    expect(sms).toEqual(expect.objectContaining({
      bookingId: "BK-OWNER",
      status: "sms_skipped",
      reason: "twilio_not_configured",
    }));
  });

  it("skips a booking whose reminder doc already has sentAt or emailId", async () => {
    const sentAtRun = await runReminders(
      [booking("BK-SENT", { status: "accepted" })],
      { "BK-SENT": { sentAt: "2026-12-22T12:00:00.000Z", tenantId: TENANT, bookingId: "BK-SENT" } },
    );
    expect(emailResults(sentAtRun.data.results, "BK-SENT")).toEqual([
      expect.objectContaining({ bookingId: "BK-SENT", status: "already_sent", channel: "email" }),
    ]);

    const emailIdRun = await runReminders(
      [booking("BK-EMAIL", { status: "accepted" })],
      { "BK-EMAIL": { emailId: "re_client", tenantId: TENANT, bookingId: "BK-EMAIL" } },
    );
    expect(emailResults(emailIdRun.data.results, "BK-EMAIL")).toEqual([
      expect.objectContaining({ bookingId: "BK-EMAIL", status: "already_sent", channel: "email" }),
    ]);
  });

  it("skips a booking that already has reminderSentAt", async () => {
    const { data } = await runReminders([
      booking("BK-STAMP", { status: "accepted", reminderSentAt: "2026-12-22T12:00:00.000Z" }),
    ]);
    expect(emailResults(data.results, "BK-STAMP")).toEqual([
      expect.objectContaining({ bookingId: "BK-STAMP", status: "already_sent", channel: "email" }),
    ]);
  });

  it("skips pending and denied bookings in the reminder loop", async () => {
    const { data } = await runReminders([
      booking("BK-PEND", { status: "pending" }),
      booking("BK-DENY", { status: "denied" }),
      booking("BK-OK", { status: "accepted" }),
    ]);
    const ids = (data.results || []).map((row) => row.bookingId);
    expect(ids).not.toContain("BK-PEND");
    expect(ids).not.toContain("BK-DENY");
    expect(emailResults(data.results, "BK-OK")).toEqual([
      expect.objectContaining({ bookingId: "BK-OK", status: "dry_run", channel: "email" }),
    ]);
  });

  it("sends reminders for accepted bookings and legacy bookings with empty or missing status", async () => {
    const { data } = await runReminders([
      booking("BK-ACC", { status: "accepted" }),
      booking("BK-EMPTY", { status: "" }),
      booking("BK-LEGACY"),
    ]);
    expect(emailResults(data.results, "BK-ACC")[0]?.status).toBe("dry_run");
    expect(emailResults(data.results, "BK-EMPTY")[0]?.status).toBe("dry_run");
    expect(emailResults(data.results, "BK-LEGACY")[0]?.status).toBe("dry_run");
  });
});
