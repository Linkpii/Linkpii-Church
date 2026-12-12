"use client";

import { useSyncExternalStore } from "react";
import {
  getResolvedThemeSnapshot,
  readThemePref,
  setThemePref,
  subscribeResolvedTheme,
  subscribeThemePref,
  type ResolvedTheme,
  type ThemePref,
} from "@/lib/theme";

function usePref(): ThemePref {
  return useSyncExternalStore(subscribeThemePref, readThemePref, () => "system");
}

function useResolved(): ResolvedTheme {
  return useSyncExternalStore(subscribeResolvedTheme, getResolvedThemeSnapshot, () => "light");
}

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4" aria-hidden="true">
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
  );
}

function AutoIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4" aria-hidden="true">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  );
}

// "icon" — a single round button for headers: flips light <-> dark.
// "segmented" — Auto / Light / Dark, used in the footer where there is room
// and where "follow my device" can be chosen again after an override.
export default function ThemeToggle({ variant = "icon" }: { variant?: "icon" | "segmented" }) {
  const pref = usePref();
  const resolved = useResolved();

  if (variant === "icon") {
    const next: ThemePref = resolved === "dark" ? "light" : "dark";
    return (
      <button
        type="button"
        onClick={() => setThemePref(next)}
        title={resolved === "dark" ? "Switch to light mode" : "Switch to dark mode"}
        aria-label={resolved === "dark" ? "Switch to light mode" : "Switch to dark mode"}
        className="btn btn-secondary !p-2 !rounded-full"
      >
        {resolved === "dark" ? <SunIcon /> : <MoonIcon />}
      </button>
    );
  }

  const options: { value: ThemePref; label: string; icon: React.ReactNode }[] = [
    { value: "system", label: "Auto", icon: <AutoIcon /> },
    { value: "light", label: "Light", icon: <SunIcon /> },
    { value: "dark", label: "Dark", icon: <MoonIcon /> },
  ];

  return (
    <div role="radiogroup" aria-label="Colour theme" className="inline-flex rounded-full border border-border bg-surface p-0.5 text-xs">
      {options.map((o) => {
        const active = pref === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setThemePref(o.value)}
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium transition-colors ${
              active ? "bg-primary text-on-primary" : "text-muted hover:text-foreground"
            }`}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
