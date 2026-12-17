"use client";

// Check-ins an usher records while the connection is down (or too weak to
// hear back from the server) are saved on THIS device and sent automatically
// once it's back online. What is saved: the scanned QR code text (or the
// member/child id the usher tapped, or a walk-in's name/phone), which service
// it was for, and when it happened. Nothing else about anyone is kept.
//
// Why it can't double-count: every saved check-in carries a random clientId.
// The server stores it, so sending the same one twice (say the first attempt
// got through but the reply was lost) records the person once. Members and
// children are also unique per service on the server regardless.

import { api, ApiError } from "./api";

const QUEUE_KEY = "linkpii_offline_checkins";
const FAILED_KEY = "linkpii_offline_failed";
const SERVICE_KEY = "linkpii_last_active_service";
const MAX_QUEUE = 1000;
const BATCH = 100;
// How long an ordinary check-in may wait for the server before the device
// stops waiting and saves it instead. Long enough for a slow mobile
// connection, short enough that an usher isn't left staring at a spinner
// while a line of people forms.
const SEND_TIMEOUT_MS = 10000;
const SYNC_TIMEOUT_MS = 30000;

type ProfileKey =
  | "gender"
  | "maritalStatus"
  | "jobStatus"
  | "department"
  | "address"
  | "emergencyContactName"
  | "emergencyContactPhone"
  | "numberOfChildren";

export type QueuedAction =
  | { kind: "scan"; token: string }
  | { kind: "manual"; memberId?: string; childId?: string }
  | ({
      kind: "visitor";
      name: string;
      phone: string;
      // Optional extras from the walk-in form (email, notes, gender, address…).
      email?: string;
      notes?: string;
    } & Partial<Record<ProfileKey, string>>);

export type QueuedItem = {
  clientId: string;
  userId: string; // only the usher who recorded it sends it, so it is credited correctly
  serviceId: string;
  scannedAt: string;
  action: QueuedAction;
  label: string; // what to call it in messages, e.g. "Ama (marked present)"
};

export type FailedItem = { clientId: string; userId: string; label: string; reason: string };

export type OfflineState = {
  queue: QueuedItem[];
  failed: FailedItem[];
  flushing: boolean;
  // Set when the server refused the whole batch for a reason the usher can act
  // on (e.g. free trial ended, signed out) — the items stay saved.
  blocked: string | null;
  sentNotice: { userId: string; count: number } | null;
};

const EMPTY: OfflineState = { queue: [], failed: [], flushing: false, blocked: null, sentNotice: null };

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

let state: OfflineState = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function ensureLoaded() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  state = { ...EMPTY, queue: readJson<QueuedItem[]>(QUEUE_KEY, []), failed: readJson<FailedItem[]>(FAILED_KEY, []) };
  // Another tab of the same app changed the queue: pick it up.
  window.addEventListener("storage", (e) => {
    if (e.key === QUEUE_KEY || e.key === FAILED_KEY) {
      setState({ queue: readJson<QueuedItem[]>(QUEUE_KEY, []), failed: readJson<FailedItem[]>(FAILED_KEY, []) }, false);
    }
  });
}

function setState(patch: Partial<OfflineState>, persist = true) {
  state = { ...state, ...patch };
  if (persist) {
    if (patch.queue) writeJson(QUEUE_KEY, state.queue);
    if (patch.failed) writeJson(FAILED_KEY, state.failed);
  }
  listeners.forEach((l) => l());
}

export function getOfflineState(): OfflineState {
  ensureLoaded();
  return state;
}

export function getServerOfflineState(): OfflineState {
  return EMPTY;
}

export function subscribeOffline(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// `fetch` itself throws (a TypeError, or an AbortError after our timeout) when
// there is no connection; a reply from the server — even an error reply —
// becomes an ApiError. Only the first kind means "try again later".
export function isNetworkError(err: unknown): boolean {
  return !(err instanceof ApiError);
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function sameAction(a: QueuedAction, b: QueuedAction): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "scan" && b.kind === "scan") return a.token === b.token;
  if (a.kind === "manual" && b.kind === "manual") {
    return (a.memberId ?? "") === (b.memberId ?? "") && (a.childId ?? "") === (b.childId ?? "");
  }
  return false; // two walk-ins with the same name can be two different people
}

export type SubmitInput<T> = {
  userId: string | undefined;
  serviceId: string;
  action: QueuedAction;
  label: string;
  // Does the ordinary online request. Receives the id for this check-in and an
  // abort signal that fires after SEND_TIMEOUT_MS.
  send: (ctx: { clientId: string; signal: AbortSignal }) => Promise<T>;
};

export type SubmitOutcome<T> =
  | { queued: false; result: T }
  | { queued: true; duplicate: boolean }
  | { queued: false; unsaved: true };

// Tries the check-in the normal way first. If the device is offline, or the
// server doesn't answer in time, the check-in is saved on the device instead.
// A reply from the server (success OR an error like "trial ended") is never
// queued — it's thrown to the caller exactly as before.
export async function submitCheckIn<T>(input: SubmitInput<T>): Promise<SubmitOutcome<T>> {
  const { userId, serviceId, action, label, send } = input;
  const clientId = newId();

  function save(): SubmitOutcome<T> {
    if (!userId) return { queued: false, unsaved: true };
    ensureLoaded();
    const existing = state.queue.find(
      (i) => i.userId === userId && i.serviceId === serviceId && sameAction(i.action, action)
    );
    if (existing) return { queued: true, duplicate: true };
    if (state.queue.length >= MAX_QUEUE) return { queued: false, unsaved: true };
    const item: QueuedItem = { clientId, userId, serviceId, scannedAt: new Date().toISOString(), action, label };
    const next = [...state.queue, item];
    if (!writeJson(QUEUE_KEY, next)) return { queued: false, unsaved: true }; // storage blocked: don't pretend it's saved
    setState({ queue: next }, false);
    return { queued: true, duplicate: false };
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) return save();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    const result = await send({ clientId, signal: controller.signal });
    return { queued: false, result };
  } catch (err) {
    if (isNetworkError(err)) return save();
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

type SyncResult = { clientId: string; status: "saved" | "already" | "failed"; reason?: string; name?: string };

export async function flushQueue(userId: string): Promise<void> {
  ensureLoaded();
  if (state.flushing) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  if (!state.queue.some((i) => i.userId === userId)) return;

  setState({ flushing: true }, false);
  let sent = 0;
  try {
    for (;;) {
      const batch = state.queue.filter((i) => i.userId === userId).slice(0, BATCH);
      if (batch.length === 0) break;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);
      let res: { results: SyncResult[] };
      try {
        res = await api.post<{ results: SyncResult[] }>(
          "/api/attendance/sync",
          { items: batch.map(({ clientId, serviceId, scannedAt, action }) => ({ clientId, serviceId, scannedAt, action })) },
          { signal: controller.signal }
        );
      } finally {
        clearTimeout(timer);
      }

      const byId = new Map(batch.map((i) => [i.clientId, i]));
      const finished = new Set<string>();
      const newlyFailed: FailedItem[] = [];
      for (const r of res.results || []) {
        const item = byId.get(r.clientId);
        if (!item) continue;
        if (r.status === "saved" || r.status === "already") {
          finished.add(item.clientId);
          if (r.status === "saved") sent++;
        } else if (r.reason === "server_error") {
          // The server hit a problem of its own: keep it and try again later.
        } else {
          finished.add(item.clientId);
          newlyFailed.push({ clientId: item.clientId, userId, label: item.label, reason: r.reason || "invalid_request" });
        }
      }
      if (finished.size === 0) break; // nothing moved forward (e.g. server errors): try again later
      setState({
        queue: state.queue.filter((i) => !finished.has(i.clientId)),
        failed: [...state.failed, ...newlyFailed],
      });
    }
    setState({ blocked: null }, false);
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 402) setState({ blocked: err.message }, false);
      else if (err.status === 401) setState({ blocked: "Sign in again to send the check-ins saved on this device." }, false);
    }
    // A network error just means: try again on the next attempt.
  } finally {
    setState({ flushing: false }, false);
  }

  if (sent > 0) {
    setState({ sentNotice: { userId, count: sent } }, false);
    setTimeout(() => setState({ sentNotice: null }, false), 6000);
  }
}

export function dismissFailed(userId: string) {
  ensureLoaded();
  setState({ failed: state.failed.filter((f) => f.userId !== userId) });
}

export function discardQueue(userId: string) {
  ensureLoaded();
  setState({ queue: state.queue.filter((i) => i.userId !== userId), blocked: null });
}

export function failureText(reason: string): string {
  switch (reason) {
    case "invalid_token":
      return "that person or code wasn't found";
    case "inactive_member":
      return "their membership is inactive";
    case "service_not_found":
      return "that service no longer exists";
    case "too_old":
      return "it was saved too long ago";
    default:
      return "it couldn't be recorded";
  }
}

// --- remembering the open service so the kiosk can start with no signal -----
// Only the service's id, name and date are kept — nothing about any person.

export type CachedService = { id: string; name: string; date: string };

export function saveActiveService(userId: string | undefined, service: CachedService | null) {
  if (!userId) return;
  if (service) writeJson(SERVICE_KEY, { userId, service, savedAt: Date.now() });
  else {
    try {
      localStorage.removeItem(SERVICE_KEY);
    } catch {
      /* storage unavailable */
    }
  }
}

export function loadActiveService(userId: string | undefined): CachedService | null {
  if (!userId) return null;
  const saved = readJson<{ userId: string; service: CachedService; savedAt: number } | null>(SERVICE_KEY, null);
  if (!saved || saved.userId !== userId) return null;
  if (Date.now() - saved.savedAt > 24 * 60 * 60 * 1000) return null;
  return saved.service;
}
