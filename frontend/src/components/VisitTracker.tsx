"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { API_URL } from "@/lib/api";

const VISITOR_KEY = "linkpii_visitor_id";

// A random id this browser makes up for itself and keeps — it recognises "the
// same browser coming back" and nothing else (no name, account, or IP is
// attached to it). Returns null when the browser won't let us store one
// (private mode, blocked storage): such a visit simply isn't counted, rather
// than being counted as a brand-new visitor on every single page.
function getVisitorId(): string | null {
  try {
    let id = localStorage.getItem(VISITOR_KEY);
    if (!id) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(VISITOR_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

// Reports each page load to the backend's anonymous visitor counter (shown to
// the platform admin on /platform). Renders nothing, and never lets a
// counting failure reach the page.
export default function VisitTracker() {
  const pathname = usePathname();

  useEffect(() => {
    // The platform admin's own dashboard isn't "a visit to the site".
    if (pathname.startsWith("/platform")) return;
    const visitorId = getVisitorId();
    if (!visitorId) return;
    fetch(`${API_URL}/api/visit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorId, path: pathname }),
      keepalive: true,
    }).catch(() => {});
  }, [pathname]);

  return null;
}
