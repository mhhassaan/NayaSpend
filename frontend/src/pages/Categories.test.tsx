import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { toast } from "sonner";
import { Categories } from "./Categories";
import { renderWithProviders, jsonResponse } from "../../test/helpers";
import { resetCustomCategories } from "../components/categories/registry";
import { setSessionUser } from "../lib/session";
import { CANONICAL_CATEGORIES } from "../../../shared/categories";
import type { Budget, Category, CategoryRule, Transaction } from "../types/transaction";

vi.mock("sonner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("sonner")>();
  return { ...actual, toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) };
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-28T10:00:00"));
  vi.clearAllMocks();
  resetCustomCategories();
  setSessionUser({ id: 1, email: "h@example.com", displayName: "Hassaan Khan" } as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function tx(o: Partial<Transaction> = {}): Transaction {
  return {
    id: 1, amount: -100000, date: "2026-11-10", vendorRaw: "Hot n Spicy", vendorNormalized: "hot n spicy", category: "Food & Dining", source: "gmail_email",
    provenance: "{}", reviewStatus: "committed", dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: null, statementRowKey: null, ...o,
  };
}
const style = (name: string): Category => ({ id: null, name, icon: name === "Uncategorized" ? "tag" : "fork", color: "c1", builtin: true, rules: 0 });
const RIDES: Category = { id: 7, name: "Ride sharing", icon: "car", color: "c6", builtin: false, rules: 1 };
const SAIF = { vendorRaw: "Saif Ullah", vendorNormalized: "saif ullah" };
const ROWS = [
  tx({ id: 1, amount: -300000 }), // Food, Nov
  tx({ id: 2, amount: -100000, vendorRaw: "Imtiaz", vendorNormalized: "imtiaz", category: "Groceries" }),
  tx({ id: 3, amount: -45000, ...SAIF, category: "Ride sharing", date: "2026-11-12" }),
  tx({ id: 4, amount: -45000, ...SAIF, category: "Ride sharing", date: "2026-11-13" }),
  tx({ id: 5, amount: -45000, ...SAIF, category: "Ride sharing", date: "2026-10-12" }), // last month
  tx({ id: 6, amount: -250000, vendorRaw: "Traffic challan", vendorNormalized: "traffic challan", category: "Uncategorized", date: "2026-11-20" }),
  tx({ id: 7, amount: 900000, vendorRaw: "Salary", vendorNormalized: "salary", category: "Transfers" }), // money in: not spending
  tx({ id: 8, amount: -50000, vendorRaw: "Held", vendorNormalized: "held", category: "Food & Dining", reviewStatus: "pending_review" }), // not counted
];
const RULES: CategoryRule[] = [{ id: 1, vendor: "saif ullah", name: "Saif Ullah", category: "Ride sharing", payments: 3 }];
const PLAN: Budget = { id: 1, category: "Ride sharing", limitAmount: 500000, periodType: "monthly", lastAlertedThreshold: null, lastAlertedPeriodStart: null };

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
function installApi(o: { rows?: Transaction[]; customs?: Category[]; rules?: CategoryRule[]; budgets?: Budget[]; failCategories?: boolean; write?: (c: Call) => Response | undefined } = {}) {
  const rows = (o.rows ?? ROWS).map((r) => ({ ...r }));
  const customs = (o.customs ?? [RIDES]).map((c) => ({ ...c }));
  const rules = (o.rules ?? RULES).map((r) => ({ ...r }));
  const calls: Call[] = [];
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "GET") {
      if (url.includes("/api/onboarding")) return jsonResponse({ step: "app", dismissed: true, hintsSeen: [], tipsOff: true, completedAt: "2026-01-01T00:00:00.000Z" });
      if (/\/api\/categories$/.test(url)) return o.failCategories ? jsonResponse({ error: { code: "bad", message: "Categories broke" } }, 500) : jsonResponse([...CANONICAL_CATEGORIES.map(style), ...customs]);
      if (url.includes("/api/categories/rules")) return jsonResponse(rules);
      if (url.includes("/api/budgets")) return jsonResponse(o.budgets ?? []);
      if (url.includes("/api/transactions")) {
        const earlier = url.match(/\/api\/transactions\/(\d+)\/earlier-count/);
        return earlier ? jsonResponse({ count: 0 }) : jsonResponse(rows);
      }
      if (url.includes("/api/logos")) return new Response(new Blob(["x"]), { status: 200 });
    }
    const call: Call = { url, method, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const custom = o.write?.(call);
    if (custom) return custom;
    const cat = url.match(/\/api\/categories\/(\d+)$/);
    if (method === "POST" && /\/api\/categories$/.test(url)) {
      const made: Category = { id: 20, name: String(call.body?.name), icon: String(call.body?.icon), color: String(call.body?.color), builtin: false, rules: 0 };
      customs.push(made);
      return jsonResponse(made, 201);
    }
    if (method === "PATCH" && cat) {
      const c = customs.find((x) => x.id === Number(cat[1]))!;
      const oldName = c.name;
      Object.assign(c, call.body);
      rows.forEach((r) => { if (r.category === oldName) r.category = c.name; });
      return jsonResponse(c);
    }
    if (method === "DELETE" && cat) {
      const c = customs.find((x) => x.id === Number(cat[1]))!;
      const to = String(call.body?.moveTo);
      const moved = rows.filter((r) => r.category === c.name).length;
      rows.forEach((r) => { if (r.category === c.name) r.category = to; });
      customs.splice(customs.indexOf(c), 1);
      return jsonResponse({ moved, rules: 1, moveTo: to, budget: null });
    }
    if (method === "PATCH" && url.match(/\/api\/categories\/rules\/(\d+)$/)) {
      const rule = rules[0];
      const before = rule.category;
      rule.category = String(call.body?.category);
      return jsonResponse({ id: rule.id, vendor: rule.vendor, category: rule.category, moved: 0, ids: [], undo: { category: rule.category, changes: [], rule: { vendor: rule.vendor, previous: before } } });
    }
    if (method === "DELETE" && url.match(/\/api\/account\/rules\/(\d+)$/)) { rules.splice(0, 1); return new Response(null, { status: 204 }); }
    if (method === "POST" && url.endsWith("/api/categories/rules")) { rules.push({ id: 9, vendor: String(call.body?.vendor), name: "Saif Ullah", category: String(call.body?.category), payments: 3 }); return jsonResponse({ id: 9, ...call.body, moved: 0, ids: [], undo: null }, 201); }
    if (method === "POST" && url.endsWith("/api/transactions/undo-category")) return jsonResponse({ restored: 0, ids: [] });
    const t = url.match(/\/api\/transactions\/(\d+)\/category$/);
    if (method === "PATCH" && t) {
      const r = rows.find((x) => x.id === Number(t[1]))!;
      const was = r.category;
      r.category = String(call.body?.category);
      return jsonResponse({ id: r.id, category: r.category, moved: 0, ids: [r.id], undo: { category: r.category, changes: [{ id: r.id, category: was }], rule: null } });
    }
    throw new Error(`installApi: unhandled ${method} ${url}`);
  });
  vi.stubGlobal("fetch", spy);
  return { rows, customs, rules, calls, writes: (method: string, fragment: string) => calls.filter((c) => c.method === method && c.url.includes(fragment)) };
}

/** Press Undo on the first toast. */
const undo = () => (vi.mocked(toast).mock.calls[0][1] as unknown as { action: { onClick: () => void } }).action.onClick();

async function ready() {
  renderWithProviders(<Categories />, { initialEntries: ["/categories"] });
  await screen.findByRole("article", { name: "Food & Dining" });
}
const card = (name: string) => screen.getByRole("article", { name });
const menu = async (name: string, item: string) => {
  await userEvent.click(within(card(name)).getByRole("button", { name: `More for ${name}` }));
  await userEvent.click(screen.getByRole("menuitem", { name: item }));
};

describe("Categories page", () => {
  test("shows a loading state, then the greeting, the month bar and a card per category", async () => {
    installApi();
    renderWithProviders(<Categories />);
    expect(screen.getByLabelText("Loading categories")).toBeInTheDocument();
    await screen.findByRole("article", { name: "Food & Dining" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/1 payment in November needs a home/);
    expect(screen.getByRole("listbox")).toBeInTheDocument(); // the month bar
    const names = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(names).toEqual(expect.arrayContaining(["Food & Dining", "Ride sharing", "Groceries", "Transfers", "Health"]));
    expect(names).not.toContain("Uncategorized"); // that is "Needs a home"
    expect(screen.getByRole("button", { name: /A category of your own/ })).toBeInTheDocument();
  });

  test("a card shows the month total, share, last month, meter and its rules", async () => {
    installApi();
    await ready();
    const food = card("Food & Dining");
    expect(within(food).getByText("Rs. 3,000")).toBeInTheDocument(); // the held (pending review) payment is not counted
    expect(within(food).getByText("1 payment in November")).toBeInTheDocument();
    // Out in November: 3,000 + 1,000 + 450 + 450 + 2,500 = 7,400 (the salary is money in).
    expect(within(food).getByText(/41% of November\./)).toBeInTheDocument();
    const rides = card("Ride sharing");
    expect(within(rides).getByText("Rs. 900")).toBeInTheDocument();
    expect(within(rides).getByText(/Last month Rs. 450\./)).toBeInTheDocument();
    expect(within(rides).getByText("2 payments in November · yours")).toBeInTheDocument();
    expect(within(rides).getByText("Saif Ullah")).toBeInTheDocument();
    expect(within(rides).getByText("3 payments")).toBeInTheDocument();
    expect(within(card("Health")).getByText(/Nothing in November/)).toBeInTheDocument();
    expect(within(card("Health")).getByText(/None yet\. Sort a payment here and pick Always\./)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Spending by category: .*Food & Dining Rs\. 3,000/ })).toBeInTheDocument();
    expect(Number((card("Ride sharing").querySelector(".cg-meter") as HTMLElement).style.getPropertyValue("--p"))).toBeCloseTo(0.12, 5); // 12% of the month, rounded like the words beside it
  });

  test("built-in categories have no menu; your own can be edited, merged or deleted", async () => {
    installApi();
    await ready();
    expect(within(card("Health")).queryByRole("button", { name: /More for/ })).not.toBeInTheDocument();
    await userEvent.click(within(card("Ride sharing")).getByRole("button", { name: "More for Ride sharing" }));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Edit", "Merge into…", "Delete"]);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  test("New category: the form checks the name, then creates it and says so", async () => {
    const api = installApi();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: /New category/ }));
    const dlg = await screen.findByRole("dialog", { name: "New category" });
    await userEvent.type(within(dlg).getByRole("textbox", { name: "Name" }), "ride SHARING");
    await userEvent.click(within(dlg).getByRole("button", { name: "Create category" }));
    expect(within(dlg).getByRole("alert")).toHaveTextContent("You already have one called that.");
    expect(api.writes("POST", "/api/categories")).toHaveLength(0);
    await userEvent.clear(within(dlg).getByRole("textbox", { name: "Name" }));
    await userEvent.type(within(dlg).getByRole("textbox", { name: "Name" }), "Rent");
    await userEvent.click(within(dlg).getByRole("button", { name: "Home" }));
    await userEvent.click(within(dlg).getByRole("button", { name: "Pink" }));
    await userEvent.click(within(dlg).getByRole("button", { name: "Create category" }));
    await waitFor(() => expect(api.writes("POST", "/api/categories")).toHaveLength(1));
    expect(api.writes("POST", "/api/categories")[0].body).toEqual({ name: "Rent", icon: "home", color: "c3" });
    expect(await screen.findByRole("article", { name: "Rent" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("a server refusal shows under the name and keeps the dialog open", async () => {
    installApi({ write: () => new Response("You already have one called that.", { status: 409, headers: { "X-Error-Code": "conflict" } }) });
    await ready();
    await userEvent.click(screen.getByRole("button", { name: /New category/ }));
    const dlg = await screen.findByRole("dialog", { name: "New category" });
    await userEvent.type(within(dlg).getByRole("textbox", { name: "Name" }), "Fresh");
    await userEvent.click(within(dlg).getByRole("button", { name: "Create category" }));
    expect(await within(dlg).findByRole("alert")).toHaveTextContent(/already have one called that/);
    expect(screen.getByRole("dialog", { name: "New category" })).toBeInTheDocument();
  });

  test("Edit sends only what changed, and the card shows the new name", async () => {
    const api = installApi();
    await ready();
    await menu("Ride sharing", "Edit");
    const dlg = await screen.findByRole("dialog", { name: "Edit category" });
    const name = within(dlg).getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Ride sharing");
    await userEvent.clear(name);
    await userEvent.type(name, "Rides");
    await userEvent.click(within(dlg).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.writes("PATCH", "/api/categories/7")).toHaveLength(1));
    expect(api.writes("PATCH", "/api/categories/7")[0].body).toEqual({ name: "Rides" });
    expect(await screen.findByRole("article", { name: "Rides" })).toBeInTheDocument();
  });

  test("Delete asks where the payments go, explains the plan, and moves them", async () => {
    const api = installApi({ budgets: [PLAN, { ...PLAN, id: 2, category: "Groceries" }] });
    await ready();
    await menu("Ride sharing", "Delete");
    const dlg = await screen.findByRole("dialog", { name: "Delete Ride sharing?" });
    expect(within(dlg).getByText("Its 3 payments need a new home. Pick one.")).toBeInTheDocument();
    const to = within(dlg).getByRole("combobox", { name: "Move them to" });
    expect(to).toHaveValue("Uncategorized");
    expect(within(dlg).getByText(/plan in Budgets goes away/)).toBeInTheDocument();
    await userEvent.selectOptions(to, "Groceries");
    expect(within(dlg).getByText(/plan in Budgets adds to Groceries’ plan|plan in Budgets adds to Groceries’s plan/)).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole("button", { name: "Delete category" }));
    await waitFor(() => expect(api.writes("DELETE", "/api/categories/7")).toHaveLength(1));
    expect(api.writes("DELETE", "/api/categories/7")[0].body).toEqual({ moveTo: "Groceries" });
    await waitFor(() => expect(screen.queryByRole("article", { name: "Ride sharing" })).not.toBeInTheDocument());
    expect(within(card("Groceries")).getByText("Rs. 1,900")).toBeInTheDocument(); // 1,000 plus the 900 that moved in
  });

  test("Keep it closes the delete dialog and changes nothing", async () => {
    const api = installApi();
    await ready();
    await menu("Ride sharing", "Delete");
    await userEvent.click(await screen.findByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.writes("DELETE", "/api/categories")).toHaveLength(0);
  });

  test("Merge lists every category except itself and Uncategorized, then moves across", async () => {
    const api = installApi();
    await ready();
    await menu("Ride sharing", "Merge into…");
    const dlg = await screen.findByRole("dialog", { name: "Merge Ride sharing into another" });
    const options = within(within(dlg).getByRole("combobox", { name: "Merge into" })).getAllByRole("option").map((o) => o.textContent);
    expect(options).not.toContain("Ride sharing");
    expect(options).not.toContain("Uncategorized");
    await userEvent.selectOptions(within(dlg).getByRole("combobox", { name: "Merge into" }), "Transport");
    await userEvent.click(within(dlg).getByRole("button", { name: "Merge" }));
    await waitFor(() => expect(api.writes("DELETE", "/api/categories/7")[0]?.body).toEqual({ moveTo: "Transport" }));
  });

  test("Needs a home lists the month's uncategorised payments; Sort files one and asks the question", async () => {
    const api = installApi();
    await ready();
    const home = screen.getByRole("region", { name: "Needs a home" });
    expect(within(home).getByText("Traffic challan")).toBeInTheDocument();
    expect(within(home).getByText("1 payment")).toBeInTheDocument();
    await userEvent.click(within(home).getByRole("button", { name: /Sort Traffic challan/ }));
    await userEvent.click(within(home).getByRole("button", { name: /^All categories/ }));
    await userEvent.click(within(home).getByRole("button", { name: "Transport" }));
    await waitFor(() => expect(api.writes("PATCH", "/6/category")).toHaveLength(1));
    expect(api.writes("PATCH", "/6/category")[0].body).toEqual({ category: "Transport", remember: false });
    expect(await within(home).findByRole("heading", { name: "Put every payment to Traffic challan in Transport?" })).toBeInTheDocument();
    await userEvent.click(within(home).getByRole("button", { name: "Just this one" }));
    await userEvent.click(within(home).getByRole("button", { name: "Done" }));
    expect(toast).toHaveBeenCalledWith("Moved to Transport.", expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }));
    await waitFor(() => expect(within(home).getByText(/Everything has a home/)).toBeInTheDocument());
  });

  test("with nothing to sort it says so", async () => {
    installApi({ rows: ROWS.filter((r) => r.id !== 6) });
    await ready();
    expect(within(screen.getByRole("region", { name: "Needs a home" })).getByText("Everything has a home. Nicely done.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Most of .*November.*went to Food & Dining/);
  });

  test("with no payments at all it does not claim everything has a home", async () => {
    installApi({ rows: [] });
    await ready();
    const home = within(screen.getByRole("region", { name: "Needs a home" }));
    expect(home.getByText("Nothing to sort yet.")).toBeInTheDocument();
    expect(home.queryByText(/Everything has a home/)).not.toBeInTheDocument();
  });

  test("editing a rule sends the new category, and Undo puts it back", async () => {
    const api = installApi();
    await ready();
    await userEvent.click(within(card("Ride sharing")).getByRole("button", { name: "Edit rule for Saif Ullah" }));
    const dlg = await screen.findByRole("dialog", { name: "Edit rule" });
    await userEvent.selectOptions(within(dlg).getByRole("combobox", { name: "Category" }), "Transport");
    await userEvent.click(within(dlg).getByRole("checkbox", { name: "Also move the earlier ones" }));
    await userEvent.click(within(dlg).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.writes("PATCH", "/api/categories/rules/1")).toHaveLength(1));
    expect(api.writes("PATCH", "/api/categories/rules/1")[0].body).toEqual({ category: "Transport", applyToPast: true });
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Saif Ullah now goes to Transport.", expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) })));
    undo();
    await waitFor(() => expect(api.writes("POST", "/undo-category")).toHaveLength(1));
  });

  test("removing a rule keeps past payments, and Undo makes the rule again", async () => {
    const api = installApi();
    await ready();
    await userEvent.click(within(card("Ride sharing")).getByRole("button", { name: "Remove rule for Saif Ullah" }));
    await waitFor(() => expect(api.writes("DELETE", "/api/account/rules/1")).toHaveLength(1));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Rule removed. 3 past payments stay put.", expect.anything()));
    expect(await within(card("Ride sharing")).findByText(/None yet/)).toBeInTheDocument();
    undo();
    await waitFor(() => expect(api.writes("POST", "/api/categories/rules")).toHaveLength(1));
    expect(api.writes("POST", "/api/categories/rules")[0].body).toMatchObject({ vendor: "saif ullah", category: "Ride sharing" });
  });

  test("another month changes the totals", async () => {
    installApi();
    await ready();
    await userEvent.click(screen.getByRole("option", { name: /^October 2026/ }));
    expect(within(card("Ride sharing")).getByText("Rs. 450")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/October/);
  });

  test("when categories cannot load it says so and offers Try again", async () => {
    installApi({ failCategories: true });
    renderWithProviders(<Categories />);
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t load your categories.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
