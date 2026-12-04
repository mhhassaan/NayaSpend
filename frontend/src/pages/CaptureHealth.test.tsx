import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CaptureHealth } from "./CaptureHealth";
import { renderWithProviders, jsonResponse } from "../../test/helpers";
import { showError, showSuccess } from "../components";
import { NAYAPAY_QUERY } from "../../../backend/src/adapters/gmailClient";
import { SUBJECTS } from "../components/capture/model";
import type { Transaction } from "../types/transaction";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});

// "Now" is fixed: Sat 28 Nov 2026, 10:00 local.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-28T10:00:00"));
  vi.mocked(showError).mockClear();
  vi.mocked(showSuccess).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mail(id: number, over: Partial<Transaction> & { subject?: string; excerpt?: string; reason?: string } = {}): Transaction {
  const { subject, excerpt, reason, ...rest } = over;
  return {
    id, amount: -125000, date: "2026-11-27", vendorRaw: "Starbucks", vendorNormalized: "starbucks", category: "Food & Dining", source: "gmail_email",
    provenance: JSON.stringify({ gmailMessageId: `m${id}`, threadId: `t${id}`, parserVersion: 1, subject: subject ?? "You spent Rs. 1,250 at Starbucks", bodyExcerpt: excerpt ?? "", ...(reason ? { quarantineReason: reason } : {}) }),
    reviewStatus: "committed", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: `m${id}`, statementRowKey: null,
    ...rest,
  };
}
const STARBUCKS = mail(1, { excerpt: "Hi Ali, Rs. 1,250.00 was paid to Starbucks with your NayaPay Visa on 27 November 2026, 5:42 pm. Transaction ID NP-70001." });
const CARREFOUR = mail(2, { amount: -420000, vendorRaw: "Carrefour", vendorNormalized: "carrefour", category: "Groceries", subject: "You spent Rs. 4,200 at Carrefour", excerpt: "Rs. 4,200 paid to Carrefour on 27 Nov 2026." });
const OLD = mail(3, { amount: -90000, date: "2026-11-20", subject: "You spent Rs. 900 at Starbucks", excerpt: "Rs. 900.00 was paid to Starbucks on 20 November 2026." });
const WAIT = mail(4, { amount: 0, date: "2026-11-26", vendorRaw: "no-reply@nayapay.com", vendorNormalized: "no-reply", category: "Uncategorized", reviewStatus: "pending_review", subject: "You spent PKR — at AMZN Mktp", excerpt: "Your card was used at AMZN Mktp on 26 November 2026. Amount: PKR —", reason: "We couldn't read the amount." });
const WAIT2 = mail(5, { amount: 0, date: "2026-11-25", vendorRaw: "no-reply@nayapay.com", vendorNormalized: "no-reply", category: "Uncategorized", reviewStatus: "pending_review", subject: "Card Authorization", excerpt: "Authorization.", reason: "No merchant in the email." });
const ANCIENT = mail(6, { date: "2026-10-01", subject: "You spent Rs. 300 at Imtiaz" });
const STATEMENT = mail(7, { source: "statement_import", vendorRaw: "Transfer to 1234567890123456 Ali", subject: "stmt" });
const DELETED = mail(8, { deletedAt: "2026-11-20T00:00:00Z", subject: "Deleted email" });
const VAGUE = mail(9, { amount: -50000, vendorRaw: "Zed", vendorNormalized: "zed", subject: "You spent something", excerpt: "A payment was made on 27 Nov 2026." });

const OK_ROWS = [STARBUCKS, CARREFOUR, OLD, ANCIENT, STATEMENT, DELETED];
const ROWS = [...OK_ROWS, WAIT, WAIT2];

const HEALTHY = { runStatus: "success", lastAttemptedRun: "2026-11-28T09:22:00", lastSuccessfulRun: "2026-11-28T09:22:00", errorType: null };
const failed = (errorType: string, extra: Record<string, unknown> = {}) => ({ runStatus: "api_call_failed", lastAttemptedRun: "2026-11-28T08:00:00", lastSuccessfulRun: "2026-11-27T08:00:00", errorType, errorDetail: "safe Google reason", ...extra });
const FRESH = { runStatus: "job_did_not_run", lastAttemptedRun: null, lastSuccessfulRun: null, errorType: null };
const account = (status: string) => ({ profile: { id: 1, email: "hassaan@gmail.com", displayName: "Hassaan Z", avatarUrl: null, createdAt: "2026-11-01T00:00:00Z" }, gmail: { status, lastSuccessfulRun: null, errorType: null, errorDetail: null }, notifications: {}, sessions: [], rules: [] });

type Call = { url: string; method: string; body?: Record<string, unknown> };
type Opts = { account?: string; rows?: Transaction[] | "fail"; backfill?: () => Response | Promise<Response>; check?: () => Response | Promise<Response>; health?: () => Response | Promise<Response> };
function api(health: Record<string, unknown>, o: Opts = {}) {
  const db = (o.rows === "fail" ? [] : o.rows ?? ROWS).map((t) => ({ ...t }));
  const calls: Call[] = [];
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    if (method === "GET" && url.includes("/api/capture/health")) return o.health ? o.health() : jsonResponse(health);
    if (method === "GET" && url.includes("/api/account")) return jsonResponse(account(o.account ?? "connected"));
    if (method === "GET" && url.includes("/api/transactions")) return o.rows === "fail" ? new Response("x", { status: 500 }) : jsonResponse(db);
    if (method === "POST" && url.includes("/api/capture/backfill")) return o.backfill ? o.backfill() : jsonResponse({ processed: 0, committed: 0, quarantined: 0, fetchFailed: 0, nextPageToken: null });
    if (method === "POST" && url.includes("/api/capture/check")) return o.check ? o.check() : jsonResponse({ status: "success", scanned: 0, committed: 0, quarantined: 0, skipped: 0, fetchFailed: 0 });
    const m = url.match(/\/api\/transactions\/(\d+)\/resolve-review/);
    if (method === "POST" && m) { db.splice(db.findIndex((t) => t.id === Number(m[1])), 1); return jsonResponse({ resolved: "reject", matched: false }); }
    throw new Error(`unhandled ${method} ${url}`);
  });
  vi.stubGlobal("fetch", spy);
  return { calls, count: (method: string, frag: string) => calls.filter((c) => c.method === method && c.url.includes(frag)).length };
}
const open = async (path = "/capture-health") => { renderWithProviders(<CaptureHealth />, { initialEntries: [path] }); await waitFor(() => expect(screen.queryByTestId("capture-skeleton")).not.toBeInTheDocument()); };
const h1 = () => screen.getByRole("heading", { level: 1 });
const list = () => screen.getByRole("listbox", { name: "Emails" });
const detail = () => screen.getByRole("region", { name: /Email evidence|How the connection works/ });
const pill = () => document.querySelector(".cp-pill") as HTMLElement;

describe("states", () => {
  test("loading shows the skeleton", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    renderWithProviders(<CaptureHealth />);
    expect(screen.getByTestId("capture-skeleton")).toBeInTheDocument();
    expect(h1()).toHaveTextContent("Checking on capture");
  });

  test("a load error offers Try again and toasts once", async () => {
    const user = userEvent.setup();
    const a = api({}, { health: () => new Response("fail", { status: 500 }) });
    renderWithProviders(<CaptureHealth />);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t load Gmail connection status");
    await waitFor(() => expect(showError).toHaveBeenCalledOnce());
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(a.count("GET", "/api/capture/health")).toBeGreaterThanOrEqual(2));
  });

  test("never connected: one Connect Gmail button, no reconnect, empty list", async () => {
    api(FRESH, { account: "not_connected", rows: [] });
    await open();
    expect(h1()).toHaveTextContent("Gmail isn't connected yet");
    expect(pill()).toHaveTextContent("Not connected");
    expect(screen.getAllByRole("button", { name: "Connect Gmail" })).toHaveLength(1);
    expect(screen.queryByRole("link", { name: /reconnect/i })).not.toBeInTheDocument();
    expect(await screen.findByText("No emails read yet.")).toBeVisible();
  });

  test("connected but nothing read yet: waiting for the first email, one Read past emails button, no auto-scan", async () => {
    const a = api(FRESH, { rows: [] });
    await open();
    expect(h1()).toHaveTextContent("waiting for the first email");
    expect(screen.getAllByRole("button", { name: "Read past emails" })).toHaveLength(1);
    expect(a.count("POST", "/api/capture/backfill")).toBe(0);
  });

  test("healthy: sentence, pill, one Refresh status", async () => {
    api(HEALTHY, { rows: OK_ROWS });
    await open();
    expect(h1()).toHaveTextContent("Capture is working, last checked 38 min ago");
    expect(pill()).toHaveTextContent("Working · checked 38 min ago");
    expect(screen.getAllByRole("button", { name: "Refresh status" })).toHaveLength(1);
    expect(await screen.findByText("Nothing needs a look")).toBeVisible();
  });

  test("emails need a look: sentence, cards and a review link for the newest", async () => {
    api(HEALTHY);
    await open();
    expect(h1()).toHaveTextContent("2 emails need a look");
    const cards = await screen.findAllByRole("article", { name: /Needs a look/ });
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByText("We couldn't read the amount.")).toBeVisible();
    expect(within(cards[0]).getByRole("link", { name: "Review in Transactions" })).toHaveAttribute("href", "/transactions?id=4&month=2026-11");
    const header = document.querySelector(".nd-head") as HTMLElement;
    expect(within(header).getByRole("link", { name: "Review in Transactions" })).toHaveAttribute("href", "/transactions?id=4&month=2026-11");
  });

  test("needs reconnect: the fix once as the primary, gap in the list, checks on hold", async () => {
    api(failed("token_revoked"), { rows: OK_ROWS });
    await open();
    expect(h1()).toHaveTextContent("sign in again");
    const links = screen.getAllByRole("link", { name: "Reconnect Gmail" });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "/api/auth/gmail/reconnect");
    expect(await screen.findByRole("separator")).toHaveTextContent("Nothing came in after 27 Nov");
    expect(screen.getByText("On hold")).toBeVisible();
    expect(screen.getByText(/Transactions already added remain in your account/)).toBeInTheDocument();
    await userEvent.click(screen.getByText("Technical details"));
    expect(screen.getByText("safe Google reason")).toBeVisible();
  });

  test("app setup problem is the owner's: no Reconnect, Copy details instead", async () => {
    const user = userEvent.setup();
    api(failed("client_misconfigured"), { rows: OK_ROWS });
    await open();
    expect(h1()).toHaveTextContent("setup problem");
    expect(screen.queryByRole("link", { name: /reconnect/i })).not.toBeInTheDocument();
    expect(screen.getByText(/app owner needs to update the Google credentials/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copy details" }));
    expect(await navigator.clipboard.readText()).toContain("client_misconfigured");
    expect(showSuccess).toHaveBeenCalled();
  });

  test("Gmail down (temporary): Refresh status, retrying", async () => {
    api(failed("google_unavailable"), { rows: OK_ROWS });
    await open();
    expect(h1()).toHaveTextContent("down for a moment");
    expect(screen.getAllByRole("button", { name: "Refresh status" })).toHaveLength(1);
    expect(screen.getByText("Retrying")).toBeVisible();
    expect(screen.queryByRole("link", { name: /reconnect/i })).not.toBeInTheDocument();
  });

  test("a temporary failure with no attempt for 30+ hours is checks stopped, not 'retrying'", async () => {
    api(failed("google_unavailable", { lastAttemptedRun: "2026-11-25T08:00:00" }), { rows: OK_ROWS });
    await open();
    expect(h1()).toHaveTextContent("stopped checking");
    expect(pill()).toHaveTextContent("Checks stopped");
    expect(screen.queryByText("Retrying")).not.toBeInTheDocument();
  });

  test("checks stopped: no attempt for 30+ hours", async () => {
    api({ ...HEALTHY, lastAttemptedRun: "2026-11-26T20:00:00", lastSuccessfulRun: "2026-11-26T20:00:00" }, { rows: OK_ROWS });
    await open();
    expect(h1()).toHaveTextContent("stopped checking");
    expect(pill()).toHaveTextContent("Checks stopped");
    expect(screen.getByText("Overdue")).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Refresh status" })).toHaveLength(1);
  });

  test.each([
    ["token_revoked", "Gmail needs reconnecting", true],
    ["auth_failure", "Let's reconnect Gmail.", true],
    ["insufficient_permissions", "Gmail read permission is missing", true],
    ["google_unavailable", "Waiting for Google", false],
    ["rate_limit", "Capture is waiting", false],
    ["history_expired", "Catching up on your inbox", false],
    ["quota_exceeded", "Waiting for Gmail's quota to reset", false],
    ["message_fetch_failed", "An email could not be read", false],
    ["unknown", "Capture could not finish", false],
    ["some_future_type", "Capture could not finish", false],
  ])("%s says what happened", async (type, headline, reconnect) => {
    api(failed(type), { rows: OK_ROWS });
    await open();
    expect(await screen.findByRole("heading", { level: 2, name: headline })).toBeVisible();
    expect(!!screen.queryByRole("link", { name: "Reconnect Gmail" })).toBe(reconnect);
    expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
  });

  test("OAuth ?error= shows the named reason and can be dismissed", async () => {
    api(FRESH, { account: "not_connected", rows: [] });
    await open("/capture-health?error=exchange_failed");
    expect(screen.getByRole("alert")).toHaveTextContent("Google could not finish the sign-in");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("declining Gmail's own screen", () => {
  test("?error=access_denied is the kind Gmail message, not the sign-in wording", async () => {
    api(FRESH, { account: "not_connected", rows: [] });
    await open("/capture-health?error=access_denied");
    const note = screen.getByRole("alert");
    expect(note).toHaveTextContent("No problem — NayaSpend can't read anything until you say yes.");
    expect(note).not.toHaveTextContent(/Sign in with Google/);
  });
});

describe("band and list", () => {
  test("band numbers", async () => {
    api(HEALTHY);
    await open();
    const band = screen.getByLabelText("Capture at a glance");
    await waitFor(() => expect(within(band).getByText("Rs. 5,450")).toBeVisible());
    expect(within(band).getByText("2 captured")).toBeVisible();
    expect(within(band).getByText("2 emails")).toBeVisible();
    expect(within(band).getByText("Not counted yet")).toBeVisible();
    expect(within(band).getByText("in about 22 min")).toBeVisible();
    expect(within(band).getByRole("button", { name: /NayaPay to Gmail to NayaSpend/ })).toBeVisible();
    expect(within(band).getByText("ha•••••@gmail.com")).toBeVisible();
    expect(band).not.toHaveTextContent("hassaan@gmail.com");
  });

  test("grouped by day, the purchase each email became, gmail emails only, last 14 days", async () => {
    api(HEALTHY);
    await open();
    const yesterday = await screen.findByRole("group", { name: "Yesterday" });
    expect(within(yesterday).getByText("2 emails · Rs. 5,450")).toBeVisible();
    const row = within(yesterday).getByRole("option", { name: /You spent Rs. 1,250 at Starbucks/ });
    expect(row).toHaveTextContent("Rs. 1,250");
    expect(row).toHaveTextContent("Starbucks");
    expect(within(list()).getAllByText("Couldn't read")).toHaveLength(2);
    expect(within(list()).getByRole("option", { name: /You spent Rs. 900 at Starbucks/ })).toBeVisible();
    expect(screen.queryByText(/Imtiaz/)).not.toBeInTheDocument();
    expect(screen.queryByText("stmt")).not.toBeInTheDocument();
    expect(screen.queryByText(/1234567890123456/)).not.toBeInTheDocument();
    expect(screen.queryByText("Deleted email")).not.toBeInTheDocument();
    expect(screen.getByText("5 emails in the last 14 days · 3 became purchases")).toBeVisible();
    expect(screen.getByText(/every NayaPay email from the last 14 days/)).toBeVisible();
  });

  test("selecting an email shows its evidence with the three things highlighted", async () => {
    api(HEALTHY);
    await open();
    await userEvent.click(await screen.findByRole("option", { name: /You spent Rs. 1,250 at Starbucks/ }));
    const d = await screen.findByRole("region", { name: "Email evidence: You spent Rs. 1,250 at Starbucks" });
    expect(d).toHaveTextContent("From NayaPay · Fri 27 Nov");
    const marks = [...d.querySelectorAll("mark.cp-hit")].map((m) => m.textContent);
    expect(marks).toEqual(["Rs. 1,250.00", "Starbucks", "27 November 2026"]);
    expect(within(d).getByText("We read these three things")).toBeVisible();
    expect(within(d).getByText("27 Nov 2026")).toBeVisible();
    expect(within(d).getByRole("link", { name: /Open in Transactions/ })).toHaveAttribute("href", "/transactions?id=1&month=2026-11");
    expect(within(d).getByText("Counted in your November spending")).toBeVisible();
    expect(within(d).getByRole("button", { name: /Apr|27 Nov|20 Nov/ })).toHaveTextContent("Rs. 900");
  });

  test("things not in the text say Not found", async () => {
    api(HEALTHY, { rows: [VAGUE] });
    await open();
    await userEvent.click(await screen.findByRole("option", { name: /You spent something/ }));
    const d = await screen.findByRole("region", { name: /Email evidence/ });
    expect(within(d).getByText("We could only read one of these three things")).toBeVisible();
    expect(within(d).getAllByText("Not found")).toHaveLength(2);
  });

  test("a waiting email explains why and offers the fixes", async () => {
    api(HEALTHY);
    await open();
    await userEvent.click(await screen.findByRole("option", { name: /AMZN Mktp/ }));
    const d = await screen.findByRole("region", { name: /Email evidence/ });
    expect(within(d).getByText("Why it's waiting")).toBeVisible();
    expect(within(d).getAllByText("We couldn't read the amount.").length).toBeGreaterThan(0);
    expect(within(d).getAllByText("Not found")).toHaveLength(2);
    expect(within(d).getByRole("link", { name: "Review in Transactions" })).toHaveAttribute("href", "/transactions?id=4&month=2026-11");
  });

  test("Not a purchase asks first, then rejects with the right body", async () => {
    const user = userEvent.setup();
    const a = api(HEALTHY);
    await open();
    const cards = await screen.findAllByRole("article", { name: /Needs a look/ });
    await user.click(within(cards[0]).getByRole("button", { name: "Not a purchase" }));
    expect(a.count("POST", "resolve-review")).toBe(0);
    await user.click(within(cards[0]).getByRole("button", { name: "Keep it" }));
    expect(within(cards[0]).getByRole("button", { name: "Not a purchase" })).toBeVisible();
    await user.click(within(cards[0]).getByRole("button", { name: "Not a purchase" }));
    await user.click(within(cards[0]).getByRole("button", { name: "Yes, remove it" }));
    await waitFor(() => expect(a.count("POST", "/api/transactions/4/resolve-review")).toBe(1));
    expect(a.calls.find((c) => c.method === "POST")!.body).toEqual({ action: "reject" });
    await waitFor(() => expect(screen.getAllByRole("article", { name: /Needs a look/ })).toHaveLength(1));
    expect(showSuccess).toHaveBeenCalled();
  });

  test("search narrows by subject or merchant and clears", async () => {
    const user = userEvent.setup();
    api(HEALTHY);
    await open();
    await screen.findByRole("option", { name: /Carrefour/ });
    await user.type(screen.getByRole("textbox", { name: "Search emails or merchants" }), "carrefour");
    expect(within(list()).getAllByRole("option")).toHaveLength(1);
    expect(screen.getByText("1 of 5 emails match")).toBeVisible();
    await user.clear(screen.getByRole("textbox", { name: "Search emails or merchants" }));
    await user.type(screen.getByRole("textbox", { name: "Search emails or merchants" }), "zzz");
    expect(screen.getByText(/No email or merchant matches/)).toBeVisible();
    await user.click(within(document.querySelector(".cp-sf") as HTMLElement).getByRole("button", { name: "Clear search" }));
    expect(within(list()).getAllByRole("option")).toHaveLength(5);
  });

  test("j and k move through the emails, Escape goes back to the overview", async () => {
    const user = userEvent.setup();
    api(HEALTHY, { rows: OK_ROWS });
    await open();
    await screen.findByRole("option", { name: /Carrefour/ });
    await user.keyboard("j");
    const opts = within(list()).getAllByRole("option");
    expect(opts[0]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("j");
    expect(opts[1]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("k");
    expect(opts[0]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Escape}");
    expect(detail()).toHaveAccessibleName("How the connection works");
    await user.keyboard("/");
    expect(screen.getByRole("textbox", { name: "Search emails or merchants" })).toHaveFocus();
  });

  test("below 1000px the evidence opens as a sheet", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    const user = userEvent.setup();
    api(HEALTHY, { rows: OK_ROWS });
    await open();
    const sheet = await screen.findByRole("dialog", { name: "How the connection works" });
    expect(sheet).toHaveAttribute("data-open", "false");
    await user.click(await screen.findByRole("option", { name: /Carrefour/ }));
    const opened = screen.getByRole("dialog", { name: /Email evidence/ });
    expect(opened).toHaveAttribute("data-open", "true");
    await user.keyboard("{Escape}");
    expect(opened).toHaveAttribute("data-open", "false");
  });

  test("the overview says what we read, how often, and offers a statement upload", async () => {
    api(HEALTHY, { rows: OK_ROWS });
    await open();
    const d = detail();
    for (const s of SUBJECTS) expect(within(d).getByText(s)).toBeVisible();
    expect(within(d).getByText(/nayapay.com/)).toBeVisible();
    expect(within(d).getByText(/can't run the check from your browser/)).toBeVisible();
    expect(within(d).getByRole("link", { name: "Upload a statement instead" })).toHaveAttribute("href", "/statement-upload");
  });

  test("the subjects match what the server searches for", () => {
    const found = [...NAYAPAY_QUERY.matchAll(/subject:"([^"]+)"/g)].map((m) => m[1]);
    expect(SUBJECTS).toEqual(found);
  });

  test("the pill opens a popover with cause, what still works and the fix; Escape closes it", async () => {
    const user = userEvent.setup();
    api(failed("token_revoked"), { rows: OK_ROWS });
    await open();
    await user.click(pill());
    const pop = screen.getByRole("dialog", { name: "Connection status" });
    expect(within(pop).getByText("What still works")).toBeVisible();
    expect(within(pop).getByRole("link", { name: "Reconnect Gmail" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Connection status" })).not.toBeInTheDocument();
  });

  test("the more menu has the three secondary actions", async () => {
    const user = userEvent.setup();
    api(HEALTHY, { rows: OK_ROWS });
    await open();
    await user.click(screen.getByRole("button", { name: "More actions" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Read past emails" })).toBeVisible();
    expect(within(menu).getByRole("menuitem", { name: "Upload a statement instead" })).toHaveAttribute("href", "/statement-upload");
    expect(within(menu).getByRole("menuitem", { name: "Account & privacy" })).toHaveAttribute("href", "/account");
  });

  test("a list that fails to load says so and can retry", async () => {
    api(HEALTHY, { rows: "fail" });
    await open();
    expect(await screen.findByText("We couldn't load your emails.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });
});

describe("refresh status", () => {
  test("re-reads the status and reports what it found", async () => {
    const user = userEvent.setup();
    const a = api(HEALTHY, { rows: OK_ROWS });
    await open();
    await user.click(screen.getByRole("button", { name: "Refresh status" }));
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith("Last check was 38 min ago · fine"));
    expect(a.count("GET", "/api/capture/health")).toBeGreaterThanOrEqual(2);
    expect(a.count("POST", "/api/capture")).toBe(0);
  });

  test("says so when the status is still a problem", async () => {
    const user = userEvent.setup();
    api(failed("google_unavailable"), { rows: OK_ROWS });
    await open();
    await user.click(screen.getByRole("button", { name: "Refresh status" }));
    await waitFor(() => expect(showError).toHaveBeenCalledWith(expect.stringContaining("waiting for google")));
  });
});

describe("reading past emails", () => {
  const page = (token: string | null, n = 5) => jsonResponse({ processed: n, committed: 2, quarantined: 1, fetchFailed: 0, nextPageToken: token });

  test("Read older emails loops through the pages and reports the total", async () => {
    const user = userEvent.setup();
    let n = 0;
    const a = api(HEALTHY, { rows: OK_ROWS, backfill: () => (++n === 1 ? page("p2") : page(null, 7)) });
    await open();
    await user.click(await screen.findByRole("button", { name: /Read older emails/ }));
    expect(await screen.findByText("Finished reading past emails")).toBeVisible();
    expect(a.count("POST", "/api/capture/backfill")).toBe(2);
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith("Backfill complete: 12 messages processed, 4 added, 2 need review"));
    expect(screen.getByRole("status", { name: "Past emails progress" })).toHaveTextContent("12 read · 4 added");
  });

  test("pause stops after the current page, resume calls backfill again", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (r: Response) => void;
    let n = 0;
    const a = api(HEALTHY, { rows: OK_ROWS, backfill: () => (++n === 1 ? new Promise<Response>((r) => { resolveFirst = r; }) : page(null, 3)) });
    await open();
    await user.click(await screen.findByRole("button", { name: /Read older emails/ }));
    await user.click(await screen.findByRole("button", { name: "Pause" }));
    expect(screen.getByText("Pausing after this page…")).toBeVisible();
    await act(async () => { resolveFirst(page("p2")); });
    expect(await screen.findByText("Paused")).toBeVisible();
    expect(a.count("POST", "/api/capture/backfill")).toBe(1);
    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(await screen.findByText("Finished reading past emails")).toBeVisible();
    expect(a.count("POST", "/api/capture/backfill")).toBe(2);
    expect(screen.getByRole("status", { name: "Past emails progress" })).toHaveTextContent("8 read");
  });

  test("a repeated page token stops the read instead of looping", async () => {
    const user = userEvent.setup();
    let n = 0;
    const a = api(HEALTHY, { rows: OK_ROWS, backfill: () => (++n <= 2 ? page("p2") : page(null)) });
    await open();
    await user.click(await screen.findByRole("button", { name: /Read older emails/ }));
    expect(await screen.findByText("Reading stopped")).toBeVisible();
    expect(a.count("POST", "/api/capture/backfill")).toBe(2);
    expect(showError).toHaveBeenCalledWith(expect.stringContaining("inbox scan could not move"));
    expect(screen.getByRole("alert")).toHaveTextContent("Run backfill again to resume");
  });

  test("a failure inside a 200 response stops the read and re-reads the status", async () => {
    const user = userEvent.setup();
    const a = api(HEALTHY, { rows: OK_ROWS, backfill: () => jsonResponse({ processed: 0, committed: 0, quarantined: 0, fetchFailed: 0, nextPageToken: "p1", failure: { code: "google_unavailable", message: "Gmail said no." } }) });
    await open();
    await user.click(await screen.findByRole("button", { name: /Read older emails/ }));
    await waitFor(() => expect(showError).toHaveBeenCalledWith(expect.stringContaining("Gmail said no.")));
    await waitFor(() => expect(a.count("GET", "/api/capture/health")).toBeGreaterThanOrEqual(2));
    expect(screen.getByText("Reading stopped")).toBeVisible();
  });

  test("it can't start while the connection needs fixing", async () => {
    const a = api(failed("token_revoked"), { rows: OK_ROWS });
    await open();
    expect(await screen.findByRole("button", { name: "Sign in again first, then older emails can be read." })).toBeDisabled();
    expect(a.count("POST", "/api/capture/backfill")).toBe(0);
  });

  test("?connected=1 starts the first read once, removes the flag and shows live counts", async () => {
    let resolve!: (r: Response) => void;
    const a = api(FRESH, { rows: [], backfill: () => new Promise<Response>((r) => { resolve = r; }) });
    await open("/capture-health?connected=1");
    expect(h1()).toHaveTextContent("reading your past emails");
    expect(screen.queryByText("Gmail connected")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pause reading" })).toBeVisible();
    expect(pill()).toHaveTextContent("Reading past emails");
    expect(a.count("POST", "/api/capture/backfill")).toBe(1);
    // The first page is still in flight: no "0 read" that looks stuck, an indeterminate bar instead.
    const band = screen.getByLabelText("Capture at a glance");
    expect(within(band).queryByText("0 read")).not.toBeInTheDocument();
    const progress = screen.getByRole("status", { name: "Past emails progress" });
    expect(progress).toHaveTextContent("Reading your first emails…");
    expect(progress).not.toHaveTextContent("0 read");
    expect(within(progress).getByRole("progressbar")).toBeVisible();
    await act(async () => { resolve(page(null, 4)); });
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith(expect.stringContaining("Backfill complete: 4 messages processed")));
    expect(a.count("POST", "/api/capture/backfill")).toBe(1);
    expect(screen.getByRole("status", { name: "Past emails progress" })).toHaveTextContent("4 read");
    expect(h1()).not.toHaveTextContent("isn't connected");
  });

  test("after the first page comes back the card shows real numbers, not the waiting copy", async () => {
    let resolveFirst!: (r: Response) => void;
    let n = 0;
    api(FRESH, { rows: [], backfill: () => (++n === 1 ? new Promise<Response>((r) => { resolveFirst = r; }) : new Promise<Response>(() => {})) });
    await open("/capture-health?connected=1");
    expect(screen.getByRole("status", { name: "Past emails progress" })).toHaveTextContent("Reading your first emails…");
    await act(async () => { resolveFirst(page("p2", 10)); });
    await waitFor(() => expect(screen.getByRole("status", { name: "Past emails progress" })).toHaveTextContent("10 read"));
    expect(screen.getByRole("status", { name: "Past emails progress" })).not.toHaveTextContent("Reading your first emails");
  });
});

describe("right after reconnecting Gmail", () => {
  // What the server says once Gmail is reconnected but nothing has checked it yet: the old sign-in error is nulled and awaitingFirstCheck is true.
  const RECONNECTED = { runStatus: "api_call_failed", lastAttemptedRun: "2026-11-27T08:00:00", lastSuccessfulRun: "2026-11-27T08:00:00", errorType: null, errorDetail: null, connectedAt: "2026-11-28T09:59:30", awaitingFirstCheck: true };
  const pending = () => new Promise<Response>(() => {});

  test("says checking, with no sign-in-again wording, no Reconnect button and no second banner", async () => {
    api(RECONNECTED, { rows: OK_ROWS, backfill: pending });
    await open("/capture-health?connected=1");
    expect(h1()).toHaveTextContent("Gmail is reconnected. Checking your inbox now");
    expect(pill()).toHaveTextContent("Checking…");
    expect(screen.queryByRole("button", { name: /Reconnect Gmail/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/sign in again/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Gmail connected")).not.toBeInTheDocument();
    expect(screen.queryByText(/Reading your inbox for NayaPay emails now/)).not.toBeInTheDocument();
    const band = screen.getByLabelText("Capture at a glance");
    expect(within(band).getByText("Next check")).toBeVisible();
    expect(within(band).getByText("Now")).toBeVisible();
    expect(screen.getByLabelText(/Connected · checking/)).toBeVisible();
  });

  test("an older server that still sends the sign-in error is read as checking when we just came back from Google", async () => {
    api(failed("token_revoked"), { account: "needs_reconnect", rows: OK_ROWS, backfill: pending });
    await open("/capture-health?connected=1");
    expect(h1()).toHaveTextContent("Checking your inbox now");
    expect(screen.queryByRole("button", { name: /Reconnect Gmail/ })).not.toBeInTheDocument();
  });

  test("a sign-in error that is newer than the reconnect is shown, even straight after connecting", async () => {
    api({ ...failed("token_revoked"), connectedAt: "2026-11-28T09:59:30", awaitingFirstCheck: false }, { account: "needs_reconnect", rows: OK_ROWS, backfill: pending });
    await open("/capture-health?connected=1");
    expect(h1()).toHaveTextContent("sign in again");
  });

  test("re-reads the server every 5 seconds and moves on to Working once a check lands", async () => {
    let reads = 0;
    const landed = { runStatus: "success", lastAttemptedRun: "2026-11-28T10:00:07", lastSuccessfulRun: "2026-11-28T10:00:07", errorType: null, errorDetail: null, connectedAt: "2026-11-28T09:59:30", awaitingFirstCheck: false };
    const a = api(RECONNECTED, { rows: OK_ROWS, health: () => jsonResponse(++reads < 3 ? RECONNECTED : landed) });
    await open();
    expect(h1()).toHaveTextContent("Checking your inbox now");
    expect(a.count("GET", "/api/capture/health")).toBe(1);
    // Real timers on purpose: the interval is 5 s, so the second read lands about 5 s in and the third about 10 s in.
    await waitFor(() => expect(a.count("GET", "/api/capture/health")).toBe(2), { timeout: 8000 });
    expect(h1()).toHaveTextContent("Checking your inbox now");
    await waitFor(() => expect(a.count("GET", "/api/account")).toBeGreaterThanOrEqual(2), { timeout: 3000 });
    await waitFor(() => expect(h1()).toHaveTextContent("working"), { timeout: 9000 });
    expect(pill()).toHaveTextContent("Working");
    const after = a.count("GET", "/api/capture/health");
    expect(after).toBe(3);
  }, 25000);

  test("gives up after 3 minutes and shows the real state", async () => {
    api({ ...RECONNECTED, connectedAt: "2026-11-28T09:56:00" }, { rows: OK_ROWS });
    await open();
    expect(h1()).not.toHaveTextContent("Checking your inbox now");
  });
});

describe("last email read", () => {
  const spend = { receivedAt: "2026-11-28T07:14:00", date: "2026-11-28", vendor: "Foodpanda", amount: 217000, kind: "spend", transfer: false };
  const withEmail = { ...HEALTHY, lastEmail: spend, lastRunScanned: 4, lastRunCommitted: 2, lastRunQuarantined: 1 };
  const lines = () => screen.getByLabelText("Last sync");

  test("shows the newest email with its direction, when Gmail was checked, and what the last check did", async () => {
    api(withEmail);
    await open();
    expect(lines()).toHaveTextContent("Last email read: Rs. 2,170 at Foodpanda · today, 7:14 am");
    expect(lines()).not.toHaveTextContent("received");
    expect(lines()).toHaveTextContent("Last checked Gmail: 38 min ago");
    expect(lines()).toHaveTextContent("Last check read 3 emails, 1 needs you");
  });

  test("money sent to a person says sent to, never received", async () => {
    api({ ...withEmail, lastEmail: { ...spend, receivedAt: "2026-11-26T14:35:00", date: "2026-11-26", vendor: "Hamna Batool", amount: 200000, transfer: true } });
    await open();
    expect(lines()).toHaveTextContent("Last email read: Rs. 2,000 sent to Hamna Batool · 26 Nov, 2:35 pm");
    expect(lines()).not.toHaveTextContent("received");
  });

  test("with no stored arrival time only the date is shown", async () => {
    api({ ...withEmail, lastEmail: { ...spend, receivedAt: null, date: "2026-11-26", vendor: "Hamna Batool", amount: 200000, transfer: true } });
    await open();
    expect(lines()).toHaveTextContent("Last email read: Rs. 2,000 sent to Hamna Batool · 26 Nov");
    expect(lines()).not.toHaveTextContent(/26 Nov, /);
  });

  test("says so plainly when no NayaPay email has been read", async () => {
    api({ ...HEALTHY, lastEmail: null });
    await open();
    expect(lines()).toHaveTextContent("No NayaPay email read yet");
    expect(lines()).not.toHaveTextContent("Last email read");
  });

  test("an older server without the new fields still renders the page", async () => {
    api(HEALTHY);
    await open();
    expect(lines()).toHaveTextContent("No NayaPay email read yet");
    expect(lines()).toHaveTextContent("Last checked Gmail: 38 min ago");
    expect(lines()).not.toHaveTextContent("Last check read");
    expect(h1()).toHaveTextContent("Capture is working");
  });

  test("a day-old email says yesterday, money in says from, and a quiet check says nothing new", async () => {
    api({ ...withEmail, lastEmail: { ...spend, receivedAt: "2026-11-27T17:42:00", date: "2026-11-27", kind: "income", vendor: "Sara Malik", amount: 250000, transfer: true }, lastRunCommitted: 0, lastRunQuarantined: 0 });
    await open();
    expect(lines()).toHaveTextContent("Last email read: Rs. 2,500 from Sara Malik · yesterday, 5:42 pm");
    expect(lines()).toHaveTextContent("Last check found no new emails");
  });
});

describe("Check now", () => {
  const checkBtn = () => screen.getByRole("button", { name: /Check now|Checking/ });

  test("runs a check, shows Checking… meanwhile, refreshes the page data and toasts the count", async () => {
    const a = api(HEALTHY, { check: () => jsonResponse({ status: "success", scanned: 5, committed: 2, quarantined: 1, skipped: 2, fetchFailed: 0 }) });
    await open();
    const healthBefore = a.count("GET", "/api/capture/health");
    await userEvent.click(checkBtn());
    expect(checkBtn()).toHaveTextContent("Checking…");
    expect(checkBtn()).toBeDisabled();
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith("Checked Gmail · 3 new"), { timeout: 3000 });
    expect(a.count("POST", "/api/capture/check")).toBe(1);
    await waitFor(() => expect(a.count("GET", "/api/capture/health")).toBeGreaterThan(healthBefore));
    expect(a.count("GET", "/api/transactions")).toBeGreaterThan(1);
    expect(checkBtn()).toHaveTextContent("Check now");
    expect(checkBtn()).toBeEnabled();
  });

  test("says nothing new when nothing came in", async () => {
    api(HEALTHY);
    await open();
    await userEvent.click(checkBtn());
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith("Checked Gmail · nothing new"), { timeout: 3000 });
  });

  test("a check Gmail could not finish shows its message", async () => {
    api(HEALTHY, { check: () => jsonResponse({ status: "failed", scanned: 0, committed: 0, quarantined: 0, skipped: 0, fetchFailed: 0, failure: { code: "rate_limit", message: "Gmail could not be fully checked. Check Capture health for the next step." } }) });
    await open();
    await userEvent.click(checkBtn());
    await waitFor(() => expect(showError).toHaveBeenCalledWith("Gmail could not be fully checked. Check Capture health for the next step."), { timeout: 3000 });
  });

  test("a 429 shows the server's friendly message", async () => {
    api(HEALTHY, { check: () => jsonResponse({ error: { code: "check_too_soon", message: "Gmail was only just checked. Give it a minute, then try again." } }, 429) });
    await open();
    await userEvent.click(checkBtn());
    await waitFor(() => expect(showError).toHaveBeenCalledWith("Gmail was only just checked. Give it a minute, then try again."), { timeout: 3000 });
    expect(checkBtn()).toBeEnabled();
  });

  test("is disabled while Gmail isn't connected", async () => {
    api(FRESH, { account: "not_connected", rows: [] });
    await open();
    expect(checkBtn()).toBeDisabled();
  });
});
