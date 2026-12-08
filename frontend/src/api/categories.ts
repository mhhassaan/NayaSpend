import { apiClient } from "./client";
import { ApiError } from "./errors";
import type { Category, CategoryChange, CategoryRule, CategoryUndo } from "../types/transaction";

// Everything the categories feature asks of the backend. Plain async functions that throw an ApiError;
// callers (components/categories/useCategories.ts) decide how to show it and what to invalidate.

async function ok(res: Response) {
  if (!res.ok) throw await ApiError.fromResponse(res);
  return res;
}

export type CategoryDraft = { name: string; icon: string; color: string };
export type DeleteResult = { moved: number; rules: number; moveTo: string; budget: "moved" | "merged" | "removed" | null };

export async function fetchCategories(): Promise<Category[]> {
  return (await (await ok(await apiClient.categories.$get())).json()) as Category[];
}
export async function fetchRules(): Promise<CategoryRule[]> {
  return (await (await ok(await apiClient.categories.rules.$get())).json()) as CategoryRule[];
}
export async function createCategory(json: CategoryDraft): Promise<Category> {
  const args = { json };
  return (await (await ok(await apiClient.categories.$post(args))).json()) as Category;
}
export async function updateCategory(id: number, json: Partial<CategoryDraft>): Promise<Category> {
  const args = { param: { id: String(id) }, json };
  return (await (await ok(await apiClient.categories[":id"].$patch(args))).json()) as Category;
}
export async function deleteCategory(id: number, moveTo: string): Promise<DeleteResult> {
  const args = { param: { id: String(id) }, json: { moveTo } };
  return (await (await ok(await apiClient.categories[":id"].$delete(args))).json()) as DeleteResult;
}

/** Rules: the existing DELETE /account/rules/:id removes one. */
export async function changeRule(id: number, category: string, applyToPast = false): Promise<CategoryChange> {
  const args = { param: { id: String(id) }, json: { category, applyToPast } };
  return (await (await ok(await apiClient.categories.rules[":id"].$patch(args))).json()) as CategoryChange;
}
export async function makeRule(vendor: string, category: string, applyToPast = false): Promise<CategoryChange> {
  const args = { json: { vendor, category, applyToPast } };
  return (await (await ok(await apiClient.categories.rules.$post(args))).json()) as CategoryChange;
}
export async function removeRule(id: number): Promise<void> {
  await ok(await apiClient.account.rules[":id"].$delete({ param: { id: String(id) } }));
}

/** Set one payment's category. `remember` omitted saves the rule (the old behaviour); false changes only this payment. */
export async function setPaymentCategory(id: number, category: string, opts: { remember?: boolean; applyToPast?: boolean } = {}): Promise<CategoryChange> {
  const args = { param: { id: String(id) }, json: { category, ...opts } };
  const res = await ok(await apiClient.transactions[":id"].category.$patch(args));
  const body = (await res.json()) as Partial<CategoryChange>;
  // Tolerate a bare {id, category} answer: nothing else moved and there is nothing to undo.
  return { id, category: body.category ?? category, moved: body.moved ?? 0, ids: body.ids ?? [id], undo: body.undo ?? null };
}
export async function earlierCount(id: number, category: string): Promise<number> {
  const args = { param: { id: String(id) }, query: { category } };
  const res = await ok(await apiClient.transactions[":id"]["earlier-count"].$get(args));
  return ((await res.json()) as { count: number }).count;
}
export async function undoChange(undo: CategoryUndo): Promise<number[]> {
  const args = { json: undo };
  const res = await ok(await apiClient.transactions["undo-category"].$post(args));
  return ((await res.json()) as { ids: number[] }).ids;
}
