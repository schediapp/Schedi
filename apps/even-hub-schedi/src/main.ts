import "./style.css";
import { AudioInputSource } from "@evenrealities/even_hub_sdk";
import { apiBase, confirmVoice, decide, loadFeed, savedToken, saveToken, uploadVoice, type Feed } from "./api";
import { connectBridge, mirrorToken, pushGlasses, readMirroredToken } from "./glasses";
import { clipReject, hubEvents, initialState, isRootScreen, lensText, reduce, type RequestRow, type UiState, type VoiceDraft } from "./flow";
import { wavFromPcm16 } from "./wav";

const app = document.querySelector<HTMLElement>("#app");
if (!app) throw new Error("missing app");

let state: UiState = initialState();
let feed: Feed | null = null;
let busy = false;
let glasses: Awaited<ReturnType<typeof connectBridge>> = null;
let recording = false;
let pcmChunks: Uint8Array[] = [];
let pcmBytes = 0;
let recordTimer = 0;
const SAMPLE_RATE = 16000;
const MAX_PCM_BYTES = SAMPLE_RATE * 2 * 10;

app.innerHTML = `
  <h1>Schedi on your glasses</h1>
  <p class="lead">Paste the glasses token from Schedi → Emails → Even glasses. Pending requests show on the lenses. A single tap never denies a client.</p>
  <p class="hint">Starter and Pro requests wait until you accept or deny them here. On Free, bookings confirm automatically, so nothing waits on the glasses.</p>
  <p class="hint">No Schedi account? Sign up free at <a href="https://schedi.app/signup" target="_blank" rel="noopener">https://schedi.app/signup</a></p>
  <label for="token">Glasses token</label>
  <textarea id="token" rows="3" autocomplete="off" spellcheck="false" placeholder="sch_…"></textarea>
  <div class="row">
    <button type="button" id="save">Save token</button>
    <button type="button" id="forget" class="ghost">Disconnect</button>
  </div>
  <p id="status" class="status"></p>
  <p id="glassesNote" class="hint"></p>
  <div id="lens" class="lens" role="img" aria-label="Glasses preview"></div>
  <div class="controls">
    <button type="button" id="up">Scroll up</button>
    <button type="button" id="down">Scroll down</button>
    <button type="button" id="tap">Tap</button>
    <button type="button" id="double">Double-tap</button>
  </div>
  <p class="hint">Tap opens a request or New booking. On the list, double-tap asks the glasses to exit. Voice: tap stops recording, double-tap reviews the draft, and a second double-tap books it. A single tap never books or denies anyone.</p>
  <ul id="notices" class="notices"></ul>
`;

const tokenEl = document.querySelector<HTMLTextAreaElement>("#token")!;
const statusEl = document.querySelector<HTMLElement>("#status")!;
const glassesNote = document.querySelector<HTMLElement>("#glassesNote")!;
const lensEl = document.querySelector<HTMLElement>("#lens")!;
const noticesEl = document.querySelector<HTMLElement>("#notices")!;

function paint() {
  lensEl.textContent = lensText(state);
  const lines = feed ? feed.notices.map((note) => note.title + " · " + note.client + " · " + note.when) : [];
  noticesEl.innerHTML = lines.map((line) => "<li>" + line.replace(/[&<>]/g, (ch) => (
    ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : "&gt;"
  )) + "</li>").join("");
  void push();
}

async function push() {
  if (!glasses) return;
  try {
    await pushGlasses(glasses.sdk, glasses.bridge, state);
    glassesNote.textContent = "";
  } catch {
    glasses = null;
    glassesNote.textContent = "The glasses display is not connected. The preview on this phone still works.";
  }
}

function pcmOf(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) return raw;
  if (Array.isArray(raw)) return Uint8Array.from(raw as number[]);
  if (typeof raw === "string") {
    try { return Uint8Array.from(atob(raw), (ch) => ch.charCodeAt(0)); } catch { return new Uint8Array(); }
  }
  return new Uint8Array();
}

async function micOff() {
  recording = false;
  if (recordTimer) window.clearTimeout(recordTimer);
  recordTimer = 0;
  if (!glasses) return;
  try { await glasses.bridge.audioControl(false); } catch { /* already closed */ }
}

async function startMic() {
  await push();
  if (demoMode()) return;
  if (!glasses) {
    state = reduce(state, { type: "show-voice-error", message: "Recording needs the glasses." }).state;
    paint();
    return;
  }
  pcmChunks = [];
  pcmBytes = 0;
  recording = true;
  let opened = false;
  try { opened = await glasses.bridge.audioControl(true, AudioInputSource.Glasses); } catch { opened = false; }
  if (!opened) {
    try { await glasses.bridge.audioControl(false); } catch { /* glasses mic never opened */ }
    try { opened = await glasses.bridge.audioControl(true, AudioInputSource.Phone); } catch { opened = false; }
  }
  if (!opened) {
    await micOff();
    state = reduce(state, { type: "show-voice-error", message: "The microphone didn't start." }).state;
    paint();
    return;
  }
  recordTimer = window.setTimeout(() => { void finishRecording(); }, 10000);
}

async function finishRecording() {
  if (!recording && pcmBytes === 0) return;
  const bytes = pcmBytes;
  const chunks = pcmChunks;
  await micOff();
  pcmChunks = [];
  pcmBytes = 0;
  const token = savedToken();
  const rejected = clipReject(bytes, !!token);
  if (rejected) {
    state = reduce(state, { type: "show-voice-error", message: rejected }).state;
    paint();
    return;
  }
  const pcm = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    pcm.set(chunk.subarray(0, Math.min(chunk.length, bytes - offset)), offset);
    offset += chunk.length;
    if (offset >= bytes) break;
  }
  statusEl.textContent = "Transcribing…";
  try {
    const result = await uploadVoice(apiBase(), token, wavFromPcm16(pcm.subarray(0, bytes)));
    if (!result.ok || !result.draft) {
      state = reduce(state, {
        type: "show-voice-error",
        message: result.reason || "Couldn't understand that.",
        transcript: result.transcript || "",
      }).state;
    } else {
      state = reduce(state, { type: "show-draft", draft: result.draft as VoiceDraft }).state;
      statusEl.textContent = "Review the booking on the glasses.";
    }
  } catch (err) {
    state = reduce(state, { type: "show-voice-error", message: err instanceof Error ? err.message : "Couldn't understand that." }).state;
  }
  paint();
}

function takeAudio(raw: unknown) {
  if (!recording) return;
  const frame = pcmOf(raw);
  if (!frame.length || pcmBytes >= MAX_PCM_BYTES) return;
  const room = MAX_PCM_BYTES - pcmBytes;
  const slice = frame.length > room ? frame.subarray(0, room) : frame;
  pcmChunks.push(slice);
  pcmBytes += slice.length;
  if (pcmBytes >= MAX_PCM_BYTES) void finishRecording();
}

async function refresh() {
  const token = savedToken();
  if (!token) {
    feed = null;
    state = reduce(state, { type: "connect" }).state;
    statusEl.textContent = "Paste a token from the Schedi Emails page.";
    paint();
    return;
  }
  state = reduce(state, { type: "loading" }).state;
  paint();
  try {
    feed = await loadFeed(apiBase(), token);
    const next = reduce(state, { type: "rows", rows: feed.pending });
    state = next.state;
    statusEl.textContent = feed.business + (feed.timezone ? " · " + feed.timezone : "");
  } catch (err) {
    feed = null;
    state = reduce(state, { type: "error", message: err instanceof Error ? err.message : "Could not load." }).state;
    statusEl.textContent = state.error;
  }
  paint();
}

function demoMode(): boolean {
  const flag = new URLSearchParams(window.location.search).get("demo");
  return flag === "1" || flag === "record" || flag === "draft" || flag === "confirm" || flag === "fail";
}

function sampleDraft(): VoiceDraft {
  return {
    transcript: "Book Luis for a portrait Wednesday at 3",
    client: "Luis Ortega",
    service: "Portrait session",
    serviceId: "1",
    date: "2026-12-09",
    time: "3:00 PM",
    day: "Wed",
    when: "Wed, Dec 9 · 3:00 PM",
  };
}

async function exitGlasses() {
  await micOff();
  statusEl.textContent = glasses
    ? "Confirm exit on the glasses."
    : "Double-tap exits on the glasses. This preview stays open.";
  if (!glasses) return;
  try {
    await glasses.bridge.shutDownPageContainer(1);
  } catch {
    statusEl.textContent = "The glasses did not open the exit dialog.";
  }
}

async function bookDraft() {
  const draft = state.draft;
  const token = savedToken();
  if (!draft || busy) return;
  if (demoMode()) {
    statusEl.textContent = "Sample only. Nothing was booked.";
    return;
  }
  if (!token) {
    statusEl.textContent = "Paste a token first.";
    return;
  }
  busy = true;
  statusEl.textContent = "Booking…";
  try {
    await confirmVoice(apiBase(), token, draft);
    statusEl.textContent = "Booked " + draft.client + ".";
    state = reduce(state, { type: "rows", rows: feed ? feed.pending : state.rows }).state;
    await refresh();
  } catch (err) {
    state = reduce(state, { type: "show-voice-error", message: err instanceof Error ? err.message : "Could not save the booking." }).state;
    statusEl.textContent = state.voiceError;
    paint();
  } finally {
    busy = false;
  }
}

async function apply(events: ReturnType<typeof hubEvents>) {
  for (const event of events) {
    if (state.screen === "record" && (event.type === "tap" || event.type === "double")) {
      if (demoMode()) {
        state = reduce(state, { type: "show-draft", draft: sampleDraft() }).state;
        paint();
        return;
      }
      await finishRecording();
      return;
    }
    const prev = state.screen;
    const next = reduce(state, event);
    state = next.state;
    if (prev === "record" && state.screen !== "record") await micOff();
    if (next.exit) {
      await exitGlasses();
      return;
    }
    if (next.retry) {
      paint();
      await refresh();
      return;
    }
    if (next.commit === "book") {
      paint();
      await bookDraft();
      return;
    }
    if (next.commit === "approve" || next.commit === "deny") {
      await commit(next.commit);
      return;
    }
    if (prev !== "record" && state.screen === "record") {
      paint();
      await startMic();
      return;
    }
  }
  paint();
}

async function commit(decision: "approve" | "deny") {
  const row = state.rows.find((item) => item.id === state.openId) || state.rows[state.index];
  const token = savedToken();
  if (!row || !token || busy) return;
  busy = true;
  statusEl.textContent = decision === "deny" ? "Denying…" : "Accepting…";
  try {
    const result = await decide(apiBase(), token, row.id, decision);
    const banner = decision === "deny"
      ? "Denied. The time is open."
      : (result.email && result.email.reason === "deposit_unpaid"
        ? "Accepted. Email waits for the deposit."
        : "Accepted.");
    state = reduce(state, { type: "drop", id: row.id, banner }).state;
    statusEl.textContent = banner;
    if (feed) feed.pending = state.rows;
  } catch (err) {
    state = reduce(state, { type: "error", message: err instanceof Error ? err.message : "Could not save." }).state;
    statusEl.textContent = state.error;
  } finally {
    busy = false;
    paint();
  }
}

document.querySelector("#save")!.addEventListener("click", async () => {
  const value = tokenEl.value.trim();
  if (!/^sch_[a-f0-9]{64}$/.test(value)) {
    statusEl.textContent = "That does not look like a Schedi glasses token.";
    return;
  }
  saveToken(value);
  if (glasses) {
    try { await mirrorToken(glasses.bridge, value); } catch { /* phone storage still has it */ }
  }
  await refresh();
});

document.querySelector("#forget")!.addEventListener("click", async () => {
  saveToken("");
  tokenEl.value = "";
  if (glasses) {
    try { await mirrorToken(glasses.bridge, ""); } catch { /* ignore */ }
  }
  await refresh();
});

document.querySelector("#up")!.addEventListener("click", () => { void apply([{ type: "scroll", dir: -1 }]); });
document.querySelector("#down")!.addEventListener("click", () => { void apply([{ type: "scroll", dir: 1 }]); });
document.querySelector("#tap")!.addEventListener("click", () => { void apply([{ type: "tap" }]); });
document.querySelector("#double")!.addEventListener("click", () => {
  if (isRootScreen(state.screen)) {
    void exitGlasses();
    return;
  }
  void apply([{ type: "double" }]);
});

function sampleRows(): RequestRow[] {
  return [
    { id: "BK-1", client: "Luis Ortega", service: "Portrait session", when: "Wed, Dec 9 · 3:00 PM", note: "Outdoor light", deposit: "" },
    { id: "BK-2", client: "Ana Ruiz", service: "Headshot", when: "Thu, Dec 10 · 1:00 PM", note: "", deposit: "Deposit not paid" },
  ];
}

const demoFlag = new URLSearchParams(window.location.search).get("demo") || "";
const demo = demoFlag === "1" || demoFlag === "record" || demoFlag === "draft" || demoFlag === "confirm" || demoFlag === "fail";
tokenEl.value = savedToken();
if (demo) {
  feed = {
    ok: true,
    business: "Sample Studio",
    timezone: "America/New_York",
    pending: sampleRows(),
    notices: [],
  };
  state = reduce(initialState(), { type: "rows", rows: feed.pending }).state;
  if (demoFlag === "record") state = reduce(state, { type: "arm-record" }).state;
  if (demoFlag === "draft" || demoFlag === "confirm") state = reduce(state, { type: "show-draft", draft: sampleDraft() }).state;
  if (demoFlag === "confirm") state = reduce(state, { type: "double" }).state;
  if (demoFlag === "fail") {
    state = reduce(state, {
      type: "show-voice-error",
      message: "Couldn't parse the booking.",
      transcript: "Book Luis for a portrait tomorrow at 3",
    }).state;
  }
  statusEl.textContent = "Sample data. Nothing is sent.";
}
paint();

void (async () => {
  const bridgePromise = connectBridge((event) => {
    const hub = event as { audioEvent?: { audioPcm?: unknown } };
    if (hub.audioEvent) {
      takeAudio(hub.audioEvent.audioPcm);
      return;
    }
    void apply(hubEvents(event as Parameters<typeof hubEvents>[0], state.screen));
  }).catch(() => null);
  if (!demo) await refresh();
  try { glasses = await bridgePromise; } catch { glasses = null; }
  if (!glasses) return;
  if (!demo && !savedToken()) {
    const mirrored = await readMirroredToken(glasses.bridge);
    if (mirrored) {
      saveToken(mirrored);
      tokenEl.value = mirrored;
      await refresh();
      return;
    }
  } else if (!demo) {
    try { await mirrorToken(glasses.bridge, savedToken()); } catch { /* widget reads it on the next open */ }
  }
  await push();
})();
