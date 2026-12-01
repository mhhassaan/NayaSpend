import { useSyncExternalStore } from "react";

// The signed-in user, set by RequireAuth once /auth/google/me succeeds, so the
// shell can show a name and avatar without a second request. Null until then
// (and in tests that render the shell on its own).
export type SessionUser = { id: number; email: string; displayName: string } | null;

let current: SessionUser = null;
const listeners = new Set<() => void>();

export function setSessionUser(user: SessionUser) {
  current = user;
  listeners.forEach((l) => l());
}

export function useSessionUser(): SessionUser {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    () => current,
    () => current,
  );
}

export function initialOf(name: string | undefined): string {
  const trimmed = (name ?? "").trim();
  return trimmed ? Array.from(trimmed)[0].toUpperCase() : "?";
}
