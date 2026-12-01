import { Hono } from "hono";
import { afterEach, expect, test, vi } from "vitest";
import { AppError, logError, normalizeError, requestErrorHandler, respondError } from "../src/errors";
afterEach(() => vi.restoreAllMocks());
test("respondError returns a structured actionable error", async () => {
  const app = new Hono().get("/", c => respondError(c, new AppError("conflict", 409, "This entry already exists.", "Edit the existing entry.")));
  const res = await app.request("/");
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: { code: "conflict", message: "This entry already exists.", hint: "Edit the existing entry." } });
});
test("unexpected exceptions do not expose stack, SQL or secret values", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const app = new Hono().onError(requestErrorHandler).get("/", () => { throw new Error("SELECT private refresh_token=secret"); });
  const res = await app.request("/");
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: { code: "internal_error", message: "Something broke on our side. We logged it \u2014 try again in a minute." } });
  expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
});
test("not found response names the missing endpoint", async () => {
  const app = new Hono().notFound(c => respondError(c, new AppError("not_found", 404, "That endpoint doesn't exist")));
  const res = await app.request("/missing"); expect(res.status).toBe(404);
  expect(await res.json()).toMatchObject({ error: { code: "not_found", message: "That endpoint doesn't exist" } });
});
test("constraint failures are conflicts and other database errors are internal", () => {
  expect(normalizeError(new Error("wrapper", { cause: new Error("UNIQUE constraint failed: budgets.category") })).code).toBe("conflict");
  expect(normalizeError(new Error("D1 unavailable")).code).toBe("internal_error");
});
test("structured logging includes only allowed context", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  logError("capture.dispatch", new AppError("config_missing", 500, "Not configured", undefined, "GMAIL_CLIENT_SECRET is missing"), { userId: 2, requestId: "ray" });
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ scope: "capture.dispatch", code: "config_missing", status: 500, userId: 2, requestId: "ray" }));
});
