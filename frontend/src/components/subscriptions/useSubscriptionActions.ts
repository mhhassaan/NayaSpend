import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { errorText } from "../../api/errors";
import { subscriptionsApi, type SubscriptionData, type SubscriptionInput } from "../../api/subscriptions";
import { showError } from "../index";
import { patchData, removeRow, rs, shortName, type Row } from "./model";

// Every change the Subscriptions page can make. Each is applied to the cached list straight away,
// rolled back with an inline error and a toast if the server says no, and followed by a reload.

export type ActionError = { id: number; message: string };
export type Say = (message: string, undo?: () => void) => void;
const KEY = ["subscriptions"];

export function useSubscriptionActions(today: string, demo: boolean, say: Say) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<ActionError | null>(null);

  /** Optimistic write. `to` is how the list changes meanwhile; `call` is the request. */
  async function run(id: number, to: (d: SubscriptionData) => SubscriptionData, call: () => Promise<unknown>): Promise<boolean> {
    if (demo) { showError("The worst-case demo data is read-only, so nothing was saved."); return false; }
    setError(null); setBusy(id);
    await qc.cancelQueries({ queryKey: KEY });
    const before = qc.getQueryData<SubscriptionData>(KEY);
    qc.setQueryData<SubscriptionData>(KEY, (d) => (d ? to(d) : d));
    try {
      await call();
      void qc.invalidateQueries({ queryKey: KEY });
      return true;
    } catch (err) {
      qc.setQueryData(KEY, before);
      const message = errorText(err);
      setError({ id, message });
      showError(message);
      return false;
    } finally {
      setBusy(null);
    }
  }
  const update = (id: number, input: SubscriptionInput) => run(id, (d) => patchData(d, id, input, today), () => subscriptionsApi.update(id, input));

  const save = async (s: Row, input: SubscriptionInput) => { const ok = await update(s.id, input); if (ok) say("Saved."); return ok; };
  const saveAmount = async (s: Row, cents: number) => { const ok = await update(s.id, { amountCents: cents }); if (ok) say(`Saved ${rs(cents)} for ${shortName(s.displayName)}.`); return ok; };
  const setTrialDays = async (s: Row, days: number) => { const ok = await update(s.id, { trialDays: days }); if (ok) say(`Trial length set to ${days} days.`); return ok; };
  const keep = async (s: Row) => { const ok = await update(s.id, { kind: "subscription", status: "active" }); if (ok) say(`${shortName(s.displayName)} is now a subscription.`); return ok; };
  const dismiss = async (s: Row) => {
    const ok = await update(s.id, { status: "dismissed" });
    if (ok) say(`${shortName(s.displayName)} moved to ended & dismissed.`, () => { void update(s.id, { status: "active" }); });
    return ok;
  };
  const bringBack = async (s: Row) => {
    const ok = await update(s.id, { status: "active" });
    if (ok) say(`${shortName(s.displayName)} is back on your card.`, () => { void update(s.id, { status: "dismissed" }); });
    return ok;
  };
  /** Only a subscription you added yourself can be deleted. */
  const remove = async (s: Row) => {
    if (s.source !== "manual") return false;
    const ok = await run(s.id, (d) => removeRow(d, s.id), () => subscriptionsApi.remove(s.id));
    if (ok) say(`${shortName(s.displayName)} deleted.`);
    return ok;
  };
  const add = async (input: SubscriptionInput): Promise<Row | null> => {
    if (demo) { showError("The worst-case demo data is read-only, so nothing was saved."); return null; }
    setError(null); setBusy(-1);
    try {
      const row = await subscriptionsApi.create(input);
      await qc.invalidateQueries({ queryKey: KEY });
      say(`${shortName(input.name ?? row.displayName)} added to your card.`);
      return row;
    } catch (err) {
      const message = errorText(err);
      setError({ id: -1, message });
      showError(message);
      return null;
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, clearError: () => setError(null), save, saveAmount, setTrialDays, keep, dismiss, bringBack, remove, add };
}
export type SubscriptionActions = ReturnType<typeof useSubscriptionActions>;
