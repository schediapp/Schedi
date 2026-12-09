export type Decision = "approve" | "deny";

export interface RequestRow {
  id: string;
  client: string;
  service: string;
  when: string;
  note: string;
  deposit: string;
}

export type Screen = "connect" | "loading" | "error" | "empty" | "list" | "detail" | "confirm";

export interface UiState {
  screen: Screen;
  rows: RequestRow[];
  index: number;
  openId: string | null;
  decision: Decision | null;
  banner: string;
  error: string;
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
  };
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
  return state.rows.slice(0, 20).map(listLabel);
}

function openRow(state: UiState): RequestRow | null {
  if (!state.openId) return state.rows[state.index] || null;
  return state.rows.find((row) => row.id === state.openId) || null;
}

function clamp(state: UiState, index: number): UiState {
  if (!state.rows.length) return { ...state, index: 0 };
  const next = Math.max(0, Math.min(state.rows.length - 1, index));
  return { ...state, index: next };
}

export function lensText(state: UiState): string {
  if (state.screen === "connect") {
    return "Schedi\n\nNo token yet.\nSet it up on your phone.\n\nDouble-tap to exit.";
  }
  if (state.screen === "loading") return "Schedi\n\nLoading requests…\n\nDouble-tap to exit.";
  if (state.screen === "error") return "Schedi\n\n" + (state.error || "Could not load.") + "\n\nTap to try again\nDouble-tap to exit.";
  if (state.screen === "empty") return "Schedi\n\nNo requests waiting." + (state.banner ? "\n\n" + state.banner : "") + "\n\nDouble-tap to exit.";
  if (state.screen === "list") {
    const lines = state.rows.slice(0, 6).map((row, i) => (i === state.index ? "> " : "  ") + listLabel(row));
    const more = state.rows.length > 6 ? "\n+" + (state.rows.length - 6) + " more" : "";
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

/** The list and the setup screens are the root page. Detail and confirm are not. */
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
      screen: rows.length ? "list" : "empty",
      banner: event.banner,
    });
  }
  if (event.type === "rows") {
    const rows = event.rows.slice(0, 20);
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
        screen: rows.length ? "list" : "empty",
        banner: "That request is no longer waiting.",
      });
    }
    return result({
      ...state,
      rows,
      index: Math.max(0, Math.min(state.index, Math.max(0, rows.length - 1))),
      openId: null,
      decision: null,
      screen: rows.length ? "list" : "empty",
      error: "",
    });
  }

  if (event.type === "focus") return result(clamp(state, event.index));
  if (event.type === "scroll") {
    if (state.screen === "list") return result(clamp(state, state.index + event.dir));
    if (state.screen === "confirm") {
      return result({ ...state, screen: "detail", decision: null });
    }
    if (state.screen === "detail") {
      return result({ ...state, screen: state.rows.length ? "list" : "empty", openId: null, decision: null });
    }
    return result(state);
  }

  if (event.type === "back" || (event.type === "menu" && event.id === 3)) {
    if (state.screen === "confirm") return result({ ...state, screen: "detail", decision: null });
    if (state.screen === "detail") return result({ ...state, screen: state.rows.length ? "list" : "empty", openId: null, decision: null });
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
    if (state.screen === "list") {
      const row = state.rows[state.index];
      if (!row) return result(state);
      return result({ ...state, screen: "detail", openId: row.id, decision: null, banner: "" });
    }
    if (state.screen === "detail") return result({ ...state, screen: "confirm", decision: "approve" });
    if (state.screen === "confirm") return result({ ...state, screen: "detail", decision: null });
    return result(state);
  }

  if (event.type === "double") {
    if (state.screen === "list") {
      const row = state.rows[state.index];
      if (!row) return result(state);
      return result({ ...state, screen: "detail", openId: row.id, decision: null, banner: "" });
    }
    if (state.screen === "detail") return result({ ...state, screen: "confirm", decision: "deny" });
    if (state.screen === "confirm" && state.decision) return result(state, state.decision);
    return result(state);
  }

  return result(state);
}
