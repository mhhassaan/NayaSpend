import { afterEach, expect, test, vi } from "vitest";
import { ApiError, describeError, errorText } from "./errors";
afterEach(() => vi.restoreAllMocks());
const action = "Check the form and try again.";
test.each([
  [new TypeError("Failed to fetch"), "Can't reach NayaSpend", true],
  [new DOMException("aborted", "AbortError"), "took too long", true],
  [new DOMException("timeout", "TimeoutError"), "took too long", true],
  [new ApiError("unauthenticated", "Unauthorized", 401), "You're signed out. Sign in again.", false],
  [new ApiError("session_expired", "Unauthorized", 401), "Your session expired. Sign in again.", false],
  [new ApiError("legacy_error", "", 429), "Too many requests", true],
  [new ApiError("legacy_error", "SQL failed", 500), "Something broke on our side", true],
  [new ApiError("internal_error", "SQL failed", 503), "Something broke on our side", true],
  [new ApiError("legacy_error", "", 408), "took too long", true],
  [new ApiError("config_missing", "This feature isn't configured on the server yet", 500), "isn't configured", false],
  [new ApiError("validation_failed", "Amount must be greater than zero.", 400), "Amount must be greater than zero.", false],
  [new Error("stack and secrets should stay hidden"), "This action could not be completed.", true],
])("describes %s", (error, message, retryable) => {
  expect(describeError(error, action)).toMatchObject({ message: expect.stringContaining(message as string), retryable });
  expect(errorText(error, action)).not.toContain("SQL");
});
test("reads the JSON error contract and preserves its hint", async () => {
  const error = await ApiError.fromResponse(new Response(JSON.stringify({ error: { code: "duplicate_budget", message: "A budget already exists.", hint: "Edit the existing budget." } }), { status: 409 }));
  expect(error).toMatchObject({ code: "duplicate_budget", status: 409, hint: "Edit the existing budget." });
  expect(describeError(error, action)).toMatchObject({ message: "A budget already exists.", hint: "Edit the existing budget.", retryable: false });
});
test("reads legacy validation text and optional headers", async () => {
  const error = await ApiError.fromResponse(new Response("date must be YYYY-MM-DD", { status: 400, headers: { "X-Error-Code": "validation_failed", "X-Error-Hint": "Choose a calendar date." } }));
  expect(errorText(error)).toBe("date must be YYYY-MM-DD Choose a calendar date.");
});
test.each(["<html>bad gateway</html>", "SELECT * FROM private", "Error at function (secret)", "x".repeat(600)])("hides proxy/SQL/stack bodies", async text => {
  const error = await ApiError.fromResponse(new Response(text, { status: 500 }));
  expect(describeError(error, action).message).toContain("Something broke on our side");
  expect(describeError(error, action).message).not.toContain(text);
});
test("recognises offline state", () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  expect(describeError(new Error("request failed"), action).message).toContain("Check your internet connection");
});
test("handles an empty error response without exposing status", async () => {
  const error = await ApiError.fromResponse(new Response("", { status: 404 }));
  expect(errorText(error)).not.toContain("404");
  expect(errorText(error)).toContain("Try again");
});
