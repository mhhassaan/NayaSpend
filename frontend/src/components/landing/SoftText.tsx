import { useEffect, useState, type ElementType, type ReactNode } from "react";
import { cx } from "./primitives";

const ROLL_MS = 300;
const COLUMN_STAGGER_MS = 25;
const digits = (s: string) => parseInt(s.replace(/\D/g, ""), 10) || 0;

type Roll = { from: string | null; to: string; token: number };

/**
 * A number whose changed digits roll: up when the value grows, down when it falls. A different length fades in instead.
 * Each new value restarts from the one on screen, and the settled state is plain text.
 */
export function RollNumber({ value, reduce, className }: { value: string; reduce: boolean; className?: string }) {
  const [roll, setRoll] = useState<Roll>({ from: null, to: value, token: 0 });
  if (roll.to !== value) setRoll({ from: reduce ? null : roll.to, to: value, token: roll.token + 1 });

  const { from, to, token } = roll;
  const rolling = from !== null && from.length === to.length;
  const columns = rolling ? [...to].filter((ch, i) => ch !== from[i]).length : 0;
  useEffect(() => {
    if (from === null) return;
    const id = window.setTimeout(() => setRoll(r => (r.token === token ? { ...r, from: null } : r)), ROLL_MS + columns * COLUMN_STAGGER_MS + 60);
    return () => window.clearTimeout(id);
  }, [from, token, columns]);

  if (from === null) return <span key={token} className={cx("hx-n", className)}>{to}</span>;
  if (!rolling) return <span key={token} className={cx("hx-n hx-pop", className)}>{to}</span>;

  const up = digits(to) > digits(from);
  let k = 0;
  return <span key={token} className={cx("hx-n", className)}>
    <span className="sr">{to}</span>
    <span aria-hidden="true">{[...to].map((ch, i) => {
      if (ch === from[i]) return ch;
      const delay = (columns - 1 - k++) * COLUMN_STAGGER_MS;
      return <span key={i} className="hx-dg"><span className={cx("hx-dc", up ? "up" : "down")} style={{ animationDelay: `${delay}ms` }}>
        {up ? <><i>{from[i]}</i><i>{ch}</i></> : <><i>{ch}</i><i>{from[i]}</i></>}
      </span></span>;
    })}</span>
  </span>;
}

/** Text that changes by fading out quickly, swapping, then fading in. The last value always wins. */
export function Swap({ value, reduce, render, as: Tag = "span", className }: {
  value: string; reduce: boolean; render?: (value: string) => ReactNode; as?: ElementType; className?: string;
}) {
  const [shown, setShown] = useState(value);
  const [phase, setPhase] = useState<"idle" | "out" | "in">("idle");
  useEffect(() => {
    if (value === shown) { setPhase(p => (p === "out" ? "in" : p)); return; }
    if (reduce) { setShown(value); return; }
    setPhase("out");
    const id = window.setTimeout(() => { setShown(value); setPhase("in"); }, 110);
    return () => window.clearTimeout(id);
  }, [value, shown, reduce]);
  return <Tag className={cx(className, phase === "out" && "hx-so", phase === "in" && "hx-si")}>{render ? render(shown) : shown}</Tag>;
}
