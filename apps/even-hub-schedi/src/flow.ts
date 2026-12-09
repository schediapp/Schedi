export type Decision = "approve" | "deny" | "book";

export interface RequestRow {
  id: string;
  client: string;
  service: string;
  when: string;
  note: string;
  deposit: string;
}

export type Screen = "connect" | "loading" | "error" | "empty" | "list" | "detail" | "confirm" | "record" | "draft" | "book" | "voicefail";

export interface VoiceDraft {
  transcript: string;
  client: string;
  service: string;
  serviceId: string;
  date: string;
  time: string;
  day: string;
  when: string;
}

export interface UiState {
  screen: Screen;
  rows: RequestRow[];
  index: number;
  openId: string | null;
  decision: Decision | null;
  banner: string;
  error: string;
  draft: VoiceDraft | null;
  voiceError: string;
  voiceTranscript: string;
}

export type UiEvent =
  | { type: "connect" }
  | { type: "loading" }
  | { type: "error"; message: string }
  | { type: "rows"; rows: RequestRow[] }
  | { type: "scroll"; dir: -1 | 1 }
  | { type: "focus"; index: number }
  | { type: "tap" }
  | { type: "double" }
  | { type: "exit" }
  | { type: "arm-record" }
  | { type: "show-draft"; draft: VoiceDraft }
  | { type: "show-voice-error"; message: string; transcript?: string }
  | { type: "back" }
  | { type: "menu"; id: number }
  | { type: "drop"; id: string; banner: string };

export interface ReduceResult {
  state: UiState;
  commit: Decision | null;
  retry: boolean;
  exit: boolean;
}

export function initialState(): UiState {
  return {
    screen: "connect",
    rows: [],
    index: 0,
    openId: null,
    decision: null,
    banner: "",
    error: "",
    draft: null,
    voiceError: "",
    voiceTranscript: "",
  };
}

/** A clip under 50 ms of 16 kHz 16-bit mono is not a booking. Zero bytes means no frames arrived. */
export function clipReject(bytes: number, hasToken: boolean): string | null {
  if (!hasToken) return "Paste a token first.";
  if (bytes <= 0) return "No audio captured.";
  if (bytes < 1600) return "That clip was too short.";
  return null;
}

export const NEW_BOOKING_ID = "new-booking";

export function voiceRow(): RequestRow {
  return { id: NEW_BOOKING_ID, client: "New booking", service: "Voice", when: "Say a time", note: "", deposit: "" };
}

export function shownRows(state: UiState): RequestRow[] {
  return [voiceRow(), ...state.rows].slice(0, 21);
}

/** List rows are capped at 60 UTF-8 bytes. The simulator rejects labels past 63. */
export function listLabel(row: RequestRow): string {
  const text = row.client + " · " + (row.when || row.service || "Request");
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= 60) return text;
  let end = Math.min(text.length, 60);
  while (end > 0 && encoder.encode(text.slice(0, end) + "...").length > 60) end -= 1;
  return text.slice(0, end) + "...";
}

export function listLabels(state: UiState): string[] {
  return shownRows(state).slice(0, 20).map(listLabel);
}

function openRow(state: UiState): RequestRow | null {
  if (!state.openId) return state.rows[state.index] || null;
  return state.rows.find((row) => row.id === state.openId) || null;
}

function clamp(state: UiState, index: number): UiState {
  const max = Math.max(0, shownRows(state).length - 1);
  return { ...state, index: Math.max(0, Math.min(max, index)) };
}

export function lensText(state: UiState): string {
  if (state.screen === "connect") {
    return "Schedi\n\nNo token yet.\nSet it up on your phone.\n\nDouble-tap to exit.";
  }
  if (state.screen === "loading") return "Schedi\n\nLoading requests…\n\nDouble-tap to exit.";
  if (state.screen === "error") return "Schedi\n\n" + (state.error || "Could not load.") + "\n\nTap to try again\nDouble-tap to exit.";
  if (state.screen === "empty") return "Schedi\n\nNo requests waiting." + (state.banner ? "\n\n" + state.banner : "") + "\n\nDouble-tap to exit.";
  if (state.screen === "record") return "New booking\n\nListening…\nTap to stop";
  if (state.screen === "voicefail") {
    const heard = state.voiceTranscript ? "Heard:\n" + state.voiceTranscript.slice(0, 140) + "\n\n" : "";
    return "New booking\n\n" + heard + (state.voiceError || "Couldn't understand.") + "\n\nTap to try again";
  }
  if (state.screen === "draft" && state.draft) {
    const heard = state.draft.transcript ? state.draft.transcript.slice(0, 80) + "\n\n" : "";
    return "Heard:\n" + heard + state.draft.client + "\n" + state.draft.service + "\n" + state.draft.when
      + "\n\nDouble-tap: Review\nTap: Cancel";
  }
  if (state.screen === "book" && state.draft) {
    return "Book " + state.draft.client + "?\n" + state.draft.service + "\n" + state.draft.when
      + "\n\nDouble-tap: Book\nTap: Cancel";
  }
  if (state.screen === "list") {
    const shown = shownRows(state);
    const lines = shown.slice(0, 6).map((row, i) => (i === state.index ? "> " : "  ") + listLabel(row));
    const more = shown.length > 6 ? "\n+" + (shown.length - 6) + " more" : "";
    return "Schedi · " + state.rows.length + " waiting\n" + lines.join("\n") + more + "\n\nTap to open";
  }
  const row = openRow(state);
  if (!row) return "Schedi\n\nThat request is gone.\n\nTap to go back";
  if (state.screen === "confirm") {
    const deny = state.decision === "deny";
    return (deny ? "Deny " : "Accept ") + row.client + "?\n"
      + (deny ? "They get an email.\nThis time opens up." : "They get a confirmation.")
      + "\n\n" + row.service + "\n" + row.when
      + "\n\nDouble-tap: " + (deny ? "Deny" : "Accept")
      + "\nTap: Cancel";
  }
  const note = row.note ? "\n" + row.note : "";
  const deposit = row.deposit ? "\n" + row.deposit : "";
  return row.client + "\n" + row.service + "\n" + row.when + deposit + note
    + "\n\nTap: Accept\nDouble-tap: Deny";
}

function result(state: UiState, commit: Decision | null = null, retry = false, exit = false): ReduceResult {
  return { state, commit, retry, exit };
}

/** The list and the setup screens are the root page. Detail, confirm, and voice are not. */
export function isRootScreen(screen: Screen): boolean {
  return screen === "connect" || screen === "loading" || screen === "empty" || screen === "error" || screen === "list";
}

const CLICK = 0;
const SCROLL_TOP = 1;
const SCROLL_BOTTOM = 2;
const DOUBLE = 3;

export interface HubEvent {
  listEvent?: { currentSelectItemIndex?: number; eventType?: number };
  textEvent?: { eventType?: number };
  sysEvent?: { eventType?: number };
  menuItemClickEvent?: { itemID?: number };
}

/** Map one Even Hub callback onto UI events. A list click never denies. */
export function hubEvents(event: HubEvent, screen: Screen): UiEvent[] {
  if (event.menuItemClickEvent && event.menuItemClickEvent.itemID) {
    return [{ type: "menu", id: event.menuItemClickEvent.itemID }];
  }
  if (screen === "list" && event.listEvent) {
    const type = event.listEvent.eventType ?? CLICK;
    if (type === DOUBLE) return [{ type: "exit" }];
    const out: UiEvent[] = [];
    if (typeof event.listEvent.currentSelectItemIndex === "number") {
      out.push({ type: "focus", index: event.listEvent.currentSelectItemIndex });
    } else if (type === SCROLL_TOP) out.push({ type: "scroll", dir: -1 });
    else if (type === SCROLL_BOTTOM) out.push({ type: "scroll", dir: 1 });
    if (type === CLICK) out.push({ type: "tap" });
    return out;
  }
  const sysType = event.sysEvent ? (event.sysEvent.eventType ?? CLICK) : null;
  const textType = event.textEvent ? event.textEvent.eventType : null;
  if (sysType === DOUBLE || textType === DOUBLE) {
    return isRootScreen(screen) ? [{ type: "exit" }] : [{ type: "double" }];
  }
  if (sysType === CLICK || textType === CLICK) return [{ type: "tap" }];
  if (textType === SCROLL_TOP || sysType === SCROLL_TOP) return [{ type: "scroll", dir: -1 }];
  if (textType === SCROLL_BOTTOM || sysType === SCROLL_BOTTOM) return [{ type: "scroll", dir: 1 }];
  return [];
}

export function reduce(state: UiState, event: UiEvent): ReduceResult {
  if (event.type === "exit") return result(state, null, false, isRootScreen(state.screen));
  if (event.type === "arm-record") {
    return result({ ...state, screen: "record", openId: null, decision: null, voiceError: "", voiceTranscript: "", draft: null });
  }
  if (event.type === "show-draft") {
    return result({ ...state, screen: "draft", draft: event.draft, voiceError: "", voiceTranscript: "", decision: null });
  }
  if (event.type === "show-voice-error") {
    return result({
      ...state,
      screen: "voicefail",
      voiceError: event.message.slice(0, 120),
      voiceTranscript: (event.transcript || "").slice(0, 180),
      draft: null,
    });
  }
  if (event.type === "connect") return result({ ...initialState(), screen: "connect" });
  if (event.type === "loading") return result({ ...state, screen: "loading", error: "" });
  if (event.type === "error") return result({ ...state, screen: "error", error: event.message.slice(0, 80) });
  if (event.type === "drop") {
    const rows = state.rows.filter((row) => row.id !== event.id);
    return result({
      ...state,
      rows,
      index: 0,
      openId: null,
      decision: null,
      screen: "list",
      banner: event.banner,
    });
  }
  if (event.type === "rows") {
    const rows = event.rows.slice(0, 20);
    if (state.screen === "record" || state.screen === "draft" || state.screen === "book" || state.screen === "voicefail") {
      return result({ ...state, rows });
    }
    if (state.screen === "detail" || state.screen === "confirm") {
      const still = state.openId && rows.some((row) => row.id === state.openId);
      if (still) {
        const index = Math.max(0, rows.findIndex((row) => row.id === state.openId));
        return result({ ...state, rows, index });
      }
      return result({
        ...state,
        rows,
        index: 0,
        openId: null,
        decision: null,
        screen: "list",
        banner: "That request is no longer waiting.",
      });
    }
    return result({
      ...state,
      rows,
      index: Math.max(0, Math.min(state.index, rows.length)),
      openId: null,
      decision: null,
      screen: "list",
      error: "",
    });
  }

  if (event.type === "focus") return result(clamp(state, event.index));
  if (event.type === "scroll") {
    if (state.screen === "list") return result(clamp(state, state.index + event.dir));
    if (state.screen === "confirm") {
      return result({ ...state, screen: "detail", decision: null });
    }
    if (state.screen === "detail" || state.screen === "draft" || state.screen === "book" || state.screen === "record" || state.screen === "voicefail") {
      return result({ ...state, screen: "list", openId: null, decision: null, index: 0 });
    }
    return result(state);
  }

  if (event.type === "back" || (event.type === "menu" && event.id === 3)) {
    if (state.screen === "confirm") return result({ ...state, screen: "detail", decision: null });
    if (state.screen === "detail" || state.screen === "draft" || state.screen === "book" || state.screen === "record" || state.screen === "voicefail") {
      return result({ ...state, screen: "list", openId: null, decision: null, index: 0 });
    }
    return result(state);
  }

  if (event.type === "menu" && state.screen === "detail") {
    if (event.id === 1) return result({ ...state, screen: "confirm", decision: "approve" });
    if (event.id === 2) return result({ ...state, screen: "confirm", decision: "deny" });
    return result(state);
  }
  if (event.type === "menu") return result(state);

  if (event.type === "tap") {
    if (state.screen === "error") return result({ ...state, screen: "loading", error: "" }, null, true);
    if (state.screen === "voicefail" || state.screen === "draft") {
      return result({ ...state, screen: "record", voiceError: "", voiceTranscript: "", draft: state.screen === "draft" ? null : state.draft });
    }
    if (state.screen === "book") {
      return result({ ...state, screen: "list", index: 0, openId: null, decision: null, draft: null });
    }
    if (state.screen === "list") {
      const row = shownRows(state)[state.index];
      if (!row) return result(state);
      if (row.id === NEW_BOOKING_ID) return result({ ...state, screen: "record", openId: null, decision: null, voiceError: "" });
      return result({ ...state, screen: "detail", openId: row.id, decision: null, banner: "" });
    }
    if (state.screen === "detail") return result({ ...state, screen: "confirm", decision: "approve" });
    if (state.screen === "confirm") return result({ ...state, screen: "detail", decision: null });
    return result(state);
  }

  if (event.type === "double") {
    if (isRootScreen(state.screen)) return result(state, null, false, true);
    if (state.screen === "draft" && state.draft) return result({ ...state, screen: "book" });
    if (state.screen === "book" && state.draft) return result(state, "book");
    if (state.screen === "detail") return result({ ...state, screen: "confirm", decision: "deny" });
    if (state.screen === "confirm" && state.decision) return result(state, state.decision);
    return result(state);
  }

  return result(state);
}
