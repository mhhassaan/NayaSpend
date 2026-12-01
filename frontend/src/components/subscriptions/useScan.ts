import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { errorText } from "../../api/errors";
import { subscriptionsApi, type SubscriptionData } from "../../api/subscriptions";
import { showError } from "../index";
import { allRows, plural, type Row } from "./model";

// "Scan email history": page through /rescan until there is no next page, then /refresh, then reload the list.
// The server only says what it found once the list is rebuilt, so the live number is the card authorizations
// seen so far; the rows that are new after the reload are what lands on the calendar.

export type ScanState = { phase: "running" | "done" | "failed"; checked: number; found: number; rows: Row[]; message?: string };
const KEY = ["subscriptions"];

export function useScan(data: SubscriptionData | undefined, demo: boolean) {
  const qc = useQueryClient();
  const [scan, setScan] = useState<ScanState | null>(null);
  const [resumable, setResumable] = useState(false);
  const token = useRef<string | undefined>(undefined);
  const run = useRef(0);
  const latest = useRef(data);
  latest.current = data;
  useEffect(() => () => { run.current += 1; }, []);

  const start = useCallback(async () => {
    if (demo) { showError("The worst-case demo data is read-only, so there is nothing to scan."); return; }
    const id = ++run.current, live = () => id === run.current;
    const before = new Set(allRows(latest.current).map((r) => r.id));
    let checked = 0, found = 0, next = token.current;
    setScan({ phase: "running", checked, found, rows: [] });
    try {
      do {
        const r = await subscriptionsApi.rescan(next);
        if (!live()) return;
        checked += r.fetched; found += r.newAuthorizations; next = r.nextPageToken ?? undefined;
        token.current = next; setResumable(!!next);
        setScan({ phase: "running", checked, found, rows: [] });
      } while (next);
      await subscriptionsApi.refresh();
      await qc.invalidateQueries({ queryKey: KEY });
      if (!live()) return;
      const rows = allRows(qc.getQueryData<SubscriptionData>(KEY)).filter((r) => !before.has(r.id) && r.status !== "ended" && r.status !== "dismissed");
      setScan({
        phase: "done", checked, found: rows.length, rows,
        message: rows.length ? `Added ${plural(rows.length, "item", "items")} to your card. Nothing you already had was changed.` : "Nothing new this time. Everything you already had is unchanged.",
      });
    } catch (err) {
      if (!live()) return;
      setScan({ phase: "failed", checked, found, rows: [], message: errorText(err, "Resume the scan to carry on from the last saved page.") });
      showError(errorText(err));
    }
  }, [demo, qc]);

  /** Leave the scan screen. A scan still paging stops after its current request and can be resumed later. */
  const close = useCallback(() => { run.current += 1; setScan(null); }, []);
  return { scan, start, close, resumable };
}
