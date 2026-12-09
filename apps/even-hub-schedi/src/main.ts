import "./style.css";
import { apiBase, decide, loadFeed, savedToken, saveToken, type Feed } from "./api";
import { connectBridge, mirrorToken, pushGlasses, readMirroredToken } from "./glasses";
import { hubEvents, initialState, lensText, reduce, type UiState } from "./flow";

const app = document.querySelector<HTMLElement>("#app");
if (!app) throw new Error("missing app");

let state: UiState = initialState();
let feed: Feed | null = null;
let busy = false;
let glasses: Awaited<ReturnType<typeof connectBridge>> = null;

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
  <p class="hint">Scroll moves the list. Tap opens a request. Tap again asks to accept. Double-tap asks to deny. On that screen, double-tap confirms and a single tap cancels.</p>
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

async function apply(events: ReturnType<typeof hubEvents>) {
  for (const event of events) {
    const next = reduce(state, event);
    state = next.state;
    if (next.retry) {
      paint();
      await refresh();
      return;
    }
    if (next.commit) {
      await commit(next.commit);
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
document.querySelector("#double")!.addEventListener("click", () => { void apply([{ type: "double" }]); });

tokenEl.value = savedToken();
paint();

void (async () => {
  const bridgePromise = connectBridge((event) => {
    void apply(hubEvents(event as Parameters<typeof hubEvents>[0], state.screen));
  }).catch(() => null);
  await refresh();
  try { glasses = await bridgePromise; } catch { glasses = null; }
  if (!glasses) return;
  if (!savedToken()) {
    const mirrored = await readMirroredToken(glasses.bridge);
    if (mirrored) {
      saveToken(mirrored);
      tokenEl.value = mirrored;
      await refresh();
      return;
    }
  } else {
    try { await mirrorToken(glasses.bridge, savedToken()); } catch { /* widget reads it on the next open */ }
  }
  await push();
})();
