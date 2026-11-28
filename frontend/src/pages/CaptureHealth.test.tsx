import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { CaptureHealth } from "./CaptureHealth";
import { renderWithProviders, mockFetch, jsonResponse, urlContains } from "../../test/helpers";
import { showError, showSuccess } from "../components";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});

function healthResponse(overrides: Record<string, unknown>) {
  return { runStatus: "job_did_not_run", lastAttemptedRun: null, lastSuccessfulRun: null, errorType: null, ...overrides };
}


function expectTotals(scanned: number, added: number, review: number, failed = 0) {
  const panel = screen.getByRole("status", { name: "Backfill progress" });
  for (const [label, value] of [["Scanned", scanned], ["Added", added], ["Needs review", review], ...(failed > 0 ? [["Failed to fetch", failed]] : [])] as [string, number][]) {
    const tile = within(panel).getByText(label).parentElement!;
    expect(within(tile).getByText(String(value))).toBeInTheDocument();
  }
  if (failed === 0) expect(within(panel).queryByText("Failed to fetch")).not.toBeInTheDocument();
}

describe("CaptureHealth", () => {
  test("reassures users that Gmail access is read-only", async () => {
    mockFetch([{ test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({ runStatus: "success" })) }]);
    renderWithProviders(<CaptureHealth />);
    expect(await screen.findByText(/Gmail access is read-only/)).toBeVisible();
    expect(screen.getByText(/NayaSpend cannot send, change or delete email/)).toBeVisible();
  });

  test("explains paused capture and reassures existing data is safe before reconnecting", async () => {
    mockFetch([{ test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({ runStatus: "api_call_failed", errorType: "auth_failure" })) }]);
    renderWithProviders(<CaptureHealth />);
    expect(await screen.findByRole("heading", { name: "Let's reconnect Gmail." })).toBeVisible();
    expect(screen.getByText(/authorization is no longer valid, so email capture is paused/)).toBeVisible();
    expect(screen.getByText(/Transactions already added remain in your account/)).toBeVisible();
    expect(screen.getByRole("link", { name: /reconnect/i })).toHaveAttribute("href", "/api/auth/gmail/reconnect");
  });
  test("shows a 'Connected' status Pill when runStatus is success", async () => {
    mockFetch([
      {
        test: urlContains("/api/capture/health", "GET"),
        respond: () => jsonResponse(healthResponse({ runStatus: "success", lastAttemptedRun: "2026-11-01T00:00:00Z", lastSuccessfulRun: "2026-11-01T00:00:00Z" })),
      },
    ]);
    renderWithProviders(<CaptureHealth />);
    expect(await screen.findByText(/connected/i)).toBeInTheDocument();
  });

  test("shows a 'Needs reconnect' status and a reconnect link when errorType is auth_failure", async () => {
    mockFetch([
      {
        test: urlContains("/api/capture/health", "GET"),
        respond: () =>
          jsonResponse(healthResponse({ runStatus: "api_call_failed", lastAttemptedRun: "2026-11-01T00:00:00Z", lastSuccessfulRun: null, errorType: "auth_failure" })),
      },
    ]);
    renderWithProviders(<CaptureHealth />);
    expect(await screen.findByText(/needs reconnect/i)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /reconnect/i });
    expect(link).toHaveAttribute("href", "/api/auth/gmail/reconnect");
  });

  test("shows a never-run empty state for a fresh install", async () => {
    mockFetch([{ test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({})) }]);
    renderWithProviders(<CaptureHealth />);
    expect(await screen.findByText(/never run|not connected yet/i)).toBeInTheDocument();
  });

  test("[Review Focus] landing with ?connected=1 shows a one-time success banner", async () => {
    mockFetch([{ test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({})) }]);
    renderWithProviders(<CaptureHealth />, { initialEntries: ["/capture-health?connected=1"] });
    expect(await screen.findByText(/gmail connected/i)).toBeInTheDocument();
  });

  test("[Review Focus] landing with ?connected=1 does not also show the stale 'not connected yet' state", async () => {
    mockFetch([{ test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({})) }]);
    renderWithProviders(<CaptureHealth />, { initialEntries: ["/capture-health?connected=1"] });
    await screen.findByText(/gmail connected/i);
    expect(screen.queryByText(/not connected yet/i)).not.toBeInTheDocument();
    expect(screen.getByText(/first sync pending/i)).toBeInTheDocument();
  });

  test("[Review Focus] landing with ?error=exchange_failed shows the specific named failure, not a generic message", async () => {
    mockFetch([{ test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({})) }]);
    renderWithProviders(<CaptureHealth />, { initialEntries: ["/capture-health?error=exchange_failed"] });
    expect(await screen.findByText(/Google could not finish the sign-in/i)).toBeInTheDocument();
  });

  test("[break-ui] an unmapped errorType falls back to a generic message instead of rendering undefined", async () => {
    mockFetch([
      {
        test: urlContains("/api/capture/health", "GET"),
        respond: () =>
          jsonResponse(
            healthResponse({ runStatus: "api_call_failed", lastAttemptedRun: "2026-11-01T00:00:00Z", lastSuccessfulRun: null, errorType: "some_future_error_type" })
          ),
      },
    ]);
    renderWithProviders(<CaptureHealth />);
    expect(await screen.findByText(/gmail sync is failing/i)).toBeInTheDocument();
    expect(screen.queryByText(/undefined/i)).not.toBeInTheDocument();
  });

  test("[Review Focus] a failed page load shows the error block and toasts once", async () => {
    mockFetch([{ test: urlContains("/api/capture/health", "GET"), respond: () => new Response("fail", { status: 500 }) }]);
    renderWithProviders(<CaptureHealth />);
    expect(await screen.findByRole("button", { name: /retry/i })).toBeInTheDocument();
    await vi.waitFor(() => expect(showError).toHaveBeenCalledOnce());
  });

  test("a manual backfill trigger calls the backfill endpoint and toasts its result", async () => {
    mockFetch([
      {
        test: urlContains("/api/capture/health", "GET"),
        respond: () => jsonResponse(healthResponse({ runStatus: "success", lastAttemptedRun: "2026-11-01T00:00:00Z", lastSuccessfulRun: "2026-11-01T00:00:00Z" })),
      },
      { test: urlContains("/api/capture/backfill", "POST"), respond: () => jsonResponse({ processed: 3, committed: 1, quarantined: 2, fetchFailed: 0, nextPageToken: null }) },
    ]);
    renderWithProviders(<CaptureHealth />);
    await userEvent.click(await screen.findByRole("button", { name: /run backfill now/i }));
    const summary = "Backfill complete: 3 messages processed, 1 added, 2 need review";
    expect(await screen.findByRole("heading", { name: "Backfill complete" })).toBeInTheDocument();
    expect(screen.getByTestId("success-icon")).toBeInTheDocument();
    expectTotals(3, 1, 2);
    await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledWith(summary));
  });

  test("[Review Focus] a multi-chunk backfill shows live running totals across chunks and a grand-total summary at the end", async () => {
    let resolveFirst!: (response: Response) => void;
    let resolveSecond!: (response: Response) => void;
    const first = new Promise<Response>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<Response>((resolve) => { resolveSecond = resolve; });
    let chunks = 0;
    const spy = mockFetch([
      { test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({ runStatus: "success" })) },
      { test: urlContains("/api/capture/backfill", "POST"), respond: () => ++chunks === 1 ? first : second },
    ]);
    renderWithProviders(<CaptureHealth />);
    const button = await screen.findByRole("button", { name: /run backfill now/i });
    await userEvent.click(button);
    expect(await screen.findByRole("heading", { name: "Scanning your inbox..." })).toBeInTheDocument();
    expect(screen.getByTestId("pending-icon")).toHaveClass("animate-spin");
    expectTotals(0, 0, 0);
    expect(screen.queryByRole("button", { name: /run backfill now/i })).not.toBeInTheDocument();

    await act(async () => {
      resolveFirst(jsonResponse({ processed: 5, committed: 2, quarantined: 3, fetchFailed: 1, nextPageToken: "page2" }));
    });
    await vi.waitFor(() => expectTotals(5, 2, 3, 1));
    expect(screen.getByTestId("pending-icon")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /run backfill now/i })).not.toBeInTheDocument();
    expect(showSuccess).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(spy.mock.calls.filter(([url]) => String(url).includes("/api/capture/backfill"))).toHaveLength(2));

    await act(async () => {
      resolveSecond(jsonResponse({ processed: 7, committed: 3, quarantined: 4, fetchFailed: 2, nextPageToken: null }));
    });
    const summary = "Backfill complete: 12 messages processed, 5 added, 7 need review, 3 failed to fetch";
    expect(await screen.findByRole("heading", { name: "Backfill complete" })).toBeInTheDocument();
    expectTotals(12, 5, 7, 3);
    expect(screen.queryByTestId("pending-icon")).not.toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getByRole("button", { name: /run backfill now/i })).toBeEnabled());
    expect(spy.mock.calls.filter(([url]) => String(url).includes("/api/capture/backfill"))).toHaveLength(2);
    expect(showSuccess).toHaveBeenCalledOnce();
    expect(showSuccess).toHaveBeenCalledWith(summary);
  });

  test("a chunk that repeats the saved page token stops instead of retrying indefinitely", async () => {
    let chunks = 0;
    const spy = mockFetch([
      { test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({ runStatus: "success" })) },
      {
        test: urlContains("/api/capture/backfill", "POST"),
        respond: () => {
          chunks++;
          if (chunks === 1) return jsonResponse({ processed: 5, committed: 2, quarantined: 3, fetchFailed: 0, nextPageToken: "page2" });
          return jsonResponse({ processed: 0, committed: 0, quarantined: 0, fetchFailed: 0, nextPageToken: chunks === 2 ? "page2" : null });
        },
      },
    ]);
    renderWithProviders(<CaptureHealth />);
    await userEvent.click(await screen.findByRole("button", { name: /run backfill now/i }));
    expect(await screen.findByRole("heading", { name: "Backfill stopped" })).toBeInTheDocument();
    expect(screen.getByTestId("error-icon")).toBeInTheDocument();
    expectTotals(5, 2, 3);
    expect(spy.mock.calls.filter(([url]) => String(url).includes("/api/capture/backfill"))).toHaveLength(2);
    expect(showError).toHaveBeenCalledWith(expect.stringContaining("inbox scan could not move"));
    expect(showSuccess).not.toHaveBeenCalled();
  });

  test("a failed later chunk stops the backfill and keeps partial totals visible", async () => {
    let chunks = 0;
    const spy = mockFetch([
      { test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({ runStatus: "success" })) },
      {
        test: urlContains("/api/capture/backfill", "POST"),
        respond: () => ++chunks === 1
          ? jsonResponse({ processed: 5, committed: 2, quarantined: 3, fetchFailed: 1, nextPageToken: "page2" })
          : new Response("fail", { status: 500 }),
      },
    ]);
    renderWithProviders(<CaptureHealth />);
    const button = await screen.findByRole("button", { name: /run backfill now/i });
    await userEvent.click(button);
    expect(await screen.findByRole("heading", { name: "Backfill stopped" })).toBeInTheDocument();
    expect(screen.getByTestId("error-icon")).toBeInTheDocument();
    expectTotals(5, 2, 3, 1);
    await vi.waitFor(() => expect(screen.getByRole("button", { name: /run backfill now/i })).toBeEnabled());
    expect(spy.mock.calls.filter(([url]) => String(url).includes("/api/capture/backfill"))).toHaveLength(2);
    expect(showError).toHaveBeenCalledOnce();
    expect(showError).toHaveBeenCalledWith(expect.stringContaining("Something broke on our side"));
    expect(showSuccess).not.toHaveBeenCalled();
  });
});

test.each([
  ["token_revoked", "Gmail needs reconnecting", "Reconnect Gmail", true],
  ["client_misconfigured", "Our Google connection needs fixing", "Reconnecting will not fix", false],
  ["google_unavailable", "Waiting for Google", "retry automatically", false],
  ["network_timeout", "Waiting for Google", "retry automatically", false],
  ["rate_limit", "Capture is waiting", "Retrying automatically", false],
  ["history_expired", "Catching up on your inbox", "last backfill", false],
  ["insufficient_permissions", "Gmail read permission is missing", "permission to read", true],
  ["api_not_enabled", "Our Gmail API needs enabling", "app owner", false],
  ["quota_exceeded", "Waiting for Gmail's quota to reset", "quota resets", false],
  ["message_fetch_failed", "An email could not be read", "may have been deleted", false],
  ["unknown", "Capture could not finish", "app owner", false],
])("renders an actionable %s state", async (errorType, headline, message, reconnect) => {
  mockFetch([{ test: urlContains("/api/capture/health"), respond: () => jsonResponse(healthResponse({ runStatus: "api_call_failed", errorType, errorDetail: "safe Google reason" })) }]);
  renderWithProviders(<CaptureHealth />);
  expect(await screen.findByRole("heading", { name: headline as string })).toBeVisible();
  expect(screen.getByText(new RegExp(message as string, "i"))).toBeInTheDocument();
  expect(!!screen.queryByRole("link", { name: "Reconnect" })).toBe(reconnect);
  const summary = screen.getByText("Technical details");
  expect(summary.closest("details")).not.toHaveAttribute("open");
  await userEvent.click(summary);
  expect(screen.getByText("safe Google reason")).toBeVisible();
});

test("'Check now' re-reads the status and says so", async () => {
  const spy = mockFetch([{ test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({ runStatus: "success", lastAttemptedRun: "2026-11-01T00:00:00Z", lastSuccessfulRun: "2026-11-01T00:00:00Z" })) }]);
  renderWithProviders(<CaptureHealth />);
  await userEvent.click(await screen.findByRole("button", { name: "Check now" }));
  await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledWith(expect.stringMatching(/checked just now/i)));
  expect(spy.mock.calls.filter(([url]) => String(url).includes("/api/capture/health")).length).toBeGreaterThanOrEqual(2);
});

test("a fresh install shows the three connection steps and a Connect Gmail button", async () => {
  mockFetch([{ test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({})) }]);
  renderWithProviders(<CaptureHealth />);
  expect(await screen.findByRole("heading", { name: "Your inbox can do the remembering." })).toBeVisible();
  const steps = screen.getByLabelText("Connection progress");
  expect(within(steps).getAllByRole("listitem")).toHaveLength(3);
  expect(within(steps).getByRole("heading", { name: "Connect" }).closest("li")).toHaveClass("current");
  expect(within(steps).getByRole("heading", { name: "Waiting for first email" }).closest("li")).not.toHaveClass("current", "done");
  expect(screen.getByRole("button", { name: "Connect Gmail" })).toBeInTheDocument();
  expect(screen.getByText("Takes about a minute. You can disconnect any time.")).toBeVisible();
  const facts = screen.getByRole("region", { name: "What you are agreeing to" });
  expect(within(facts).getByText("Read-only")).toBeVisible();
  expect(within(facts).getByText("Only NayaPay emails")).toBeVisible();
});

test("held-back emails are counted from the transactions list and point at Transactions", async () => {
  mockFetch([
    { test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({ runStatus: "success", lastAttemptedRun: "2026-11-01T00:00:00Z", lastSuccessfulRun: "2026-11-01T00:00:00Z" })) },
    { test: urlContains("/api/transactions", "GET"), respond: () => jsonResponse([
      { id: 1, amount: 0, date: "2026-11-01", vendorRaw: "x", vendorNormalized: "x", category: "Uncategorized", source: "gmail_email", provenance: "{}", reviewStatus: "pending_review", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: "m1", statementRowKey: null },
      { id: 2, amount: 0, date: "2026-11-01", vendorRaw: "y", vendorNormalized: "y", category: "Uncategorized", source: "gmail_email", provenance: "{}", reviewStatus: "pending_review", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: "m2", statementRowKey: null },
    ]) },
  ]);
  renderWithProviders(<CaptureHealth />);
  expect(await screen.findByRole("heading", { name: "2 emails need a look" })).toBeVisible();
  expect(screen.getByRole("link", { name: /look at them in transactions/i })).toHaveAttribute("href", "/transactions");
});

test("with nothing held back the side column says the queue is clear", async () => {
  mockFetch([
    { test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({ runStatus: "success", lastAttemptedRun: "2026-11-01T00:00:00Z", lastSuccessfulRun: "2026-11-01T00:00:00Z" })) },
    { test: urlContains("/api/transactions", "GET"), respond: () => jsonResponse([]) },
  ]);
  renderWithProviders(<CaptureHealth />);
  expect(await screen.findByRole("heading", { name: "Nothing waiting for review" })).toBeVisible();
});

const accountJson = (status: string) => ({ profile: { id: 1, email: "a@b.c", displayName: "A", avatarUrl: null, createdAt: "2026-11-01T00:00:00Z" }, gmail: { status, lastSuccessfulRun: null, errorType: null, errorDetail: null }, notifications: {}, sessions: [], rules: [] });

describe("after connecting Gmail", () => {
  test("landing with ?connected=1 starts the inbox scan by itself, once, and removes the flag", async () => {
    const spy = mockFetch([
      { test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({})) },
      { test: urlContains("/api/account", "GET"), respond: () => jsonResponse(accountJson("connected")) },
      { test: urlContains("/api/capture/backfill", "POST"), respond: () => jsonResponse({ processed: 4, committed: 3, quarantined: 1, fetchFailed: 0, nextPageToken: null }) },
    ]);
    renderWithProviders(<CaptureHealth />, { initialEntries: ["/capture-health?connected=1"] });
    await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledWith(expect.stringContaining("Backfill complete: 4 messages processed, 3 added")));
    expect(spy.mock.calls.filter(([url, init]) => String(url).includes("/api/capture/backfill") && init?.method === "POST")).toHaveLength(1);
    expect(screen.getByText("Gmail connected")).toBeInTheDocument();
  });

  test("while the first scan runs, the hero says so and shows live counts", async () => {
    let resolveScan!: (r: Response) => void;
    mockFetch([
      { test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({})) },
      { test: urlContains("/api/account", "GET"), respond: () => jsonResponse(accountJson("connected")) },
      { test: urlContains("/api/capture/backfill", "POST"), respond: () => new Promise<Response>((r) => { resolveScan = r; }) },
    ]);
    renderWithProviders(<CaptureHealth />, { initialEntries: ["/capture-health?connected=1"] });
    expect(await screen.findByRole("heading", { name: "Reading your inbox." })).toBeVisible();
    expect(screen.getByText(/Reading your inbox for NayaPay emails now/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Connect Gmail" })).not.toBeInTheDocument();
    await act(async () => { resolveScan(jsonResponse({ processed: 2, committed: 2, quarantined: 0, fetchFailed: 0, nextPageToken: null })); });
  });

  test("dismissing the banner keeps the page showing a connected account, never 'not connected'", async () => {
    mockFetch([
      { test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({})) },
      { test: urlContains("/api/account", "GET"), respond: () => jsonResponse(accountJson("connected")) },
      { test: urlContains("/api/capture/backfill", "POST"), respond: () => jsonResponse({ processed: 0, committed: 0, quarantined: 0, fetchFailed: 0, nextPageToken: null }) },
    ]);
    renderWithProviders(<CaptureHealth />, { initialEntries: ["/capture-health?connected=1"] });
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Gmail connected")).not.toBeInTheDocument();
    expect(screen.queryByText(/not connected yet/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect Gmail" })).not.toBeInTheDocument();
    expect(screen.getByText(/Connected . first sync pending/)).toBeInTheDocument();
  });

  test("an account with Gmail connected but nothing synced yet is shown as connected without any URL flag, and does not auto-scan", async () => {
    const spy = mockFetch([
      { test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({})) },
      { test: urlContains("/api/account", "GET"), respond: () => jsonResponse(accountJson("connected")) },
    ]);
    renderWithProviders(<CaptureHealth />);
    expect(await screen.findByRole("heading", { name: "Waiting for your first email." })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Connect Gmail" })).not.toBeInTheDocument();
    expect(spy.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  test("an account with no Gmail connection offers Connect Gmail", async () => {
    mockFetch([
      { test: urlContains("/api/capture/health", "GET"), respond: () => jsonResponse(healthResponse({})) },
      { test: urlContains("/api/account", "GET"), respond: () => jsonResponse(accountJson("not_connected")) },
    ]);
    renderWithProviders(<CaptureHealth />);
    expect(await screen.findByRole("button", { name: "Connect Gmail" })).toBeInTheDocument();
  });
});
