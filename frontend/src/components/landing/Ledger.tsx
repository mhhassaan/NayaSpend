import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { landingArt } from "./art";
import { rs, type LedgerRow } from "./heroModel";
import { cx, vars } from "./primitives";

export type Row = LedgerRow & { id: number };
type Layer = { layer: number; rows: Row[] };

const SLOTS = 5;

function RowView({ row, index, fresh = false }: { row: Row; index: number; fresh?: boolean }) {
  return <div role="listitem" className={cx("hx-lrow", fresh && "fresh")} data-i={Math.min(index, SLOTS - 1)} style={vars({ "--i": index })}>
    <img className="hx-gl" src={landingArt(`ic-${row.icon}`)} alt="" width={38} height={38} />
    <div><b>{row.name}</b><small>{row.category}</small></div>
    <span className={cx("hx-amt", row.incoming && "in")}>{row.incoming ? "+" : "−"}{rs(row.amount)}</span>
  </div>;
}

/**
 * The ledger sits in fixed slots: a new row lands in the first slot, the rest move down and the oldest slides out.
 * A new `layer` (another month, or a reset) swaps the whole set one after the other, never two sets on top of each other.
 */
export function Ledger({ layer, rows, freshId, reduce }: { layer: number; rows: Row[]; freshId: number | null; reduce: boolean }) {
  const last = useRef<Layer>({ layer, rows });
  const [leaving, setLeaving] = useState<Layer | null>(null);
  const timer = useRef(0);
  useLayoutEffect(() => {
    const prev = last.current;
    if (prev.layer !== layer && !reduce) {
      setLeaving(prev);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setLeaving(null), 130);
    }
    last.current = { layer, rows };
  });
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return <div className="hx-lrows">
    {leaving && <div key={`out-${leaving.layer}`} className="hx-ll leave" aria-hidden="true">
      {leaving.rows.slice(0, SLOTS).map((row, i) => <RowView key={row.id} row={row} index={i} />)}
    </div>}
    <div key={layer} className={cx("hx-ll", layer > 0 && "enter")} role="list" aria-label="Latest payments">
      {rows.slice(0, SLOTS).map((row, i) => <RowView key={row.id} row={row} index={i} fresh={!reduce && row.id === freshId} />)}
    </div>
  </div>;
}
