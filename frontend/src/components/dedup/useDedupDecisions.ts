import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiClient } from "../../api/client";
import { ApiError, errorText } from "../../api/errors";
import { showError } from "../index";
import type { Transaction } from "../../types/transaction";
import { applyLocally, plural, sentence, type Decision } from "./model";

// Deferred save. The server has no "reopen", so a decision is held back for UNDO_MS and only then sent: Undo simply
// means "don't send it". Costs, both handled here:
//  - leaving the page inside the window (route change, tab close, pagehide) flushes the batch at once with
//    fetch keepalive, so a decision is never lost;
//  - a pair settled on another device meanwhile answers 409; we drop it quietly and refresh the list.
// While a batch waits, its pairs are "held": the page hides them from the ledger and lists them under Settled.

export const UNDO_MS = 7000;
const KEY = ["transactions"];

/** Our own ids are strings so they can never collide with the numbers sonner hands out. */
const toastId = (batch: number) => `dedup-batch-${batch}`;

export type Held = { decision: Decision; batch: number; sending: boolean };

type Batch = { id: number; decisions: Decision[]; timer: ReturnType<typeof setTimeout> | null; sent: boolean };

async function send(d: Decision, keepalive: boolean) {
  const args = { param: { id: String(d.id) }, json: { action: d.action } };
  const res = await apiClient.transactions[":id"]["resolve-dedup"].$post(args, keepalive ? { init: { keepalive: true } } : undefined);
  if (!res.ok) throw await ApiError.fromResponse(res);
}

export function useDedupDecisions() {
  const qc = useQueryClient();
  const batches = useRef(new Map<number, Batch>());
  const counter = useRef(0);
  const [held, setHeld] = useState<Held[]>([]);
  const [done, setDone] = useState<Decision[]>([]);

  const flush = useCallback(async (id: number, keepalive = false) => {
    const batch = batches.current.get(id);
    if (!batch || batch.sent) return;
    batch.sent = true;
    if (batch.timer) clearTimeout(batch.timer);
    toast.dismiss(toastId(id));
    setHeld((h) => h.map((x) => (x.batch === id ? { ...x, sending: true } : x)));
    const results = await Promise.allSettled(batch.decisions.map((d) => send(d, keepalive)));
    const saved: Decision[] = [];
    let conflicts = 0, failed = 0, failure: unknown;
    results.forEach((r, i) => {
      const d = batch.decisions[i];
      if (r.status === "fulfilled") { saved.push(d); qc.setQueryData<Transaction[]>(KEY, (rows) => (rows ? applyLocally(rows, d) : rows)); return; }
      if (r.reason instanceof ApiError && r.reason.status === 409) conflicts++;
      else { failed++; failure = r.reason; }
    });
    batches.current.delete(id);
    if (saved.length) setDone((x) => [...saved, ...x]);
    // A pair settled elsewhere stays hidden until the refreshed list says how, so it does not flash back into the ledger.
    if (conflicts) await qc.invalidateQueries({ queryKey: KEY });
    else void qc.invalidateQueries({ queryKey: KEY });
    setHeld((h) => h.filter((x) => x.batch !== id));
    if (failed) showError(`${plural(failed, "decision", "decisions")} couldn't be saved, so ${failed === 1 ? "it's" : "they're"} back in your list. ${errorText(failure)}`);
    if (conflicts) toast(`${conflicts === 1 ? "A pair was" : `${conflicts} pairs were`} already settled on another device. Your list is up to date.`, { duration: 6000 });
  }, [qc]);

  /** Bring a waiting batch back: nothing was sent, so nothing needs undoing on the server. */
  const undo = useCallback((id: number) => {
    const batch = batches.current.get(id);
    if (!batch || batch.sent) return false;
    if (batch.timer) clearTimeout(batch.timer);
    batches.current.delete(id);
    setHeld((h) => h.filter((x) => x.batch !== id));
    toast.dismiss(toastId(id));
    toast("Brought it back", { duration: 2600 });
    return true;
  }, []);

  /** Hide these pairs, say what happened with an Undo, and send after UNDO_MS. */
  const apply = useCallback((decisions: Decision[]) => {
    if (!decisions.length) return;
    const id = ++counter.current;
    const batch: Batch = { id, decisions, timer: null, sent: false };
    batches.current.set(id, batch);
    setHeld((h) => [...decisions.map((decision) => ({ decision, batch: id, sending: false })), ...h]);
    batch.timer = setTimeout(() => { void flush(id); }, UNDO_MS);
    toast(sentence(decisions), { id: toastId(id), duration: UNDO_MS, action: { label: "Undo", onClick: () => undo(id) } });
  }, [flush, undo]);

  /** Undo from a single settled row: its whole batch comes back. */
  const undoGroup = useCallback((gid: string) => {
    const batch = [...batches.current.values()].find((b) => !b.sent && b.decisions.some((d) => d.gid === gid));
    return batch ? undo(batch.id) : false;
  }, [undo]);

  // Leaving with a batch still waiting sends it now. pagehide covers a closed tab or a reload; the cleanup covers a route change.
  useEffect(() => {
    const flushAll = () => { for (const b of [...batches.current.values()]) void flush(b.id, true); };
    window.addEventListener("pagehide", flushAll);
    return () => { window.removeEventListener("pagehide", flushAll); flushAll(); };
  }, [flush]);

  return useMemo(() => ({ held, done, apply, undo, undoGroup }), [held, done, apply, undo, undoGroup]);
}
