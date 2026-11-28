import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useLocation } from "react-router-dom";
import { Transactions } from "./Transactions";
import { renderWithProviders, jsonResponse } from "../../test/helpers";
import { showError } from "../components";
import type { Budget, Transaction } from "../types/transaction";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});

// "Today" is fixed so day headings ("Yesterday") and the current month do not depend on the real date.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-28T10:00:00"));
  vi.mocked(showError).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function tx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 1, amount: -125000, date: "2026-11-27", vendorRaw: "Starbucks", vendorNormalized: "starbucks", category: "Food & Dining", source: "gmail_email",
    provenance: "{}", reviewStatus: "committed", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: null, statementRowKey: null,
    ...overrides,
  };
}

const STARBUCKS = tx();
const CARREFOUR = tx({ id: 2, amount: -420000, vendorRaw: "Carrefour", vendorNormalized: "carrefour", category: "Groceries" });
const DARAZ = tx({ id: 3, amount: -89900, date: "2026-11-26", vendorRaw: "Daraz", vendorNormalized: "daraz", category: "Uncategorized", reviewStatus: "pending_review" });
const TRANSFER = tx({ id: 4, amount: -600000, date: "2026-11-25", vendorRaw: "Transfer to 1234567890123456 Ali", vendorNormalized: "transfer", category: "Transfers", source: "statement_import" });
const SALARY = tx({ id: 5, amount: 9000000, date: "2026-11-25", vendorRaw: "Salary", vendorNormalized: "salary", category: "Transfers" });
const OLDER_STARBUCKS = tx({ id: 6, amount: -90000, date: "2026-11-10" });
const OCTOBER = tx({ id: 7, amount: -50000, date: "2026-10-15", vendorRaw: "Imtiaz", vendorNormalized: "imtiaz", category: "Groceries" });
const BASE = [STARBUCKS, CARREFOUR, DARAZ, TRANSFER, SALARY, OLDER_STARBUCKS, OCTOBER];
const NO_REVIEW = BASE.filter((t) => t.id !== 3);
const PLANS: Budget[] = [{ id: 1, category: "Food & Dining", limitAmount: 1000000, periodType: "monthly", lastAlertedThreshold: null, lastAlertedPeriodStart: null }];

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
type ApiOptions = { budgets?: Budget[] | "fail"; write?: (call: Call) => Response | undefined; list?: () => Response };

/** A small stand-in for the backend: lists, and applies the writes the page makes so refetches see them. */
function installApi(initial: Transaction[], options: ApiOptions = {}) {
  const db = initial.map((t) => ({ ...t }));
  const calls: Call[] = [];
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "GET" && url.includes("/api/budgets")) return options.budgets === "fail" ? jsonResponse({ error: { code: "bad", message: "Plans broke" } }, 400) : jsonResponse(options.budgets ?? []);
    if (method === "GET" && url.includes("/api/transactions")) return options.list ? options.list() : jsonResponse(db);
    const call: Call = { url, method, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const custom = options.write?.(call);
    if (custom) return custom;
    const m = url.match(/\/api\/transactions\/(\d+)(?:\/([a-z-]+))?/);
    const row = m && db.find((t) => t.id === Number(m[1]));
    if (!m || !row) throw new Error(`installApi: unhandled ${method} ${url}`);
    const part = m[2];
    if (method === "PATCH" && part === "category") { row.category = String(call.body?.category); row.suggestion = null; return jsonResponse({ id: row.id, category: row.category }); }
    if (method === "PATCH") { Object.assign(row, call.body); return jsonResponse(row); }
    if (method === "DELETE" && part === "suggestion") { row.suggestion = null; row.suggestionStatus = "dismissed"; return jsonResponse({ suggestion: null }); }
    if (part === "resolve-review") { if (call.body?.action === "reject") { db.splice(db.indexOf(row), 1); return jsonResponse({ resolved: "reject", matched: false }); } row.reviewStatus = "committed"; return jsonResponse({ resolved: "commit", matched: false }); }
    if (part === "resolve-dedup") {
      const action = call.body?.action;
      for (const other of db.filter((t) => t.dedupGroupId && t.dedupGroupId === row.dedupGroupId)) {
        if (action === "kept") { if (other.id === row.id) other.dedupResolution = "kept"; else db.splice(db.indexOf(other), 1); }
        else other.dedupResolution = "confirmed_distinct";
      }
      return jsonResponse({ resolved: action });
    }
    throw new Error(`installApi: unhandled ${method} ${url}`);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return { db, calls, fetchSpy, writes: (method: string, fragment: string) => calls.filter((c) => c.method === method && c.url.includes(fragment)) };
}

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.search}</output>;
}
const search = () => new URLSearchParams(screen.getByTestId("where").textContent ?? "");

function renderPage(path = "/transactions") {
  return renderWithProviders(<><Transactions /><Where /></>, { initialEntries: [path] });
}
const list = () => screen.getByRole("listbox", { name: "Purchases" });
const row = (name: string | RegExp) => within(list()).getAllByText(name)[0];
const detail = (name: string) => screen.getByRole("region", { name: `Purchase details: ${name}` });
async function ready(path?: string) {
  renderPage(path);
  await screen.findByRole("listbox", { name: "Purchases" });
}

describe("Transactions", () => {
  /* ---------- loading, error, first run ---------- */
  test("shows a skeleton shaped like the page while loading, then the list", async () => {
    installApi(BASE);
    renderPage();
    const skeleton = screen.getByTestId("transactions-skeleton");
    expect(skeleton).toHaveAttribute("role", "status");
    expect(screen.getByRole("link", { name: "+ Add transaction" })).toBeInTheDocument(); // the header is already there
    expect(await screen.findByRole("listbox", { name: "Purchases" })).toBeInTheDocument();
    expect(screen.queryByTestId("transactions-skeleton")).not.toBeInTheDocument();
  });

  test("a failed load keeps the header, says what happened, and Try again loads the page", async () => {
    let fail = true;
    installApi(BASE, { list: () => (fail ? jsonResponse({ error: { code: "bad", message: "Nope nope" } }, 400) : jsonResponse(BASE)) });
    renderPage();
    expect(await screen.findByText("We couldn’t load your purchases.")).toBeInTheDocument();
    expect(screen.getByText(/Nope nope/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "+ Add transaction" })).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("listbox", { name: "Purchases" })).toBeInTheDocument();
  });

  test("first run: the welcome on the left and the three ways purchases arrive on the right, with no ruler", async () => {
    installApi([]);
    renderPage();
    expect(await screen.findByText("Your first purchase has a home here.")).toBeInTheDocument();
    expect(screen.getByText("Three ways purchases arrive")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connect Gmail" })).toHaveAttribute("href", "/capture-health");
    expect(screen.getByRole("link", { name: "Upload statement" })).toHaveAttribute("href", "/statement-upload");
    for (const link of screen.getAllByRole("link", { name: "+ Add transaction" })) expect(link).toHaveAttribute("href", "/log-transaction");
    expect(screen.queryByRole("listbox", { name: "Month" })).not.toBeInTheDocument();
  });

  test("the header menu holds Upload statement and Dedup review", async () => {
    installApi(BASE);
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Upload statement" })).toHaveAttribute("href", "/statement-upload");
    expect(screen.getByRole("menuitem", { name: "Dedup review" })).toHaveAttribute("href", "/dedup-review");
  });

  /* ---------- the list ---------- */
  test("groups purchases by day with day totals, held rows out of the totals, and money in marked", async () => {
    installApi(BASE);
    await ready();
    const yesterday = screen.getByRole("group", { name: "Yesterday" });
    expect(within(yesterday).getByText("Rs. 5,450")).toBeInTheDocument();
    expect(within(yesterday).getByText("Starbucks")).toBeInTheDocument();
    const thursday = screen.getByRole("group", { name: "Thu 26 Nov" });
    expect(within(thursday).getByText("Daraz")).toBeInTheDocument();
    expect(within(thursday).getByText("Needs review")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Wed 25 Nov" })).getByText("+Rs. 90,000")).toBeInTheDocument();
    expect(screen.getByText(/6 of 6 purchases · Rs\. 12,350/)).toBeInTheDocument();
    expect(within(list()).getByText(/6 purchases · Rs. 12,350/).closest('.tx-foot')).toHaveTextContent("That's all for November");
  });

  test("statement names stay masked in the list, the detail, search results and the category top three", async () => {
    installApi(BASE);
    await ready("/transactions?month=2026-11&id=4");
    expect(within(list()).getByText("Transfer to ••••3456 Ali")).toBeInTheDocument();
    expect(detail("Transfer to ••••3456 Ali")).toBeInTheDocument();
    expect(within(detail("Transfer to ••••3456 Ali")).getAllByText("Transfer to ••••3456 Ali").length).toBeGreaterThan(1); // heading + top three
    await userEvent.type(screen.getByRole("combobox", { name: "Search purchases" }), "1234");
    expect(screen.queryByText(/1234567890123456/)).not.toBeInTheDocument();
  });

  test("selecting a row opens its detail and puts the month and id in the URL", async () => {
    installApi(BASE);
    await ready();
    await userEvent.click(row("Starbucks"));
    const panel = detail("Starbucks");
    expect(within(panel).getByRole("heading", { name: "Starbucks" })).toBeInTheDocument();
    expect(within(panel).getByText("Friday, 27 Nov 2026")).toBeInTheDocument();
    expect(within(panel).getByText(/From a NayaPay email on 27 Nov/)).toBeInTheDocument();
    expect(search().get("id")).toBe("1");
    expect(search().get("month")).toBe("2026-11");
  });

  test("on load the first purchase that needs a look is selected; ?id and ?month restore a place", async () => {
    installApi(BASE);
    await ready();
    expect(detail("Daraz")).toBeInTheDocument();
    expect(search().get("id")).toBe("3");
  });

  test("a link with ?month and ?id opens that purchase, and an unknown id falls back to the overview", async () => {
    installApi(BASE);
    await ready("/transactions?month=2026-11&id=1");
    expect(detail("Starbucks")).toBeInTheDocument();
  });

  test("an id that does not exist is dropped from the URL and the month overview shows", async () => {
    installApi(NO_REVIEW);
    await ready("/transactions?month=2026-11&id=999");
    expect(await screen.findByText("November so far")).toBeInTheDocument();
    await waitFor(() => expect(search().get("id")).toBeNull());
  });

  /* ---------- the detail: context ---------- */
  test("the context blocks show this merchant's history and the category plan", async () => {
    installApi(BASE, { budgets: PLANS });
    await ready("/transactions?month=2026-11&id=1");
    const panel = detail("Starbucks");
    const merchant = within(panel).getByRole("region", { name: "At this merchant" });
    expect(within(merchant).getByText("this is #2")).toBeInTheDocument();
    expect(within(merchant).getByText("Rs. 2,150")).toBeInTheDocument();
    const category = await within(panel).findByRole("region", { name: "In Food & Dining this month" });
    expect(await within(category).findByText("left")).toBeInTheDocument();
    expect(within(category).getByText(/of Rs\. 10,000/)).toBeInTheDocument();
    expect(category.querySelector(".tx-share")?.textContent).toMatch(/This is \d+% of your Food & Dining in November\./);
  });

  test("a category without a plan points to Budgets; a failed plans request offers Retry", async () => {
    installApi(BASE, { budgets: [] });
    await ready("/transactions?month=2026-11&id=2");
    const link = await screen.findByRole("link", { name: /Set one in Budgets/ });
    expect(link).toHaveAttribute("href", "/budgets");
    expect(screen.getByText(/No plan for Groceries/)).toBeInTheDocument();
  });

  test("when plans cannot load the category block says so and Retry asks again", async () => {
    const api = installApi(BASE, { budgets: "fail" });
    await ready("/transactions?month=2026-11&id=2");
    expect(await screen.findByText(/Plans unavailable/)).toBeInTheDocument();
    const before = api.fetchSpy.mock.calls.filter(([u]) => String(u).includes("/api/budgets")).length;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(api.fetchSpy.mock.calls.filter(([u]) => String(u).includes("/api/budgets")).length).toBeGreaterThan(before));
  });

  test("a first visit and a category with no other purchases say so", async () => {
    installApi([DARAZ, SALARY]);
    await ready("/transactions?month=2026-11&id=3");
    const panel = detail("Daraz");
    expect(within(panel).getByText("First visit on record.")).toBeInTheDocument();
    expect(within(panel).getByText("No other purchases here yet.")).toBeInTheDocument();
    expect(within(panel).getByText("Nothing counted yet.")).toBeInTheDocument();
  });

  test("a similar purchase in the context block jumps to that purchase", async () => {
    installApi(BASE);
    await ready("/transactions?month=2026-11&id=1");
    const merchant = within(detail("Starbucks")).getByRole("region", { name: "At this merchant" });
    await userEvent.click(within(merchant).getByRole("button", { name: /10 Nov/ }));
    expect(detail("Starbucks")).toBeInTheDocument();
    expect(search().get("id")).toBe("6");
  });

  /* ---------- category chips ---------- */
  test("a category chip saves at once with the PATCH body, and stays", async () => {
    const api = installApi(BASE);
    await ready("/transactions?month=2026-11&id=1");
    const chips = within(within(detail("Starbucks")).getByRole("group", { name: "Category" }));
    expect(chips.getByRole("button", { name: "Food & Dining" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(chips.getByRole("button", { name: "Groceries" }));
    expect(chips.getByRole("button", { name: "Groceries" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(api.writes("PATCH", "/1/category")).toHaveLength(1));
    expect(api.writes("PATCH", "/1/category")[0].body).toEqual({ category: "Groceries" });
    expect(await within(detail("Starbucks")).findByText("Saved")).toBeInTheDocument();
    expect(chips.getByRole("button", { name: "Groceries" })).toHaveAttribute("aria-pressed", "true");
  });

  test("a category chip rolls back when saving fails, and says so", async () => {
    installApi(BASE, { write: () => jsonResponse({ error: { code: "bad", message: "Could not save that" } }, 400) });
    await ready("/transactions?month=2026-11&id=1");
    const chips = within(within(detail("Starbucks")).getByRole("group", { name: "Category" }));
    await userEvent.click(chips.getByRole("button", { name: "Health" }));
    expect(await within(detail("Starbucks")).findByRole("alert")).toHaveTextContent(/Could not save that.*undone/);
    expect(chips.getByRole("button", { name: "Food & Dining" })).toHaveAttribute("aria-pressed", "true");
    expect(chips.getByRole("button", { name: "Health" })).toHaveAttribute("aria-pressed", "false");
    expect(showError).toHaveBeenCalledWith(expect.stringContaining("Could not save that"));
  });

  test("custom categories in the data appear as chips next to the canonical ones", async () => {
    installApi([...BASE, tx({ id: 20, vendorRaw: "Gym", vendorNormalized: "gym", category: "Fitness", date: "2026-11-03" })]);
    await ready("/transactions?month=2026-11&id=1");
    const chips = within(within(detail("Starbucks")).getByRole("group", { name: "Category" }));
    expect(chips.getByRole("button", { name: "Fitness" })).toBeInTheDocument();
    expect(chips.getByRole("button", { name: "Utilities" })).toBeInTheDocument();
  });

  /* ---------- the review card ---------- */
  test("Confirm commits the purchase, recounts the header and folds the card away", async () => {
    const api = installApi(BASE);
    await ready();
    expect(screen.getByRole("button", { name: /1 to review/ })).toBeInTheDocument();
    expect(screen.getByText("🧾")).toBeInTheDocument();
    await userEvent.click(within(detail("Daraz")).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(api.writes("POST", "/3/resolve-review")).toHaveLength(1));
    expect(api.writes("POST", "/3/resolve-review")[0].body).toEqual({ action: "commit" });
    expect(await screen.findByText(/All counted/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /to review/ })).not.toBeInTheDocument();
    expect(screen.getByText("🌿")).toBeInTheDocument();
    await waitFor(() => expect(within(detail("Daraz")).queryByRole("article")).not.toBeInTheDocument());
  });

  test("Not my purchase asks once, then rejects the capture and it leaves the list", async () => {
    const api = installApi(BASE);
    await ready();
    await userEvent.click(within(detail("Daraz")).getByRole("button", { name: "Not my purchase" }));
    expect(api.writes("POST", "/3/resolve-review")).toHaveLength(0);
    await userEvent.click(within(detail("Daraz")).getByRole("button", { name: "Keep it" }));
    expect(within(detail("Daraz")).getByRole("button", { name: "Not my purchase" })).toBeInTheDocument();
    await userEvent.click(within(detail("Daraz")).getByRole("button", { name: "Not my purchase" }));
    await userEvent.click(within(detail("Daraz")).getByRole("button", { name: "Yes, remove it" }));
    await waitFor(() => expect(api.writes("POST", "/3/resolve-review")).toHaveLength(1));
    expect(api.writes("POST", "/3/resolve-review")[0].body).toEqual({ action: "reject" });
    expect((await screen.findAllByText(/All counted/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Daraz/ })).not.toBeInTheDocument();
  });
  test("Change category picks a category and confirms in one step", async () => {
    const api = installApi(BASE);
    await ready();
    await userEvent.click(within(detail("Daraz")).getByRole("button", { name: "Change category" }));
    const pop = screen.getByRole("dialog", { name: "Choose a category" });
    await userEvent.click(within(pop).getByRole("button", { name: "Health" }));
    await waitFor(() => expect(api.writes("POST", "/3/resolve-review")).toHaveLength(1));
    expect(api.writes("PATCH", "/3/category")[0].body).toEqual({ category: "Health" });
  });

  test("Escape closes the category popover and returns focus to its button", async () => {
    installApi(BASE);
    await ready();
    const trigger = within(detail("Daraz")).getByRole("button", { name: "Change category" });
    await userEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Choose a category" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Choose a category" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  test("a failed Confirm explains itself inside the card, toasts, and the card stays", async () => {
    installApi(BASE, { write: () => jsonResponse({ error: { code: "bad", message: "Could not confirm" } }, 400) });
    await ready();
    await userEvent.click(within(detail("Daraz")).getByRole("button", { name: "Confirm" }));
    expect(await within(detail("Daraz")).findByRole("alert")).toHaveTextContent(/Could not confirm/);
    expect(showError).toHaveBeenCalled();
    expect(within(detail("Daraz")).getByRole("button", { name: "Confirm" })).toBeEnabled();
  });

  test("a missing amount: Save stays off until the amount is valid, then saves it negative and commits", async () => {
    const api = installApi([...BASE, tx({ id: 8, amount: 0, date: "2026-11-24", vendorRaw: "(unrecognized)", vendorNormalized: "unrecognized", category: "Uncategorized", reviewStatus: "pending_review" })]);
    await ready("/transactions?month=2026-11&id=8");
    const panel = detail("(unrecognized)");
    const save = within(panel).getByRole("button", { name: "Save" });
    const input = within(panel).getByRole("textbox", { name: "Amount in rupees" });
    expect(save).toBeDisabled();
    await userEvent.type(input, "abc");
    expect(save).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, "0");
    expect(save).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, "1,250.50");
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await waitFor(() => expect(api.writes("POST", "/8/resolve-review")).toHaveLength(1));
    expect(api.writes("PATCH", "/transactions/8")[0].body).toEqual({ amount: -125050 });
    expect(api.calls.map((c) => `${c.method} ${c.url.split("/api")[1]}`).filter((c) => c.includes("/8"))).toEqual(["PATCH /transactions/8", "POST /transactions/8/resolve-review"]);
  });

  test("a suggested category: Use sets it and confirms; Not this time dismisses the suggestion", async () => {
    const suggested = tx({ id: 9, amount: -50000, date: "2026-11-23", vendorRaw: "Dawaai", vendorNormalized: "dawaai", category: "Uncategorized", reviewStatus: "pending_review", suggestion: { category: "Health", suggestedAt: "2026-11-23T00:00:00Z", model: "m" }, suggestionStatus: "pending" });
    const api = installApi([...BASE, suggested]);
    await ready("/transactions?month=2026-11&id=9");
    expect(within(detail("Dawaai")).getByText(/This looks like Health/)).toBeInTheDocument();
    await userEvent.click(within(detail("Dawaai")).getByRole("button", { name: "Use Health" }));
    await waitFor(() => expect(api.writes("POST", "/9/resolve-review")).toHaveLength(1));
    expect(api.writes("PATCH", "/9/category")[0].body).toEqual({ category: "Health" });
  });

  test("Not this time removes the suggestion and leaves the plain Confirm", async () => {
    const suggested = tx({ id: 9, amount: -50000, date: "2026-11-23", vendorRaw: "Dawaai", vendorNormalized: "dawaai", category: "Uncategorized", reviewStatus: "pending_review", suggestion: { category: "Health", suggestedAt: "2026-11-23T00:00:00Z", model: "m" }, suggestionStatus: "pending" });
    const api = installApi([...BASE, suggested]);
    await ready("/transactions?month=2026-11&id=9");
    await userEvent.click(within(detail("Dawaai")).getByRole("button", { name: "Not this time" }));
    await waitFor(() => expect(api.writes("DELETE", "/9/suggestion")).toHaveLength(1));
    expect(await within(detail("Dawaai")).findByRole("button", { name: "Confirm" })).toBeInTheDocument();
    expect(within(detail("Dawaai")).queryByRole("button", { name: "Use Health" })).not.toBeInTheDocument();
  });

  const pair = () => [
    tx({ id: 10, amount: -250000, date: "2026-11-22", vendorRaw: "Cafe Aylanto", vendorNormalized: "aylanto", category: "Food & Dining", dedupGroupId: "g1", dedupResolution: "pending" }),
    tx({ id: 11, amount: -250000, date: "2026-11-22", vendorRaw: "AYLANTO LHR", vendorNormalized: "aylanto lhr", category: "Food & Dining", source: "statement_import", dedupGroupId: "g1", dedupResolution: "pending" }),
  ];

  test("a possible duplicate shows both entries in one card; Same purchase keeps this one", async () => {
    const api = installApi([...BASE, ...pair()]);
    await ready("/transactions?month=2026-11&id=10");
    const card = within(detail("Cafe Aylanto")).getByRole("article", { name: "Possible duplicate" });
    expect(within(card).getByText(/From a NayaPay email · this one/)).toBeInTheDocument();
    expect(within(card).getByText("From your statement")).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Same purchase" }));
    await waitFor(() => expect(api.writes("POST", "/10/resolve-dedup")).toHaveLength(1));
    expect(api.writes("POST", "/10/resolve-dedup")[0].body).toEqual({ action: "kept" });
    await waitFor(() => expect(within(list()).queryByText("AYLANTO LHR")).not.toBeInTheDocument());
  });

  test("Keep both marks the pair as two separate purchases", async () => {
    const api = installApi([...BASE, ...pair()]);
    await ready("/transactions?month=2026-11&id=10");
    await userEvent.click(within(detail("Cafe Aylanto")).getByRole("button", { name: "Keep both" }));
    await waitFor(() => expect(api.writes("POST", "/10/resolve-dedup")).toHaveLength(1));
    expect(api.writes("POST", "/10/resolve-dedup")[0].body).toEqual({ action: "confirmed_distinct" });
    expect(within(list()).getByText("AYLANTO LHR")).toBeInTheDocument();
  });

  /* ---------- search ---------- */
  test("search tokens filter the list, the count line describes the result, Backspace removes the last token", async () => {
    installApi(BASE);
    await ready();
    const box = screen.getByRole("combobox", { name: "Search purchases" });
    await userEvent.type(box, "gro");
    await userEvent.click(screen.getByRole("option", { name: "Category: Groceries" }));
    expect(screen.getByText("Category: Groceries")).toBeInTheDocument();
    expect(screen.getByText("1 of 6 purchases · Rs. 4,200")).toBeInTheDocument();
    expect(within(list()).queryByText("Starbucks")).not.toBeInTheDocument();
    expect(within(list()).getByText("Carrefour")).toBeInTheDocument();
    expect(screen.getByText(/That's every match in November/)).toBeInTheDocument();
    await userEvent.keyboard("{Backspace}");
    expect(screen.queryByText("Category: Groceries")).not.toBeInTheDocument();
    expect(screen.getByText(/6 of 6 purchases/)).toBeInTheDocument();
  });

  test("typing a merchant filters as you type, and \"/\" focuses the search", async () => {
    installApi(BASE);
    await ready();
    await userEvent.keyboard("/");
    expect(screen.getByRole("combobox", { name: "Search purchases" })).toHaveFocus();
    await userEvent.keyboard("star");
    expect(within(list()).queryByText("Carrefour")).not.toBeInTheDocument();
    expect(screen.getByText(/2 of 6 purchases/)).toBeInTheDocument();
  });

  test("a search that matches nothing explains with the month's own numbers and Clear search restores the list", async () => {
    installApi(BASE);
    await ready();
    await userEvent.type(screen.getByRole("combobox", { name: "Search purchases" }), "50000");
    await userEvent.click(screen.getByRole("option", { name: "Over Rs. 50,000" }));
    expect(screen.getByText("Nothing over Rs. 50,000 in November.")).toBeInTheDocument();
    expect(screen.getByText("The biggest was Transfer to ••••3456 Ali, Rs. 6,000.")).toBeInTheDocument();
    expect(screen.getByText("0 of 6 purchases")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(within(list()).getAllByText("Starbucks").length).toBeGreaterThan(0);
  });

  test("a free-text search with no match says what was searched for", async () => {
    installApi(BASE);
    await ready();
    await userEvent.type(screen.getByRole("combobox", { name: "Search purchases" }), "zzz");
    expect(screen.getByText("Nothing matches “zzz” in November.")).toBeInTheDocument();
    expect(screen.getByText("November so far")).toBeInTheDocument(); // the detail pane shows the month instead of a blank
  });

  test("the review pill filters to what needs a look, and an emptied filter says so", async () => {
    installApi(NO_REVIEW);
    await ready();
    expect(screen.getAllByText(/All counted/).length).toBeGreaterThan(0);
    await userEvent.type(screen.getByRole("combobox", { name: "Search purchases" }), "review");
    await userEvent.click(screen.getByRole("option", { name: "To review" }));
    expect(screen.getByText("Nothing left to review in November.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show all purchases" }));
    expect(within(list()).getAllByText("Starbucks").length).toBeGreaterThan(0);
  });

  test("the review pill toggles the To review token", async () => {
    installApi(BASE);
    await ready();
    const pill = screen.getByRole("button", { name: /1 to review/ });
    await userEvent.click(pill);
    expect(screen.getByText("To review")).toBeInTheDocument();
    expect(pill).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/1 of 6 purchases/)).toBeInTheDocument();
    await userEvent.click(pill);
    expect(pill).toHaveAttribute("aria-pressed", "false");
  });

  /* ---------- months ---------- */
  test("the ruler changes the month, the sentence and the list, and keeps it in the URL", async () => {
    installApi(NO_REVIEW);
    await ready();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("You made 5 purchases in November.");
    await userEvent.click(screen.getByRole("option", { name: /October 2026/ }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("You made 1 purchase in October.");
    expect(within(list()).getByText("Imtiaz")).toBeInTheDocument();
    expect(search().get("month")).toBe("2026-10");
    expect(search().get("id")).toBeNull();
    expect(screen.getByText("October so far")).toBeInTheDocument();
  });

  test("the month footer offers the month before, and the first month says it is the first", async () => {
    installApi(NO_REVIEW);
    await ready();
    await userEvent.click(screen.getByRole("button", { name: /Go to October/ }));
    expect(search().get("month")).toBe("2026-10");
    expect(screen.getByText("That is the first month on record.")).toBeInTheDocument();
  });

  test("a month inside the ruler with nothing in it says so on both sides and offers the nearest month", async () => {
    installApi([STARBUCKS, tx({ id: 30, date: "2026-08-12", vendorRaw: "Old", vendorNormalized: "old" })]);
    renderPage("/transactions?month=2026-10");
    await screen.findAllByText("Nothing recorded in October 2026.");
    expect(screen.getAllByText("Nothing recorded in October 2026.").length).toBe(1);
    expect(screen.getByText("Nothing recorded yet.")).toBeInTheDocument(); // the detail pane: next steps instead of zeros
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("No purchases are recorded for October.");
    const add = screen.getAllByRole("link", { name: "Add a purchase from October" });
    for (const link of add) expect(link).toHaveAttribute("href", "/log-transaction");
    expect(screen.getByText("No purchases this month")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: /Go to November/ })[0]);
    expect(search().get("month")).toBe("2026-11");
    expect(within(list()).getAllByText("Starbucks").length).toBeGreaterThan(0);
  });

  /* ---------- the overview and keyboard ---------- */
  test("with nothing selected the detail pane is the month overview, and its categories filter the list", async () => {
    installApi(NO_REVIEW);
    await ready();
    expect(screen.getByText("November so far")).toBeInTheDocument();
    expect(screen.getByText("All counted ✓", { selector: "b" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Transfers/ }));
    expect(screen.getByText("Category: Transfers")).toBeInTheDocument();
    expect(screen.getByText(/2 of 5 purchases/)).toBeInTheDocument();
  });

  test("j and k move the selection through the list, and the URL follows", async () => {
    installApi(BASE);
    await ready();
    expect(search().get("id")).toBe("3");
    list().focus();
    await userEvent.keyboard("j");
    expect(search().get("id")).toBe("5");
    await userEvent.keyboard("k");
    await userEvent.keyboard("k");
    expect(search().get("id")).toBe("1");
    await userEvent.keyboard("{ArrowDown}");
    expect(search().get("id")).toBe("3");
    expect(detail("Daraz")).toBeInTheDocument();
  });

  test("Escape clears the search tokens", async () => {
    installApi(BASE);
    await ready();
    await userEvent.type(screen.getByRole("combobox", { name: "Search purchases" }), "star");
    list().focus();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("combobox", { name: "Search purchases" })).toHaveValue("");
    expect(screen.getByText(/6 of 6 purchases/)).toBeInTheDocument();
  });

  /* ---------- small screens: the detail is a sheet ---------- */
  test("below 1000px a row opens the detail in a dialog sheet; Escape closes it and focus returns to the row", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
    installApi(NO_REVIEW);
    await ready();
    const sheet = screen.getByRole("dialog", { name: "November overview" });
    expect(sheet).toHaveAttribute("data-open", "false");
    const starbucks = row("Starbucks").closest("[role=option]") as HTMLElement;
    await userEvent.click(starbucks);
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Purchase details: Starbucks" })).toHaveAttribute("data-open", "true"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Close details" })).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Purchase details: Starbucks" })).toHaveAttribute("data-open", "false"));
    await waitFor(() => expect(list()).toHaveFocus()); // the list keeps focus, with the row as its active descendant
    expect(list()).toHaveAttribute("aria-activedescendant", "tx-r1");
  });
});
