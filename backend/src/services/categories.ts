import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { BUILTIN_CATEGORY_STYLE, CANONICAL_CATEGORIES, canRemember } from "../../../shared/categories";
import { budgets, categoryRules, transactions, userCategories } from "../db/schema";
import { normalize } from "./categorizationEngine";

// Categories a user can pick: the built-ins, their own custom ones, and (legacy) any text already on one of
// their transactions. Everything else is refused. Shared by the categories routes and PATCH /transactions/:id/category.
// No Workers-only types in here: the frontend type check reads this file.

export const UNCATEGORIZED = "Uncategorized";

export type CategoryView = { id: number | null; name: string; icon: string; color: string; builtin: boolean; rules: number };

/** The built-in's canonical spelling for a name typed in any case, else null. */
export function builtinName(input: string): string | null {
  const lower = input.trim().toLowerCase();
  return CANONICAL_CATEGORIES.find((c) => c.toLowerCase() === lower) ?? null;
}

export async function customCategories(db: DrizzleD1Database, userId: number) {
  return db.select().from(userCategories).where(eq(userCategories.userId, userId)).orderBy(asc(userCategories.createdAt), asc(userCategories.id));
}

/** The stored spelling of a category the user may use, or null when it is not theirs to use. */
export async function resolveCategory(db: DrizzleD1Database, userId: number, input: unknown): Promise<string | null> {
  const name = typeof input === "string" ? input.trim() : "";
  if (!name) return null;
  const builtin = builtinName(name);
  if (builtin) return builtin;
  const [custom] = await db.select().from(userCategories).where(and(eq(userCategories.userId, userId), sql`lower(${userCategories.name}) = ${name.toLowerCase()}`));
  if (custom) return custom.name;
  // Legacy: text that is already on one of this user's transactions (from before custom categories existed).
  const [legacy] = await db.select({ id: transactions.id }).from(transactions).where(and(eq(transactions.userId, userId), eq(transactions.category, name))).limit(1);
  return legacy ? name : null;
}

export function viewOf(rows: { id: number; name: string; icon: string; color: string }[], ruleCounts: Map<string, number>): CategoryView[] {
  const builtins = CANONICAL_CATEGORIES.map((name): CategoryView => ({ id: null, name, ...BUILTIN_CATEGORY_STYLE[name], builtin: true, rules: ruleCounts.get(name) ?? 0 }));
  const custom = rows.map((r): CategoryView => ({ id: r.id, name: r.name, icon: r.icon, color: r.color, builtin: false, rules: ruleCounts.get(r.name) ?? 0 }));
  return [...builtins, ...custom];
}

/* ---------- changing a payee's category, with the undo that reverses it ---------- */

/** Everything needed to put a recategorisation back: each row's previous category and the rule's previous state. */
export type CategoryUndo = {
  /** The category that was applied; rows are only put back while they are still in it. */
  category: string;
  changes: { id: number; category: string }[];
  rule: { vendor: string; previous: string | null } | null;
};

const sameVendor = (vendor: string) => sql`lower(trim(${transactions.vendorNormalized})) = ${vendor}`;
/** Committed, live rows of one payee that are not yet in `category` (optionally leaving one row out). */
function movable(userId: number, vendor: string, category: string, exceptId?: number) {
  return and(
    eq(transactions.userId, userId), sameVendor(vendor), eq(transactions.reviewStatus, "committed"), isNull(transactions.deletedAt),
    ne(transactions.category, category), exceptId === undefined ? undefined : ne(transactions.id, exceptId),
  );
}

/** How many other payments to this payee would move into `category` (the "N earlier ones"). */
export async function earlierCount(db: DrizzleD1Database, userId: number, vendorNormalized: string, category: string, exceptId?: number): Promise<number> {
  if (!canRemember(vendorNormalized)) return 0;
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(transactions).where(movable(userId, normalize(vendorNormalized), category, exceptId));
  return Number(row?.n ?? 0);
}

export async function recategorize(db: DrizzleD1Database, userId: number, opts: {
  vendorNormalized: string; category: string; rowId?: number; remember: boolean; applyToPast: boolean;
}): Promise<{ ids: number[]; moved: number; undo: CategoryUndo }> {
  const vendor = normalize(opts.vendorNormalized);
  const { category, rowId } = opts;
  // An unreadable email's sender is not a payee: never remember it, never move "its" other payments.
  if (!canRemember(vendor)) opts = { ...opts, remember: false, applyToPast: false };
  const [target] = rowId === undefined ? [] : await db.select({ id: transactions.id, category: transactions.category }).from(transactions).where(and(eq(transactions.userId, userId), eq(transactions.id, rowId)));
  const others = opts.applyToPast ? await db.select({ id: transactions.id, category: transactions.category }).from(transactions).where(movable(userId, vendor, category, rowId)) : [];
  const [existing] = opts.remember ? await db.select().from(categoryRules).where(and(eq(categoryRules.userId, userId), eq(categoryRules.vendorNormalized, vendor))) : [];

  const statements: BatchItem<"sqlite">[] = [];
  if (target) statements.push(db.update(transactions).set({ category, suggestion: null, suggestionStatus: "dismissed" }).where(and(eq(transactions.userId, userId), eq(transactions.id, target.id))));
  if (others.length) statements.push(db.update(transactions).set({ category }).where(movable(userId, vendor, category, rowId)));
  if (opts.remember) {
    statements.push(db.insert(categoryRules).values({ userId, vendorNormalized: vendor, category }).onConflictDoUpdate({ target: [categoryRules.userId, categoryRules.vendorNormalized], set: { category } }));
  }
  if (statements.length) await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);

  const changes = [...(target ? [{ id: target.id, category: target.category }] : []), ...others];
  return {
    ids: changes.map((c) => c.id),
    moved: others.length,
    undo: { category, changes, rule: opts.remember ? { vendor, previous: existing?.category ?? null } : null },
  };
}

const CHUNK = 80; // D1 allows 100 bound values per statement.

/** Put a recategorisation back. Rows and the rule are only reverted while they still hold what was applied, so a later change is never overwritten. */
export async function undoRecategorize(db: DrizzleD1Database, userId: number, undo: CategoryUndo): Promise<number[]> {
  const byPrevious = new Map<string, number[]>();
  for (const c of undo.changes) byPrevious.set(c.category, [...(byPrevious.get(c.category) ?? []), c.id]);
  const statements: BatchItem<"sqlite">[] = [];
  const touched: number[] = [];
  for (const [previous, ids] of byPrevious) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const part = ids.slice(i, i + CHUNK);
      statements.push(db.update(transactions).set({ category: previous }).where(and(eq(transactions.userId, userId), eq(transactions.category, undo.category), sql`${transactions.id} IN (${sql.join(part.map((id) => sql`${id}`), sql`, `)})`)));
      touched.push(...part);
    }
  }
  if (undo.rule) {
    const { vendor, previous } = undo.rule;
    const mine = and(eq(categoryRules.userId, userId), eq(categoryRules.vendorNormalized, vendor), eq(categoryRules.category, undo.category));
    statements.push(previous === null ? db.delete(categoryRules).where(mine) : db.update(categoryRules).set({ category: previous }).where(mine));
  }
  if (statements.length) await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  return touched;
}

/** What happens to a deleted or merged category's budgets: carried over, added to the target's, or dropped for Uncategorized. */
export type BudgetFate = "moved" | "merged" | "removed" | null;

export async function budgetFate(db: DrizzleD1Database, userId: number, from: string, to: string) {
  const mine = await db.select().from(budgets).where(and(eq(budgets.userId, userId), eq(budgets.category, from)));
  if (!mine.length) return { fate: null as BudgetFate, statements: [] as BatchItem<"sqlite">[] };
  const statements: BatchItem<"sqlite">[] = [];
  let fate: BudgetFate = "moved";
  const reset = { lastAlertedThreshold: null, lastAlertedPeriodStart: null };
  if (to === UNCATEGORIZED) {
    fate = "removed";
    statements.push(db.delete(budgets).where(and(eq(budgets.userId, userId), eq(budgets.category, from))));
  } else {
    const [target] = await db.select().from(budgets).where(and(eq(budgets.userId, userId), eq(budgets.category, to), eq(budgets.periodType, "monthly")));
    const source = mine.find((b) => b.periodType === "monthly");
    if (target && source) {
      fate = "merged";
      statements.push(db.update(budgets).set({ limitAmount: target.limitAmount + source.limitAmount, ...reset }).where(eq(budgets.id, target.id)));
      statements.push(db.delete(budgets).where(eq(budgets.id, source.id)));
    } else {
      statements.push(db.update(budgets).set({ category: to, ...reset }).where(and(eq(budgets.userId, userId), eq(budgets.category, from))));
    }
  }
  return { fate, statements };
}
