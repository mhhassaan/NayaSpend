import { afterEach, describe, expect, test } from "vitest";
import type { Budget, Category, CategoryRule, Transaction } from "../../types/transaction";
import { categoryList, catVar } from "../transactions/model";
import { nameProblem } from "./CategoryForm";
import { buildPage, categoriesGreeting, planFor, planNote, splitOf } from "./model";
import { customNames, lookOf, resetCustomCategories, setCustomCategories } from "./registry";

const tx = (o: Partial<Transaction>): Transaction => ({
  id: 1, amount: -10000, date: "2026-11-10", vendorRaw: "X", vendorNormalized: "x", category: "Groceries", source: "gmail_email", provenance: "{}", reviewStatus: "committed",
  dedupGroupId: null, dedupResolution: null, deletedAt: null, gmailMessageId: null, statementRowKey: null, ...o,
});
const cat = (name: string, builtin = true, color = "c1"): Category => ({ id: builtin ? null : 5, name, icon: "tag", color, builtin, rules: 0 });
const RIDES = cat("Ride sharing", false, "c6");
afterEach(() => resetCustomCategories());

describe("the look registry", () => {
  test("built-ins keep their fixed colour, custom ones use theirs, older free text keeps its name-based colour", () => {
    expect(lookOf("Groceries")).toMatchObject({ color: "c6", icon: "cart", custom: false, known: true });
    expect(catVar("Food & Dining")).toBe("var(--nd-c1)");
    expect(lookOf("Ride sharing").known).toBe(false);
    const before = catVar("Ride sharing");
    setCustomCategories([RIDES]);
    expect(lookOf("ride SHARING")).toMatchObject({ icon: "tag", color: "c6", custom: true, known: true });
    expect(catVar("Ride sharing")).toBe("var(--nd-c6)");
    expect(customNames()).toEqual(["Ride sharing"]);
    resetCustomCategories();
    expect(catVar("Ride sharing")).toBe(before);
  });

  test("categoryList: built-ins, then your own, then older free-text categories from the data, no repeats", () => {
    setCustomCategories([RIDES]);
    const list = categoryList([tx({ category: "Fitness" }), tx({ category: "ride sharing" }), tx({ category: "Health" })]);
    expect(list.slice(0, 7)).toEqual(["Transfers", "Health", "Food & Dining", "Groceries", "Transport", "Utilities", "Uncategorized"]);
    expect(list.slice(7)).toEqual(["Ride sharing", "Fitness"]);
  });
});

describe("buildPage", () => {
  const cats = [cat("Groceries"), cat("Health"), cat("Uncategorized"), RIDES];
  const rows = [
    tx({ id: 1, amount: -300000, category: "Groceries" }),
    tx({ id: 2, amount: -100000, category: "Ride sharing" }),
    tx({ id: 3, amount: -200000, category: "Groceries", date: "2026-10-10" }),
    tx({ id: 4, amount: -50000, category: "Uncategorized", date: "2026-11-20" }),
    tx({ id: 5, amount: 900000, category: "Groceries" }), // money in
    tx({ id: 6, amount: -70000, category: "Groceries", reviewStatus: "pending_review" }), // not counted yet
    tx({ id: 7, amount: -70000, category: "Groceries", deletedAt: "2026-11-11" }), // gone
  ];
  const rules: CategoryRule[] = [{ id: 1, vendor: "x", name: "X", category: "Ride sharing", payments: 4 }];

  test("sums money out per category for the month, with share, last month and rules; biggest first, quiet last", () => {
    const page = buildPage(cats, rows.filter((t) => !t.deletedAt), rules, "2026-11");
    expect(page.cards.map((c) => c.category.name)).toEqual(["Groceries", "Ride sharing", "Health"]);
    expect(page.cards[0]).toMatchObject({ sum: 300000, count: 1, last: 200000, share: 67 });
    expect(page.cards[1]).toMatchObject({ sum: 100000, share: 22, last: 0, rules });
    expect(page.cards[2]).toMatchObject({ sum: 0, count: 0, share: 0 });
    expect(page.total).toBe(450000);
    expect(page.top?.category.name).toBe("Groceries");
  });

  test("Needs a home is the month's counted uncategorised payments, newest first", () => {
    const page = buildPage(cats, rows, rules, "2026-11");
    expect(page.needs.map((t) => t.id)).toEqual([4]);
    expect(splitOf(page, rows, "2026-11").map((p) => p.name)).toEqual(["Groceries", "Ride sharing", "Uncategorized"]);
  });

  test("an empty month has no top category and a total of nothing", () => {
    const page = buildPage(cats, [], [], "2026-11");
    expect(page.total).toBe(0);
    expect(page.top).toBeNull();
    expect(page.cards.every((c) => c.sum === 0)).toBe(true);
  });

  test("the header sentence: needs a home first, then the biggest category, then rest", () => {
    const full = buildPage(cats, rows, rules, "2026-11");
    const g = categoriesGreeting(10, "Hassaan Khan", { month: "2026-11", monthName: "November", page: full });
    expect(g.hello).toBe("Good morning, Hassaan.");
    expect(`${g.pre}${g.fx}${g.post}`).toBe("1 payment in November needs a home.");
    const calm = buildPage(cats, rows.filter((t) => t.category !== "Uncategorized"), rules, "2026-11");
    expect(`${categoriesGreeting(10, null, { month: "2026-11", monthName: "November", page: calm }).fx}`).toBe("November’s Rs. 4,000");
    const none = buildPage(cats, [], [], "2026-11");
    expect(categoriesGreeting(10, null, { month: "2026-11", monthName: "November", page: none }).post).toMatch(/resting/);
    expect(categoriesGreeting(10, null, { month: "2026-11", monthName: "November", page: null }).fx).toBe("your categories");
    expect(categoriesGreeting(10, null, { month: "2026-11", monthName: "November", page: null, failed: true }).fx).toBe("categories");
  });
});

describe("plans and names", () => {
  const plan = (category: string): Budget => ({ id: 1, category, limitAmount: 1, periodType: "monthly", lastAlertedThreshold: null, lastAlertedPeriodStart: null });
  test("what deleting does to a plan, in words", () => {
    expect(planFor([plan("Ride sharing")], "Ride sharing")).toBeDefined();
    expect(planNote(undefined, "Transport", false)).toBeNull();
    expect(planNote(plan("A"), "Uncategorized", false)).toMatch(/goes away/);
    expect(planNote(plan("A"), "Transport", false)).toBe("Its plan in Budgets moves to Transport.");
    expect(planNote(plan("A"), "Transport", true)).toMatch(/adds to Transport’s plan/);
  });
  test("nameProblem: blank, too long, taken (any case), fine", () => {
    expect(nameProblem("  ", [])).toBe("Give it a name.");
    expect(nameProblem("x".repeat(25), [])).toBe("Keep it under 24 characters.");
    expect(nameProblem("health", ["Health"])).toBe("You already have one called that.");
    expect(nameProblem(" Rent ", ["Health"])).toBe("");
  });
});
