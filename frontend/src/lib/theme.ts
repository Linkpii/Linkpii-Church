// Light / dark / follow-the-device theme.
//
// The choice lives in localStorage under THEME_KEY ("light" | "dark"; absent
// means "follow the device"). The inline script in app/layout.tsx applies it
// to <html data-theme="..."> before first paint, so there is no flash of the
// wrong theme; the helpers here are what the toggle button uses afterwards.

export type ThemePref = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_KEY = "linkpii-theme";
const CHANGE_EVENT = "linkpii-theme-change";

// Kept as a plain string (not a function call) because it is injected into
// the page as an inline <script> — it must not depend on any module code.
export const THEME_INIT_SCRIPT = `(function(){var k="${THEME_KEY}",d=document.documentElement,m=window.matchMedia("(prefers-color-scheme: dark)");function p(){try{var v=localStorage.getItem(k);return v==="light"||v==="dark"?v:"system"}catch(e){return"system"}}function a(){var v=p();d.setAttribute("data-theme",v==="dark"||(v==="system"&&m.matches)?"dark":"light")}a();if(m.addEventListener)m.addEventListener("change",a)})();`;

export function readThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function resolveTheme(pref: ThemePref): ResolvedTheme {
  if (pref === "light" || pref === "dark") return pref;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function setThemePref(pref: ThemePref) {
  try {
    if (pref === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* Storage blocked (private mode) — the choice still applies for this visit. */
  }
  const root = document.documentElement;
  root.classList.add("theme-fade");
  root.setAttribute("data-theme", resolveTheme(pref));
  window.dispatchEvent(new Event(CHANGE_EVENT));
  window.setTimeout(() => root.classList.remove("theme-fade"), 300);
}

// useSyncExternalStore plumbing -------------------------------------------

export function subscribeThemePref(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

// The resolved theme can change without the user touching the switch (the
// device flips to dark at sunset while the preference is "system"), so watch
// the attribute itself — it is the single source of truth.
export function subscribeResolvedTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

export function getResolvedThemeSnapshot(): ResolvedTheme {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}
