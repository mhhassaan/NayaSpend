import { afterEach, describe, expect, test, vi } from "vitest";
import { refreshAccessToken } from "../src/services/gmailTokenRefresh";
import { GmailApiError } from "../src/adapters/gmailClient";

afterEach(() => vi.unstubAllGlobals());

const config = { gmailClientId: "client-id", gmailClientSecret: "client-secret" };

describe("refreshAccessToken", () => {
  test("POSTs grant_type=refresh_token to Google's token endpoint and returns the new access token + expiry", async () => {
    const fetchSpy = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("https://oauth2.googleapis.com/token");
      const body = new URLSearchParams(init.body as string);
      expect(body.get("grant_type")).toBe("refresh_token");
      expect(body.get("refresh_token")).toBe("stored-refresh-token");
      expect(body.get("client_id")).toBe("client-id");
      expect(body.get("client_secret")).toBe("client-secret");
      return new Response(JSON.stringify({ access_token: "new-access-token", expires_in: 3600 }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const result = await refreshAccessToken(config, "stored-refresh-token");

    expect(result.accessToken).toBe("new-access-token");
    expect(new Date(result.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  test("a revoked/expired refresh_token (400) throws a GmailApiError classified as token_revoked", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })));

    await expect(refreshAccessToken(config, "revoked-token")).rejects.toMatchObject({
      errorType: "token_revoked",
    });
  });

  test("throws a typed GmailApiError (not a generic TypeError) on a 500", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));

    await expect(refreshAccessToken(config, "x")).rejects.toBeInstanceOf(GmailApiError);
  });

  test("a malformed response (missing access_token) throws rather than returning an unusable token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ expires_in: 3600 }), { status: 200 })));

    await expect(refreshAccessToken(config, "x")).rejects.toBeInstanceOf(GmailApiError);
  });
});

test.each([
  [400, { error: "invalid_grant", error_description: "Token has been revoked." }, "token_revoked", "reconnect Gmail"],
  [400, { error: "invalid_client" }, "client_misconfigured", "GMAIL_CLIENT_SECRET"],
  [401, { error: "unauthorized_client" }, "client_misconfigured", "Reconnecting will not help"],
  [400, { error: "invalid_scope" }, "client_misconfigured", "owner"],
  [400, { error: "redirect_uri_mismatch" }, "client_misconfigured", "owner"],
  [400, { error: "temporarily_unavailable" }, "google_unavailable", "retry automatically"],
  [500, null, "google_unavailable", "retry automatically"],
  [429, null, "rate_limit", "Retrying automatically"],
  [400, null, "unknown", "HTTP 400"],
  [400, "<html>gateway failure</html>", "unknown", "HTTP 400"],
  [400, { error: "unrecognised_error" }, "unknown", "unrecognised_error"],
])("refresh classifies %s %j as %s", async (status, body, errorType, message) => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : body === null ? "" : JSON.stringify(body), { status: status as number })));
  await expect(refreshAccessToken(config, "private-refresh-token")).rejects.toMatchObject({ errorType, message: expect.stringContaining(message as string) });
});

test.each([new TypeError("Failed to fetch"), new DOMException("aborted", "AbortError")])("classifies fetch rejection %s", async failure => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(failure));
  await expect(refreshAccessToken(config, "private-refresh-token")).rejects.toMatchObject({ errorType: "network_timeout", detail: "Google network request failed or timed out" });
});

test("retains bounded reason and redacts known secret fields", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "invalid_grant", error_description: "refresh_token=private-secret " + "a".repeat(400) }), { status: 400 })));
  try { await refreshAccessToken(config, "private-refresh-token"); throw new Error("expected failure"); }
  catch (err) { expect(err).toBeInstanceOf(GmailApiError); const error = err as GmailApiError; expect(error.detail.length).toBeLessThanOrEqual(300); expect(error.detail).not.toContain("private-secret"); }
});

test("redacts an unlabelled echoed secret before limiting the stored detail", async () => {
  const refreshToken = "private-refresh-value";
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "invalid_grant", error_description: `Echoed ${refreshToken} and ${config.gmailClientSecret}` }), { status: 400 })));
  try { await refreshAccessToken(config, refreshToken); }
  catch (err) { expect(err).toBeInstanceOf(GmailApiError); expect((err as GmailApiError).detail).not.toContain(refreshToken); expect((err as GmailApiError).message).not.toContain(config.gmailClientSecret); return; }
  throw new Error("Expected refresh rejection");
});
