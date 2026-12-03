import { useSyncExternalStore } from "react";

// Display preferences for the signed-in app: colour mode and sidebar mode.
// Stored per browser (localStorage); applied to <html> by AppShell so the
// landing and login pages are never affected. Defaults: mode follows the
// device ("auto"), sidebar auto-retracts to an icon rail ("rail").

export type ModePref = "light" | "dark" | "auto";
export type SidebarPref = "pinned" | "rail";
export type DisplaySnapshot = { mode: ModePref; sidebar: SidebarPref };

export const DISPLAY_DEFAULTS: DisplaySnapshot = { mode: "auto", sidebar: "rail" };
const MODE_KEY = "ns-mode";
const SIDEBAR_KEY = "ns-sidebar";

function safeGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function safeSet(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* private mode: keep in memory only */ }
}

export function readDisplay(): DisplaySnapshot {
  const mode = safeGet(MODE_KEY);
  const sidebar = safeGet(SIDEBAR_KEY);
  return {
    mode: mode === "light" || mode === "dark" || mode === "auto" ? mode : DISPLAY_DEFAULTS.mode,
    sidebar: sidebar === "pinned" || sidebar === "rail" ? sidebar : DISPLAY_DEFAULTS.sidebar,
  };
}

let snapshot: DisplaySnapshot = readDisplay();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setMode(mode: ModePref) {
  snapshot = { ...snapshot, mode };
  safeSet(MODE_KEY, mode);
  emit();
}
export function setSidebar(sidebar: SidebarPref) {
  snapshot = { ...snapshot, sidebar };
  safeSet(SIDEBAR_KEY, sidebar);
  emit();
}
/** Test helper: re-read storage (tests clear localStorage between cases). */
export function resetDisplayFromStorage() {
  snapshot = readDisplay();
  emit();
}

export function resolveMode(mode: ModePref, prefersDark: boolean): "light" | "dark" {
  return mode === "auto" ? (prefersDark ? "dark" : "light") : mode;
}

// Browser chrome colour = the colour at the very top of the page. The app's phone app bar (.mtop) sits on
// --color-bg-surface; the landing/login are light-only. index.html carries one <meta> per OS scheme; the app's own
// mode can differ from the OS, so JS sets every theme-color meta to the active colour.
export const THEME_COLOR = { appLight: "#ffffff", appDark: "#231520", public: "#f9f6f8" } as const;
export function setThemeColor(color: string) {
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute("content", color));
}

export function applyDisplay(root: HTMLElement, display: DisplaySnapshot, prefersDark: boolean) {
  root.dataset.app = "shell";
  root.dataset.mode = resolveMode(display.mode, prefersDark);
  root.dataset.sidebar = display.sidebar;
  setThemeColor(root.dataset.mode === "dark" ? THEME_COLOR.appDark : THEME_COLOR.appLight);
}
export function clearDisplay(root: HTMLElement) {
  delete root.dataset.app;
  delete root.dataset.mode;
  delete root.dataset.sidebar;
  setThemeColor(THEME_COLOR.public);
}

export function useDisplay() {
  const current = useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    () => snapshot,
    () => snapshot,
  );
  return { ...current, setMode, setSidebar };
}
