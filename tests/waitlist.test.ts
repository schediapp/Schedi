import { describe, expect, it } from "vitest";
import { applyOwnerEntitlementLock } from "../workers/schedi-email-worker/src/entitlements.js";
import {
  JUST_TAKEN_MESSAGE,
  addEntry,
  bookEntries,
  buildWaitlistEmail,
  claimToken,
  currentEntries,
  entryIsCurrent,
  entryMatchesSlot,
  handleWaitlistAction,
  matchingEntries,
  openSlot,
  slotWithinCutoff,
  validateEntryInput,
  waitlistCutoffHours,
  waitlistFeatureOn,
  waitlistHourChoices,
} from "../workers/schedi-email-worker/src/waitlist.js";

const NOW = new Date("2026-06-15T15:00:00.000Z"); // 11:00 AM America/New_York

function proTenant(extra: Record<string, unknown> = {}) {
  return {
    id: "harbor",
    slug: "harbor",
    name: "Harbor Studio",
    plan: "pro",
    timezone: "America/New_York",
    waitlistEnabled: true,
    services: [
      { id: 1, name: "Cut & style" },
      { id: 2, name: "Beard trim" },
    ],
    ...extra,
  };
}

function entry(over: Record<string, unknown> = {}) {
  return {
    id: "WL-1",
    serviceId: 1,
    serviceName: "Cut & style",
    days: ["Mon", "Wed"],
    windows: ["afternoon"],
    name: "Nina Alvarez",
    email: "nina@example.com",
    phone: "",
    status: "active",
    createdAt: "2026-06-01T15:00:00.000Z",
    expiresAt: "2026-07-01T15:00:00.000Z",
    leaveToken: "leave-nina",
    ...over,
  };
}

function memoryKv() {
  const bag = new Map<string, string>();
  return {
    async get(key: string) {
      return bag.has(key) ? bag.get(key)! : null;
    },
    async put(key: string, value: string) {
      bag.set(key, value);
    },
    bag,
  };
}

describe("waitlist plan gating", () => {
  it("stays off unless the business is Pro and the owner turned it on", () => {
    expect(waitlistFeatureOn({ plan: "free", waitlistEnabled: true })).toBe(false);
    expect(waitlistFeatureOn({ plan: "starter", waitlistEnabled: true })).toBe(false);
    expect(waitlistFeatureOn({ plan: "pro", waitlistEnabled: false })).toBe(false);
    expect(waitlistFeatureOn({ plan: "pro" })).toBe(false);
    expect(waitlistFeatureOn(proTenant())).toBe(true);
    expect(waitlistFeatureOn({ plan: "free", complimentaryPro: true, waitlistEnabled: true })).toBe(true);
  });

  it("refuses a Free or Starter save that turns the list on", () => {
    for (const plan of ["free", "starter"]) {
      const locked = applyOwnerEntitlementLock(
        { plan, waitlistEnabled: true, name: "Shop" },
        { plan, name: "Shop" },
        {},
      );
      expect(locked.pub.waitlistEnabled).toBe(false);
      expect(locked.ignored).toContain("waitlistEnabled");
    }
    const pro = applyOwnerEntitlementLock(
      { plan: "pro", waitlistEnabled: true },
      { plan: "pro" },
      {},
    );
    expect(pro.pub.waitlistEnabled).toBe(true);
    expect(pro.ignored).not.toContain("waitlistEnabled");
  });

  it("rejects a public join when the page is not Pro", async () => {
    const kv = memoryKv();
    const result = await handleWaitlistAction(
      { AUTH_KV: kv },
      {
        action: "waitlist_join",
        slug: "north",
        name: "Ada",
        email: "ada@example.com",
        serviceId: 1,
        days: ["Mon"],
        windows: ["morning"],
      },
      {
        now: () => NOW,
        findTenant: async () => ({ id: "north", slug: "north", plan: "starter", waitlistEnabled: true, services: [{ id: 1, name: "Cut" }] }),
        sessionCanAccess: async () => ({ ok: false, status: 401, error: "session_required" }),
      },
    );
    expect(result.status).toBe(403);
    expect(result.body.error).toBe("waitlist_unavailable");
    expect(kv.bag.size).toBe(0);
  });
});

describe("waitlist expiry", () => {
  it("drops an entry 30 days after it was added", () => {
    const fresh = entry({ createdAt: "2026-05-17T15:00:00.000Z", expiresAt: "2026-06-16T15:00:00.000Z" });
    const old = entry({ id: "WL-old", createdAt: "2026-05-15T15:00:00.000Z", expiresAt: "2026-06-14T15:00:00.000Z" });
    expect(entryIsCurrent(fresh, NOW.getTime())).toBe(true);
    expect(entryIsCurrent(old, NOW.getTime())).toBe(false);
    const listed = currentEntries({ entries: [fresh, old], offers: [], notices: [] }, NOW.getTime());
    expect(listed.map((row) => row.id)).toEqual(["WL-1"]);
  });

  it("drops the entry when that client books", () => {
    const other = entry({ id: "WL-2", email: "chris@example.com", serviceId: 2, serviceName: "Beard trim" });
    const closed = bookEntries([entry(), other], "Nina@Example.com", NOW.toISOString());
    expect(closed.closed.map((row) => row.id)).toEqual(["WL-1"]);
    expect(closed.entries.find((row) => row.id === "WL-1")?.status).toBe("booked");
    expect(closed.entries.find((row) => row.id === "WL-2")?.status).toBe("active");
    expect(currentEntries({ entries: closed.entries, offers: [], notices: [] }, NOW.getTime()).map((row) => row.id)).toEqual(["WL-2"]);
  });
});

describe("waitlist cutoff", () => {
  const slot = { date: "2026-06-15", time: "12:30 PM", serviceId: 1, serviceName: "Cut & style" };

  it("does not offer a slot that starts inside the 2 hour cutoff", () => {
    expect(waitlistCutoffHours({})).toBe(2);
    expect(waitlistCutoffHours({ waitlistCutoffHours: 1 })).toBe(1);
    expect(slotWithinCutoff(slot, NOW, 2, "America/New_York")).toBe(true);
    const hits = matchingEntries([entry()], slot, NOW, 2, "America/New_York");
    expect(hits).toEqual([]);
  });

  it("offers the same slot when the owner shortens the cutoff", () => {
    expect(slotWithinCutoff(slot, NOW, 1, "America/New_York")).toBe(false);
    const later = { date: "2026-06-15", time: "3:00 PM", serviceId: 1, serviceName: "Cut & style" };
    expect(slotWithinCutoff(later, NOW, 2, "America/New_York")).toBe(false);
    const hits = matchingEntries([entry()], later, NOW, 2, "America/New_York");
    expect(hits.map((row) => row.id)).toEqual(["WL-1"]);
    const morning = matchingEntries(
      [entry({ windows: ["morning"], days: ["Mon"] })],
      later,
      NOW,
      2,
      "America/New_York",
    );
    expect(morning).toEqual([]);
  });
});

describe("waitlist first claim", () => {
  it("gives the slot to the first claim and keeps later people on the list", () => {
    const nina = entry();
    const chris = entry({
      id: "WL-2",
      name: "Chris Patel",
      email: "chris@example.com",
      days: ["Mon"],
      windows: ["afternoon"],
    });
    const opened = openSlot(
      { entries: [nina, chris], offers: [], notices: [] },
      { date: "2026-06-15", time: "3:00 PM", serviceId: 1, serviceName: "Cut & style" },
      { now: NOW, cutoffHours: 2, timeZone: "America/New_York", slug: "harbor", businessName: "Harbor Studio" },
    );
    expect(opened.emails).toHaveLength(2);
    expect(opened.emails.every((mail) => mail.html.includes("border-radius:24px") && mail.html.includes("bgcolor=\"#059669\""))).toBe(true);
    const firstToken = opened.offer.claims[0].token;
    const secondToken = opened.offer.claims[1].token;
    const first = claimToken(opened.state, firstToken, NOW.toISOString());
    expect(first.ok).toBe(true);
    expect(first.slot.time).toBe("3:00 PM");
    expect(first.state.notices[0].text).toContain("claimed");
    const second = claimToken(first.state, secondToken, NOW.toISOString());
    expect(second.error).toBe("just_taken");
    expect(second.message).toBe(JUST_TAKEN_MESSAGE);
    expect(second.stillOnList).toBe(true);
    expect(second.state.entries.find((row) => row.id === opened.offer.claims[1].entryId)?.status).toBe("active");
    const again = claimToken(first.state, firstToken, NOW.toISOString());
    expect(again.ok).toBe(true);
  });
});

describe("waitlist emails", () => {
  it("uses the booking card for the confirmation and the slot-open note", () => {
    const row = entry();
    const confirm = buildWaitlistEmail({
      kind: "confirm",
      businessName: "Harbor Studio",
      entry: row,
      url: "https://schedi.app/harbor?leave=abc",
    });
    const opened = buildWaitlistEmail({
      kind: "opened",
      businessName: "Harbor Studio",
      entry: row,
      slot: { date: "2026-06-15", time: "3:00 PM", serviceName: "Cut & style" },
      url: "https://schedi.app/harbor?claim=abc",
    });
    for (const mail of [confirm, opened]) {
      expect(mail.html).toContain("background-color:#020617");
      expect(mail.html).toContain("background-color:#0b1325");
      expect(mail.html).toContain("border-radius:24px");
      expect(mail.html).toContain("background-color:#111c33");
      expect(mail.html).toContain("https://schedi.app/assets/homescreen-icon.png");
      expect(mail.html).toContain("Powered by Schedi");
      expect(mail.html).toContain(">Schedi<");
    }
    expect(confirm.html).toContain("Leave the list");
    expect(confirm.html).toContain("https://schedi.app/harbor?leave=abc");
    expect(confirm.subject).toContain("You're on the list");
    expect(opened.html).toContain("Claim this time");
    expect(opened.html).toContain("https://schedi.app/harbor?claim=abc");
    expect(opened.html).toContain("3:00 PM");
  });
});

describe("waitlist open hours", () => {
  const hours = {
    operatingHours: {
      Mon: { open: true, start: "09:00 AM", end: "06:00 PM" },
      Tue: { open: true, start: "11:00 AM", end: "07:00 PM" },
      Sun: { open: false, start: "10:00 AM", end: "02:00 PM" },
    },
    slotInterval: 30,
  };

  it("lists specific times and ranges inside the shared open hours, and skips closed days", () => {
    const both = waitlistHourChoices(hours, ["Mon", "Tue"]);
    expect(both.times[0]).toBe("11:00 AM");
    expect(both.times).not.toContain("09:00 AM");
    expect(both.times).toContain("05:30 PM");
    expect(both.times).not.toContain("06:00 PM");
    expect(both.ranges[0]).toMatchObject({ start: "11:00 AM", end: "06:00 PM" });
    const closed = waitlistHourChoices(hours, ["Sun"]);
    expect(closed.times).toEqual([]);
    expect(closed.ranges).toEqual([]);
    expect(closed.note).toContain("Sun is closed");
    const mixed = waitlistHourChoices(hours, ["Mon", "Sun"]);
    expect(mixed.closed).toEqual(["Sun"]);
    expect(mixed.times).toContain("09:00 AM");
    expect(mixed.note).toContain("Sun is closed");
  });

  it("accepts an open time or range and rejects a time outside those hours", () => {
    const tenant = proTenant({ ...hours });
    const time = validateEntryInput(tenant, {
      serviceId: 1, name: "Ada", email: "ada@example.com", days: ["Mon"], windows: [], times: ["09:30 AM"],
    });
    expect(time.times).toEqual(["09:30 AM"]);
    const range = validateEntryInput(tenant, {
      serviceId: 1, name: "Ada", email: "ada@example.com", days: ["Mon", "Tue"], windows: [],
      ranges: [{ start: "11:00 AM", end: "01:00 PM" }],
    });
    expect(range.ranges).toEqual([{ start: "11:00 AM", end: "01:00 PM" }]);
    const early = validateEntryInput(tenant, {
      serviceId: 1, name: "Ada", email: "ada@example.com", days: ["Mon"], windows: [], times: ["08:00 AM"],
    });
    expect(early.error).toBe("time_outside_hours");
    const slot = { date: "2026-06-15", time: "11:30 AM", serviceId: 1, serviceName: "Cut & style" };
    expect(entryMatchesSlot({ ...entry(), windows: [], times: ["11:30 AM"], ranges: [] }, slot)).toBe(true);
    expect(entryMatchesSlot({ ...entry(), windows: [], times: [], ranges: [{ start: "11:00 AM", end: "01:00 PM" }] }, slot)).toBe(true);
    expect(entryMatchesSlot({ ...entry(), windows: [], times: ["04:00 PM"], ranges: [] }, slot)).toBe(false);
  });
});

describe("waitlist join validation", () => {
  it("requires a service, days, a window, a name, and an email", () => {
    const tenant = proTenant();
    expect(validateEntryInput(tenant, { serviceId: 9, name: "A", email: "a@b.co", days: ["Mon"], windows: ["morning"] }).error).toBe("service_required");
    expect(validateEntryInput(tenant, { serviceId: 1, name: "", email: "a@b.co", days: ["Mon"], windows: ["morning"] }).error).toBe("name_required");
    expect(validateEntryInput(tenant, { serviceId: 1, name: "A", email: "nope", days: ["Mon"], windows: ["morning"] }).error).toBe("email_required");
    expect(validateEntryInput(tenant, { serviceId: 1, name: "A", email: "a@b.co", days: [], windows: ["morning"] }).error).toBe("days_required");
    const ok = validateEntryInput(tenant, { serviceId: 1, name: "Ada", email: "ada@example.com", phone: "", days: ["mon", "Fri"], windows: ["morning"] });
    expect(ok.days).toEqual(["Mon", "Fri"]);
    expect(ok.windows).toEqual(["morning"]);
    const added = addEntry({ entries: [], offers: [], notices: [] }, ok, NOW.toISOString(), "public");
    expect(added.entry.status).toBe("active");
    expect(added.entry.phone).toBe("");
  });
});
