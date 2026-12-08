import { useCallback, useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorText } from "../../api/errors";
import {
  changeRule, createCategory, deleteCategory, earlierCount, fetchCategories, fetchRules, makeRule, removeRule, setPaymentCategory, undoChange, updateCategory,
  type CategoryDraft,
} from "../../api/categories";
// From ToastProvider directly, not "../index": this file is reached from the navigation, which index itself exports.
import { showError, showSuccess } from "../ToastProvider";
import type { Category, CategoryChange, CategoryRule, Transaction } from "../../types/transaction";
import { setCustomCategories, useCategoryLooks } from "./registry";

// Queries and changes for categories. Every change invalidates the lists that show categories: the ledger and dashboard
// (transactions, trends), plans (budgets), the category list and the rules.

export const CATEGORIES_KEY = ["categories"] as const;
export const RULES_KEY = ["category-rules"] as const;
const TX_KEY = ["transactions"] as const;

/** The user's categories (built-ins and their own). Keeps the look registry in step, so chips and colours follow. */
export function useCategories() {
  const query = useQuery({ queryKey: CATEGORIES_KEY, queryFn: fetchCategories, staleTime: 60_000 });
  useEffect(() => { if (query.data) setCustomCategories(query.data); }, [query.data]);
  useCategoryLooks();
  return query;
}

export function useCategoryRules() {
  return useQuery({ queryKey: RULES_KEY, queryFn: fetchRules });
}

function useRefresh() {
  const qc = useQueryClient();
  return useCallback(
    () => Promise.all([TX_KEY, ["dashboard-transactions"], ["trends"], ["budgets"], CATEGORIES_KEY, RULES_KEY].map((queryKey) => qc.invalidateQueries({ queryKey }))),
    [qc],
  );
}

const UNDO_MS = 9000;
const noun = (n: number) => (n === 1 ? "payment" : "payments");

/** Changing a payment's category, the "Always / Just this one" step after it, and putting it back. */
export function useCategoryChange() {
  const qc = useQueryClient();
  const refresh = useRefresh();

  const patchCache = useCallback((fn: (rows: Transaction[]) => Transaction[]) => qc.setQueryData<Transaction[]>(TX_KEY, (old) => (old ? fn(old) : old)), [qc]);

  /** The category chip: this payment moves at once (and rolls back if the server says no). No rule is saved yet. */
  const pick = useCallback(async (t: Transaction, category: string): Promise<CategoryChange | null> => {
    await qc.cancelQueries({ queryKey: TX_KEY });
    const before = qc.getQueryData<Transaction[]>(TX_KEY);
    patchCache((rows) => rows.map((x) => (x.id === t.id ? { ...x, category, suggestion: null, suggestionStatus: "dismissed" as const } : x)));
    try {
      const change = await setPaymentCategory(t.id, category, { remember: false });
      void refresh();
      return change;
    } catch (err) {
      qc.setQueryData(TX_KEY, before);
      showError(errorText(err));
      return null;
    }
  }, [patchCache, qc, refresh]);

  /** "Always": save the rule, and optionally move the earlier payments to the same payee. */
  const always = useCallback(async (t: Transaction, category: string, moveEarlier: boolean): Promise<CategoryChange | null> => {
    try {
      const change = await setPaymentCategory(t.id, category, { remember: true, applyToPast: moveEarlier });
      if (change.ids.length > 1) { const moved = new Set(change.ids); patchCache((rows) => rows.map((x) => (moved.has(x.id) ? { ...x, category } : x))); }
      void refresh();
      return change;
    } catch (err) {
      showError(errorText(err));
      return null;
    }
  }, [patchCache, refresh]);

  /** How many earlier payments to this payee "Also move" would take along. */
  const earlier = useCallback((t: Transaction, category: string) => earlierCount(t.id, category), []);

  /** Put changes back, newest first. */
  const undo = useCallback(async (changes: (CategoryChange | null)[]) => {
    try {
      for (const c of [...changes].reverse()) if (c?.undo) await undoChange(c.undo);
      await refresh();
      return true;
    } catch (err) {
      showError(errorText(err));
      return false;
    }
  }, [refresh]);

  /** A toast with Undo for what just changed. */
  const toastUndo = useCallback((message: string, changes: (CategoryChange | null)[]) => {
    toast(message, { duration: UNDO_MS, action: { label: "Undo", onClick: () => { void undo(changes); } } });
  }, [undo]);

  return useMemo(() => ({ pick, always, earlier, undo, toastUndo }), [pick, always, earlier, undo, toastUndo]);
}

/** The Categories page's changes: make, restyle, merge or delete a category, and edit or remove a rule. */
export function useCategoryActions() {
  const refresh = useRefresh();
  const undo = useCategoryChange().undo;

  const create = useCallback(async (draft: CategoryDraft): Promise<Category> => {
    const made = await createCategory(draft);
    await refresh();
    return made;
  }, [refresh]);

  const update = useCallback(async (id: number, patch: Partial<CategoryDraft>) => {
    const made = await updateCategory(id, patch);
    await refresh();
    return made;
  }, [refresh]);

  const remove = useCallback(async (id: number, moveTo: string) => {
    const result = await deleteCategory(id, moveTo);
    await refresh();
    return result;
  }, [refresh]);

  /** Send a rule's payee somewhere else. Offers Undo. */
  const editRule = useCallback(async (rule: CategoryRule, category: string, moveEarlier: boolean) => {
    try {
      const change = await changeRule(rule.id, category, moveEarlier);
      await refresh();
      toast(`${rule.name} now goes to ${category}${change.moved ? `, ${change.moved} earlier ${noun(change.moved)} moved` : ""}.`, {
        duration: UNDO_MS, action: { label: "Undo", onClick: () => { void undo([change]); } },
      });
      return true;
    } catch (err) {
      showError(errorText(err));
      return false;
    }
  }, [refresh, undo]);

  /** Remove a rule. Past payments stay where they are; Undo makes the rule again. */
  const dropRule = useCallback(async (rule: CategoryRule) => {
    try {
      await removeRule(rule.id);
      await refresh();
      toast(`Rule removed. ${rule.payments} past ${noun(rule.payments)} stay put.`, {
        duration: UNDO_MS,
        action: { label: "Undo", onClick: () => { void makeRule(rule.vendor, rule.category).then(refresh).catch((err) => showError(errorText(err))); } },
      });
      return true;
    } catch (err) {
      showError(errorText(err));
      return false;
    }
  }, [refresh]);

  return useMemo(() => ({ create, update, remove, editRule, dropRule, notify: showSuccess }), [create, update, remove, editRule, dropRule]);
}
