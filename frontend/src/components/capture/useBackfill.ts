import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, errorText } from "../../api/errors";
import { apiClient } from "../../api/client";
import { showError, showSuccess } from "../index";
import { backfillSummary, type BackfillTotals, type BfStatus } from "./model";

// The past-email read: POST /capture/backfill in a loop until nextPageToken is null. The server keeps the
// checkpoint, so "resume" is simply calling it again. Pause means "stop after the current page".
// There is no total (Gmail does not give one), only what has been read and added so far.

const ZERO: BackfillTotals = { processed: 0, committed: 0, quarantined: 0, fetchFailed: 0 };

/** `quiet`: the caller shows its own success and failure messages (the dashboard's live fill does), so no toasts here. */
export function useBackfill(onFinished: () => void, options: { quiet?: boolean } = {}) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<BfStatus>("idle");
  const [totals, setTotals] = useState<BackfillTotals>(ZERO);
  const [error, setError] = useState<string | null>(null);
  // Pages that have come back in this read. Zero while the first (slowest to feel) page is still in flight.
  const [pages, setPages] = useState(0);
  const run = useRef({ active: false, stop: false, totals: ZERO, seen: new Set<string>() });
  const alive = useRef(true);
  const done = useRef(onFinished);
  done.current = onFinished;
  const quiet = useRef(!!options.quiet);
  quiet.current = !!options.quiet;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const set = useCallback(<T,>(fn: (v: T) => void, v: T) => { if (alive.current) fn(v); }, []);

  /** `fresh` starts a new read (totals back to zero); otherwise it picks up where the server left off. */
  const start = useCallback(async (fresh = true) => {
    const r = run.current;
    if (r.active) return;
    r.active = true;
    r.stop = false;
    if (fresh) { r.totals = ZERO; r.seen = new Set(); set(setPages, 0); }
    set(setTotals, r.totals);
    set(setError, null);
    set(setStatus, "running");
    try {
      for (;;) {
        // The backend persists the checkpoint; each POST resumes from it.
        const res = await apiClient.capture.backfill.$post();
        if (!res.ok) throw await ApiError.fromResponse(res);
        const chunk = (await res.json()) as BackfillTotals & { nextPageToken: string | null; failure?: { code: string; message: string } };
        // Gmail list failures can return the unchanged checkpoint with HTTP 200.
        if (chunk.failure) { void qc.invalidateQueries({ queryKey: ["capture-health"] }); throw new ApiError(chunk.failure.code, chunk.failure.message, 200); }
        if (chunk.nextPageToken !== null) {
          if (r.seen.has(chunk.nextPageToken)) throw new ApiError("backfill_stalled", "The inbox scan could not move to the next page. Wait a minute and run backfill again.");
          r.seen.add(chunk.nextPageToken);
        }
        r.totals = {
          processed: r.totals.processed + chunk.processed,
          committed: r.totals.committed + chunk.committed,
          quarantined: r.totals.quarantined + chunk.quarantined,
          fetchFailed: r.totals.fetchFailed + chunk.fetchFailed,
        };
        set(setTotals, r.totals);
        setPages((n) => (alive.current ? n + 1 : n));
        if (chunk.committed || chunk.quarantined) void qc.invalidateQueries({ queryKey: ["transactions"] });
        if (chunk.nextPageToken === null) {
          set(setStatus, "done");
          done.current();
          if (!quiet.current) showSuccess(`Backfill complete: ${backfillSummary(r.totals)}`);
          return;
        }
        if (r.stop) { set(setStatus, "paused"); return; }
      }
    } catch (err) {
      const message = errorText(err, "Run backfill again to resume from the last saved page.");
      set(setError, message);
      set(setStatus, "error");
      if (!quiet.current) showError(errorText(err));
    } finally {
      r.active = false;
    }
  }, [qc, set]);

  const pause = useCallback(() => {
    if (!run.current.active) return;
    run.current.stop = true;
    set(setStatus, "pausing");
  }, [set]);

  return { status, totals, pages, error, start, pause, running: status === "running" || status === "pausing" };
}

export type Backfill = ReturnType<typeof useBackfill>;
