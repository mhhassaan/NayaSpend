import { useEffect, useState } from "react";
import { API_BASE } from "../api/base";

/**
 * Whether this browser already has a NayaSpend session, for the public pages' header button
 * ("Start free" for visitors, "Log in" for people who are already in). null while checking or when
 * the check fails, so a visitor never sees a wrong label flash. Uses plain fetch, not the api client,
 * so a 401 here never fires the app's session-expired event.
 */
export function useSignedIn(): boolean | null {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (typeof fetch !== "function") return;
    fetch(`${API_BASE}/auth/google/me`, { credentials: "include" })
      .then((res) => { if (!cancelled && (res.ok || res.status === 401)) setSignedIn(res.ok); })
      .catch(() => { /* offline or API down: keep the visitor label */ });
    return () => { cancelled = true; };
  }, []);
  return signedIn;
}
