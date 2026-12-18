import { describe, expect, it } from "vitest";
import { publicSlotFromBooking, sanitizeBooking } from "../workers/schedi-email-worker/src/private-bookings.js";
import {
  confirmScheduledBooking,
  declineScheduledBooking,
  declinedRequestEmail,
  ownerNewRequestEmail,
  prepareOwnerScheduleRequest,
  readBookingMode,
  requestReceivedEmail,
  scheduledClientEmail,
  selfBookingCreateError,
  visitsOverlap,
  windowLabels,
} from "../workers/schedi-email-worker/src/owner-schedule.js";

const NOW = new Date(2026, 11, 18, 15, 0, 0);
const TENANT = {
  id: "route-mobile",
  name: "Route Mobile",
  slug: "route-mobile",
  bookingMode: "owner",
  services: [{ id: 1, name: "Oil change", price: 89, durationMins: 60 }],
};

function request(extra: Record<string, unknown> = {}) {
  return prepareOwnerScheduleRequest(TENANT, {
    clientName: "Sam Rivera",
    clientEmail: "sam@example.com",
    clientPhone: "(555) 010-2200",
    serviceAddress: "18 Harbor Lane, Brooklyn, NY",
    serviceName: "Oil change",
    preferredDays: ["2026-12-20", "2026-12-21"],
    preferredWindows: ["morning", "afternoon"],
    notes: "Park in the driveway.",
    items: [{ serviceId: 1, name: "Oil change", qty: 1 }],
    ...extra,
  }, NOW);
}

describe("owner-scheduled booking mode", () => {
  it("keeps existing businesses on client-picked times", () => {
    expect(readBookingMode({})).toEqual({ mode: "client", requireServiceAddress: false });
    expect(readBookingMode({ bookingMode: "client", requireServiceAddress: true })).toEqual({
      mode: "client",
      requireServiceAddress: false,
    });
    expect(readBookingMode({ bookingMode: "owner" })).toEqual({
      mode: "owner",
      requireServiceAddress: true,
    });
    expect(readBookingMode({ bookingMode: "owner", requireServiceAddress: false })).toEqual({
      mode: "owner",
      requireServiceAddress: false,
    });
  });

  it("rejects a request when the business is still on self-booking", () => {
    const out = prepareOwnerScheduleRequest({ bookingMode: "client" }, {
      clientName: "Sam",
      clientEmail: "sam@example.com",
      clientPhone: "555",
      preferredDays: ["2026-12-20"],
      preferredWindows: ["morning"],
      serviceAddress: "18 Harbor Lane",
    }, NOW);
    expect(out.error).toBe("booking_mode_off");
  });

  it("validates preferred days, windows, and the service address", () => {
    expect(request().error).toBeUndefined();
    expect(request().booking?.status).toBe("pending_schedule");
    expect(request().booking?.date).toBe("");
    expect(request().booking?.time).toBe("");
    expect(request().booking?.preferredDays).toEqual(["2026-12-20", "2026-12-21"]);
    expect(windowLabels(request().booking?.preferredWindows)).toBe("Morning, Afternoon");

    expect(request({ preferredDays: [] }).error).toBe("preferred_day_required");
    expect(request({ preferredDays: ["2020-01-01"] }).error).toBe("preferred_day_required");
    expect(request({ preferredWindows: ["midnight"] }).error).toBe("preferred_window_required");
    expect(request({ clientEmail: "not-an-email" }).error).toBe("email_required");
    expect(request({ serviceAddress: "NY" }).error).toBe("address_required");
    expect(request({ clientName: "" }).error).toBe("invalid_booking");

    const optional = prepareOwnerScheduleRequest(
      { ...TENANT, requireServiceAddress: false },
      {
        clientName: "Sam Rivera",
        clientEmail: "sam@example.com",
        clientPhone: "(555) 010-2200",
        preferredDays: ["2026-12-20"],
        preferredWindows: ["evening"],
      },
      NOW,
    );
    expect(optional.error).toBeUndefined();
    expect(optional.booking?.serviceAddress).toBeUndefined();
  });

  it("stores the address on the private booking and not on a public slot", () => {
    const prepared = request().booking!;
    const stored = sanitizeBooking({
      ...prepared,
      id: "BK-ROUTE01",
      manageToken: "abcdef0123456789abcdef",
    }, "route-mobile");
    expect(stored?.serviceAddress).toBe("18 Harbor Lane, Brooklyn, NY");
    expect(stored?.clientEmail).toBe("sam@example.com");
    expect(stored?.clientPhone).toBe("(555) 010-2200");
    expect(stored?.preferredWindows).toEqual(["morning", "afternoon"]);
    expect(publicSlotFromBooking(stored)).toBeNull();

    const locked = publicSlotFromBooking({
      id: "BK-SELF01",
      date: "2026-12-20",
      time: "9:00 AM",
      durationMins: 60,
      status: "pending",
      serviceName: "Cut",
      clientEmail: "sam@example.com",
      clientPhone: "(555) 010-2200",
      serviceAddress: "18 Harbor Lane, Brooklyn, NY",
    });
    expect(locked).toMatchObject({ date: "2026-12-20", time: "9:00 AM", status: "pending", serviceName: "Cut" });
    const published = JSON.stringify(locked);
    expect(published).not.toContain("sam@example.com");
    expect(published).not.toContain("555");
    expect(published).not.toContain("Harbor");
  });

  it("confirms an exact time and declines without locking a slot first", () => {
    const stored = sanitizeBooking({ ...request().booking!, id: "BK-ROUTE01" }, "route-mobile")!;
    const missing = confirmScheduledBooking(stored, { date: "2026-12-20" });
    expect(missing.error).toBe("invalid_time");

    const confirmed = confirmScheduledBooking(stored, {
      date: "2026-12-20",
      time: "09:30",
      note: "We'll text when we are close.",
    }, NOW);
    expect(confirmed.booking).toMatchObject({
      status: "accepted",
      date: "2026-12-20",
      time: "9:30 AM",
      scheduleNote: "We'll text when we are close.",
      serviceAddress: "18 Harbor Lane, Brooklyn, NY",
    });
    const slot = publicSlotFromBooking(confirmed.booking);
    expect(slot).toMatchObject({ date: "2026-12-20", time: "9:30 AM", status: "accepted" });
    expect(JSON.stringify(slot)).not.toContain("Harbor");

    const overlap = visitsOverlap(
      { date: "2026-12-20", time: "9:00 AM", durationMins: 60 },
      { date: "2026-12-20", time: "9:30 AM", durationMins: 60 },
      15,
    );
    expect(overlap).toBe(true);
    expect(visitsOverlap(
      { date: "2026-12-20", time: "9:00 AM", durationMins: 60 },
      { date: "2026-12-21", time: "9:30 AM", durationMins: 60 },
      15,
    )).toBe(false);

    const declined = declineScheduledBooking(stored, { note: "That neighborhood is outside this week." }, NOW);
    expect(declined.booking?.status).toBe("denied");
    expect(declined.booking?.scheduleNote).toBe("That neighborhood is outside this week.");
    expect(publicSlotFromBooking({ ...declined.booking, date: "", time: "" })).toBeNull();
    expect(confirmScheduledBooking({ ...stored, status: "accepted" }, { date: "2026-12-20", time: "9:00 AM" }).error).toBe("not_pending");
  });

  it("sends request, owner, confirmation, and decline emails in the Schedi card", () => {
    const booking = {
      ...request().booking!,
      id: "BK-ROUTE01",
      manageToken: "abcdef0123456789abcdef",
    };
    const received = requestReceivedEmail(TENANT, booking);
    expect(received.subject).toBe("Request received — Route Mobile");
    expect(received.text).toContain("confirm the exact appointment time by email");
    expect(received.text).toContain("18 Harbor Lane");
    expect(received.html).toContain("Request received");
    expect(received.html).toContain("homescreen-icon.png");
    expect(received.html).toContain("Nothing is locked on the calendar yet");
    expect(received.html).not.toContain("9:00 AM");

    const owner = ownerNewRequestEmail(TENANT, booking);
    expect(owner.subject).toContain("New booking request");
    expect(owner.subject).toContain("Sam Rivera");
    expect(owner.text).toContain("sam@example.com");
    expect(owner.text).toContain("(555) 010-2200");
    expect(owner.html).toContain("Open map");
    expect(owner.html).toContain("https://www.google.com/maps/search/");
    expect(owner.html).toContain("https://schedi.app/login");

    const confirmed = confirmScheduledBooking(booking, { date: "2026-12-20", time: "10:00 AM", note: "Gate code 12." }, NOW).booking!;
    const booked = scheduledClientEmail(TENANT, confirmed);
    expect(booked.subject).toBe("You're booked! — Route Mobile");
    expect(booked.text).toContain("10:00 AM");
    expect(booked.html).toContain("You're booked!");
    expect(booked.html).toContain("https://schedi.app/route-mobile/manage/abcdef0123456789abcdef");
    expect(booked.html).toContain("Gate code 12.");

    const declined = declineScheduledBooking(booking, { note: "Outside this week's route." }, NOW).booking!;
    const denied = declinedRequestEmail(TENANT, declined);
    expect(denied.subject).toBe("Request not accepted — Route Mobile");
    expect(denied.text).toContain("Outside this week's route.");
    expect(denied.html).toContain("Request another time");
    expect(denied.html).toContain("https://schedi.app/route-mobile/");
  });

  it("leaves self-booking create rules unchanged", () => {
    expect(selfBookingCreateError({
      clientName: "Sam",
      clientEmail: "sam@example.com",
      date: "2026-12-20",
      time: "9:00 AM",
      status: "pending",
    })).toBe("");
    expect(selfBookingCreateError({
      clientName: "Sam",
      clientEmail: "sam@example.com",
      status: "pending",
    })).toBe("invalid_booking");
    expect(selfBookingCreateError({
      clientName: "Sam",
      clientEmail: "sam@example.com",
      date: "2026-12-20",
      time: "9:00 AM",
      status: "pending_schedule",
    })).toBe("use_request");
    const selfSlot = publicSlotFromBooking({
      date: "2026-12-20",
      time: "9:00 AM",
      durationMins: 45,
      status: "accepted",
      serviceName: "Cut",
    });
    expect(selfSlot).toMatchObject({ date: "2026-12-20", time: "9:00 AM", status: "accepted", durationMins: 45 });
  });
});
