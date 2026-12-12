"use client";

import { useEffect, useState } from "react";

// Two small jobs, both about running without a steady connection:
// 1. registers the service worker (public/sw.js) so the installed app can open
//    with no signal;
// 2. shows a thin notice while the device is offline so nobody wonders why a
//    save fails.
export default function PwaSupport() {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        /* Not supported or blocked — the site just works online-only. */
      });
    }
  }, []);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  if (online) return null;

  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-0 z-50 pb-[max(0.375rem,env(safe-area-inset-bottom))] bg-foreground text-background text-center text-xs font-medium px-3 py-1.5"
    >
      You&apos;re offline — changes can&apos;t be saved until your connection is back.
    </div>
  );
}
