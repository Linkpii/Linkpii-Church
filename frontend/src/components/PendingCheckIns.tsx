"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useAuth } from "@/lib/auth-context";
import {
  discardQueue,
  dismissFailed,
  failureText,
  flushQueue,
  getOfflineState,
  getServerOfflineState,
  subscribeOffline,
} from "@/lib/offlineQueue";

// Sits on every page. When this usher has check-ins saved on the device (see
// lib/offlineQueue.ts) it says so, and it sends them on its own as soon as
// the connection is back — when the device comes online, when the app is
// reopened, and every few seconds while some are still waiting.
export default function PendingCheckIns() {
  const { user } = useAuth();
  const state = useSyncExternalStore(subscribeOffline, getOfflineState, getServerOfflineState);
  const userId = user?.id;

  const mine = userId ? state.queue.filter((i) => i.userId === userId) : [];
  const failed = userId ? state.failed.filter((f) => f.userId === userId) : [];
  const waiting = mine.length;

  useEffect(() => {
    if (!userId) return;
    const send = () => {
      flushQueue(userId);
    };
    send();
    window.addEventListener("online", send);
    const onVisible = () => {
      if (document.visibilityState === "visible") send();
    };
    document.addEventListener("visibilitychange", onVisible);
    const interval = setInterval(send, 15000);
    return () => {
      window.removeEventListener("online", send);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(interval);
    };
  }, [userId]);

  const sent = state.sentNotice && state.sentNotice.userId === userId ? state.sentNotice.count : 0;
  if (!userId || (waiting === 0 && failed.length === 0 && sent === 0)) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed left-3 bottom-12 z-40 w-[min(22rem,calc(100vw-6.5rem))] rounded-xl border border-border bg-surface shadow-lg p-3 text-sm flex flex-col gap-2"
    >
      {waiting > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-foreground font-medium">
            {waiting} check-in{waiting === 1 ? "" : "s"} saved on this device
          </p>
          <p className="text-xs text-muted">
            {state.blocked ?? (state.flushing ? "Sending…" : "They'll be sent automatically when you're back online.")}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-primary !py-1 !px-3 text-xs"
              disabled={state.flushing}
              onClick={() => flushQueue(userId)}
            >
              Send now
            </button>
            {state.blocked && (
              <button
                type="button"
                className="btn btn-secondary !py-1 !px-3 text-xs"
                onClick={() => {
                  if (window.confirm("Throw away the check-ins saved on this device? This can't be undone.")) {
                    discardQueue(userId);
                  }
                }}
              >
                Discard
              </button>
            )}
          </div>
        </div>
      )}

      {sent > 0 && waiting === 0 && (
        <p className="text-success font-medium">
          ✓ {sent} saved check-in{sent === 1 ? "" : "s"} sent
        </p>
      )}

      {failed.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-danger font-medium">
            {failed.length} check-in{failed.length === 1 ? "" : "s"} couldn&apos;t be recorded
          </p>
          <ul className="text-xs text-muted list-disc pl-4">
            {failed.slice(0, 5).map((f) => (
              <li key={f.clientId}>
                {f.label} — {failureText(f.reason)}
              </li>
            ))}
            {failed.length > 5 && <li>and {failed.length - 5} more</li>}
          </ul>
          <button type="button" className="btn btn-secondary !py-1 !px-3 text-xs self-start" onClick={() => dismissFailed(userId)}>
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
