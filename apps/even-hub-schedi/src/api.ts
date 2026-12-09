import type { RequestRow } from "./flow";

export const DEFAULT_API = "https://schedi.app";

export interface Feed {
  ok: boolean;
  business: string;
  timezone: string;
  pending: RequestRow[];
  notices: { id: string; kind: string; title: string; client: string; service: string; when: string; note: string }[];
}

export interface DecideResult {
  ok: boolean;
  status?: string;
  already?: boolean;
  email?: { sent?: boolean; skipped?: boolean; reason?: string };
  error?: string;
  message?: string;
}

export function apiBase(): string {
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get("api");
  if (fromQuery) window.localStorage.setItem("schediGlassesApi", fromQuery.replace(/\/$/, ""));
  return (window.localStorage.getItem("schediGlassesApi") || DEFAULT_API).replace(/\/$/, "");
}

export function savedToken(): string {
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get("token");
  if (fromQuery && /^sch_[a-f0-9]{64}$/.test(fromQuery)) {
    window.localStorage.setItem("schediGlassesToken", fromQuery);
  }
  return window.localStorage.getItem("schediGlassesToken") || "";
}

export function saveToken(token: string): void {
  const clean = token.trim();
  if (clean) window.localStorage.setItem("schediGlassesToken", clean);
  else window.localStorage.removeItem("schediGlassesToken");
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try { return await res.json() as Record<string, unknown>; } catch { return {}; }
}

export async function loadFeed(base: string, token: string): Promise<Feed> {
  const res = await fetch(base + "/api/glasses/feed", {
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
  });
  const data = await readJson(res);
  if (res.status === 401) throw new Error("That token was revoked or is not valid.");
  if (!res.ok || data.ok !== true) throw new Error("Schedi did not return requests.");
  const pending = Array.isArray(data.pending) ? data.pending : [];
  const notices = Array.isArray(data.notices) ? data.notices : [];
  return {
    ok: true,
    business: String(data.business || "Schedi"),
    timezone: String(data.timezone || ""),
    pending: pending.map((row) => {
      const item = row as Record<string, unknown>;
      return {
        id: String(item.id || ""),
        client: String(item.client || "Client"),
        service: String(item.service || "Appointment"),
        when: String(item.when || ""),
        note: String(item.note || ""),
        deposit: String(item.deposit || ""),
      };
    }).filter((row) => row.id),
    notices: notices as Feed["notices"],
  };
}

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

export async function uploadVoice(base: string, token: string, wav: Uint8Array): Promise<{ ok: boolean; transcript?: string; draft?: VoiceDraft; reason?: string }> {
  const res = await fetch(base + "/api/glasses/voice-booking", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "audio/wav", Accept: "application/json" },
    body: new Blob([wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer], { type: "audio/wav" }),
  });
  const data = await readJson(res);
  if (res.status === 401) throw new Error("That token was revoked or is not valid.");
  if (data.ok === true && data.draft) {
    const draft = data.draft as Record<string, unknown>;
    return {
      ok: true,
      transcript: String(data.transcript || ""),
      draft: {
        transcript: String(data.transcript || ""),
        client: String(draft.client || ""),
        service: String(draft.service || ""),
        serviceId: String(draft.serviceId || ""),
        date: String(draft.date || ""),
        time: String(draft.time || ""),
        day: String(draft.day || ""),
        when: String(draft.when || ""),
      },
    };
  }
  return { ok: false, transcript: String(data.transcript || ""), reason: String(data.reason || "Couldn't understand that.") };
}

export async function confirmVoice(base: string, token: string, draft: VoiceDraft): Promise<DecideResult> {
  const res = await fetch(base + "/api/glasses/voice-booking/confirm", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      client: draft.client,
      service: draft.service,
      serviceId: draft.serviceId,
      date: draft.date,
      time: draft.time,
    }),
  });
  const data = await readJson(res) as unknown as DecideResult;
  if (res.status === 401) throw new Error("That token was revoked or is not valid.");
  if (res.status === 409) throw new Error("That time is no longer open.");
  if (!res.ok || data.ok !== true) throw new Error("Could not save the booking.");
  return data;
}

export async function decide(base: string, token: string, id: string, decision: "approve" | "deny"): Promise<DecideResult> {
  const res = await fetch(base + "/api/glasses/decide", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ id, decision }),
  });
  const data = await readJson(res) as unknown as DecideResult;
  if (res.status === 401) throw new Error("That token was revoked or is not valid.");
  if (res.status === 409 && data.error === "free_plan") throw new Error("Free bookings are already confirmed.");
  if (res.status === 409) throw new Error("That request is no longer waiting.");
  if (!res.ok || data.ok !== true) throw new Error("Could not save. Try again.");
  return data;
}
