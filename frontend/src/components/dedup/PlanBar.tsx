import { Roll } from "./parts";
import { plain } from "./model";

// The sticky bar: what the plan does to your totals right now, how many pairs are decided, and the one Apply button.
// Spending and money in are never added together, so each gets its own figure.

export function PlanBar({ spent, got, showGot, decided, left, onApply }: {
  spent: number;
  got: number;
  showGot: boolean;
  decided: number;
  left: number;
  onApply: () => void;
}) {
  return (
    <aside className="dd-pbar" aria-label="Your plan">
      <div className="dd-pb-in">
        <div className="dd-fg dd-pb-s" data-zero={!spent}>
          <span className="dd-fv"><small>Rs.</small><Roll value={plain(spent)} /></span>
          <span className="dd-fl">no longer double-counted<span className="dd-wide"> in spending</span></span>
        </div>
        {showGot && (
          <div className="dd-fg got dd-pb-g" data-zero={!got}>
            <span className="dd-fv"><small>+ Rs.</small><Roll value={plain(got)} /></span>
            <span className="dd-fl"><span className="dd-wide">of </span>money in<span className="dd-wide"> no longer double-counted</span></span>
          </div>
        )}
        <p className="dd-pb-m">
          <span><Roll value={String(decided)} /> decided</span>
          <span className="dd-pb-left" data-zero={left === 0}><Roll value={String(left)} /> left</span>
        </p>
        <button type="button" className="dd-btn primary dd-pb-go" disabled={decided === 0} onClick={onApply}>
          <span className="dd-lbl">Apply <Roll value={String(decided)} /> <span className="dd-decw">{decided === 1 ? "decision" : "decisions"}</span></span>
        </button>
      </div>
    </aside>
  );
}
