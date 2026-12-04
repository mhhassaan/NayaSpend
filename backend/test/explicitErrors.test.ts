import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import worker from "../src/index";
import { authGmailRoutes } from "../src/routes/authGmail";
import { budgetsRoutes } from "../src/routes/budgets";
import { billsRoutes } from "../src/routes/bills";
import { subscriptionsRoutes } from "../src/routes/subscriptions";
import { missedTransactionsRoutes } from "../src/routes/missedTransactions";
import { transactionsRoutes } from "../src/routes/transactions";
import { captureRuns, gmailCredentials } from "../src/db/schema";
import { seedUserAndSession } from "./helpers/authedRequest";
import { encryptToken } from "../src/security";
import { loadConfig } from "../src/config";

const bindings = { ...env, GMAIL_CLIENT_ID: "id", GMAIL_CLIENT_SECRET: "secret", GMAIL_REDIRECT_URI: "https://api.example.com/auth/gmail/callback", TOKEN_ENCRYPTION_KEY: btoa("test-key-32-bytes-long-exactly!!"), FRONTEND_BASE_URL: "https://app.example.com", RESEND_API_KEY: "resend-key", NOTIFICATION_EMAIL: "owner@example.com", CAPTURE_RETRY_QUEUE: { send: vi.fn() } as unknown as Queue };
let userId: number;
let cookie: string;
beforeEach(async () => { ({ userId, cookie } = await seedUserAndSession(drizzle(env.DB))); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function gmailFlow() {
  const res = await authGmailRoutes.request("/connect", { headers: { Cookie: cookie } }, bindings);
  return { state: new URL(res.headers.get("Location")!).searchParams.get("state")!, nonce: res.headers.get("Set-Cookie")!.split(";")[0] };
}

test.each(["access_denied", "invalid_client", "unauthorized_client", "invalid_grant", "temporarily_unavailable"])("Gmail OAuth distinguishes %s", async reason => {
  const flow = await gmailFlow();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: reason, error_description: "safe reason" }), { status: 400 })));
  const query = reason === "access_denied" ? "error=access_denied" : "code=code";
  const res = await authGmailRoutes.request(`/callback?state=${encodeURIComponent(flow.state)}&${query}`, { headers: { Cookie: `${cookie}; ${flow.nonce}` } }, bindings);
  const expected = ["invalid_client", "unauthorized_client"].includes(reason) ? "client_misconfigured" : reason === "invalid_grant" ? "token_revoked" : reason === "temporarily_unavailable" ? "google_unavailable" : reason;
  expect(res.status).toBe(302);
  // A first-time decline goes back to the setup (?gmail=declined); every other outcome names its reason.
  expect(res.headers.get("Location")).toContain(reason === "access_denied" ? "gmail=declined" : `error=${expected}`);
});

test("capture dispatch persists Google's reason and safe structured context", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await drizzle(env.DB).insert(gmailCredentials).values({ userId, encryptedAccessToken: await encryptToken("private-access", bindings.TOKEN_ENCRYPTION_KEY), encryptedRefreshToken: await encryptToken("private-refresh", bindings.TOKEN_ENCRYPTION_KEY), expiresAt: "2020-01-01" });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "invalid_client", error_description: "The OAuth client was not found." }), { status: 400 })));
  await worker.scheduled({ cron: "0 * * * *" } as ScheduledController, bindings, { waitUntil() {} } as unknown as ExecutionContext);
  const [run] = await drizzle(env.DB).select().from(captureRuns);
  expect(run).toMatchObject({ errorType: "client_misconfigured", errorDetail: "invalid_client: The OAuth client was not found." });
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ scope: "capture.dispatch", code: "client_misconfigured", errorType: "client_misconfigured", status: 400, userId }));
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/private-access|private-refresh/);
});

test("new migration adds nullable error_detail to capture_runs", async () => {
  const result = await env.DB.prepare("PRAGMA table_info(capture_runs)").all<{ name: string; notnull: number }>();
  expect(result.results.find(column => column.name === "error_detail")).toMatchObject({ notnull: 0 });
});

test("main app notFound uses the documented contract", async () => {
  const res = await worker.fetch(new Request("https://api.example.com/missing", { headers: { Cookie: cookie } }), bindings);
  expect(res.status).toBe(404);
  expect(await res.json()).toMatchObject({ error: { code: "not_found", message: "That endpoint doesn't exist" } });
});

test("duplicate monthly budgets return an explicit conflict", async () => {
  const init = { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({ category: "Groceries", limitAmount: 10000, periodType: "monthly" }) };
  expect((await budgetsRoutes.request("/", init, bindings)).status).toBe(201);
  const res = await budgetsRoutes.request("/", init, bindings);
  expect(res.status).toBe(409);
  expect(res.headers.get("X-Error-Code")).toBe("duplicate_budget");
  expect(await res.text()).toContain("Edit the existing budget");
});

test("impossible bill dates return validation messages rather than throwing", async () => {
  const res = await billsRoutes.request("/", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({ vendor: "Utility", expectedAmount: 1000, expectedInterval: "monthly", nextDueDate: "2026-13-01" }) }, bindings);
  expect(res.status).toBe(400);
  expect(await res.text()).toContain("nextDueDate must be a valid ISO YYYY-MM-DD calendar date");
});

test("invalid subscription interval names its accepted values", async () => {
  const res = await subscriptionsRoutes.request("/", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({ name: "Store", interval: "sometimes" }) }, bindings);
  expect(res.status).toBe(400);
  expect(await res.text()).toContain("weekly, monthly, quarterly, yearly or null");
});

test("manual amount validation names units and invalid number", async () => {
  const res = await missedTransactionsRoutes.request("/", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({ vendorRaw: "Store", date: "2026-11-01", amountCents: 12.5 }) }, bindings);
  expect(res.status).toBe(400);
  expect(await res.text()).toContain("whole number of paisa greater than 0, got 12.5");
});

test.each([null, [], "text"])("invalid JSON object %j gets validation rather than an exception", async body => {
  const res = await budgetsRoutes.request("/", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify(body) }, bindings);
  expect(res.status).toBe(400);
  expect(res.headers.get("X-Error-Code")).toBe("invalid_json");
});

test("config errors keep variable names in diagnostics only", () => {
  try { loadConfig({}); }
  catch (err) { expect(err).toMatchObject({ code: "config_missing", userMessage: "This feature isn't configured on the server yet", detail: "Missing required secret: GMAIL_CLIENT_ID" }); return; }
  throw new Error("Expected missing configuration failure");
});

test.each(["disabled", "request", "bad_response"])("suggestions distinguish %s without failing capture", async kind => {
  const row = await missedTransactionsRoutes.request("/", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({ vendorRaw: "Unusual merchant", amountCents: 100, date: "2026-11-01" }) }, bindings);
  const { id } = await row.json() as { id: number };
  vi.stubGlobal("fetch", kind === "request" ? vi.fn().mockRejectedValue(new TypeError("failure")) : vi.fn(async () => new Response("not JSON")));
  const res = await transactionsRoutes.request(`/${id}/suggestion`, { method: "POST", headers: { Cookie: cookie } }, { ...bindings, DEEPSEEK_API_KEY: kind === "disabled" ? "" : "test-key" });
  const code = kind === "disabled" ? "suggestions_disabled" : kind === "request" ? "suggestions_request_failed" : "suggestions_bad_response";
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ suggestion: null, error: { code } });
});
