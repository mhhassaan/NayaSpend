import { lastReadLines, type CaptureHealthData } from "./model";
import type { CheckNow } from "./useCheckNow";

/** What Gmail and NayaSpend last did together, in plain lines under the band, with a way to check right now. */
export function LastRead({ health, now, check, canCheck }: { health: CaptureHealthData; now: number; check: CheckNow; canCheck: boolean }) {
  const { email, checked, run } = lastReadLines(health, now);
  return (
    <div className="cp-last" aria-label="Last sync">
      <p className="cp-last-email">{email}</p>
      <div className="cp-last-r">
        <p>{checked}{run && <span className="cp-last-run"> · {run}</span>}</p>
        <button type="button" className="cp-btn sm cp-checknow" onClick={() => void check.check()} disabled={check.running || !canCheck} aria-busy={check.running}>
          {check.running ? "Checking…" : "Check now"}
        </button>
      </div>
    </div>
  );
}
