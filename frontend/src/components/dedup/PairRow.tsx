import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Compare } from "./Compare";
import { CheckIcon, RowIcon } from "./parts";
import { OUTS, long, short, signed, type Analysis, type Out, type Pair } from "./model";

// One pair in the ledger: the purchase on the left, a sliding Email / Statement / Both control on the right, and a
// side-by-side compare that opens in place. The button that opens it is a real button: Tab, Enter and Space only.

function Segment({ pair, pick, onPick }: { pair: Pair; pick: Out | null; onPick: (out: Out, toggle: boolean) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const idx = OUTS.findIndex((o) => o.k === pick);
  const name = pair.email.vendorRaw;
  // Standard radio-group arrows: move and choose, stopping at the ends.
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const from = idx < 0 ? (step > 0 ? -1 : OUTS.length) : idx;
    const to = Math.max(0, Math.min(OUTS.length - 1, from + step));
    onPick(OUTS[to].k, false);
    refs.current[to]?.focus({ preventScroll: true });
  };
  return (
    <div className="dd-sg" role="radiogroup" aria-label={`Decision for ${name}`} data-has={idx >= 0} style={{ ["--i" as string]: Math.max(idx, 0) }} onKeyDown={onKeyDown}>
      <i className="dd-thumb" aria-hidden="true" />
      {OUTS.map((o, i) => (
        <button
          key={o.k}
          ref={(el) => { refs.current[i] = el; }}
          type="button"
          role="radio"
          aria-checked={i === idx}
          tabIndex={(idx < 0 ? i === 0 : i === idx) ? 0 : -1}
          aria-label={`${o.full} for ${name}`}
          title={o.full}
          onClick={() => onPick(o.k, true)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function PairRow({ pair, group, an, pick, open, onToggle, onPick }: {
  pair: Pair;
  group: string;
  an: Analysis;
  pick: Out | null;
  open: boolean;
  onToggle: () => void;
  onPick: (out: Out, toggle: boolean) => void;
}) {
  const t = pair.email;
  // The compare stays mounted after its first opening so it can fold away smoothly; it starts folded and grows one frame later.
  const [seen, setSeen] = useState(open);
  const [grown, setGrown] = useState(false);
  const inner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) setSeen(true);
    const r = requestAnimationFrame(() => setGrown(open));
    return () => cancelAnimationFrame(r);
  }, [open]);
  useEffect(() => { inner.current?.toggleAttribute("inert", !open); }, [open, seen]);
  const body = `dd-x-${pair.gid}`;
  return (
    <div className="dd-rw" data-row={pair.gid} data-grp={group} data-open={open && grown} data-d={pick ? "1" : "0"}>
      <div className="dd-rw-main">
        <button type="button" className="dd-rw-b" aria-expanded={open} aria-controls={body} onClick={onToggle}>
          <span className="dd-aw">
            <RowIcon vendor={t.vendorRaw} category={t.category} logoFileId={t.logoFileId} />
            <i className="dd-ck" aria-hidden="true"><CheckIcon size={13} weight={3.2} /></i>
          </span>
          <span className="dd-lm">
            <b>{t.vendorRaw}</b>
            <small>{long(t.date)}{an.gap ? ` and ${short(pair.statement.date)}` : ""} · {t.category}</small>
            {group === "check" && <small className="dd-why">{an.why}</small>}
          </span>
          <span className={`dd-amt ${t.amount < 0 ? "out" : "in"}`}>{signed(t.amount)}</span>
          <i className="dd-chv" aria-hidden="true" />
          <span className="dd-sr">, compare the two entries</span>
        </button>
        <div className="dd-rw-c"><Segment pair={pair} pick={pick} onPick={onPick} /></div>
      </div>
      <div className="dd-rw-x" id={body}>
        <div className="dd-rw-xi" ref={inner}>{seen && <Compare pair={pair} an={an} />}</div>
      </div>
    </div>
  );
}
