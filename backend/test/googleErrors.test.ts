import { afterEach, expect, test, vi } from "vitest";
import { createGmailClient, googleResponseError } from "../src/adapters/gmailClient";
afterEach(() => vi.unstubAllGlobals());
test.each([
  [401, "authError", "auth_failure"], [403, "insufficientPermissions", "insufficient_permissions"],
  [403, "accessNotConfigured", "api_not_enabled"], [403, "quotaExceeded", "quota_exceeded"],
  [403, "dailyLimitExceeded", "quota_exceeded"], [403, "userRateLimitExceeded", "rate_limit"],
  [429, "rateLimitExceeded", "rate_limit"], [503, "backendError", "google_unavailable"],
  [404, "notFound", "message_fetch_failed"], [403, "unrecognised", "unknown"],
])("maps Gmail %s %s", async (status, reason, errorType) => {
  const err = await googleResponseError(new Response(JSON.stringify({ error: { errors: [{ reason }] } }), { status }));
  expect(err).toMatchObject({ errorType, detail: reason });
});
test("reads Google error.status as a fallback", async () => {
  const err = await googleResponseError(new Response(JSON.stringify({ error: { status: "SERVICE_DISABLED" } }), { status: 403 }));
  expect(err.errorType).toBe("api_not_enabled");
});
test("Gmail fetch rejection is classified", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("private data")));
  await expect(createGmailClient("secret").getMessage("id")).rejects.toMatchObject({ errorType: "network_timeout" });
});
