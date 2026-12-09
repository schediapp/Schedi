import { describe, expect, it } from "vitest";
import { clipReject, hubEvents, initialState, lensText, listLabel, reduce, type RequestRow } from "../apps/even-hub-schedi/src/flow";

const rows: RequestRow[] = [
  { id: "BK-1", client: "Luis Ortega", service: "Portrait", when: "Wed, Dec 9 · 3:00 PM", note: "Outdoor", deposit: "" },
  { id: "BK-2", client: "Ana Ruiz", service: "Headshot", when: "Thu, Dec 10 · 1:00 PM", note: "", deposit: "Deposit not paid" },
];

function apply(start = reduce(initialState(), { type: "rows", rows }).state, events: Parameters<typeof reduce>[1][] = []) {
  let state = start;
  let commit: "approve" | "deny" | null = null;
  for (const event of events) {
    const next = reduce(state, event);
    state = next.state;
    commit = next.commit;
  }
  return { state, commit };
}

describe("glasses lens flow", () => {
  it("points a missing token at phone setup", () => {
    expect(lensText(initialState())).toContain("No token yet.");
    expect(lensText(initialState())).toContain("Set it up on your phone.");
  });

  it("keeps a list label inside the glasses byte limit", () => {
    const label = listLabel({
      id: "BK-1",
      client: "A very long client name that will not fit on one glasses row",
      service: "Portrait",
      when: "Wed, Dec 9 · 3:00 PM",
      note: "",
      deposit: "",
    });
    expect(new TextEncoder().encode(label).length).toBeLessThanOrEqual(60);
    expect(label.endsWith("...")).toBe(true);
  });

  it("scrolls, opens, and requires a second step before deny", () => {
    const listed = apply();
    expect(listed.state.screen).toBe("list");
    expect(lensText(listed.state)).toContain("Luis Ortega");

    expect(lensText(listed.state)).toContain("New booking");
    const moved = apply(listed.state, [{ type: "scroll", dir: 1 }, { type: "scroll", dir: 1 }]);
    expect(moved.state.index).toBe(2);

    const opened = apply(moved.state, [{ type: "tap" }]);
    expect(opened.state.screen).toBe("detail");
    expect(opened.state.openId).toBe("BK-2");
    expect(opened.commit).toBeNull();
    expect(lensText(opened.state)).toContain("Double-tap: Deny");

    const armed = apply(opened.state, [{ type: "double" }]);
    expect(armed.state.screen).toBe("confirm");
    expect(armed.state.decision).toBe("deny");
    expect(armed.commit).toBeNull();
    expect(lensText(armed.state)).toContain("Deny Ana Ruiz?");

    const cancelled = apply(armed.state, [{ type: "tap" }]);
    expect(cancelled.state.screen).toBe("detail");
    expect(cancelled.commit).toBeNull();

    const committed = apply(cancelled.state, [{ type: "double" }, { type: "double" }]);
    expect(committed.commit).toBe("deny");
  });

  it("accepts only after confirm, and a list double-tap does not deny", () => {
    const opened = apply(undefined, [{ type: "scroll", dir: 1 }, { type: "tap" }]);
    expect(opened.state.openId).toBe("BK-1");
    const armed = apply(opened.state, [{ type: "tap" }]);
    expect(armed.state.decision).toBe("approve");
    expect(armed.commit).toBeNull();
    const yes = apply(armed.state, [{ type: "double" }]);
    expect(yes.commit).toBe("approve");

    const openedFromList = hubEvents({ listEvent: { eventType: 0, currentSelectItemIndex: 2 } }, "list");
    expect(openedFromList).toEqual([{ type: "focus", index: 2 }, { type: "tap" }]);
    const fromTap = apply(undefined, openedFromList);
    expect(fromTap.state.screen).toBe("detail");
    expect(fromTap.state.openId).toBe("BK-2");
    expect(fromTap.commit).toBeNull();

    const fromList = hubEvents({ listEvent: { eventType: 3, currentSelectItemIndex: 0 } }, "list");
    expect(fromList).toEqual([{ type: "exit" }]);
    const stayed = reduce(apply().state, fromList[0]);
    expect(stayed.exit).toBe(true);
    expect(stayed.state.screen).toBe("list");
    expect(stayed.commit).toBeNull();

    expect(hubEvents({ sysEvent: { eventType: 3 } }, "connect")).toEqual([{ type: "exit" }]);
    expect(hubEvents({ sysEvent: { eventType: 3 } }, "detail")).toEqual([{ type: "double" }]);
    const armedDeny = apply(fromTap.state, [{ type: "double" }]);
    expect(armedDeny.state.screen).toBe("confirm");
    expect(armedDeny.state.decision).toBe("deny");
    expect(armedDeny.commit).toBeNull();
    const stray = apply(armedDeny.state, [{ type: "tap" }]);
    expect(stray.state.screen).toBe("detail");
    expect(stray.commit).toBeNull();
  });

  it("books by voice only after a second double-tap", () => {
    const listed = apply();
    expect(lensText(listed.state)).toContain("New booking");
    const recording = apply(listed.state, [{ type: "tap" }]);
    expect(recording.state.screen).toBe("record");
    expect(lensText(recording.state)).toContain("Listening");
    const draft = reduce(recording.state, {
      type: "show-draft",
      draft: {
        transcript: "Book Luis for a portrait",
        client: "Luis Ortega",
        service: "Portrait session",
        serviceId: "1",
        date: "2026-12-09",
        time: "3:00 PM",
        day: "Wed",
        when: "Wed, Dec 9 · 3:00 PM",
      },
    });
    expect(draft.state.screen).toBe("draft");
    expect(lensText(draft.state)).toContain("Luis Ortega");
    const review = apply(draft.state, [{ type: "double" }]);
    expect(review.state.screen).toBe("book");
    expect(review.commit).toBeNull();
    expect(lensText(review.state)).toContain("Double-tap: Book");
    const cancel = apply(review.state, [{ type: "tap" }]);
    expect(cancel.state.screen).toBe("list");
    expect(cancel.commit).toBeNull();
    const booked = apply(review.state, [{ type: "double" }]);
    expect(booked.commit).toBe("book");
    expect(reduce(listed.state, { type: "double" }).exit).toBe(true);
  });

  it("shows the heard transcript when a booking cannot be parsed", () => {
    expect(clipReject(0, true)).toBe("No audio captured.");
    expect(clipReject(100, true)).toBe("That clip was too short.");
    expect(clipReject(32000, true)).toBeNull();
    const failed = reduce(initialState(), {
      type: "show-voice-error",
      message: "Couldn't parse the booking.",
      transcript: "Book Luis for a portrait tomorrow at 3",
    });
    expect(failed.state.screen).toBe("voicefail");
    expect(lensText(failed.state)).toContain("Heard:");
    expect(lensText(failed.state)).toContain("Book Luis for a portrait tomorrow at 3");
    expect(lensText(failed.state)).toContain("Couldn't parse the booking.");
  });

  it("uses a temple tap as a click and keeps confirm from a single tap", () => {
    const detail = apply(undefined, [{ type: "scroll", dir: 1 }, { type: "tap" }]).state;
    expect(detail.screen).toBe("detail");
    const events = hubEvents({ sysEvent: {} }, detail.screen);
    expect(events).toEqual([{ type: "tap" }]);
    const confirm = apply(detail, events);
    expect(confirm.state.screen).toBe("confirm");
    expect(confirm.commit).toBeNull();
    const back = hubEvents({ textEvent: { eventType: 2 } }, "confirm");
    expect(apply(confirm.state, back).state.screen).toBe("detail");
  });
});
