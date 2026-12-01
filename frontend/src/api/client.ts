import { hc } from "hono/client";
import type { AppType } from "../../../backend/src/index";
import { API_BASE } from "./base";

// The session cookie is `SameSite=None` (frontend/backend are separate
// origins), so every request needs `credentials: "include"` or the
// browser never sends it cross-origin.
async function credentialedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, { ...init, credentials: "include" });
  if (response.status === 401 && !String(input).includes("/auth/google/me") && typeof window !== "undefined") {
    window.dispatchEvent(new Event("nayaspend:session-expired"));
  }
  return response;
}

export const apiClient = hc<AppType>(API_BASE, { fetch: credentialedFetch });
