import { describe, expect, test } from "vitest";
import { alertKeyFor, describeCapture } from "../src/services/captureAlert";

const failed = (errorType: string | null, errorDetail: string | null = null) => ({ runStatus: "api_call_failed", errorType, errorDetail });

describe("describeCapture", () => {
  test.each([
    ["token_revoked", "reconnect", true],
    ["auth_failure", "reconnect", true],
    ["insufficient_permissions", "reconnect", true],
    ["client_misconfigured", "owner", false],
    ["api_not_enabled", "owner", false],
    ["rate_limit", "transient", false],
    ["google_unavailable", "transient", false],
    ["network_timeout", "transient", false],
    ["quota_exceeded", "transient", false],
    ["message_fetch_failed", "transient", false],
    ["history_expired", "transient", false],
    ["unknown", "transient", false],
    [null, "transient", false],
  ])("%s -> %s (user can fix: %s)", (errorType, category, userCanFix) => {
    const cause = describeCapture(failed(errorType));
    expect(cause.category).toBe(category);
    expect(cause.userCanFix).toBe(userCanFix);
    expect(cause.userSubject).toBeTruthy();
    expect(cause.userWhat).toBeTruthy();
    expect(cause.userFix).toBeTruthy();
    expect(cause.ownerCause).toBeTruthy();
    expect(cause.ownerSteps).toBeTruthy();
  });

  test("job_did_not_run is owner-only and points at the cron triggers and wrangler tail", () => {
    const cause = describeCapture({ runStatus: "job_did_not_run", errorType: null, errorDetail: null });
    expect(cause).toMatchObject({ category: "owner", userCanFix: false, errorLabel: "job_did_not_run" });
    expect(cause.ownerSteps).toContain("cron triggers");
    expect(cause.ownerSteps).toContain("wrangler tail");
  });

  test("the reconnect causes tell the user to reconnect from Capture Health", () => {
    for (const errorType of ["token_revoked", "auth_failure", "insufficient_permissions"]) {
      const cause = describeCapture(failed(errorType));
      expect(cause.buttonLabel).toBe("Reconnect Gmail");
      expect(cause.userFix).toContain("Reconnect Gmail");
    }
    expect(describeCapture(failed("token_revoked")).userSubject).toBe("Gmail access expired - reconnect to keep capturing");
  });

  test("invalid_grant in the detail is revoked/expired access with the Testing-mode advice for the owner", () => {
    const cause = describeCapture(failed("token_revoked", "invalid_grant: Token has been expired or revoked."));
    expect(cause.errorLabel).toBe("token_revoked");
    expect(cause.ownerCause).toContain("invalid_grant");
    expect(cause.ownerSteps).toContain("Testing mode");
    expect(cause.ownerSteps).toContain("Publish app");
  });

  test.each(["invalid_grant", "Gmail token refresh failed with status 400"])("detail %j is recognised even when errorType is unknown", detail => {
    const cause = describeCapture(failed("unknown", detail));
    expect(cause).toMatchObject({ errorLabel: "token_revoked", category: "reconnect", userCanFix: true });
  });

  test("a misconfigured client is never mistaken for revoked access", () => {
    expect(describeCapture(failed("client_misconfigured", "invalid_grant")).category).toBe("owner");
  });

  test("the owner steps name the right fix per app-side cause", () => {
    expect(describeCapture(failed("client_misconfigured")).ownerSteps).toContain("GMAIL_CLIENT_ID");
    expect(describeCapture(failed("api_not_enabled")).ownerSteps).toContain("Enable the Gmail API");
  });

  test("alertKeyFor is runStatus:errorType", () => {
    expect(alertKeyFor({ runStatus: "api_call_failed", errorType: "token_revoked" })).toBe("api_call_failed:token_revoked");
    expect(alertKeyFor({ runStatus: "job_did_not_run", errorType: null })).toBe("job_did_not_run:");
  });
});
