import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Dashboard } from "./Dashboard";
import { renderWithProviders, jsonResponse } from "../../test/helpers";
import { setSessionUser } from "../lib/session";
import { currentMonth } from "../components/dashboard/model";
import type { ImportProgress, OnboardingState } from "../components/onboarding/model";

// The dashboard's side of first-run setup: the redirect for a new person, the live fill after Gmail is connected
// (counts rise, polling stops when the read is done), the checklist card and the phone strip, and the people who never see any of it.

vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], shouldAdvanceTime: true });
vi.setSystemTime(new Date("2026-11-20T10:00:00"));
const month = currentMonth();

const NEW: OnboardingState = { step: "app", dismissed: false, hintsSeen: [], tipsOff: false, completedAt: null };
const EXISTING: OnboardingState = { step: "app", dismissed: true, hintsSeen: [], tipsOff: true, completedAt: "2026-01-01T00:00:00.000Z" };
const progress = (over: Partial<ImportProgress> = {}, gmail: Partial<ImportProgress["gmail"]> = {}): ImportProgress => ({
  gmail: { connected: true, reading: true, running: true, failed: false, errorType: null, ...gmail },
  emails: 0, purchases: 0, bills: 0, subscriptions: 0, review: 0, recent: [], ...over,
});

type Options = {
  state?: OnboardingState;
  hasData?: boolean;
  gmailConnected?: boolean;
  budgets?: unknown[];
  bills?: unknown[];
  review?: number;
  /** Answers for GET /onboarding/progress, one per call; the last one repeats. */
  progress?: ImportProgress[];
  /** POST /capture/backfill: resolve it from the test to end the read. */
  backfill?: () => Promise<Response>;
  at?: string;
};

function setup(options: Options = {}) {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  let state = options.state ?? NEW;
  let progressCalls = 0;
  const live = { hasData: options.hasData ?? false, review: options.review ?? 0 };
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url: url.pathname, body });
    const p = url.pathname;
    if (p === "/api/onboarding/progress") { const list = options.progress ?? [progress()]; return jsonResponse(list[Math.min(progressCalls++, list.length - 1)]); }
    if (p === "/api/onboarding" && method === "PATCH") { state = { ...state, ...body, ...(body.completed ? { step: "app", completedAt: "2026-11-20T10:00:00.000Z" } : {}) }; return jsonResponse(state); }
    if (p === "/api/onboarding") return jsonResponse(state);
    if (p === "/api/capture/backfill") return (options.backfill ?? (async () => jsonResponse({ processed: 3, committed: 3, quarantined: 0, fetchFailed: 0, nextPageToken: null })))();
    if (p === "/api/capture/health") return jsonResponse({ runStatus: "success", connectedAt: options.gmailConnected ?? true ? "2026-11-20T09:00:00.000Z" : null });
    if (p === "/api/trends") return jsonResponse({ month: url.searchParams.get("month"), spentCents: live.hasData ? 30000 : 0, receivedCents: 0, byCategory: live.hasData ? [{ category: "Food & Dining", totalCents: 30000 }] : [], hasData: live.hasData, biggestPurchase: null });
    if (p.endsWith("/history")) return jsonResponse({ months: [] });
    if (p.endsWith("/daily")) return jsonResponse({ days: [] });
    if (p.endsWith("/years")) return jsonResponse({ years: live.hasData ? [{ year: month.slice(0, 4), spentCents: 30000, receivedCents: 0 }] : [] });
    if (p.endsWith("/budgets")) return jsonResponse(options.budgets ?? []);
    if (p.endsWith("/bills")) return jsonResponse(options.bills ?? []);
    if (p.endsWith("/transactions")) {
      if (url.searchParams.get("reviewStatus") === "pending_review") return jsonResponse(Array.from({ length: live.review }, (_, i) => ({ id: 100 + i })));
      return jsonResponse(live.hasData ? [{ id: 1, amount: -30000, date: `${month}-02`, vendorRaw: "Chai house", category: "Food & Dining", reviewStatus: "committed", deletedAt: null, dedupGroupId: null, dedupResolution: null }] : []);
    }
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetchSpy);
  renderWithProviders(
    <Routes>
      <Route path="/" element={<Dashboard />} />
      <Route path="/setup" element={<p>THE SETUP SCREEN</p>} />
    </Routes>,
    { initialEntries: [options.at ?? "/"] },
  );
  return { calls, live, count: (path: string, method = "GET") => calls.filter((c) => c.url === path && c.method === method).length, progressCalls: () => progressCalls };
}

const phone = (on: boolean) => vi.stubGlobal("matchMedia", (query: string) => ({
  matches: on && query.includes("max-width: 699px"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
}));

beforeEach(() => act(() => setSessionUser({ id: 1, email: "s@example.com", displayName: "Sana Khan" })));
afterEach(() => { act(() => setSessionUser(null)); vi.unstubAllGlobals(); });

describe("a new person", () => {
  test("is sent to the setup screens before the dashboard", async () => {
    setup({ state: { ...NEW, step: "welcome" } });
    expect(await screen.findByText("THE SETUP SCREEN")).toBeInTheDocument();
  });

  test("who skipped the screens (step app) sees the dashboard with its first-run and the checklist", async () => {
    setup({ gmailConnected: false });
    expect(await screen.findByRole("heading", { name: /Let Gmail do the typing/ })).toBeInTheDocument();
    const card = await screen.findByRole("region", { name: "Getting set up" });
    expect(within(card).getByText("Bring your purchases in")).toBeInTheDocument();
    expect(within(card.querySelector('[data-id="connect"]') as HTMLElement).getByRole("link", { name: "Go" })).toHaveAttribute("href", "/setup?step=trust");
  });
});

describe("an existing user", () => {
  test("never sees setup: no redirect, no card, no strip, no hint, and nothing is polled", async () => {
    const s = setup({ state: EXISTING, hasData: true });
    expect(await screen.findByRole("region", { name: "Monthly spending overview" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Getting set up" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Next setup step")).not.toBeInTheDocument();
    expect(screen.queryByRole("note", { name: "Tip" })).not.toBeInTheDocument();
    expect(screen.queryByText("THE SETUP SCREEN")).not.toBeInTheDocument();
    expect(s.count("/api/onboarding/progress")).toBe(0);
    expect(s.count("/api/capture/backfill", "POST")).toBe(0);
  });
});

describe("coming back from Google (?connected=1)", () => {
  test("lands on the dashboard, saves the step, starts the read and drops the flag", async () => {
    const s = setup({ state: { ...NEW, step: "trust" }, at: "/?connected=1", progress: [progress()], backfill: () => new Promise<Response>(() => {}) });
    // Not the setup screen: the dashboard, with the live card on top and the skeleton where the month will be.
    expect(await screen.findByRole("region", { name: "Reading your NayaPay emails" })).toBeInTheDocument();
    expect(screen.queryByText("THE SETUP SCREEN")).not.toBeInTheDocument();
    expect(await screen.findByTestId("live-skeleton")).toBeInTheDocument();
    await waitFor(() => expect(s.calls.find((c) => c.method === "PATCH" && c.url === "/api/onboarding")?.body).toEqual({ step: "reading" }));
    expect(s.count("/api/capture/backfill", "POST")).toBe(1);
  });

  test("fills in as the counts rise, and stops asking once the read is done", async () => {
    let finish: (r: Response) => void = () => {};
    const s = setup({
      state: { ...NEW, step: "trust" }, at: "/?connected=1",
      progress: [
        progress({ emails: 12, purchases: 4, recent: [{ vendor: "Foodpanda", amount: 124000, kind: "spend", date: `${month}-01` }] }),
        progress({ emails: 60, purchases: 22, bills: 2, subscriptions: 1, recent: [{ vendor: "Careem", amount: 62000, kind: "spend", date: `${month}-02` }] }),
        progress({ emails: 90, purchases: 31, bills: 3, subscriptions: 2, review: 5 }, { reading: false, running: false }),
      ],
      backfill: () => new Promise<Response>((r) => { finish = r; }),
    });
    const card = await screen.findByRole("region", { name: "Reading your NayaPay emails" });
    const counts = () => within(card).getByRole("status");
    await waitFor(() => expect(counts()).toHaveTextContent("12Emails read4Purchases0Bills0Subscriptions"));
    expect(within(card).getByText("Foodpanda")).toBeInTheDocument();

    // Three seconds later the server has found more; the real dashboard has data now, so the skeleton gives way.
    s.live.hasData = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    await waitFor(() => expect(counts()).toHaveTextContent("60Emails read22Purchases2Bills1Subscriptions"));
    expect(screen.queryByTestId("live-skeleton")).not.toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Monthly spending overview" })).toBeInTheDocument();

    // The read ends (the last page comes back): the card goes, the step moves on, and nothing is polled any more.
    await act(async () => { finish(jsonResponse({ processed: 25, committed: 20, quarantined: 5, fetchFailed: 0, nextPageToken: null })); });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Reading your NayaPay emails" })).not.toBeInTheDocument());
    expect(s.calls.filter((c) => c.method === "PATCH").map((c) => c.body)).toContainEqual({ step: "app" });
    await waitFor(() => expect(s.progressCalls()).toBeGreaterThanOrEqual(3));
    const settled = s.progressCalls();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(s.progressCalls()).toBe(settled);
  });

  test("a failed read says so, with the way out, and stops", async () => {
    setup({ state: { ...NEW, step: "trust" }, at: "/?connected=1", progress: [progress({}, { reading: false, running: false, failed: true, errorType: "google_unavailable" })], backfill: () => new Promise<Response>(() => {}) });
    const alert = await screen.findByRole("alert", { name: "Reading stopped" });
    expect(within(alert).getByRole("link", { name: "Open Capture Health" })).toHaveAttribute("href", "/capture-health");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Reading your NayaPay emails" })).not.toBeInTheDocument();
  });

  test("picking a food limit makes one monthly Food plan through the budgets endpoint", async () => {
    const s = setup({ state: { ...NEW, step: "trust" }, at: "/?connected=1", progress: [progress()], backfill: () => new Promise<Response>(() => {}) });
    const card = await screen.findByRole("region", { name: "Reading your NayaPay emails" });
    await userEvent.click(within(card).getByRole("button", { name: "Rs. 25,000" }));
    await waitFor(() => expect(s.calls.find((c) => c.method === "POST" && c.url === "/api/budgets")?.body).toEqual({ category: "Food & Dining", limitAmount: 2500000, periodType: "monthly" }));
    expect(await within(card).findByText(/Food it is, Rs\. 25,000 a month/)).toBeInTheDocument();
  });
});

describe("resuming", () => {
  test("a reload mid-read (saved step reading, still unfinished) picks the read up again", async () => {
    const s = setup({ state: { ...NEW, step: "reading" }, progress: [progress({ emails: 7, purchases: 2 }, { running: false })], backfill: () => new Promise<Response>(() => {}) });
    expect(await screen.findByRole("region", { name: "Reading your NayaPay emails" })).toBeInTheDocument();
    await waitFor(() => expect(s.count("/api/capture/backfill", "POST")).toBe(1));
  });

  test("another device is already reading (lease held): this one only watches", async () => {
    const s = setup({ state: { ...NEW, step: "reading" }, progress: [progress({ emails: 7 }, { running: true })] });
    expect(await screen.findByRole("region", { name: "Reading your NayaPay emails" })).toBeInTheDocument();
    expect(s.count("/api/capture/backfill", "POST")).toBe(0);
  });
});

describe("watching a read that another device finishes", () => {
  test("polling stops, the card goes, and the step moves on", async () => {
    const s = setup({ state: { ...NEW, step: "reading" }, progress: [progress({ emails: 7 }, { running: true }), progress({ emails: 90, purchases: 30 }, { reading: false, running: false })] });
    expect(await screen.findByRole("region", { name: "Reading your NayaPay emails" })).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Reading your NayaPay emails" })).not.toBeInTheDocument());
    await waitFor(() => expect(s.calls.filter((c) => c.method === "PATCH").map((c) => c.body)).toContainEqual({ step: "app" }));
    const settled = s.progressCalls();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(s.progressCalls()).toBe(settled);
    expect(s.count("/api/capture/backfill", "POST")).toBe(0);
  });
});

describe("the checklist", () => {
  const FOOD = { id: 1, category: "Food & Dining", limitAmount: 1000000, periodType: "monthly" };
  const NOTICE_BILL = { id: 1, vendor: "K-Electric", expectedAmount: 620000, nextDueDate: "2026-12-08", source: "email" };

  test("is worked out from the data: connected, 3 to review, a plan set, bills not checked yet", async () => {
    setup({ hasData: true, gmailConnected: true, review: 3, budgets: [FOOD], bills: [NOTICE_BILL], progress: [progress({}, { reading: false, running: false })] });
    const card = await screen.findByRole("region", { name: "Getting set up" });
    const row = (id: string) => card.querySelector(`li[data-id="${id}"]`)!;
    expect(row("connect")).toHaveClass("is-done");
    expect(row("review")).not.toHaveClass("is-done");
    expect(row("review")).toHaveTextContent("Review 3 purchases");
    expect(row("plan")).toHaveClass("is-done");
    expect(row("bills")).not.toHaveClass("is-done");
    expect(within(card as HTMLElement).getByRole("img", { name: "2 of 4 done" })).toBeInTheDocument();
    expect(within(row("review") as HTMLElement).getByRole("link", { name: "Go" })).toHaveAttribute("href", "/transactions");
  });

  test("on a phone it is one slim Next up strip, not the tall card", async () => {
    phone(true);
    setup({ hasData: true, gmailConnected: true, review: 3, budgets: [FOOD], bills: [NOTICE_BILL], progress: [progress({}, { reading: false, running: false })] });
    const strip = await screen.findByLabelText("Next setup step");
    expect(within(strip).getByText("Next up")).toBeInTheDocument();
    expect(within(strip).getByText("Review 3 purchases")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Getting set up" })).not.toBeInTheDocument();
    // "Later" moves to the next open step instead of nagging about the same one.
    await userEvent.click(within(strip).getByRole("button", { name: "Later" }));
    expect(within(strip).getByText("Check your bills")).toBeInTheDocument();
  });

  test("on a phone the first-run welcome card stands alone: no Next up strip repeating it", async () => {
    phone(true);
    setup({ gmailConnected: false });
    expect(await screen.findByRole("heading", { name: /Let Gmail do the typing/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByLabelText("Next setup step")).not.toBeInTheDocument());
    expect(screen.queryByRole("region", { name: "Getting set up" })).not.toBeInTheDocument();
  });

  test("every checklist button reads Go", async () => {
    setup({ hasData: true, gmailConnected: false, review: 3, budgets: [], bills: [], progress: [progress({}, { reading: false, running: false })] });
    const card = await screen.findByRole("region", { name: "Getting set up" });
    expect(within(card).queryByRole("link", { name: "Start" })).not.toBeInTheDocument();
    expect(within(card).getAllByRole("link", { name: "Go" }).length).toBeGreaterThan(1);
  });

  test("Hide folds the card away and is saved with the account", async () => {
    const s = setup({ hasData: true, gmailConnected: true, review: 3, budgets: [FOOD], bills: [NOTICE_BILL], progress: [progress({}, { reading: false, running: false })] });
    const card = await screen.findByRole("region", { name: "Getting set up" });
    await userEvent.click(within(card).getByRole("button", { name: "Hide" }));
    expect(card.querySelector("ul")).toBeNull();
    expect(s.calls.find((c) => c.method === "PATCH")?.body).toEqual({ dismissed: true });
    expect(within(card).getByRole("button", { name: "Show" })).toBeInTheDocument();
  });

  test("when the last step ticks off it says so once, then closes setup for good", async () => {
    const s = setup({ hasData: true, gmailConnected: true, review: 1, budgets: [FOOD], bills: [{ ...NOTICE_BILL, source: "manual" }], progress: [progress({}, { reading: false, running: false })] });
    expect(await screen.findByRole("region", { name: "Getting set up" })).toBeInTheDocument();
    // The last purchase gets reviewed elsewhere; coming back to the tab re-reads the count.
    s.live.review = 0;
    act(() => { window.dispatchEvent(new Event("visibilitychange")); });
    expect(await screen.findByText("That's the setup.")).toBeInTheDocument();
    expect(s.calls.some((c) => c.method === "PATCH" && (c.body as { completed?: boolean })?.completed)).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(4500); });
    await waitFor(() => expect(s.calls.find((c) => c.method === "PATCH" && (c.body as { completed?: boolean })?.completed)).toBeTruthy());
    expect(screen.queryByText("That's the setup.")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Getting set up" })).not.toBeInTheDocument();
  });

  test("already all done on arrival: setup closes quietly, no celebration", async () => {
    const s = setup({ hasData: true, gmailConnected: true, review: 0, budgets: [FOOD], bills: [{ ...NOTICE_BILL, source: "manual" }], progress: [progress({}, { reading: false, running: false })] });
    await waitFor(() => expect(s.calls.find((c) => c.method === "PATCH" && (c.body as { completed?: boolean })?.completed)).toBeTruthy());
    expect(screen.queryByText("That's the setup.")).not.toBeInTheDocument();
  });

  test("bills found in notices count as checked once the Bills tip is taken", async () => {
    setup({ state: { ...NEW, hintsSeen: ["bills"] }, hasData: true, gmailConnected: true, review: 3, budgets: [FOOD], bills: [NOTICE_BILL], progress: [progress({}, { reading: false, running: false })] });
    const card = await screen.findByRole("region", { name: "Getting set up" });
    expect(card.querySelector('li[data-id="bills"]')).toHaveClass("is-done");
  });
});
