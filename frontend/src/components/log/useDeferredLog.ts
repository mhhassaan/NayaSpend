import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiClient } from "../../api/client";
import { ApiError, errorText } from "../../api/errors";
import { showError } from "../index";
import { rs, type Dir, type Form } from "./model";

// The deferred save. "Log" shows the entry as Saving and starts a 7 second window; Undo inside it sends nothing at all
// (so no delete endpoint is needed). The POST goes out when the window ends, or at once, with keepalive, if the person
// leaves the page or closes the tab inside it.

export const UNDO_MS = 7000;

export type Body = { vendorRaw: string; amountCents: number; date: string; direction: Dir; category?: string };
export type Entry = {
  id: number;
  vendor: string;
  cents: number;
  dir: Dir;
  date: string;
  /** The category shown on the row: the one sent, then the one the server answered with. */
  category: string;
  body: Body;
  /** The form as it was, to bring back on Undo. */
  form: Form;
  status: "saving" | "saved" | "failed";
  error?: string;
};

const KEYS = [["transactions"], ["dashboard-transactions"], ["transactions", "pending-count"], ["trends"]];

export function useDeferredLog() {
  const qc = useQueryClient();
  const [entries, setEntries] = useState<Entry[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const pending = useRef(new Map<number, { entry: Entry; toastId: string | number | undefined }>());
  const alive = useRef(true);
  const seq = useRef(1);

  const patch = useCallback((id: number, p: Partial<Entry>) => {
    if (alive.current) setEntries((list) => list.map((e) => (e.id === id ? { ...e, ...p } : e)));
  }, []);

  const send = useCallback(async (entry: Entry, keepalive = false) => {
    try {
      const res = await apiClient["missed-transactions"].$post({ json: entry.body }, keepalive ? { init: { keepalive: true } } : undefined);
      if (!res.ok) throw await ApiError.fromResponse(res);
      const data = (await res.json()) as { id: number; category: string };
      patch(entry.id, { status: "saved", category: data.category, error: undefined });
      KEYS.forEach((queryKey) => void qc.invalidateQueries({ queryKey }));
    } catch (err) {
      patch(entry.id, { status: "failed", error: errorText(err as Error) });
      if (alive.current) showError(errorText(err as Error));
    }
  }, [patch, qc]);

  const sendNow = useCallback((id: number, keepalive: boolean) => {
    const p = pending.current.get(id);
    if (!p) return;
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    pending.current.delete(id);
    if (p.toastId !== undefined) toast.dismiss(p.toastId);
    void send(p.entry, keepalive);
  }, [send]);

  /** Everything still inside its window goes out now. */
  const flush = useCallback(() => { [...pending.current.keys()].forEach((id) => sendNow(id, true)); }, [sendNow]);

  useEffect(() => {
    alive.current = true;
    addEventListener("pagehide", flush);
    return () => {
      removeEventListener("pagehide", flush);
      flush(); // leaving the page inside the window still saves
      alive.current = false;
    };
  }, [flush]);

  /** Starts the window. `onUndo` gets the form back so the caller can restore it. */
  const queue = useCallback((e: Omit<Entry, "id" | "status">, onUndo: (form: Form) => void) => {
    const entry: Entry = { ...e, id: seq.current++, status: "saving" };
    setEntries((list) => [entry, ...list]);
    const undo = () => {
      const p = pending.current.get(entry.id);
      if (!p) return;
      clearTimeout(timers.current.get(entry.id));
      timers.current.delete(entry.id);
      pending.current.delete(entry.id);
      setEntries((list) => list.filter((x) => x.id !== entry.id));
      onUndo(entry.form);
    };
    const label = `Logged ${entry.dir === "in" ? "+" : ""}${rs(entry.cents)} · ${entry.vendor.length > 40 ? `${entry.vendor.slice(0, 40)}…` : entry.vendor}`;
    const toastId = toast(label, { duration: UNDO_MS, action: { label: "Undo", onClick: undo } });
    pending.current.set(entry.id, { entry, toastId });
    timers.current.set(entry.id, setTimeout(() => sendNow(entry.id, false), UNDO_MS));
    return entry.id;
  }, [sendNow]);

  /** Undo from the list: nothing was sent, so it only has to disappear. */
  const remove = useCallback((id: number) => {
    const p = pending.current.get(id);
    if (!p) return false;
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    pending.current.delete(id);
    if (p.toastId !== undefined) toast.dismiss(p.toastId);
    setEntries((list) => list.filter((x) => x.id !== id));
    return true;
  }, []);

  const retry = useCallback((id: number) => {
    const e = entries.find((x) => x.id === id);
    if (!e) return;
    patch(id, { status: "saving", error: undefined });
    void send(e);
  }, [entries, patch, send]);

  return { entries, queue, remove, retry };
}
