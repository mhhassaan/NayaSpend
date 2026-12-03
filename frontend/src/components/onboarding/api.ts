import { ApiError } from "../../api/errors";
import { API_BASE } from "../../api/base";
import { readProgress, readState, type ImportProgress, type OnboardingPatch, type OnboardingState } from "./model";

// Plain fetches, like api/account.ts. Answers that are not the expected shape read as null, so a
// page that asks for setup state simply shows no setup instead of breaking.

async function request(path: string, method = "GET", body?: unknown): Promise<unknown> {
  const response = await fetch(`${API_BASE}/onboarding${path}`, {
    method, credentials: "include",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (response.status === 401) window.dispatchEvent(new Event("nayaspend:session-expired"));
  if (!response.ok) throw await ApiError.fromResponse(response);
  return response.json();
}

export const onboardingApi = {
  get: async (): Promise<OnboardingState | null> => readState(await request("")),
  patch: async (patch: OnboardingPatch): Promise<OnboardingState | null> => readState(await request("", "PATCH", patch)),
  progress: async (): Promise<ImportProgress | null> => readProgress(await request("/progress")),
};
