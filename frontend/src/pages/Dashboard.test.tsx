import { screen, waitFor, within, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { Dashboard } from "./Dashboard";
import { renderWithProviders, jsonResponse } from "../../test/helpers";
import { setSessionUser } from "../lib/session";
import { currentMonth, shiftMonth, daysIn, elapsed, monthName } from "../components/dashboard/model";
// The fixtures sit on the 1st-3rd of "this month"; on the 1st of a month the 2nd and 3rd would be in the future
// and drop out of the feed. Pin the clock mid-month (Date only, so timers and promises stay real).
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date("2026-11-20T10:00:00"));
afterAll(() => vi.useRealTimers());
const month = currentMonth();
const nextMonth = shiftMonth(month, 1);
function setup(options: { empty?: boolean; fail?: boolean; pending?: boolean; auxiliaryFail?: boolean; review?: number; limit?: number; noPlan?: boolean; bills?: object[] } = {}) {
  let fail = options.fail;
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/trends") {
      if (options.pending) return new Promise<Response>(() => {});
      if (fail) return jsonResponse({}, 500);
      return jsonResponse({
        month: url.searchParams.get("month"),
        spentCents: options.empty ? 0 : 30000,
        receivedCents: options.empty ? 0 : 60000,
        byCategory: options.empty ? [] : [{ category: "Food & Dining", totalCents: 20000 }, { category: "Transport", totalCents: 10000 }],
        hasData: !options.empty,
        biggestPurchase: options.empty ? null : { vendorRaw: "Chai house", amountCents: -20000 },
      });
    }
    if (options.auxiliaryFail) return jsonResponse({}, 500);
    if (url.pathname.endsWith("/history")) {
      const year = (url.searchParams.get("end") ?? month).slice(0, 4);
      return jsonResponse({ months: Array.from({ length: 12 }, (_, i) => ({ month: `${year}-${String(i + 1).padStart(2, "0")}`, spentCents: options.empty ? 0 : 12000 + i * 1000, receivedCents: 0, byCategory: [], hasData: !options.empty })) });
    }
    if (url.pathname.endsWith("/daily")) return jsonResponse({ days: Array.from({ length: daysIn(month) }, (_, i) => ({ date: `${url.searchParams.get("month")}-${String(i + 1).padStart(2, "0")}`, spentCents: i === 0 ? 30000 : 0, receivedCents: 0, count: i === 0 ? 2 : 0 })) });
    if (url.pathname.endsWith("/years")) return jsonResponse({ years: options.empty ? [] : [{ year: month.slice(0, 4), spentCents: 30000, receivedCents: 60000 }] });
    if (url.pathname.endsWith("/budgets")) return jsonResponse(options.noPlan ? [] : [{ id: 1, category: "Food & Dining", limitAmount: options.limit ?? 25000, periodType: "monthly" }]);
    // due next month, so the greeting's "bill due soon" case never depends on today's date
    if (url.pathname.endsWith("/bills")) return jsonResponse(options.bills ?? [{ id: 1, vendor: "Electricity", expectedAmount: 50000, nextDueDate: `${nextMonth}-28` }]);
    if (url.pathname.endsWith("/transactions")) {
      if (url.searchParams.get("reviewStatus") === "pending_review") return jsonResponse(Array.from({ length: options.review ?? 0 }, (_, i) => ({ id: 100 + i })));
      return jsonResponse(options.empty ? [] : [
        { id: 1, amount: -20000, date: `${month}-01`, vendorRaw: "Chai house", category: "Food & Dining", reviewStatus: "committed", deletedAt: null, dedupGroupId: null, dedupResolution: null },
        { id: 2, amount: -10000, date: `${month}-02`, vendorRaw: "Ride home", category: "Transport", reviewStatus: "committed", deletedAt: null, dedupGroupId: null, dedupResolution: null },
        { id: 3, amount: -99999, date: `${month}-03`, vendorRaw: "Discarded duplicate", category: "Transport", reviewStatus: "committed", dedupResolution: "discarded" },
      ]);
    }
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetch);
  renderWithProviders(<Dashboard />);
  return { fetch, recover: () => { fail = false; } };
}
const overview = () => screen.findByRole("region", { name: "Monthly spending overview" });
async function openMenuItem(name: string) {
  await userEvent.click(await screen.findByRole("button", { name: "More actions" }));
  await userEvent.click(screen.getByRole("menuitem", { name }));
}
afterEach(() => act(() => setSessionUser(null)));

describe("Dashboard", () => {
  test("respects reduced motion and live preference changes", async () => {
    const listeners: (() => void)[] = [];
    const media = { matches: true, addEventListener: vi.fn((_event: string, fn: () => void) => { listeners.push(fn); }), removeEventListener: vi.fn() };
    vi.stubGlobal("matchMedia", () => media);
    setup();
    await overview();
    expect(document.querySelector(".ns-dashboard")).toHaveAttribute("data-reduced-motion", "true");
    media.matches = false;
    fireEvent(window, new Event("change"));
    act(() => listeners.forEach((fn) => fn()));
    await waitFor(() => expect(document.querySelector(".ns-dashboard")).toHaveAttribute("data-reduced-motion", "false"));
  });
  test("shows loading skeleton", () => {
    setup({ pending: true });
    expect(screen.getByTestId("dashboard-skeleton")).toBeInTheDocument();
  });
  test("recovers from an error using retry", async () => {
    const s = setup({ fail: true });
    await screen.findByRole("alert");
    s.recover();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await overview()).toBeInTheDocument();
  });
  test("first run leads with Gmail, keeps the art, and offers a statement or a typed purchase as the other ways", async () => {
    setup({ empty: true });
    expect(await screen.findByRole("heading", { name: /Welcome/ })).toBeInTheDocument();
    // Gmail first, through the setup's trust step (not straight to Google).
    expect(screen.getByRole("link", { name: "Connect Gmail" })).toHaveAttribute("href", "/setup?step=trust");
    expect(screen.getByRole("link", { name: "Upload a statement" })).toHaveAttribute("href", "/statement-upload");
    expect(screen.getByRole("link", { name: "Add a purchase by hand" })).toHaveAttribute("href", "/log-transaction");
    const links = screen.getAllByRole("link").map((l) => l.textContent);
    expect(links.indexOf("Connect Gmail")).toBeLessThan(links.indexOf("Upload a statement"));
    expect(screen.getByAltText("A wallet beside an empty calendar").getAttribute("src")).toContain("empty-month-t.webp");
  });
  test("one-line greeting names the person, highlights one figure and ends with a status emoji", async () => {
    act(() => setSessionUser({ id: 1, email: "m@example.com", displayName: "Muhammad Ali" }));
    setup();
    const h1 = await screen.findByRole("heading", { level: 1, name: /Rs\. 50 left/ });
    expect(h1).toHaveTextContent(/^Good (morning|afternoon|evening|night), Muhammad\.|^Still up, Muhammad\?/);
    expect(h1.querySelector(".nd-name")).toHaveTextContent("Muhammad");
    expect(h1.querySelector("mark")).toHaveTextContent("Rs. 50 left");
    expect(h1).toHaveTextContent("and you’re on track.");
    expect(h1.querySelector(".nd-emoji")).toHaveTextContent("🌿");
    expect(h1.querySelector(".nd-emoji")).toHaveAttribute("aria-hidden", "true");
  });
  test("the month ruler shows each month's spending, ahead months can't be picked, and Back returns", async () => {
    const { fetch } = setup();
    await overview();
    const ruler = screen.getByRole("listbox", { name: "Month" });
    expect(within(ruler).getByRole("option", { selected: true })).toHaveAccessibleName(new RegExp(`^${monthName(month)} ${month.slice(0, 4)}`));
    const target = shiftMonth(month, -1);
    const option = await within(ruler).findByRole("option", { name: new RegExp(`^${monthName(target)} ${target.slice(0, 4)}, Rs\\. [\\d,]+ spent`) });
    await userEvent.click(option);
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => String(u).includes(`month=${target}`))).toBe(true));
    expect(await screen.findByText(`Spent in ${monthName(target)} ${target.slice(0, 4)}`)).toBeInTheDocument();
    expect(within(ruler).queryByRole("option", { name: new RegExp(`^${monthName(nextMonth)}`) })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: `Back to ${monthName(month)}` }));
    await waitFor(() => expect(within(ruler).getByRole("option", { selected: true })).toHaveAccessibleName(new RegExp(`^${monthName(month)}`)));
    ruler.focus();
    await userEvent.keyboard("{ArrowLeft}");
    await waitFor(() => expect(within(ruler).getByRole("option", { selected: true })).toHaveAccessibleName(new RegExp(`^${monthName(target)}`)));
    expect(screen.getByRole("button", { name: "Next month" })).toBeEnabled();
  });
  test("hero stats: three linked columns and a left-to-spend bar", async () => {
    setup();
    const card = await overview();
    expect(within(card).getByText(/Spent so far in/)).toBeInTheDocument();
    const spending = within(card).getByRole("link", { name: /Spending/ });
    expect(spending).toHaveAttribute("href", "/transactions");
    expect(spending).toHaveTextContent("Rs. 300");
    expect(spending).toHaveTextContent("Rs. 50 left in your plan, before bills");
    await waitFor(() => expect(spending).toHaveTextContent(/About the same as \w+ by day 20/));
    const coming = within(card).getByRole("link", { name: /Coming up/ });
    expect(coming).toHaveAttribute("href", "/bills");
    expect(coming).toHaveTextContent("Nothing due before month end. Enjoy it.");
    expect(coming).toHaveTextContent("Bills and subscriptions all settled");
    const money = within(card).getByRole("link", { name: /Money in/ });
    expect(money).toHaveAttribute("href", "/transactions");
    expect(money).toHaveTextContent("Rs. 600");
    expect(money).toHaveTextContent("Rs. 300 kept so far");
    expect(money).toHaveTextContent("Counted from received payments");
    const foot = within(card).getByRole("link", { name: /Left to spend after bills/ });
    expect(foot).toHaveAttribute("href", "/budgets");
    expect(foot).toHaveTextContent("Rs. 50");
    expect(card.querySelector(".nd-ring")).toBeNull();
    expect(within(card).queryByText(/Next bill:/)).not.toBeInTheDocument();
    expect(within(card).queryByText("Plan used")).not.toBeInTheDocument();
  });
  test("bills and subscriptions still due come off the bar and show as coming up", async () => {
    setup({ limit: 40000, bills: [{ id: 1, vendor: "Electricity", expectedAmount: 5000, nextDueDate: `${month}-28` }] });
    const card = await overview();
    const coming = within(card).getByRole("link", { name: /Coming up/ });
    expect(coming).toHaveTextContent("Rs. 50");
    expect(coming).toHaveTextContent("Electricity, Rs. 50 on 28 Nov");
    expect(coming).toHaveTextContent("1 item before month end");
    expect(within(card).getByRole("link", { name: /Left to spend after bills/ })).toHaveTextContent("Rs. 150");
    expect(await screen.findByRole("heading", { level: 1, name: /Rs\. 150 left/ })).toBeInTheDocument();
  });
  test("over the plan reads calmly as over", async () => {
    setup({ limit: 20000, bills: [{ id: 1, vendor: "Electricity", expectedAmount: 5000, nextDueDate: `${month}-28` }] });
    const card = await overview();
    expect(within(card).getByRole("link", { name: /Left to spend after bills/ })).toHaveTextContent("Rs. 50 over");
  });
  test("with no plan the bar asks for one, and the three columns still show", async () => {
    setup({ noPlan: true });
    const card = await overview();
    const foot = within(card).getByRole("link", { name: /Left to spend/ });
    expect(foot).toHaveAttribute("href", "/budgets");
    expect(foot).toHaveTextContent("Set a plan to see it");
    expect(within(card).getByRole("link", { name: /Spending/ })).toHaveTextContent("No plan set");
    expect(within(card).getByRole("link", { name: /Coming up/ })).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /Money in/ })).toBeInTheDocument();
  });
  test("a past month shows its final state with no coming up", async () => {
    setup();
    await overview();
    const target = shiftMonth(month, -1);
    await userEvent.click(await within(screen.getByRole("listbox", { name: "Month" })).findByRole("option", { name: new RegExp(`^${monthName(target)} ${target.slice(0, 4)}`) }));
    await screen.findByText(`Spent in ${monthName(target)} ${target.slice(0, 4)}`);
    const card = await overview();
    expect(within(card).queryByRole("link", { name: /Coming up/ })).not.toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /Left over/ })).toHaveTextContent("Rs. 50");
  });
  test("purchases awaiting review get one clear line in the card", async () => {
    setup({ review: 2 });
    expect(await screen.findByText("2 purchases to review.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Review" })).toHaveAttribute("href", "/transactions");
  });
  test("tabs switch with arrow keys, keep one panel and show a headline strip", async () => {
    setup();
    const first = await screen.findByRole("tab", { name: "Everyday" });
    expect(first).toHaveAttribute("aria-selected", "true");
    first.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Categories" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("1 plan")).toBeInTheDocument();
    await userEvent.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Bills" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  });
  test("categories show a compact donut whose legend carries plan progress, and focus reads a category out", async () => {
    setup();
    await userEvent.click(await screen.findByRole("tab", { name: "Categories" }));
    expect(screen.getByRole("img", { name: /Spending by category: Rs\. 300\.00 across 2 categories/ })).toBeInTheDocument();
    const food = screen.getByRole("button", { name: /Food & Dining/ });
    expect(food).toHaveTextContent("80% of Rs. 250");
    expect(food).toHaveTextContent("Rs. 50.00 left");
    expect(screen.getByRole("button", { name: /Transport/ })).toHaveTextContent("33% of spending");
    act(() => food.focus());
    const mid = document.querySelector(".nd-mid") as HTMLElement;
    expect(mid).toHaveTextContent("Food & Dining");
    expect(mid).toHaveTextContent("80% of plan");
    act(() => food.blur());
    expect(mid).toHaveTextContent("Spent in 2 categories");
  });
  test("days tab shows pace bars and the chosen day's purchases", async () => {
    setup();
    await userEvent.click(await screen.findByRole("tab", { name: "Days" }));
    const gone = elapsed(month);
    expect(await screen.findByText(`1 of ${gone} ${gone === 1 ? "day" : "days"}`)).toBeInTheDocument();
    const day1 = screen.getByRole("button", { name: `1 ${monthName(month)}: Rs. 300.00 spent` });
    await userEvent.click(day1);
    expect(day1).toHaveAttribute("aria-pressed", "true");
    const detail = screen.getByRole("heading", { level: 3, name: new RegExp(`1 ${monthName(month)}$`) }).parentElement!;
    expect(within(detail).getByText("Chai house")).toBeInTheDocument();
  });
  test("bills tab groups reminders by when they fall due, with totals", async () => {
    setup();
    await userEvent.click(await screen.findByRole("tab", { name: "Bills" }));
    expect(screen.getByRole("region", { name: "This week" })).toHaveTextContent("Nothing due");
    const due = [screen.getByRole("region", { name: "Next two weeks" }), screen.getByRole("region", { name: "Later" })].find((g) => within(g).queryByText("Electricity"))!;
    expect(due).toHaveTextContent("Rs. 500.00");
    expect(screen.getByText(/These are reminders, not confirmed payments/)).toBeInTheDocument();
  });
  test("the everyday feed excludes discarded duplicates and highlights newest", async () => {
    setup();
    const heading = await screen.findByRole("heading", { name: "The everyday things." });
    const feed = heading.closest(".nd-feed") as HTMLElement;
    expect(await within(feed).findByText("Ride home")).toBeInTheDocument();
    expect(feed.querySelector(".ns-newest")).toHaveTextContent("Ride home");
    expect(within(feed).queryByText("Discarded duplicate")).not.toBeInTheDocument();
  });
  test("comparison opens from the menu, loads the previous month and supports choosing another", async () => {
    const { fetch } = setup();
    await overview();
    await openMenuItem("Compare months");
    const panel = screen.getByRole("region", { name: "Compare months" });
    expect(await within(panel).findByText("What changed by category")).toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => String(u).includes(`month=${shiftMonth(month, -1)}`))).toBe(true);
    fireEvent.change(within(panel).getByLabelText("Compare with"), { target: { value: "2024-02" } });
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => String(u).includes("month=2024-02"))).toBe(true));
    await userEvent.click(within(panel).getByRole("button", { name: "Close comparison" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Compare months" })).not.toBeInTheDocument());
  });
  test("keeps share recap and quick action routes in the header", async () => {
    setup();
    expect(await screen.findByRole("link", { name: "+ Add transaction" })).toHaveAttribute("href", "/log-transaction");
    await overview();
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Upload statement" })).toHaveAttribute("href", "/statement-upload");
    expect(screen.getByRole("menuitem", { name: "Budgets" })).toHaveAttribute("href", "/budgets");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await openMenuItem("Share your month");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
  test("auxiliary failures remain explicit and do not block the summary", async () => {
    setup({ auxiliaryFail: true });
    await overview();
    expect(screen.getByRole("button", { name: "Retry budgets" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry transactions" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Days" }));
    expect(screen.getByRole("button", { name: "Retry day totals" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Bills" }));
    expect(screen.getAllByRole("button", { name: "Retry bills" }).length).toBeGreaterThan(0);
  });
});
