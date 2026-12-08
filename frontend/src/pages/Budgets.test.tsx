import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { toast } from "sonner";
import { Budgets } from "./Budgets";
import { renderWithProviders, mockFetch, jsonResponse } from "../../test/helpers";
import { showError, showSuccess } from "../components";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});
vi.mock("sonner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("sonner")>();
  return { ...actual, toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) };
});

// The 15th of a 30-day month, so pace and the rebalance maths are the same on every run.
const MONTH = "2026-06";
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
  vi.clearAllMocks();
});
afterEach(() => vi.useRealTimers());

const b = (id: number, category: string, limitAmount: number, extra: Record<string, unknown> = {}) => ({ id, category, limitAmount, periodType: "monthly", lastAlertedThreshold: null, lastAlertedPeriodStart: null, ...extra });
const coffee = b(1, "Coffee", 10000);
const groceries = b(2, "Groceries", 1000000);
const health = b(3, "Health", 50000);
const transport = b(4, "Transport", 30000);
const utilities = b(5, "Utilities", 200000);
const all = [coffee, groceries, health, transport, utilities];

const trends = (byCategory: { category: string; totalCents: number }[], month = MONTH) => ({
  month, spentCents: byCategory.reduce((n, c) => n + c.totalCents, 0), receivedCents: 0, byCategory, hasData: byCategory.length > 0,
});
const spentNow = [
  { category: "Coffee", totalCents: 14200 }, { category: "Groceries", totalCents: 20000 }, { category: "Health", totalCents: 46000 },
  { category: "Utilities", totalCents: 50000 }, { category: "Shopping", totalCents: 12000 },
];
const tx = (id: number, vendorRaw: string, amount: number, date: string, extra: Record<string, unknown> = {}) => ({
  id, amount, date, vendorRaw, vendorNormalized: vendorRaw.toLowerCase(), category: "Coffee", source: "gmail_email", provenance: "{}",
  reviewStatus: "committed", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: null, statementRowKey: null, ...extra,
});

type Opts = { budgets?: unknown; trendsFor?: (month: string) => unknown; transactions?: unknown[]; history?: unknown[]; extra?: Parameters<typeof mockFetch>[0] };
function setup(o: Opts = {}) {
  const spy = mockFetch([
    ...(o.extra ?? []),
    { test: (u) => u.includes("/api/trends/years"), respond: () => jsonResponse({ years: [] }) },
    { test: (u) => u.includes("/api/trends/history"), respond: () => jsonResponse({ months: o.history ?? [] }) },
    { test: (u, m) => u.includes("/api/trends") && m === "GET", respond: () => jsonResponse(o.trendsFor ? o.trendsFor(MONTH) : trends(spentNow)) },
    { test: (u, m) => u.includes("/api/budgets") && m === "GET", respond: () => (o.budgets === "fail" ? new Response("fail", { status: 500 }) : jsonResponse(o.budgets ?? all)) },
    { test: (u, m) => u.includes("/api/transactions") && m === "GET", respond: () => jsonResponse(o.transactions ?? []) },
  ]);
  return spy;
}
function Where() { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output>; }
const show = (entry = "/budgets") => renderWithProviders(<><Budgets /><Where /></>, { initialEntries: [entry] });
const shelf = (name: string) => screen.findByRole("region", { name });
const card = (name: RegExp) => screen.getByRole("button", { name });
const bodies = (spy: ReturnType<typeof setup>, method: string) => spy.mock.calls.filter(([, i]) => (i?.method ?? "GET") === method).map(([u, i]) => ({ url: String(u), body: i?.body ? JSON.parse(i.body as string) : null }));
const user = () => userEvent.setup();

describe("Budgets shelves", () => {
  test("shows the skeleton, then plans on three shelves (over and almost used up, on track, not used yet)", async () => {
    setup();
    show();
    expect(screen.getByTestId("budgets-skeleton")).toBeInTheDocument();
    const needs = await shelf("Needs a look");
    expect(within(needs).getByText("Coffee")).toBeInTheDocument();
    expect(within(needs).getByText("Health")).toBeInTheDocument();
    expect(within(needs).getByText(/Rs\. 42 over · 1 almost used up/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "On track" })).getByText("Utilities")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "On track" })).getByText("Groceries")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Not used yet" })).getByText("Transport")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Rs\. \d[\d,]* left/);
  });

  test("a card has one number, and only an over plan is marked", async () => {
    setup();
    show();
    await shelf("Needs a look");
    const over = card(/^Coffee/);
    expect(over).toHaveAttribute("data-status", "over");
    expect(over.textContent!.match(/Rs\./g)).toHaveLength(1);
    expect(over).toHaveTextContent("Rs. 42over");
    expect(card(/^Health/)).toHaveAttribute("data-status", "close");
    expect(card(/^Utilities/)).toHaveAttribute("data-status", "ok");
    expect(card(/^Transport/)).toHaveAttribute("data-status", "unused");
    expect(card(/^Utilities/).textContent!.match(/Rs\./g)).toHaveLength(1);
  });

  test("spending outside a plan becomes a chip that prefills the form", async () => {
    setup();
    show();
    const unused = await shelf("Not used yet");
    await user().click(within(unused).getByRole("button", { name: "Make a plan for Shopping" }));
    const dlg = screen.getByRole("dialog", { name: "Add a plan" });
    expect(within(dlg).getByLabelText("Category")).toHaveValue("Shopping");
    expect(within(dlg).getByLabelText("Monthly plan")).toHaveValue("500");
  });

  test("the footnote counts purchases that are held out", async () => {
    setup({ transactions: [tx(1, "A", -100, `${MONTH}-02`, { reviewStatus: "pending_review" }), tx(2, "B", -100, `${MONTH}-03`, { dedupResolution: "pending" })] });
    show();
    expect(await screen.findByText("1 purchase waiting for review and 1 possible duplicate aren’t counted.")).toBeInTheDocument();
  });

  test("nothing spent yet says so", async () => {
    setup({ trendsFor: () => trends([]) });
    show();
    expect(await screen.findByText(/Nothing has been spent yet this month/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Nothing spent yet/);
  });

  test("month change asks for that month and a past month has no rebalance", async () => {
    const spy = setup();
    show();
    await shelf("Needs a look");
    expect(screen.getByRole("button", { name: "See how" })).toBeInTheDocument();
    await user().click(screen.getByRole("button", { name: "Previous month" }));
    await waitFor(() => expect(spy.mock.calls.some(([u]) => String(u).includes("/api/trends") && String(u).includes("month=2026-05"))).toBe(true));
    await shelf("Went over");
    expect(screen.queryByRole("button", { name: "See how" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/May ended/);
  });
});

describe("Budgets states", () => {
  test("a failed load shows the error with Try again, and toasts once", async () => {
    setup({ budgets: "fail" });
    show();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByText("We couldn’t load your budgets")).toBeInTheDocument();
    await waitFor(() => expect(showError).toHaveBeenCalledOnce());
  });

  test("first run suggests plans from an earlier month, one tap each", async () => {
    const spy = setup({
      budgets: [],
      history: [{ month: "2026-05", spentCents: 300000, receivedCents: 0, hasData: true, byCategory: [{ category: "Food & Dining", totalCents: 123400 }, { category: "Transfers", totalCents: 99999 }] }],
      extra: [{ test: (u, m) => u.includes("/api/budgets") && m === "POST", respond: () => jsonResponse(b(9, "Food & Dining", 150000), 201) }],
    });
    show();
    await screen.findByText("Make your first plan");
    expect(screen.queryByText("Transfers")).not.toBeInTheDocument();
    await user().click(screen.getByRole("button", { name: /Plan Rs\. 1,500 a month for Food & Dining/ }));
    await waitFor(() => expect(bodies(spy, "POST")[0]?.body).toEqual({ category: "Food & Dining", limitAmount: 150000, periodType: "monthly" }));
  });

  test("first run with nothing to base plans on still offers Pick a category", async () => {
    setup({ budgets: [], trendsFor: () => trends([]) });
    show();
    expect(await screen.findByText(/no spending from earlier months/)).toBeInTheDocument();
    await user().click(screen.getByRole("button", { name: "Pick a category" }));
    expect(screen.getByRole("dialog", { name: "Add a plan" })).toBeInTheDocument();
  });
});

describe("Budgets tip card", () => {
  const onboarding = { test: (u: string) => u.includes("/api/onboarding"), respond: () => jsonResponse({ step: "app", dismissed: false, hintsSeen: [], tipsOff: false, completedAt: null }) };

  test("stays out of the way while the first-run card says the same thing", async () => {
    setup({ budgets: [], trendsFor: () => trends([]), extra: [onboarding] });
    show();
    expect(await screen.findByText(/no spending from earlier months/)).toBeInTheDocument();
    expect(screen.queryByRole("note", { name: "Tip" })).not.toBeInTheDocument();
  });

  test("shows once there are plans", async () => {
    setup({ extra: [onboarding] });
    show();
    expect(await screen.findByRole("note", { name: "Tip" })).toHaveTextContent("Pick a limit, any limit.");
  });
});

describe("Budgets create, change, delete", () => {
  test("creating posts the amount in cents; zero is refused first", async () => {
    const spy = setup({ extra: [{ test: (u, m) => u.includes("/api/budgets") && m === "POST", respond: () => jsonResponse(b(9, "Transfers", 500000), 201) }] });
    show();
    await shelf("Needs a look");
    await user().click(screen.getByRole("button", { name: "Add a plan" }));
    const dlg = screen.getByRole("dialog", { name: "Add a plan" });
    await user().selectOptions(within(dlg).getByLabelText("Category"), "Transfers");
    await user().type(within(dlg).getByLabelText("Monthly plan"), "0");
    await user().click(within(dlg).getByRole("button", { name: "Save plan" }));
    expect(await within(dlg).findByText("Enter a limit greater than zero.")).toBeInTheDocument();
    expect(bodies(spy, "POST")).toHaveLength(0);
    await user().clear(within(dlg).getByLabelText("Monthly plan"));
    await user().type(within(dlg).getByLabelText("Monthly plan"), "5,000");
    await user().click(within(dlg).getByRole("button", { name: "Save plan" }));
    await waitFor(() => expect(bodies(spy, "POST")[0].body).toEqual({ category: "Transfers", limitAmount: 500000, periodType: "monthly" }));
    await waitFor(() => expect(showSuccess).toHaveBeenCalled());
  });

  test("a duplicate category says so in plain words", async () => {
    setup({ extra: [{ test: (u, m) => u.includes("/api/budgets") && m === "POST", respond: () => new Response("dup", { status: 409 }) }] });
    show();
    await shelf("Needs a look");
    await user().click(screen.getByRole("button", { name: "Add a plan" }));
    const dlg = screen.getByRole("dialog", { name: "Add a plan" });
    await user().selectOptions(within(dlg).getByLabelText("Category"), "Transport");
    await user().type(within(dlg).getByLabelText("Monthly plan"), "100");
    await user().click(within(dlg).getByRole("button", { name: "Save plan" }));
    expect(await within(dlg).findByText("You already have a plan for Transport. Change that one instead.")).toBeInTheDocument();
  });

  test("changing the limit patches only the limit, in cents", async () => {
    const spy = setup({ extra: [{ test: (u, m) => u.includes("/api/budgets/1") && m === "PATCH", respond: () => jsonResponse({ ...coffee, limitAmount: 25000 }) }] });
    show();
    await shelf("Needs a look");
    await user().click(card(/^Coffee/));
    const sheet = await screen.findByRole("dialog", { name: "Coffee plan" });
    await user().click(within(sheet).getByRole("button", { name: "More for Coffee" }));
    await user().click(within(sheet).getByRole("menuitem", { name: "Change limit" }));
    const dlg = screen.getByRole("dialog", { name: "Change the Coffee plan" });
    const input = within(dlg).getByLabelText("Monthly plan");
    await user().clear(input);
    await user().type(input, "250");
    await user().click(within(dlg).getByRole("button", { name: "Save plan" }));
    await waitFor(() => expect(bodies(spy, "PATCH")[0]).toEqual({ url: expect.stringContaining("/api/budgets/1"), body: { limitAmount: 25000 } }));
  });

  test("changing the category patches the category, and a duplicate is explained", async () => {
    const spy = setup({ extra: [{ test: (u, m) => u.includes("/api/budgets/1") && m === "PATCH", respond: () => new Response("dup", { status: 409 }) }] });
    show();
    await shelf("Needs a look");
    await user().click(card(/^Coffee/));
    const sheet = await screen.findByRole("dialog", { name: "Coffee plan" });
    await user().click(within(sheet).getByRole("button", { name: "More for Coffee" }));
    await user().click(within(sheet).getByRole("menuitem", { name: "Change category" }));
    const dlg = screen.getByRole("dialog", { name: "Change the Coffee plan" });
    await user().selectOptions(within(dlg).getByLabelText("Category"), "Transport");
    await user().click(within(dlg).getByRole("button", { name: "Save plan" }));
    expect(await within(dlg).findByText(/You already have a plan for Transport/)).toBeInTheDocument();
    expect(bodies(spy, "PATCH")[0].body).toEqual({ category: "Transport" });
  });

  test("deleting asks first, then calls DELETE and offers Undo", async () => {
    const spy = setup({ extra: [{ test: (u, m) => u.includes("/api/budgets/1") && m === "DELETE", respond: () => new Response(null, { status: 204 }) }, { test: (u, m) => u.includes("/api/budgets") && m === "POST", respond: () => jsonResponse(coffee, 201) }] });
    show();
    await shelf("Needs a look");
    await user().click(card(/^Coffee/));
    const sheet = await screen.findByRole("dialog", { name: "Coffee plan" });
    await user().click(within(sheet).getByRole("button", { name: "More for Coffee" }));
    await user().click(within(sheet).getByRole("menuitem", { name: "Delete this plan" }));
    expect(bodies(spy, "DELETE")).toHaveLength(0);
    const dlg = screen.getByRole("dialog", { name: "Delete this plan?" });
    await user().click(within(dlg).getByRole("button", { name: "Delete plan" }));
    await waitFor(() => expect(bodies(spy, "DELETE")).toHaveLength(1));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Deleted the Coffee plan.", expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) })));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/budgets"));
    const undo = (toast as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].action.onClick;
    undo();
    await waitFor(() => expect(bodies(spy, "POST")[0].body).toEqual({ category: "Coffee", limitAmount: 10000, periodType: "monthly" }));
  });
});

describe("Budgets rebalance", () => {
  const patchHandlers = (fail?: number) => [1, 2].map((id) => ({
    test: (u: string, m: string) => u.includes(`/api/budgets/${id}`) && m === "PATCH",
    respond: () => (fail === id ? new Response("no", { status: 500 }) : jsonResponse({ id })),
  }));

  test("is offered only when a plan is over and another has room", async () => {
    setup({ trendsFor: () => trends([{ category: "Coffee", totalCents: 5000 }]) });
    show();
    await shelf("Needs a look");
    expect(screen.queryByRole("button", { name: "See how" })).not.toBeInTheDocument();
  });

  test("shows the sentence, previews old to new limits, applies with PATCHes, and Undo puts them back", async () => {
    const spy = setup({ extra: patchHandlers() });
    show();
    await shelf("Needs a look");
    expect(screen.getByText("Coffee is running over. Moving Rs. 500 from Groceries would cover it.")).toBeInTheDocument();
    await user().click(screen.getByRole("button", { name: "See how" }));
    const dlg = screen.getByRole("dialog", { name: "Move room between plans" });
    expect(within(dlg).getByText(/Rs\. 10,000 to/)).toBeInTheDocument();
    expect(bodies(spy, "PATCH")).toHaveLength(0);
    await user().click(within(dlg).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(bodies(spy, "PATCH")).toHaveLength(2));
    const sent = Object.fromEntries(bodies(spy, "PATCH").map((p) => [p.url.match(/budgets\/(\d+)/)![1], p.body.limitAmount]));
    expect(sent).toEqual({ 1: 60000, 2: 950000 });
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining("Moved Rs. 500 between plans"), expect.anything()));
    (toast as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].action.onClick();
    await waitFor(() => expect(bodies(spy, "PATCH")).toHaveLength(4));
    const back = Object.fromEntries(bodies(spy, "PATCH").slice(2).map((p) => [p.url.match(/budgets\/(\d+)/)![1], p.body.limitAmount]));
    expect(back).toEqual({ 1: 10000, 2: 1000000 });
  });

  test("a partial failure reverts what went through and says so", async () => {
    const spy = setup({ extra: patchHandlers(1) });
    show();
    await shelf("Needs a look");
    await user().click(screen.getByRole("button", { name: "See how" }));
    await user().click(within(screen.getByRole("dialog", { name: "Move room between plans" })).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(showError).toHaveBeenCalledWith(expect.stringContaining("Nothing was changed")));
    const patches = bodies(spy, "PATCH");
    expect(patches).toHaveLength(3);
    expect(patches[2]).toEqual({ url: expect.stringContaining("/api/budgets/2"), body: { limitAmount: 1000000 } });
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("Budgets level 2", () => {
  test("opens from a card with ?plan=, shows the sentence and the email, and closes with Esc", async () => {
    setup({ budgets: [{ ...coffee, lastAlertedThreshold: "100", lastAlertedPeriodStart: `${MONTH}-01` }, ...all.slice(1)] });
    show();
    await shelf("Needs a look");
    await user().click(card(/^Coffee/));
    const sheet = await screen.findByRole("dialog", { name: "Coffee plan" });
    expect(screen.getByTestId("where")).toHaveTextContent("/budgets?plan=1");
    expect(within(sheet).getByText(/over by Rs\. 42/)).toBeInTheDocument();
    expect(within(sheet).getByText("We emailed you at 100%.")).toBeInTheDocument();
    await user().keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Coffee plan" })).not.toBeInTheDocument());
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/budgets$/);
    await waitFor(() => expect(card(/^Coffee/)).toHaveFocus());
  });

  test("a deep link opens the sheet, and the Your plans button closes it", async () => {
    setup();
    show("/budgets?plan=3");
    const sheet = await screen.findByRole("dialog", { name: "Health plan" });
    await user().click(within(sheet).getByRole("button", { name: "Your plans" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Health plan" })).not.toBeInTheDocument());
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/budgets$/);
  });

  test("an unknown ?plan is dropped", async () => {
    setup();
    show("/budgets?plan=999");
    await shelf("Needs a look");
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/budgets$/));
  });

  test("Purchases lists the biggest first and links to Transactions for the month", async () => {
    setup({ transactions: [tx(1, "Small cup", -500, `${MONTH}-02`), tx(2, "Big beans", -9000, `${MONTH}-03`), tx(3, "Medium", -3000, `${MONTH}-04`), tx(4, "Other", -1, `${MONTH}-04`, { category: "Health" }), tx(5, "Last month", -99999, "2026-05-30")] });
    show("/budgets?plan=1");
    const sheet = await screen.findByRole("dialog", { name: "Coffee plan" });
    await user().click(within(sheet).getByRole("tab", { name: "Purchases" }));
    const items = await within(sheet).findAllByRole("listitem");
    expect(items.map((li) => li.querySelector(".pv")!.textContent)).toEqual(["Big beans", "Medium", "Small cup"]);
    expect(within(sheet).getByRole("link", { name: "Open in Transactions" })).toHaveAttribute("href", `/transactions?month=${MONTH}`);
  });

  test("History compares the last three months with today's limit", async () => {
    setup({ trendsFor: () => trends([{ category: "Coffee", totalCents: 4000 }]) });
    show("/budgets?plan=1");
    const sheet = await screen.findByRole("dialog", { name: "Coffee plan" });
    await user().click(within(sheet).getByRole("tab", { name: "History" }));
    expect(await within(sheet).findByText("Compared with today’s limit of Rs. 100.")).toBeInTheDocument();
    expect(within(sheet).getAllByText("Rs. 60 under").length).toBeGreaterThan(0);
  });
});
