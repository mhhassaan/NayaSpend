import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useLocation } from "react-router-dom";
import { Transactions } from "./Transactions";
import { renderWithProviders, jsonResponse } from "../../test/helpers";
import { showError } from "../components";
import type { Budget, Transaction } from "../types/transaction";
import { resetLogoCache } from "../components/MerchantLogo";
import { setSessionUser } from "../lib/session";
import { toast } from "sonner";
import { resetCustomCategories } from "../components/categories/registry";
import { CANONICAL_CATEGORIES } from "../../../shared/categories";

vi.mock("../components", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components")>();
  return { ...actual, showError: vi.fn(), showSuccess: vi.fn() };
});

vi.mock("sonner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("sonner")>();
  return { ...actual, toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) };
});

// "Today" is fixed so day headings ("Yesterday") and the current month do not depend on the real date.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-28T10:00:00"));
  vi.mocked(showError).mockClear();
  vi.mocked(toast).mockClear();
  resetCustomCategories();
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
type Rule = { id: number; vendor: string; name: string; category: string; payments: number };
type ApiOptions = { budgets?: Budget[] | "fail"; write?: (call: Call) => Response | undefined; list?: () => Response; rules?: Rule[]; customs?: { name: string; icon: string; color: string }[] };

/** A small stand-in for the backend: lists, and applies the writes the page makes so refetches see them. */
function installApi(initial: Transaction[], options: ApiOptions = {}) {
  const db = initial.map((t) => ({ ...t }));
  const rules: Rule[] = [...(options.rules ?? [])];
  const customs = [...(options.customs ?? [])];
  const categories = () => [
    ...CANONICAL_CATEGORIES.map((name) => ({ id: null, name, icon: "tag", color: "c1", builtin: true, rules: 0 })),
    ...customs.map((c, i) => ({ id: i + 1, ...c, builtin: false, rules: 0 })),
  ];
  const calls: Call[] = [];
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    // Setup state: an existing user (tips off), so no hint card joins the page under test.
    if (method === "GET" && url.includes("/api/onboarding")) return jsonResponse({ step: "app", dismissed: true, hintsSeen: [], tipsOff: true, completedAt: "2026-01-01T00:00:00.000Z" });
    if (method === "GET" && /\/api\/categories$/.test(url)) return jsonResponse(categories());
    if (method === "GET" && url.includes("/api/categories/rules")) return jsonResponse(rules);
    const earlier = url.match(/\/api\/transactions\/(\d+)\/earlier-count\?category=(.+)$/);
    if (method === "GET" && earlier) {
      const target = db.find((t) => t.id === Number(earlier[1]));
      const category = decodeURIComponent(earlier[2]);
      return jsonResponse({ count: db.filter((t) => target && t.id !== target.id && t.vendorNormalized === target.vendorNormalized && t.category !== category && t.reviewStatus === "committed").length });
    }
    if (method === "GET" && url.includes("/api/logos")) return new Response(new Blob(["png"], { type: "image/png" }), { status: 200 });
    if (method === "GET" && url.includes("/api/budgets")) return options.budgets === "fail" ? jsonResponse({ error: { code: "bad", message: "Plans broke" } }, 400) : jsonResponse(options.budgets ?? []);
    if (method === "GET" && url.includes("/api/transactions")) return options.list ? options.list() : jsonResponse(db);
    const call: Call = { url, method, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const custom = options.write?.(call);
    if (custom) return custom;
    if (method === "POST" && /\/api\/categories$/.test(url)) {
      const made = { name: String(call.body?.name), icon: String(call.body?.icon), color: String(call.body?.color) };
      customs.push(made);
      return jsonResponse({ id: customs.length, ...made, builtin: false, rules: 0 }, 201);
    }
    if (method === "POST" && url.endsWith("/api/transactions/undo-category")) {
      const undo = call.body as { category: string; changes: { id: number; category: string }[]; rule: { vendor: string; previous: string | null } | null };
      const ids: number[] = [];
      for (const c of undo.changes) { const r = db.find((t) => t.id === c.id); if (r && r.category === undo.category) { r.category = c.category; ids.push(r.id); } }
      if (undo.rule && undo.rule.previous === null) { const i = rules.findIndex((r) => r.vendor === undo.rule!.vendor); if (i >= 0) rules.splice(i, 1); }
      return jsonResponse({ restored: ids.length, ids });
    }
    const m = url.match(/\/api\/transactions\/(\d+)(?:\/([a-z-]+))?/);
    const row = m && db.find((t) => t.id === Number(m[1]));
    if (!m || !row) throw new Error(`installApi: unhandled ${method} ${url}`);
    const part = m[2];
    if (method === "PATCH" && part === "category") {
      const was = row.category;
      row.category = String(call.body?.category);
      row.suggestion = null;
      const others = call.body?.applyToPast ? db.filter((t) => t.id !== row.id && t.vendorNormalized === row.vendorNormalized && t.category !== row.category && t.reviewStatus === "committed") : [];
      const changes = [{ id: row.id, category: was }, ...others.map((t) => ({ id: t.id, category: t.category }))];
      others.forEach((t) => { t.category = row.category; });
      const remember = call.body?.remember !== false;
      if (remember && !rules.some((r) => r.vendor === row.vendorNormalized)) rules.push({ id: rules.length + 1, vendor: row.vendorNormalized, name: row.vendorRaw, category: row.category, payments: 1 });
      return jsonResponse({ id: row.id, category: row.category, moved: others.length, ids: changes.map((c) => c.id), undo: { category: row.category, changes, rule: remember ? { vendor: row.vendorNormalized, previous: null } : null } });
    }
    if (method === "PATCH") { Object.assign(row, call.body); return jsonResponse(row); }
    if (method === "DELETE" && part === "suggestion") { row.suggestion = null; row.suggestionStatus = "dismissed"; return jsonResponse({ suggestion: null }); }
    if (part === "resolve-review") { if (call.body?.action === "reject") { db.splice(db.indexOf(row), 1); return jsonResponse({ resolved: "reject", matched: false }); } row.reviewStatus = "committed"; return jsonResponse({ resolved: "commit", matched: false }); }
    throw new Error(`installApi: unhandled ${method} ${url}`);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return { db, calls, rules, customs, fetchSpy, writes: (method: string, fragment: string) => calls.filter((c) => c.method === method && c.url.includes(fragment)) };
}

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.search}</output>;
}
const search = () => new URLSearchParams(screen.getByTestId("where").textContent ?? "");

function renderPage(path = "/transactions") {
  return renderWithProviders(<><Transactions /><Where /></>, { initialEntries: [path] });
}
const ledger = () => screen.getByRole("region", { name: "Purchases" });
const row = (name: string | RegExp) => within(ledger()).getAllByText(name)[0].closest("button") as HTMLElement;
const detail = (name: string) => screen.getByRole("region", { name: `Purchase details: ${name}` });
const sheetEl = () => document.querySelector(".tx-sheet") as HTMLElement;
const dock = () => document.querySelector(".tx-dock") as HTMLElement;
const reviewDialog = () => screen.getByRole("dialog", { name: "Review" });
async function ready(path?: string) {
  renderPage(path);
  await screen.findByRole("region", { name: "Purchases" });
}
const phoneWidth = () => vi.stubGlobal("matchMedia", (q: string) => ({ matches: /767px/.test(q), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
const openSection = (panel: HTMLElement, name: RegExp) => userEvent.click(within(panel).getByRole("button", { name }));
const strip = () => screen.getByRole("button", { name: /need you|needs you/ });

describe("Transactions", () => {
  test("a row with a logo shows the proxied image, a row without keeps its category icon", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:logo", revokeObjectURL: () => {} }));
    resetLogoCache();
    installApi([tx({ logoFileId: "UPLOAD_DIRECTORY/THIRDPARTY/ROUND/starbucks.png" }), CARREFOUR]);
    await ready();
    const starbucks = await screen.findByRole("button", { name: /Starbucks/ });
    await waitFor(() => expect(starbucks.querySelector(".ml img")).toHaveAttribute("src", "blob:logo"));
    const carrefour = screen.getByRole("button", { name: /Carrefour/ });
    expect(carrefour.querySelector(".ml")).toBeNull();
    expect(carrefour.querySelector(".tx-rart img")).not.toBeNull();
  });

  /* ---------- loading, error, first run ---------- */
  test("shows a skeleton shaped like the page while loading, then the ledger", async () => {
    installApi(BASE);
    renderPage();
    const skeleton = screen.getByTestId("transactions-skeleton");
    expect(skeleton).toHaveAttribute("role", "status");
    expect(screen.getByRole("link", { name: "+ Add transaction" })).toBeInTheDocument(); // the header is already there
    expect(await screen.findByRole("region", { name: "Purchases" })).toBeInTheDocument();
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
    expect(await screen.findByRole("region", { name: "Purchases" })).toBeInTheDocument();
  });

  test("first run: the welcome on the left and the three ways purchases arrive on the right, with no ruler", async () => {
    installApi([]);
    renderPage();
    expect(await screen.findByText("Your first purchase has a home here.")).toBeInTheDocument();
    expect(screen.getByText("Three ways purchases arrive")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connect Gmail" })).toHaveAttribute("href", "/setup?step=trust");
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

  /* ---------- the first screen: nothing open ---------- */
  test("nothing is selected or open on load, even with purchases that need you", async () => {
    installApi(BASE);
    await ready();
    expect(search().get("id")).toBeNull();
    expect(dock()).toHaveAttribute("data-panel", "false");
    expect(screen.queryByRole("region", { name: /Purchase details/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Review" })).not.toBeInTheDocument();
    expect(within(ledger()).queryByRole("button", { current: true })).not.toBeInTheDocument();
  });

  test("the strip says how many need you; with none it says everything is counted", async () => {
    installApi(BASE);
    const first = renderPage();
    await screen.findByRole("region", { name: "Purchases" });
    expect(strip()).toHaveTextContent("1 needs you");
    expect(strip()).toHaveTextContent("Daraz");
    expect(screen.getByText("🧾")).toBeInTheDocument();
    first.unmount();
    installApi(NO_REVIEW);
    renderPage();
    await screen.findByRole("region", { name: "Purchases" });
    expect(screen.getByText(/Everything in November is counted/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /need you|needs you/ })).not.toBeInTheDocument();
    expect(screen.getByText("🌿")).toBeInTheDocument();
  });

  /* ---------- the ledger ---------- */
  test("groups purchases by day with quiet day totals; money out is signed and red, money in is signed and green", async () => {
    installApi(BASE);
    await ready();
    const yesterday = screen.getByRole("group", { name: "Yesterday" });
    expect(within(yesterday).getByText("−Rs. 5,450")).toHaveClass("out"); // the day total
    const starbucks = within(yesterday).getByText("−Rs. 1,250");
    expect(starbucks).toHaveClass("tx-amt", "out");
    const thursday = screen.getByRole("group", { name: "Thu 26 Nov" });
    expect(within(thursday).getByText("Daraz")).toBeInTheDocument();
    expect(within(thursday).getByText("Needs review")).toBeInTheDocument(); // read out by screen readers; sighted users see the one orange dot
    expect(thursday.querySelector(".tx-dot")).toBeInTheDocument();
    expect(thursday.querySelector(".tx-dtot")).toBeNull(); // held rows are out of the day total
    const wed = screen.getByRole("group", { name: "Wed 25 Nov" });
    const salary = within(wed).getByText("+Rs. 90,000");
    expect(salary).toHaveClass("tx-amt", "in");
    expect(within(wed).getAllByText("−Rs. 6,000")).toHaveLength(2); // the transfer, and the day total
    const foot = within(ledger()).getByText(/6 purchases/).closest(".tx-foot");
    expect(foot).toHaveTextContent("That's all for November");
    expect(foot).toHaveTextContent("−Rs. 12,350");
  });

  test("a purchase with no amount stays neutral", async () => {
    installApi([...NO_REVIEW, tx({ id: 8, amount: 0, date: "2026-11-24", vendorRaw: "Mystery", vendorNormalized: "mystery" })]);
    await ready();
    expect(within(ledger()).getByText("No amount")).toHaveClass("nil");
    expect(within(ledger()).getByText("No amount")).not.toHaveClass("out");
  });

  test("statement names stay masked in the ledger, the panel and search results", async () => {
    installApi(BASE);
    await ready("/transactions?month=2026-11&id=4");
    expect(within(ledger()).getByText("Transfer to ••••3456 Ali")).toBeInTheDocument();
    expect(within(detail("Transfer to ••••3456 Ali")).getByRole("heading", { name: "Transfer to ••••3456 Ali" })).toBeInTheDocument();
    await userEvent.type(screen.getByRole("combobox", { name: "Search purchases" }), "1234");
    expect(screen.queryByText(/1234567890123456/)).not.toBeInTheDocument();
  });

  test("arrow keys walk the rows from the search box", async () => {
    installApi(BASE);
    await ready();
    screen.getByRole("combobox", { name: "Search purchases" }).focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(row("Carrefour")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(row("Starbucks")).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}{ArrowUp}");
    expect(screen.getByRole("combobox", { name: "Search purchases" })).toHaveFocus();
  });

  /* ---------- the docked panel ---------- */
  test("a captured email links to that exact email in the user's Gmail; other sources don't", async () => {
    setSessionUser({ id: 1, email: "sara.k@gmail.com", displayName: "Sara" });
    installApi([tx({ gmailMessageId: "18c2f0a9b7e1d234" }), TRANSFER]);
    await ready();
    await userEvent.click(row("Starbucks"));
    const link = within(detail("Starbucks")).getByRole("link", { name: /open this email in gmail/i });
    expect(link).toHaveAttribute("href", "https://mail.google.com/mail/u/?authuser=sara.k%40gmail.com#all/18c2f0a9b7e1d234");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await userEvent.click(row(/Transfer to/));
    expect(screen.queryByRole("link", { name: /open this email in gmail/i })).not.toBeInTheDocument();
    setSessionUser(null);
  });

  test("Open in Gmail uses the connected Gmail address, not the sign-in email, and falls back to the sign-in email when it is unknown", async () => {
    setSessionUser({ id: 1, email: "sara.k@gmail.com", displayName: "Sara", gmailAddress: "sara.mail@gmail.com" });
    installApi([tx({ gmailMessageId: "18c2f0a9b7e1d234" })]);
    await ready();
    await userEvent.click(row("Starbucks"));
    expect(within(detail("Starbucks")).getByRole("link", { name: /open this email in gmail/i })).toHaveAttribute("href", "https://mail.google.com/mail/u/?authuser=sara.mail%40gmail.com#all/18c2f0a9b7e1d234");
    act(() => setSessionUser({ id: 1, email: "sara.k@gmail.com", displayName: "Sara", gmailAddress: null }));
    expect(within(detail("Starbucks")).getByRole("link", { name: /open this email in gmail/i })).toHaveAttribute("href", "https://mail.google.com/mail/u/?authuser=sara.k%40gmail.com#all/18c2f0a9b7e1d234");
    setSessionUser(null);
  });

  test("clicking a row docks the purchase beside the ledger and puts the month and id in the URL", async () => {
    installApi(BASE);
    await ready();
    await userEvent.click(row("Starbucks"));
    const panel = detail("Starbucks");
    expect(dock()).toHaveAttribute("data-panel", "true");
    expect(within(panel).getByRole("heading", { name: "Starbucks" })).toBeInTheDocument();
    expect(within(panel).getByText("Friday, 27 Nov 2026")).toBeInTheDocument();
    expect(within(panel).getByText("From a NayaPay email")).toBeInTheDocument();
    expect(search().get("id")).toBe("1");
    expect(search().get("month")).toBe("2026-11");
    expect(row("Starbucks")).toHaveAttribute("aria-current", "true");
    expect(within(ledger()).getByText("Carrefour")).toBeInTheDocument(); // the ledger stays
  });

  test("the headline amount carries the direction: red with a minus out, green with a plus in", async () => {
    installApi(BASE);
    await ready();
    await userEvent.click(row("Starbucks"));
    const out = detail("Starbucks").querySelector(".tx-fig") as HTMLElement;
    expect(out).toHaveClass("out");
    expect(out).toHaveTextContent("−Rs.1,250");
    await userEvent.click(row("Salary"));
    const inn = detail("Salary").querySelector(".tx-fig") as HTMLElement;
    expect(inn).toHaveClass("in");
    expect(inn).toHaveTextContent("+Rs.90,000");
  });

  test("clicking another row swaps the panel without closing it", async () => {
    installApi(BASE);
    await ready();
    await userEvent.click(row("Starbucks"));
    await userEvent.click(row("Carrefour"));
    expect(dock()).toHaveAttribute("data-panel", "true");
    expect(within(detail("Carrefour")).getByRole("heading", { name: "Carrefour" })).toBeInTheDocument();
    expect(search().get("id")).toBe("2");
    expect(screen.queryByRole("region", { name: "Purchase details: Starbucks" })).not.toBeInTheDocument();
    expect(row("Starbucks")).not.toHaveAttribute("aria-current");
  });

  test("the close button and Escape close the panel, and focus goes back to the row", async () => {
    installApi(BASE);
    await ready();
    await userEvent.click(row("Starbucks"));
    await userEvent.click(within(detail("Starbucks")).getByRole("button", { name: "Close details" }));
    expect(dock()).toHaveAttribute("data-panel", "false");
    expect(search().get("id")).toBeNull();
    await waitFor(() => expect(row("Starbucks")).toHaveFocus());
    await userEvent.click(row("Carrefour"));
    expect(dock()).toHaveAttribute("data-panel", "true");
    await userEvent.keyboard("{Escape}");
    expect(dock()).toHaveAttribute("data-panel", "false");
    expect(search().get("id")).toBeNull();
  });

  test("a link with ?month and ?id opens that purchase", async () => {
    installApi(BASE);
    await ready("/transactions?month=2026-11&id=1");
    expect(detail("Starbucks")).toBeInTheDocument();
    expect(dock()).toHaveAttribute("data-panel", "true");
  });

  test("an id that does not exist, or belongs to another month, is dropped from the URL and nothing opens", async () => {
    installApi(NO_REVIEW);
    await ready("/transactions?month=2026-11&id=999");
    await waitFor(() => expect(search().get("id")).toBeNull());
    expect(dock()).toHaveAttribute("data-panel", "false");
  });

  test("evidence from the NayaPay email shows its subject and excerpt", async () => {
    installApi([tx({ provenance: JSON.stringify({ subject: "You paid Starbucks", bodyExcerpt: "Rs. 1,250 sent to Starbucks. Reference NP1234." }) }), OCTOBER]);
    await ready("/transactions?month=2026-11&id=1");
    const ev = within(detail("Starbucks")).getByRole("region", { name: "From your NayaPay email" });
    expect(within(ev).getByText("You paid Starbucks")).toBeInTheDocument();
    expect(within(ev).getByText(/Reference NP1234/)).toBeInTheDocument();
  });

  /* ---------- the panel: history and fit are collapsed until asked for ---------- */
  test("merchant history and the category plan are collapsed, and open on request", async () => {
    installApi(BASE, { budgets: PLANS });
    await ready("/transactions?month=2026-11&id=1");
    const panel = detail("Starbucks");
    expect(within(panel).queryByRole("region", { name: "At this merchant" })).not.toBeInTheDocument();
    await openSection(panel, /More from this merchant/);
    const merchant = within(panel).getByRole("region", { name: "At this merchant" });
    expect(within(merchant).getByText("this is #2")).toBeInTheDocument();
    expect(within(merchant).getByText("Rs. 2,150")).toBeInTheDocument();
    await openSection(panel, /How it fits in Food & Dining/);
    const category = await within(panel).findByRole("region", { name: "In Food & Dining this month" });
    expect(await within(category).findByText("left")).toBeInTheDocument();
    expect(within(category).getByText(/of Rs\. 10,000/)).toBeInTheDocument();
    expect(category.querySelector(".tx-share")?.textContent).toMatch(/This is \d+% of your Food & Dining in November\./);
  });

  test("a category without a plan points to Budgets; a failed plans request offers Retry", async () => {
    installApi(BASE, { budgets: [] });
    await ready("/transactions?month=2026-11&id=2");
    await openSection(detail("Carrefour"), /How it fits in Groceries/);
    const link = await screen.findByRole("link", { name: /Set one in Budgets/ });
    expect(link).toHaveAttribute("href", "/budgets");
    expect(screen.getByText(/No plan for Groceries/)).toBeInTheDocument();
  });

  test("when plans cannot load the category block says so and Retry asks again", async () => {
    const api = installApi(BASE, { budgets: "fail" });
    await ready("/transactions?month=2026-11&id=2");
    await openSection(detail("Carrefour"), /How it fits in Groceries/);
    expect(await screen.findByText(/Plans unavailable/)).toBeInTheDocument();
    const before = api.fetchSpy.mock.calls.filter(([u]) => String(u).includes("/api/budgets")).length;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(api.fetchSpy.mock.calls.filter(([u]) => String(u).includes("/api/budgets")).length).toBeGreaterThan(before));
  });

  test("a first visit and a category with no other purchases say so", async () => {
    installApi([DARAZ, SALARY]);
    await ready("/transactions?month=2026-11&id=3");
    const panel = detail("Daraz");
    await openSection(panel, /More from this merchant/);
    expect(within(panel).getByText("First visit on record.")).toBeInTheDocument();
    expect(within(panel).getByText("No other purchases here yet.")).toBeInTheDocument();
    await openSection(panel, /How it fits in Uncategorized/);
    expect(within(panel).getByText("Nothing counted yet.")).toBeInTheDocument();
  });

  test("a similar purchase in the history jumps to that purchase", async () => {
    installApi(BASE);
    await ready("/transactions?month=2026-11&id=1");
    await openSection(detail("Starbucks"), /More from this merchant/);
    const merchant = within(detail("Starbucks")).getByRole("region", { name: "At this merchant" });
    await userEvent.click(within(merchant).getByRole("button", { name: /10 Nov/ }));
    expect(detail("Starbucks")).toBeInTheDocument();
    expect(search().get("id")).toBe("6");
  });

  /* ---------- the compact category picker ---------- */
  test("the category picker offers three recent categories, moves the payment at once without saving a rule, then asks", async () => {
    const api = installApi(BASE);
    await ready("/transactions?month=2026-11&id=1");
    const panel = detail("Starbucks");
    await userEvent.click(within(panel).getByRole("button", { name: "Category: Food & Dining. Change" }));
    const picker = within(within(panel).getByRole("group", { name: "Category choices" }));
    expect(picker.getAllByRole("button", { pressed: false }).map((b) => b.textContent).slice(0, 2)).toEqual(["Groceries", "Transfers"]); // recent, minus the one it already has
    expect(picker.getByRole("button", { name: "Food & Dining" })).toHaveAttribute("aria-pressed", "true");
    expect(picker.queryByRole("button", { name: "Utilities" })).not.toBeInTheDocument(); // never every chip
    expect(picker.getByRole("button", { name: "New category" })).toBeInTheDocument();
    await userEvent.click(picker.getByRole("button", { name: "Groceries" }));
    await waitFor(() => expect(api.writes("PATCH", "/1/category")).toHaveLength(1));
    expect(api.writes("PATCH", "/1/category")[0].body).toEqual({ category: "Groceries", remember: false });
    expect(within(detail("Starbucks")).getByRole("button", { name: "Category: Groceries. Change" })).toBeInTheDocument();
    expect(await within(panel).findByRole("heading", { name: "Put every payment to Starbucks in Groceries?" })).toBeInTheDocument();
    expect(api.rules).toHaveLength(0);
  });

  test("a shop defaults to Always and offers the earlier ones with a live count; confirming saves the rule, moves them, and Undo puts it all back", async () => {
    const api = installApi(BASE);
    await ready("/transactions?month=2026-11&id=1");
    const panel = detail("Starbucks");
    await userEvent.click(within(panel).getByRole("button", { name: "Category: Food & Dining. Change" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Groceries" }));
    const ask = await within(panel).findByRole("group", { name: "Remember this" });
    expect(within(ask).getByRole("button", { name: "Always" })).toHaveAttribute("aria-pressed", "true");
    const box = await within(ask).findByRole("checkbox", { name: "Also move the 1 earlier one" });
    expect(within(ask).getByRole("button", { name: "Save rule" })).toBeInTheDocument();
    await userEvent.click(box);
    await userEvent.click(within(ask).getByRole("button", { name: "Save rule, move 1" }));
    await waitFor(() => expect(api.writes("PATCH", "/1/category")).toHaveLength(2));
    expect(api.writes("PATCH", "/1/category")[1].body).toEqual({ category: "Groceries", remember: true, applyToPast: true });
    expect(api.db.find((t) => t.id === 6)?.category).toBe("Groceries");
    expect(api.rules).toHaveLength(1);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Starbucks now goes to Groceries, 1 earlier moved.", expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) })));
    expect(within(panel).queryByRole("group", { name: "Remember this" })).not.toBeInTheDocument();

    (vi.mocked(toast).mock.calls[0][1] as unknown as { action: { onClick: () => void } }).action.onClick();
    await waitFor(() => expect(api.writes("POST", "/transactions/undo-category")).toHaveLength(2));
    await waitFor(() => expect(api.db.find((t) => t.id === 1)?.category).toBe("Food & Dining"));
    expect(api.db.find((t) => t.id === 6)?.category).toBe("Food & Dining");
    expect(api.rules).toHaveLength(0);
  });

  test("a person (a sent transfer) defaults to Just this one, and Always is one tap away", async () => {
    const sent = tx({ id: 30, vendorRaw: "Saif Ullah", vendorNormalized: "saif ullah", category: "Transfers", provenance: JSON.stringify({ kind: "sent" }), date: "2026-11-27" });
    const api = installApi([...BASE, sent]);
    await ready("/transactions?month=2026-11&id=30");
    const panel = detail("Saif Ullah");
    await userEvent.click(within(panel).getByRole("button", { name: "Category: Transfers. Change" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Groceries" }));
    expect(await within(panel).findByRole("heading", { name: "Put every transfer to Saif Ullah in Groceries?" })).toBeInTheDocument();
    const ask = within(panel).getByRole("group", { name: "Remember this" });
    expect(within(ask).getByRole("button", { name: "Just this one" })).toHaveAttribute("aria-pressed", "true");
    expect(within(ask).queryByRole("checkbox")).not.toBeInTheDocument();
    await userEvent.click(within(ask).getByRole("button", { name: "Done" }));
    expect(api.writes("PATCH", "/30/category")).toHaveLength(1); // no rule request
    expect(toast).toHaveBeenCalledWith("Moved to Groceries.", expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }));
    expect(api.rules).toHaveLength(0);
  });

  test("a payee that already has a rule for that category just moves, with an Undo toast and no question", async () => {
    installApi(BASE, { rules: [{ id: 1, vendor: "starbucks", name: "Starbucks", category: "Groceries", payments: 2 }] });
    await ready("/transactions?month=2026-11&id=1");
    const panel = detail("Starbucks");
    await userEvent.click(within(panel).getByRole("button", { name: "Category: Food & Dining. Change" }));
    await waitFor(() => expect(screen.queryByText("Counting the earlier ones…")).not.toBeInTheDocument());
    await userEvent.click(within(panel).getByRole("button", { name: "Groceries" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Moved to Groceries.", expect.anything()));
    expect(within(panel).queryByRole("group", { name: "Remember this" })).not.toBeInTheDocument();
  });

  test("+ New category opens the inline form; creating it files the payment there and asks", async () => {
    const api = installApi(BASE);
    await ready("/transactions?month=2026-11&id=1");
    const panel = detail("Starbucks");
    await userEvent.click(within(panel).getByRole("button", { name: "Category: Food & Dining. Change" }));
    await userEvent.click(within(panel).getByRole("button", { name: "New category" }));
    const form = within(panel).getByRole("heading", { name: "New category" }).parentElement as HTMLElement;
    await userEvent.click(within(form).getByRole("button", { name: "Create and use it" }));
    expect(within(form).getByRole("alert")).toHaveTextContent("Give it a name.");
    await userEvent.type(within(form).getByRole("textbox", { name: "Name" }), "Ride sharing");
    await userEvent.click(within(form).getByRole("button", { name: "Bike" }));
    await userEvent.click(within(form).getByRole("button", { name: "Violet" }));
    await userEvent.click(within(form).getByRole("button", { name: "Create and use it" }));
    await waitFor(() => expect(api.writes("POST", "/api/categories")).toHaveLength(1));
    expect(api.writes("POST", "/api/categories")[0].body).toEqual({ name: "Ride sharing", icon: "bike", color: "c2" });
    expect(await within(panel).findByRole("heading", { name: "Put every payment to Starbucks in Ride sharing?" })).toBeInTheDocument();
    expect(api.writes("PATCH", "/1/category")[0].body).toEqual({ category: "Ride sharing", remember: false });
  });

  test("a name that is already taken is refused before anything is sent", async () => {
    const api = installApi(BASE);
    await ready("/transactions?month=2026-11&id=1");
    const panel = detail("Starbucks");
    await userEvent.click(within(panel).getByRole("button", { name: "Category: Food & Dining. Change" }));
    await userEvent.click(within(panel).getByRole("button", { name: "New category" }));
    await userEvent.type(within(panel).getByRole("textbox", { name: "Name" }), "health");
    await userEvent.click(within(panel).getByRole("button", { name: "Create and use it" }));
    expect(within(panel).getByRole("alert")).toHaveTextContent("You already have one called that.");
    expect(api.writes("POST", "/api/categories")).toHaveLength(0);
  });

  test("the category picker rolls back when saving fails, and says so", async () => {
    installApi(BASE, { write: () => jsonResponse({ error: { code: "bad", message: "Could not save that" } }, 400) });
    await ready("/transactions?month=2026-11&id=1");
    const panel = detail("Starbucks");
    await userEvent.click(within(panel).getByRole("button", { name: "Category: Food & Dining. Change" }));
    await userEvent.click(within(panel).getByRole("button", { name: /^All categories/ }));
    await userEvent.click(within(panel).getByRole("button", { name: "Health" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Could not save that")));
    expect(within(panel).getByRole("button", { name: "Category: Food & Dining. Change" })).toBeInTheDocument();
    expect(within(panel).queryByRole("group", { name: "Remember this" })).not.toBeInTheDocument();
  });

  test("search finds a category, and custom categories in the data are there under Show all", async () => {
    installApi([...BASE, tx({ id: 20, vendorRaw: "Gym", vendorNormalized: "gym", category: "Fitness", date: "2026-11-03" })]);
    await ready("/transactions?month=2026-11&id=1");
    const panel = detail("Starbucks");
    await userEvent.click(within(panel).getByRole("button", { name: "Category: Food & Dining. Change" }));
    await userEvent.type(within(panel).getByRole("searchbox", { name: "Search categories" }), "fit");
    expect(within(panel).getByRole("button", { name: "Fitness" })).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Groceries" })).not.toBeInTheDocument();
    await userEvent.clear(within(panel).getByRole("searchbox", { name: "Search categories" }));
    await userEvent.click(within(panel).getByRole("button", { name: /^All categories/ }));
    expect(within(panel).getByRole("button", { name: "Utilities" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Fitness" })).toBeInTheDocument();
  });

  test("Escape closes the picker first, not the panel", async () => {
    installApi(BASE);
    await ready("/transactions?month=2026-11&id=1");
    const panel = detail("Starbucks");
    await userEvent.click(within(panel).getByRole("button", { name: "Category: Food & Dining. Change" }));
    await userEvent.keyboard("{Escape}");
    expect(within(panel).queryByRole("group", { name: "Category choices" })).not.toBeInTheDocument();
    expect(dock()).toHaveAttribute("data-panel", "true");
  });

  test("Not my purchase in the panel asks once, then rejects the capture and it leaves the ledger", async () => {
    const api = installApi(BASE);
    await ready("/transactions?month=2026-11&id=3");
    const panel = detail("Daraz");
    await userEvent.click(within(panel).getByRole("button", { name: "Not my purchase" }));
    expect(api.writes("POST", "/3/resolve-review")).toHaveLength(0);
    await userEvent.click(within(panel).getByRole("button", { name: "Keep it" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Not my purchase" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Yes, remove it" }));
    await waitFor(() => expect(api.writes("POST", "/3/resolve-review")).toHaveLength(1));
    expect(api.writes("POST", "/3/resolve-review")[0].body).toEqual({ action: "reject" });
    await waitFor(() => expect(within(ledger()).queryByText("Daraz")).not.toBeInTheDocument());
    await waitFor(() => expect(search().get("id")).toBeNull());
  });

  test("a purchase that needs you offers Review it, which opens review on that card", async () => {
    installApi([...BASE, tx({ id: 9, amount: -50000, date: "2026-11-23", vendorRaw: "Dawaai", vendorNormalized: "dawaai", reviewStatus: "pending_review" })]);
    await ready("/transactions?month=2026-11&id=9");
    await userEvent.click(within(detail("Dawaai")).getByRole("button", { name: "Review it" }));
    const card = within(reviewDialog()).getByRole("article", { name: "Needs you" });
    expect(within(card).getByText("Dawaai")).toBeInTheDocument();
    expect(within(reviewDialog()).getByText("1 of 2")).toBeInTheDocument();
  });

  /* ---------- review: full screen, one card at a time ---------- */
  test("the strip opens review full screen; the page behind cannot be reached; Esc returns to the strip", async () => {
    installApi(BASE);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByText("1 of 1")).toBeInTheDocument();
    expect(document.querySelector(".tx-bg")).toHaveAttribute("inert");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Review" })).not.toBeInTheDocument());
    expect(document.querySelector(".tx-bg")).not.toHaveAttribute("inert");
    await waitFor(() => expect(strip()).toHaveFocus());
  });

  test("Done for now closes review without deciding anything", async () => {
    const api = installApi(BASE);
    await ready();
    await userEvent.click(strip());
    await userEvent.click(within(reviewDialog()).getByRole("button", { name: "Done for now" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Review" })).not.toBeInTheDocument());
    expect(api.calls).toHaveLength(0);
    expect(strip()).toHaveTextContent("1 needs you");
  });

  test("a card to confirm: shows the signed amount, Yes, count it posts commit, then All caught up and Done", async () => {
    const api = installApi(BASE);
    await ready();
    await userEvent.click(strip());
    const card = within(reviewDialog()).getByRole("article", { name: "Needs you" });
    expect(within(card).getByText("Is this one yours?")).toBeInTheDocument();
    expect(within(card).getByText("−Rs. 899")).toHaveClass("out");
    await userEvent.click(within(card).getByRole("button", { name: "Yes, count it" }));
    await waitFor(() => expect(api.writes("POST", "/3/resolve-review")).toHaveLength(1));
    expect(api.writes("POST", "/3/resolve-review")[0].body).toEqual({ action: "commit" });
    expect(await within(reviewDialog()).findByText("All caught up")).toBeInTheDocument();
    await userEvent.click(within(reviewDialog()).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Review" })).not.toBeInTheDocument());
    expect(await screen.findByText(/Everything in November is counted/)).toBeInTheDocument();
  });

  test("Enter says yes, and N asks before removing, then Not mine rejects the capture", async () => {
    const api = installApi([...BASE, tx({ id: 9, amount: -50000, date: "2026-11-23", vendorRaw: "Dawaai", vendorNormalized: "dawaai", reviewStatus: "pending_review" })]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Yes, count it" })).toHaveFocus());
    await userEvent.keyboard("n");
    expect(api.writes("POST", "resolve-review")).toHaveLength(0);
    expect(within(dialog).getByText(/Remove this purchase\?/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep it" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Not mine" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Yes, remove it" }));
    await waitFor(() => expect(api.writes("POST", "/3/resolve-review")).toHaveLength(1));
    expect(api.writes("POST", "/3/resolve-review")[0].body).toEqual({ action: "reject" });
    expect(await within(dialog).findByText("Dawaai")).toBeInTheDocument(); // on to the next card
    expect(within(dialog).getByText("2 of 2")).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Yes, count it" })).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(api.writes("POST", "/9/resolve-review")).toHaveLength(1));
    expect(api.writes("POST", "/9/resolve-review")[0].body).toEqual({ action: "commit" });
  });

  test("Later keeps a card for later; Look at them now brings it back", async () => {
    installApi([...BASE, tx({ id: 9, amount: -50000, date: "2026-11-23", vendorRaw: "Dawaai", vendorNormalized: "dawaai", reviewStatus: "pending_review" })]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "Later" }));
    expect(await within(dialog).findByText("2 of 2")).toBeInTheDocument();
    await userEvent.keyboard("{ArrowLeft}");
    expect(await within(dialog).findByText("2 purchases left for later")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Look at them now" }));
    expect(await within(dialog).findByRole("article", { name: "Needs you" })).toBeInTheDocument();
  });

  test("the email is shown in full: the whole subject and excerpt, no hint bar at the bottom, one progress count", async () => {
    const subject = "You spent Rs. 500 at Dawaai on 28 Nov 2026";
    const excerpt = `${"Thank you for using NayaPay. ".repeat(14)}Rs. 500 was spent at Dawaai on 28 Nov 2026.\nReference: ${"A".repeat(60)}`;
    expect(excerpt.length).toBeGreaterThan(400);
    installApi([...BASE, tx({ id: 9, amount: -50000, date: "2026-11-28", vendorRaw: "Dawaai", vendorNormalized: "dawaai", reviewStatus: "pending_review", provenance: JSON.stringify({ subject, bodyExcerpt: excerpt }) })]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    const mail = within(dialog).getByRole("region", { name: "The email" });
    expect(mail).toHaveTextContent(subject);
    expect(mail.querySelector(".tx-rev-q")?.textContent).toBe(excerpt);
    expect(mail.querySelectorAll("mark.tx-hit").length).toBeGreaterThanOrEqual(2);
    expect(dialog.querySelector(".tx-keys")).toBeNull();
    expect(within(dialog).getByText("1 of 2").tagName).toBe("B");
  });

  test("Previous and Next move between cards and disable at the ends; the progress bar fills as cards are decided", async () => {
    const many = Array.from({ length: 10 }, (_, i) => tx({ id: 20 + i, amount: -10000 - i, date: `2026-11-${String(20 - i).padStart(2, "0")}`, vendorRaw: `Shop${i}`, vendorNormalized: `shop${i}`, reviewStatus: "pending_review" }));
    const api = installApi([...NO_REVIEW, ...many]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    expect(within(dialog).getByText("1 of 10")).toBeInTheDocument();
    const bar = within(dialog).getByRole("progressbar", { name: "Review progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "1");
    expect(bar).toHaveAttribute("aria-valuemax", "10");
    expect(bar).toHaveAttribute("aria-valuetext", "1 of 10");
    expect(bar.querySelectorAll("i")).toHaveLength(10);
    expect(bar.querySelectorAll("i.past")).toHaveLength(0);
    expect(bar.querySelectorAll("i.cur")).toHaveLength(1);
    expect(bar.querySelector("i")).toHaveClass("cur");
    const prev = within(dialog).getByRole("button", { name: "Previous purchase" });
    const next = within(dialog).getByRole("button", { name: "Next purchase" });
    expect(prev).toBeDisabled();
    await userEvent.click(next);
    expect(within(dialog).getByText("2 of 10")).toBeInTheDocument();
    {
      const segs = within(dialog).getByRole("progressbar", { name: "Review progress" }).querySelectorAll("i");
      expect(segs[0]).toHaveClass("past");
      expect(segs[1]).toHaveClass("cur");
      expect(segs[2]).not.toHaveClass("past");
      expect(segs[2]).not.toHaveClass("cur");
    }
    expect(within(dialog).queryByRole("button", { name: "Keyboard shortcuts" })).toBeNull();
    expect(dialog.querySelector("kbd")).toBeNull();
    expect(prev).toBeEnabled();
    await userEvent.click(prev);
    expect(within(dialog).getByText("1 of 10")).toBeInTheDocument();
    expect(prev).toBeDisabled();
    for (let i = 0; i < 9; i++) await userEvent.click(next);
    expect(within(dialog).getByText("10 of 10")).toBeInTheDocument();
    expect(next).toBeDisabled();
    expect(api.writes("POST", "resolve-review")).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole("button", { name: "Yes, count it" }));
    await waitFor(() => expect(api.writes("POST", "resolve-review")).toHaveLength(1));
  });

  test("a failed Yes explains itself inside the card, toasts, and the card stays", async () => {
    installApi(BASE, { write: () => jsonResponse({ error: { code: "bad", message: "Could not confirm" } }, 400) });
    await ready();
    await userEvent.click(strip());
    await userEvent.click(within(reviewDialog()).getByRole("button", { name: "Yes, count it" }));
    expect(await within(reviewDialog()).findByRole("alert")).toHaveTextContent(/Could not confirm/);
    expect(showError).toHaveBeenCalled();
    expect(within(reviewDialog()).getByRole("button", { name: "Yes, count it" })).toBeEnabled();
    expect(within(reviewDialog()).getByText("1 of 1")).toBeInTheDocument();
  });

  const missing = () => tx({ id: 8, amount: 0, date: "2026-11-24", vendorRaw: "(unrecognized)", vendorNormalized: "unrecognized", category: "Uncategorized", reviewStatus: "pending_review" });

  test("a missing amount: Save and next stays off until the amount is valid, then saves it negative and commits", async () => {
    const api = installApi([...NO_REVIEW, missing()]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    expect(within(dialog).getByText("How much was it?")).toBeInTheDocument();
    const save = within(dialog).getByRole("button", { name: "Save and next" });
    const input = within(dialog).getByRole("textbox", { name: "Amount in rupees" });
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
    expect(await within(dialog).findByText("All caught up")).toBeInTheDocument();
  });

  /* ---------- review: the complete card ---------- */
  const SENDER = "NayaPay <service@nayapay.com>";
  const mail = (id: number, subject: string, bodyExcerpt: string, over: Partial<Transaction> = {}) =>
    tx({ id, amount: 0, date: "2026-11-28", vendorRaw: SENDER, vendorNormalized: "nayapay", category: "Uncategorized", reviewStatus: "pending_review", provenance: JSON.stringify({ subject, bodyExcerpt }), ...over });
  const gotMail = (over: Partial<Transaction> = {}) => mail(12, "You got Rs. 5,700 from Sana Mirza", "NayaPay Email\n\n\nYou got Rs. 5,700\n\n-->\n\nfrom Sana Mirza on 28 Nov 2026\n\n", over);
  const spentMail = (over: Partial<Transaction> = {}) => mail(13, "You spent Rs. 900 at Dawaai", "You spent Rs. 900 at Dawaai.", over);
  const radio = (dialog: HTMLElement, name: string) => within(dialog).getByRole("radio", { name });

  test("money direction is guessed from the email: in for 'You got…', out for 'You spent…', with the reason shown", async () => {
    installApi([...NO_REVIEW, gotMail(), spentMail({ date: "2026-11-27" })]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    expect(radio(dialog, "Money in")).toHaveAttribute("aria-checked", "true");
    expect(within(dialog).getByText(/We guessed money in from “You got…”/)).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox", { name: "Who or where" })).toHaveValue("Sana Mirza");
    await userEvent.click(within(dialog).getByRole("button", { name: "Next purchase" }));
    expect(radio(dialog, "Money out")).toHaveAttribute("aria-checked", "true");
    expect(within(dialog).getByText(/We guessed money out from “You spent…”/)).toBeInTheDocument();
  });

  test("the header names NayaPay, not the raw sender, and previews the amount in its direction", async () => {
    installApi([...NO_REVIEW, gotMail()]);
    await ready();
    await userEvent.click(strip());
    const card = within(reviewDialog()).getByRole("article", { name: "Needs you" });
    expect(card.querySelector(".tx-rv-id b")).toHaveTextContent(/^NayaPay$/);
    expect(card).not.toHaveTextContent("service@nayapay.com");
    expect(card.querySelector(".tx-rv-amt")).toHaveTextContent("No amount");
    await userEvent.type(within(card).getByRole("textbox", { name: "Amount in rupees" }), "5700");
    expect(card.querySelector(".tx-rv-amt")).toHaveTextContent("+Rs. 5,700");
    expect(card.querySelector(".tx-rv-amt")).toHaveClass("in");
  });

  test("the suggested amount follows the chosen direction", async () => {
    installApi([...NO_REVIEW, gotMail({ suggestion: { amount: 570000, suggestedAt: "2026-11-28T00:00:00Z", model: "m" }, suggestionStatus: "pending" })]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    expect(within(dialog).getByRole("textbox", { name: "Amount in rupees" })).toHaveValue("5700");
    expect(within(dialog).getByText(/Suggested: \+Rs\. 5,700/)).toBeInTheDocument();
    await userEvent.click(radio(dialog, "Money out"));
    expect(within(dialog).getByText(/Suggested: −Rs\. 5,700/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Suggested: \+Rs/)).not.toBeInTheDocument();
  });

  test("toggling direction flips the sign sent in the PATCH", async () => {
    const api = installApi([...NO_REVIEW, gotMail()]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Amount in rupees" }), "5700");
    await userEvent.click(radio(dialog, "Money out"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save and next" }));
    await waitFor(() => expect(api.writes("POST", "/12/resolve-review")).toHaveLength(1));
    expect((api.writes("PATCH", "/transactions/12")[0].body as { amount: number }).amount).toBe(-570000);
  });

  test("category, signed amount and an edited name go in one PATCH, then commit", async () => {
    const api = installApi([...NO_REVIEW, gotMail()]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    expect(within(dialog).getByRole("button", { name: "Transfers" })).toHaveAttribute("aria-pressed", "true"); // money in: a sensible default
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Amount in rupees" }), "5700");
    await userEvent.clear(within(dialog).getByRole("textbox", { name: "Who or where" }));
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Who or where" }), "Ariba F");
    await userEvent.click(within(dialog).getByRole("button", { name: "Groceries" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save and next" }));
    await waitFor(() => expect(api.writes("POST", "/12/resolve-review")).toHaveLength(1));
    expect(api.writes("PATCH", "/transactions/12")).toHaveLength(1);
    expect(api.writes("PATCH", "/transactions/12")[0].body).toEqual({ amount: 570000, category: "Groceries", vendorRaw: "Ariba F" });
    expect(api.calls.map((c) => `${c.method} ${c.url.split("/api")[1]}`).filter((c) => c.includes("/12"))).toEqual(["PATCH /transactions/12", "POST /transactions/12/resolve-review"]);
  });

  test("the guessed name is saved as the vendor when it replaces the sender address", async () => {
    const api = installApi([...NO_REVIEW, gotMail()]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Amount in rupees" }), "5700");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save and next" }));
    await waitFor(() => expect(api.writes("POST", "/12/resolve-review")).toHaveLength(1));
    expect(api.writes("PATCH", "/transactions/12")[0].body).toEqual({ amount: 570000, category: "Transfers", vendorRaw: "Sana Mirza" });
  });

  test("if the PATCH works and the commit fails, the card stays and says the changes were saved", async () => {
    const api = installApi([...NO_REVIEW, gotMail()], { write: (c) => (c.url.includes("/12/resolve-review") ? jsonResponse({ error: { code: "bad", message: "Commit refused" } }, 400) : undefined) });
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Amount in rupees" }), "5700");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save and next" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/changes were saved, but we couldn't count it yet/);
    expect(api.writes("PATCH", "/transactions/12")).toHaveLength(1);
    expect(within(dialog).getByRole("article", { name: "Needs you" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Save and next" })).toBeEnabled();
  });

  test("a confirm item with nothing changed just commits, with no PATCH", async () => {
    const api = installApi([...NO_REVIEW, spentMail({ amount: -90000, vendorRaw: "Dawaai", category: "Health" })]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    expect(within(dialog).getByRole("textbox", { name: "Amount in rupees" })).toHaveValue("900");
    expect(radio(dialog, "Money out")).toHaveAttribute("aria-checked", "true");
    await userEvent.click(within(dialog).getByRole("button", { name: "Yes, count it" }));
    await waitFor(() => expect(api.writes("POST", "/13/resolve-review")).toHaveLength(1));
    expect(api.writes("PATCH", "/transactions/13")).toHaveLength(0);
  });

  test("email text is tidied for reading: blank-line runs collapsed, the arrow and NayaPay Email banner gone, every word kept", async () => {
    installApi([...NO_REVIEW, gotMail()]);
    await ready();
    await userEvent.click(strip());
    const body = within(reviewDialog()).getByRole("region", { name: "The email" }).querySelector(".tx-rev-q") as HTMLElement;
    expect(body.textContent).toBe("You got Rs. 5,700\nfrom Sana Mirza on 28 Nov 2026");
    expect(body.textContent).not.toContain("-->");
    expect(body.textContent).not.toContain("NayaPay Email");
  });

  test("the card keeps one fixed size between items of different email length", async () => {
    installApi([...NO_REVIEW, gotMail({ provenance: JSON.stringify({ subject: "You got Rs. 5,700 from Sana Mirza", bodyExcerpt: "Line of text.\n".repeat(80) }) }), spentMail({ date: "2026-11-27" })]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    const sizing = () => {
      const card = dialog.querySelector(".tx-rv") as HTMLElement;
      return { cls: card.className.replace(/\s*out-[rl]/, ""), style: card.getAttribute("style"), stage: dialog.querySelectorAll(".tx-rstage").length, scroll: !!card.querySelector(".tx-rv-scroll") };
    };
    const first = sizing();
    await userEvent.click(within(dialog).getByRole("button", { name: "Next purchase" }));
    expect(within(dialog).getByText("2 of 2")).toBeInTheDocument();
    expect(sizing()).toEqual(first);
    expect(first).toEqual({ cls: "tx-rv", style: null, stage: 1, scroll: true });
  });

  const suggested = () => tx({ id: 9, amount: -50000, date: "2026-11-23", vendorRaw: "Dawaai", vendorNormalized: "dawaai", category: "Uncategorized", reviewStatus: "pending_review", suggestion: { category: "Health", suggestedAt: "2026-11-23T00:00:00Z", model: "m" }, suggestionStatus: "pending" });

  test("a suggested category: Use sets it and confirms", async () => {
    const api = installApi([...NO_REVIEW, suggested()]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    expect(within(dialog).getByText("Put it in Health?")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Use Health" }));
    await waitFor(() => expect(api.writes("POST", "/9/resolve-review")).toHaveLength(1));
    expect(api.writes("PATCH", "/9/category")[0].body).toEqual({ category: "Health" });
  });

  test("Pick another opens the compact picker, and choosing one sets it and confirms", async () => {
    const api = installApi([...NO_REVIEW, suggested()]);
    await ready();
    await userEvent.click(strip());
    const dialog = reviewDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "Pick another" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Groceries" }));
    await waitFor(() => expect(api.writes("POST", "/9/resolve-review")).toHaveLength(1));
    expect(api.writes("PATCH", "/9/category")[0].body).toEqual({ category: "Groceries" });
  });

  const pair = () => [
    tx({ id: 10, amount: -250000, date: "2026-11-22", vendorRaw: "Cafe Aylanto", vendorNormalized: "aylanto", category: "Food & Dining", dedupGroupId: "g1", dedupResolution: "pending" }),
    tx({ id: 11, amount: -250000, date: "2026-11-22", vendorRaw: "AYLANTO LHR", vendorNormalized: "aylanto lhr", category: "Food & Dining", source: "statement_import", dedupGroupId: "g1", dedupResolution: "pending" }),
  ];

  test("a possible duplicate is one card for the pair, and its action opens Dedup Review", async () => {
    const api = installApi([...NO_REVIEW, ...pair()]);
    await ready();
    expect(strip()).toHaveTextContent("1 needs you"); // one item per pair, not two
    await userEvent.click(strip());
    const card = within(reviewDialog()).getByRole("article", { name: "Possible duplicate" });
    expect(within(card).getByText("These look the same. Keep one?")).toBeInTheDocument();
    expect(within(card).getByText("From a NayaPay email")).toBeInTheDocument();
    expect(within(card).getByText("From your statement")).toBeInTheDocument();
    expect(within(card).getAllByText("−Rs. 2,500")).toHaveLength(2);
    expect(within(card).getByRole("link", { name: "Open Dedup Review" })).toHaveAttribute("href", "/dedup-review");
    expect(within(card).queryByRole("button", { name: "Not mine" })).not.toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });

  /* ---------- search ---------- */
  test("search tokens filter the ledger, the footer describes the result, Backspace removes the last token", async () => {
    installApi(BASE);
    await ready();
    const box = screen.getByRole("combobox", { name: "Search purchases" });
    await userEvent.type(box, "gro");
    await userEvent.click(screen.getByRole("option", { name: "Category: Groceries" }));
    expect(screen.getByText("Category: Groceries")).toBeInTheDocument();
    expect(screen.getByText("1 of 6 purchases")).toBeInTheDocument();
    expect(within(ledger()).queryByText("Starbucks")).not.toBeInTheDocument();
    expect(within(ledger()).getByText("Carrefour")).toBeInTheDocument();
    expect(screen.getByText(/That's every match in November/)).toBeInTheDocument();
    await userEvent.keyboard("{Backspace}");
    expect(screen.queryByText("Category: Groceries")).not.toBeInTheDocument();
    expect(screen.getByText(/That's all for November/)).toBeInTheDocument();
  });

  test("typing a merchant filters as you type, and \"/\" focuses the search", async () => {
    installApi(BASE);
    await ready();
    await userEvent.keyboard("/");
    expect(screen.getByRole("combobox", { name: "Search purchases" })).toHaveFocus();
    await userEvent.keyboard("star");
    expect(within(ledger()).queryByText("Carrefour")).not.toBeInTheDocument();
    expect(screen.getByText("2 of 6 purchases")).toBeInTheDocument();
  });

  test("a search that matches nothing explains with the month's own numbers and Clear search restores the ledger", async () => {
    installApi(BASE);
    await ready();
    await userEvent.type(screen.getByRole("combobox", { name: "Search purchases" }), "50000");
    await userEvent.click(screen.getByRole("option", { name: "Over Rs. 50,000" }));
    expect(screen.getByText("Nothing over Rs. 50,000 in November.")).toBeInTheDocument();
    expect(screen.getByText("The biggest was Transfer to ••••3456 Ali, Rs. 6,000.")).toBeInTheDocument();
    expect(screen.getByText("0 of 6 purchases")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(within(ledger()).getAllByText("Starbucks").length).toBeGreaterThan(0);
  });

  test("a free-text search with no match says what was searched for", async () => {
    installApi(BASE);
    await ready();
    await userEvent.type(screen.getByRole("combobox", { name: "Search purchases" }), "zzz");
    expect(screen.getByText("Nothing matches “zzz” in November.")).toBeInTheDocument();
  });

  test("the To review filter narrows to what needs you, and an emptied filter says so", async () => {
    installApi(NO_REVIEW);
    await ready();
    await userEvent.type(screen.getByRole("combobox", { name: "Search purchases" }), "review");
    await userEvent.click(screen.getByRole("option", { name: "To review" }));
    expect(screen.getByText("Nothing left to review in November.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show all purchases" }));
    expect(within(ledger()).getAllByText("Starbucks").length).toBeGreaterThan(0);
  });

  test("Escape clears the search when nothing is open", async () => {
    installApi(BASE);
    await ready();
    await userEvent.type(screen.getByRole("combobox", { name: "Search purchases" }), "star");
    row("Starbucks").focus();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("combobox", { name: "Search purchases" })).toHaveValue("");
    expect(screen.getByText(/That's all for November/)).toBeInTheDocument();
  });

  /* ---------- months ---------- */
  test("the ruler changes the month, the sentence and the ledger, and keeps it in the URL", async () => {
    installApi(NO_REVIEW);
    await ready();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("You made 5 purchases in November.");
    await userEvent.click(screen.getByRole("option", { name: /October 2026/ }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("You made 1 purchase in October.");
    expect(within(ledger()).getByText("Imtiaz")).toBeInTheDocument();
    expect(search().get("month")).toBe("2026-10");
    expect(search().get("id")).toBeNull();
  });

  test("changing the month closes an open purchase", async () => {
    installApi(NO_REVIEW);
    await ready();
    await userEvent.click(row("Starbucks"));
    expect(dock()).toHaveAttribute("data-panel", "true");
    await userEvent.click(screen.getByRole("option", { name: /October 2026/ }));
    expect(dock()).toHaveAttribute("data-panel", "false");
    expect(search().get("id")).toBeNull();
  });

  test("the month footer offers the month before, and the first month says it is the first", async () => {
    installApi(NO_REVIEW);
    await ready();
    await userEvent.click(screen.getByRole("button", { name: /Go to October/ }));
    expect(search().get("month")).toBe("2026-10");
    expect(screen.getByText("That is the first month on record.")).toBeInTheDocument();
  });

  test("a month inside the ruler with nothing in it says so and offers the nearest month", async () => {
    installApi([STARBUCKS, tx({ id: 30, date: "2026-08-12", vendorRaw: "Old", vendorNormalized: "old" })]);
    renderPage("/transactions?month=2026-10");
    expect(await screen.findByText("Nothing recorded in October 2026.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("No purchases are recorded for October.");
    expect(screen.getByRole("link", { name: "Add a purchase from October" })).toHaveAttribute("href", "/log-transaction");
    expect(screen.getByText("No purchases this month")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Go to November/ }));
    expect(search().get("month")).toBe("2026-11");
    expect(within(ledger()).getAllByText("Starbucks").length).toBeGreaterThan(0);
  });

  /* ---------- phone: a purchase is a bottom sheet ---------- */
  test("on a phone a row opens a bottom sheet; Escape closes it and focus returns to the row", async () => {
    phoneWidth();
    installApi(NO_REVIEW);
    await ready();
    expect(screen.queryByRole("region", { name: /Purchase details/ })).not.toBeInTheDocument(); // no docked panel on a phone
    expect(sheetEl()).toHaveAttribute("data-open", "false");
    await userEvent.click(row("Starbucks"));
    const sheet = await screen.findByRole("dialog", { name: "Purchase details: Starbucks" });
    expect(sheet).toHaveAttribute("data-open", "true");
    expect(within(sheet).getByRole("heading", { name: "Starbucks" })).toBeInTheDocument();
    expect(sheet.querySelector(".tx-fig")).toHaveClass("out");
    await waitFor(() => expect(within(sheet).getByRole("button", { name: "Close details" })).toHaveFocus());
    expect(search().get("id")).toBe("1");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(sheetEl()).toHaveAttribute("data-open", "false"));
    await waitFor(() => expect(row("Starbucks")).toHaveFocus());
    expect(search().get("id")).toBeNull();
  });

  test("the sheet's handle moves between half and full with the arrow keys, and Down from half dismisses it", async () => {
    phoneWidth();
    installApi(NO_REVIEW);
    await ready();
    await userEvent.click(row("Starbucks"));
    const sheet = await screen.findByRole("dialog", { name: "Purchase details: Starbucks" });
    await waitFor(() => expect(sheet).toHaveAttribute("data-det", "half"));
    await waitFor(() => expect(within(sheet).getByRole("button", { name: "Close details" })).toHaveFocus()); // the sheet takes focus when it opens
    const grab = within(sheet).getByRole("button", { name: /Resize/ });
    grab.focus();
    await userEvent.keyboard("{ArrowUp}");
    expect(sheet).toHaveAttribute("data-det", "full");
    await userEvent.keyboard("{ArrowDown}");
    expect(sheet).toHaveAttribute("data-det", "half");
    await userEvent.keyboard("{ArrowDown}");
    await waitFor(() => expect(search().get("id")).toBeNull());
    await waitFor(() => expect(sheetEl()).toHaveAttribute("data-open", "false"));
  });

  test("on a phone, tapping another row swaps the sheet's purchase without closing it", async () => {
    phoneWidth();
    installApi(NO_REVIEW);
    await ready("/transactions?month=2026-11&id=1");
    const sheet = await screen.findByRole("dialog", { name: "Purchase details: Starbucks" });
    expect(sheet).toHaveAttribute("data-open", "true");
    sheet.setAttribute("data-keep", "yes"); // the same element stays
    // The ledger is inert behind a sheet, so the swap here comes from the history list inside it.
    await userEvent.click(within(sheet).getByRole("button", { name: /More from this merchant/ }));
    await userEvent.click(within(sheet).getByRole("button", { name: /10 Nov/ }));
    expect(search().get("id")).toBe("6");
    expect(screen.getByRole("dialog", { name: "Purchase details: Starbucks" })).toHaveAttribute("data-keep", "yes");
  });
});
