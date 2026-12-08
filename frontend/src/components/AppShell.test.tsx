import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AppShell } from "./AppShell";
import { resetDisplayFromStorage } from "../lib/display";
import { jsonResponse } from "../../test/helpers";

type Data = {
  pending?: number;
  pairs?: number;
  bills?: { vendor: string; nextDueDate: string; expectedAmount: number }[] | "fail";
  health?: Record<string, unknown> | "fail";
  gmail?: string;
};

const iso = (offsetDays: number) => { const d = new Date(); d.setDate(d.getDate() + offsetDays); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const minutesAgo = (m: number) => new Date(Date.now() - m * 60000).toISOString();
const WORKING = { runStatus: "success", lastAttemptedRun: minutesAgo(4), lastSuccessfulRun: minutesAgo(4), errorType: null };

function pair(i: number) {
  return [1, 2].map((n) => ({ id: i * 10 + n, dedupResolution: "pending", dedupGroupId: `g${i}`, vendorRaw: "X", date: iso(0), amount: 100 }));
}

function setup(data: Data = {}, path = "/") {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/transactions") && url.includes("reviewStatus=pending_review")) return jsonResponse(Array.from({ length: data.pending ?? 0 }, (_, i) => ({ id: i })));
    if (url.includes("/api/transactions")) return jsonResponse(Array.from({ length: data.pairs ?? 0 }, (_, i) => pair(i + 1)).flat());
    if (url.includes("/api/bills")) return data.bills === "fail" || !data.bills ? (data.bills === "fail" ? jsonResponse({ error: "x" }, 500) : jsonResponse([])) : jsonResponse(data.bills.map((b, i) => ({ id: i, expectedInterval: "monthly", lastReminderSentForDueDate: null, ...b })));
    if (url.includes("/api/capture/health")) return data.health === "fail" || !data.health ? jsonResponse({ error: "x" }, 500) : jsonResponse(data.health);
    if (url.includes("/api/account")) return jsonResponse({ profile: { id: 1, email: "a@b.c", displayName: "A", avatarUrl: null, createdAt: "" }, gmail: { status: data.gmail ?? "connected", lastSuccessfulRun: null, errorType: null, errorDetail: null }, notifications: {}, sessions: [], rules: [] });
    return jsonResponse({ error: "none" }, 404);
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}><AppShell><div>page content</div></AppShell></MemoryRouter>
    </QueryClientProvider>,
  );
}
const side = () => within(screen.getByRole("navigation", { name: "Application" }));
const bare = () => render(<MemoryRouter><AppShell><div>page content</div></AppShell></MemoryRouter>);

describe("AppShell", () => {
  beforeEach(() => { localStorage.clear(); resetDisplayFromStorage(); });
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); resetDisplayFromStorage(); });

  test("renders without a query client (bare shell)", () => {
    bare();
    expect(screen.getByText("page content")).toBeInTheDocument();
    expect(side().getAllByRole("link")).toHaveLength(8);
  });

  test("renders the logo mark beside both wordmarks", () => {
    const { container } = bare();
    for (const region of ["aside", "header"]) {
      expect(container.querySelector(`${region} svg[viewBox="0 0 64 64"]`)).toBeInTheDocument();
    }
    expect(screen.getAllByText("NayaSpend")).toHaveLength(2);
  });

  test("keeps the desktop sidebar pinned to the viewport height (slot) while the sidebar itself can expand over the page", () => {
    const { container } = bare();
    expect(container.querySelector(".app-sidebar-slot")).toHaveClass("md:sticky", "md:top-0", "md:h-dvh");
    expect(container.querySelector(".app-sidebar-slot > aside.app-sidebar")).toBeInTheDocument();
  });

  test("renders its children at a non-root route", () => {
    render(<MemoryRouter initialEntries={["/transactions"]}><AppShell><div>transactions content</div></AppShell></MemoryRouter>);
    expect(screen.getByText("transactions content")).toBeInTheDocument();
  });

  test("groups Money, Coming up and Keep it right, with the current page marked", () => {
    setup({}, "/budgets");
    for (const [name, links] of [["Money", ["Dashboard", "Transactions", "Categories", "Budgets"]], ["Coming up", ["Bills", "Subscriptions"]], ["Keep it right", ["Dedup Review", "Capture Health"]]] as const) {
      const group = side().getByRole("group", { name });
      expect(within(group).getAllByRole("link").map((l) => l.textContent)).toEqual([...links]);
    }
    expect(side().getByRole("link", { name: "Budgets" })).toHaveAttribute("aria-current", "page");
    expect(side().getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("aria-current");
    expect(side().getByRole("link", { name: "Dedup Review" })).toHaveAttribute("href", "/dedup-review");
  });

  test("the Add button opens the log-a-transaction flow", () => {
    bare();
    expect(within(screen.getByRole("complementary", { name: "Sidebar" })).getByRole("link", { name: "Add transaction" })).toHaveAttribute("href", "/log-transaction");
  });

  test("sign out stays reachable from the account menu", () => {
    bare();
    expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
  });

  test("counts: 7 waiting for review, hidden at 0, 99+ above 99", async () => {
    const view = setup({ pending: 7 });
    const link = side().getByRole("link", { name: "Transactions" });
    await waitFor(() => expect(link).toHaveAccessibleDescription(/7 waiting for review/));
    expect(link).toHaveTextContent("7");
    view.unmount();

    const zero = setup({ pending: 0 });
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(side().getByRole("link", { name: "Transactions" })).not.toHaveTextContent(/\d/);
    zero.unmount();

    setup({ pending: 128 });
    await waitFor(() => expect(side().getByRole("link", { name: "Transactions" })).toHaveTextContent("99+"));
  });

  test("Dedup Review shows the number of pending pairs", async () => {
    setup({ pairs: 3 });
    const link = side().getByRole("link", { name: "Dedup Review" });
    await waitFor(() => expect(link).toHaveAccessibleDescription("3 possible duplicates"));
    expect(link).toHaveTextContent("3");
  });

  test("shows the next bill as a slim row and hides it when there are no bills", async () => {
    const view = setup({ bills: [{ vendor: "Later Co", nextDueDate: iso(20), expectedAmount: 500000 }, { vendor: "SSGC Gas", nextDueDate: iso(5), expectedAmount: 150000 }, { vendor: "Past Co", nextDueDate: iso(-3), expectedAmount: 100 }] });
    const row = await screen.findByRole("link", { name: /SSGC Gas/ });
    expect(row).toHaveAttribute("href", "/bills");
    expect(row).toHaveTextContent("Rs. 1,500.00");
    expect(screen.queryByText("Later Co")).not.toBeInTheDocument();
    expect(screen.queryByText("Past Co")).not.toBeInTheDocument();
    view.unmount();

    setup({ bills: [] });
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(screen.queryByText("Next bill")).not.toBeInTheDocument();
  });

  test("a bill due tomorrow reads 'tomorrow' and puts a due dot on Bills", async () => {
    setup({ bills: [{ vendor: "Jazz", nextDueDate: iso(1), expectedAmount: 100000 }] });
    const bills = side().getByRole("link", { name: "Bills" });
    await waitFor(() => expect(bills).toHaveAccessibleDescription("next bill tomorrow"));
    expect(screen.getByRole("link", { name: /Jazz/ })).toHaveTextContent("tomorrow");
  });

  test("capture working: one slim row with the last check", async () => {
    setup({ health: WORKING });
    const row = await screen.findByRole("link", { name: /Capture working/ });
    expect(row).toHaveAttribute("href", "/capture-health");
    expect(row).toHaveTextContent("4 min ago");
    expect(screen.queryByRole("link", { name: "Sign in to Gmail" })).not.toBeInTheDocument();
  });

  test("capture needs a sign-in: the card shows the reconnect link and a red dot on Capture Health", async () => {
    setup({ health: { runStatus: "api_call_failed", lastAttemptedRun: minutesAgo(10), lastSuccessfulRun: null, errorType: "token_revoked" }, gmail: "needs_reconnect" });
    const go = await screen.findByRole("link", { name: "Sign in to Gmail" });
    expect(go).toHaveAttribute("href", "/api/auth/gmail/reconnect");
    expect(screen.getByText("Sign in again", { selector: ".gc-nm" })).toBeInTheDocument();
    await waitFor(() => expect(side().getByRole("link", { name: "Capture Health" })).toHaveAccessibleDescription("Sign in again"));
  });

  test("an app setup problem says it is on our side and offers no button", async () => {
    setup({ health: { runStatus: "api_call_failed", lastAttemptedRun: minutesAgo(10), lastSuccessfulRun: null, errorType: "client_misconfigured" } });
    expect(await screen.findByText("App setup problem", { selector: ".gc-nm" })).toBeInTheDocument();
    expect(screen.getByText(/on our side/, { selector: ".gc-d" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Sign in to Gmail" })).not.toBeInTheDocument();
  });

  test("never connected: a Connect Gmail row", async () => {
    setup({ health: { runStatus: "job_did_not_run", lastAttemptedRun: null, lastSuccessfulRun: null, errorType: null }, gmail: "not_connected" });
    expect(await screen.findByRole("link", { name: /Connect Gmail/ })).toHaveAttribute("href", "/capture-health");
  });

  test("the navigation still renders when its endpoints fail", async () => {
    setup({ bills: "fail", health: "fail" });
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(side().getAllByRole("link")).toHaveLength(8);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/Capture working|Next bill/)).not.toBeInTheDocument();
  });

  test("the panel toggle switches the sidebar preference", async () => {
    bare();
    expect(document.documentElement.dataset.sidebar).toBe("rail");
    await userEvent.click(screen.getByRole("button", { name: "Keep sidebar open" }));
    expect(document.documentElement.dataset.sidebar).toBe("pinned");
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(document.documentElement.dataset.sidebar).toBe("rail");
  });
});

describe("AppShell on a phone", () => {
  beforeEach(() => { localStorage.clear(); resetDisplayFromStorage(); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const bar = () => within(screen.getByRole("navigation", { name: "Mobile navigation" }));

  test("the bar has four tiles with labels, and More", () => {
    bare();
    expect(bar().getAllByRole("link").map((l) => l.textContent)).toEqual(["Dashboard", "Transactions", "Budgets", "Bills"]);
    expect(bar().getByRole("button", { name: "More" })).toBeInTheDocument();
  });

  test("More opens a sheet with the groups, the cards and sign out; Escape closes it", async () => {
    setup({ pending: 2, bills: [{ vendor: "SSGC Gas", nextDueDate: iso(5), expectedAmount: 150000 }], health: WORKING });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await screen.findAllByRole("link", { name: /Capture working/ });
    await userEvent.click(bar().getByRole("button", { name: "More" }));
    const sheet = within(screen.getByRole("dialog", { name: "More" }));
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    for (const g of ["Money", "Coming up", "Keep it right"]) expect(sheet.getByRole("group", { name: g })).toBeInTheDocument();
    expect(sheet.getByRole("link", { name: "Subscriptions" })).toBeInTheDocument();
    expect(sheet.getByRole("link", { name: /SSGC Gas/ })).toBeInTheDocument();
    expect(sheet.getByRole("link", { name: /Capture working/ })).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(sheet.getByRole("link", { name: "Dedup Review" })).toHaveAttribute("href", "/dedup-review");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(bar().getByRole("button", { name: "More" })).toHaveFocus();
  });

  test("the scrim closes the sheet", async () => {
    bare();
    await userEvent.click(bar().getByRole("button", { name: "More" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.click(document.querySelector(".mscrim") as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
