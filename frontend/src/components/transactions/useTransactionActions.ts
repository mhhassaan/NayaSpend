import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, errorText } from "../../api/errors";
import { apiClient } from "../../api/client";
import { showError } from "../index";
import type { Transaction } from "../../types/transaction";

// Every change the Transactions page can make. Category taps are optimistic (and roll back);
// review decisions wait for the server, then patch the cached list so the card can fold away at once.

export type ActionError = { id: number; scope: "review" | "category"; message: string };
export type DedupChoice = "kept" | "confirmed_distinct";

const KEY = ["transactions"] as const;

async function ok(res: Response) {
  if (!res.ok) throw await ApiError.fromResponse(res);
  return res;
}

export function useTransactionActions() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<ActionError | null>(null);
  const [saved, setSaved] = useState(0); // bumps after each saved category, for the "Saved" tick
  const inflight = useRef(false);

  const patchCache = useCallback((fn: (rows: Transaction[]) => Transaction[]) => qc.setQueryData<Transaction[]>(KEY, (old) => (old ? fn(old) : old)), [qc]);
  const invalidate = useCallback(
    () => Promise.all([KEY, ["dashboard-transactions"], ["transactions", "pending-count"], ["trends"]].map((queryKey) => qc.invalidateQueries({ queryKey }))),
    [qc],
  );
  const fail = useCallback((id: number, scope: ActionError["scope"], err: unknown) => {
    const message = errorText(err);
    setError({ id, scope, message });
    showError(message);
  }, []);

  /** Run a review decision: one request chain, one busy flag, inline + toast error, cache patched on success. */
  const decide = useCallback(async (t: Transaction, run: () => Promise<void>, patch: (rows: Transaction[]) => Transaction[]) => {
    if (inflight.current) return false;
    inflight.current = true;
    setBusy(t.id);
    setError(null);
    try {
      await run();
      patchCache(patch);
      void invalidate();
      return true;
    } catch (err) {
      fail(t.id, "review", err);
      return false;
    } finally {
      inflight.current = false;
      setBusy(null);
    }
  }, [fail, invalidate, patchCache]);

  const patchCategory = async (id: number, category: string) => {
    const args = { param: { id: String(id) }, json: { category } };
    await ok(await apiClient.transactions[":id"].category.$patch(args));
  };
  const commit = async (id: number) => {
    const args = { param: { id: String(id) }, json: { action: "commit" as const } };
    await ok(await apiClient.transactions[":id"]["resolve-review"].$post(args));
  };
  const committed = (id: number, extra: Partial<Transaction> = {}) => (rows: Transaction[]) =>
    rows.map((x) => (x.id === id ? { ...x, ...extra, reviewStatus: "committed" as const, suggestion: null, suggestionStatus: "dismissed" as const } : x));

  /** A category chip: saved at once, rolled back if the server says no. */
  const setCategory = useCallback(async (t: Transaction, category: string) => {
    if (category === t.category) return;
    setError(null);
    await qc.cancelQueries({ queryKey: KEY });
    const before = qc.getQueryData<Transaction[]>(KEY);
    patchCache((rows) => rows.map((x) => (x.id === t.id ? { ...x, category, suggestion: null, suggestionStatus: "dismissed" as const } : x)));
    try {
      await patchCategory(t.id, category);
      setSaved((n) => n + 1);
      void invalidate();
    } catch (err) {
      qc.setQueryData(KEY, before);
      fail(t.id, "category", err);
    }
  }, [fail, invalidate, patchCache, qc]);

  const confirm = useCallback((t: Transaction) => decide(t, () => commit(t.id), committed(t.id)), [decide]);

  /** "Use Groceries" or a category picked from the popover: set the category, then count it. */
  const confirmIn = useCallback((t: Transaction, category: string) => decide(t, async () => { await patchCategory(t.id, category); await commit(t.id); }, committed(t.id, { category })), [decide]);

  /** Amount typed in: `cents` is signed (money out negative). */
  const saveAmount = useCallback((t: Transaction, cents: number) => decide(t, async () => {
    const args = { param: { id: String(t.id) }, json: { amount: cents } };
    await ok(await apiClient.transactions[":id"].$patch(args));
    await commit(t.id);
  }, committed(t.id, { amount: cents })), [decide]);

  /** A review card with edits: one PATCH (signed amount, category, name as typed), then commit. If only the commit fails the edits are saved and the message says so. */
  const saveReview = useCallback((t: Transaction, fields: { amount?: number; category?: string; vendorRaw?: string }) => decide(t, async () => {
    const edited = Object.keys(fields).length > 0;
    const args = { param: { id: String(t.id) }, json: fields };
    if (edited) await ok(await apiClient.transactions[":id"].$patch(args));
    try {
      await commit(t.id);
    } catch (err) {
      if (!edited) throw err;
      throw new ApiError("commit_failed", "Your changes were saved, but we couldn't count it yet.", 400, "Try Save and next again.");
    }
  }, committed(t.id, fields)), [decide]);

  const dismissSuggestion = useCallback((t: Transaction) => decide(t, async () => {
    await ok(await apiClient.transactions[":id"].suggestion.$delete({ param: { id: String(t.id) } }));
  }, (rows) => rows.map((x) => (x.id === t.id ? { ...x, suggestion: null, suggestionStatus: "dismissed" as const } : x))), [decide]);

  /** kept: this row stays, the other one is dropped. confirmed_distinct: both stay. */
  const resolveDuplicate = useCallback((t: Transaction, action: DedupChoice) => decide(t, async () => {
    const args = { param: { id: String(t.id) }, json: { action } };
    await ok(await apiClient.transactions[":id"]["resolve-dedup"].$post(args));
  }, (rows) => rows
    .filter((x) => !(action === "kept" && t.dedupGroupId && x.dedupGroupId === t.dedupGroupId && x.id !== t.id))
    .map((x) => (t.dedupGroupId && x.dedupGroupId === t.dedupGroupId ? { ...x, dedupResolution: action } : x))), [decide]);

  /** "Not my purchase": the capture was wrong. The server soft-deletes the row, so it leaves the list. */
  const reject = useCallback((t: Transaction) => decide(t, async () => {
    const args = { param: { id: String(t.id) }, json: { action: "reject" as const } };
    await ok(await apiClient.transactions[":id"]["resolve-review"].$post(args));
  }, (rows) => rows.filter((x) => x.id !== t.id)), [decide]);

  const clearError = useCallback(() => setError(null), []);
  return { busy, error, saved, clearError, setCategory, confirm, confirmIn, saveAmount, saveReview, dismissSuggestion, resolveDuplicate, reject };
}

export type TransactionActions = ReturnType<typeof useTransactionActions>;
