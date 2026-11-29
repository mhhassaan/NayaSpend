import { useState } from "react";
import { Modal } from "./Modal";
import { rebalanceSay, rs, rsx, type Rebalance } from "./model";
import { SwapIcon } from "./parts";

// The one quiet suggestion under the shelves: shown only when a plan is over and another has room to spare.
export function RebalanceLine({ rb, onApply }: { rb: Rebalance; onApply: (rb: Rebalance) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const apply = async () => {
    setBusy(true);
    const done = await onApply(rb);
    setBusy(false);
    if (done) setOpen(false);
  };
  return (
    <>
      <div className="bd-sug" role="group" aria-label="A way to cover what is over">
        <span className="bd-sug-i"><SwapIcon /></span>
        <p>{rebalanceSay(rb)}</p>
        <button type="button" className="bd-btn sm" onClick={() => setOpen(true)}>See how</button>
      </div>
      {open && (
        <Modal
          label="Move room between plans"
          onClose={() => { if (!busy) setOpen(false); }}
          foot={
            <>
              <button type="button" className="bd-btn" disabled={busy} onClick={() => setOpen(false)}>Not now</button>
              <button type="button" className="bd-btn primary" disabled={busy} onClick={apply}>{busy ? "Applying…" : "Apply"}</button>
            </>
          }
        >
          <p className="bd-rbp">{rebalanceSay(rb)}</p>
          <ul className="bd-rbl">
            {rb.changes.map((c) => (
              <li key={c.plan.id}>
                <b>{c.plan.category}</b>
                <span>{rsx(c.was)} to <b>{rsx(c.now)}</b> <span className={c.d > 0 ? "up" : "dn"}>{c.d > 0 ? "+" : "−"}{rs(Math.abs(c.d))}</span></span>
              </li>
            ))}
          </ul>
          <p className="bd-hintp">Your total stays the same. Limits repeat every month until you change them. Nothing changes until you tap Apply.</p>
        </Modal>
      )}
    </>
  );
}
