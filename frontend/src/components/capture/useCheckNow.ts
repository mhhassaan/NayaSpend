import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, errorText } from "../../api/errors";
import { apiClient } from "../../api/client";
import { showError, showSuccess } from "../index";

// "Check now": POST /capture/check runs the same live Gmail sweep the hourly job runs, for this person only.
// The button shows "Checking…" for at least MIN_SHOWN_MS so a fast answer does not flash, then the page's
// numbers are re-read. The server allows one check a minute and says so with a 429.

export const MIN_SHOWN_MS = 600;

type CheckResult = { status: "success" | "partial" | "failed"; committed: number; quarantined: number; failure?: { code: string; message: string } };

/** "Checked Gmail · 3 new" or "Checked Gmail · nothing new". */
export const checkedLine = (newEmails: number) => `Checked Gmail · ${newEmails > 0 ? `${newEmails} new` : "nothing new"}`;

export function useCheckNow() {
  const qc = useQueryClient();
  const [running, setRunning] = useState(false);
  const active = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const check = useCallback(async () => {
    if (active.current) return;
    active.current = true;
    setRunning(true);
    const shownUntil = Date.now() + MIN_SHOWN_MS;
    let toast: () => void = () => {};
    try {
      const res = await apiClient.capture.check.$post();
      if (!res.ok) throw await ApiError.fromResponse(res);
      const result = (await res.json()) as CheckResult;
      const found = result.committed + result.quarantined;
      toast = result.failure ? () => showError(result.failure!.message) : () => showSuccess(checkedLine(found));
    } catch (err) {
      const message = err instanceof ApiError && err.status === 429 && err.message ? err.message : errorText(err);
      toast = () => showError(message);
    }
    const wait = shownUntil - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    // Whatever happened, the server's record of the check moved; read it again.
    void qc.invalidateQueries({ queryKey: ["capture-health"] });
    void qc.invalidateQueries({ queryKey: ["transactions"] });
    void qc.invalidateQueries({ queryKey: ["account"] });
    active.current = false;
    if (alive.current) setRunning(false);
    toast();
  }, [qc]);

  return { running, check };
}

export type CheckNow = ReturnType<typeof useCheckNow>;
