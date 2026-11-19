import { useEffect, useRef } from "react";
import { monthName, shiftMonth } from "./model";
export function MonthRail({
  month,
  onChange
}: {
  month: string;
  onChange: (month: string) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const start = useRef<{
    x: number;
    y: number;
  } | null>(null);
  useEffect(() => {
    const element = rail.current;
    const chip = element?.querySelector<HTMLElement>('[aria-selected="true"]');
    // Scroll this strip only; scrollIntoView can also move the document.
    if (element && chip) element.scrollLeft = chip.offsetLeft - element.clientWidth / 2 + chip.clientWidth / 2;
  }, [month]);
  return <div className="ns-months" role="tablist" aria-label="Dashboard month" ref={rail} onTouchStart={e => {
    start.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY
    };
  }} onTouchEnd={e => {
    const s = start.current;
    if (s && Math.abs(e.changedTouches[0].clientX - s.x) > 65 && Math.abs(e.changedTouches[0].clientY - s.y) < 45) onChange(shiftMonth(month, e.changedTouches[0].clientX < s.x ? 1 : -1));
    start.current = null;
  }} onKeyDown={e => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = shiftMonth(month, e.key === "ArrowRight" ? 1 : -1);
    onChange(next);
    requestAnimationFrame(() => rail.current?.querySelector<HTMLElement>(`[data-month="${next}"]`)?.focus());
  }}>
    <span className="ns-rail-year">{month.slice(0, 4)}</span>{Array.from({
      length: 12
    }, (_, i) => `${month.slice(0, 4)}-${String(i + 1).padStart(2, "0")}`).map(m => <button type="button" role="tab" key={m} data-month={m} aria-label={`${monthName(m)} ${m.slice(0, 4)}`} aria-selected={m === month} tabIndex={m === month ? 0 : -1} onClick={() => onChange(m)}>{monthName(m, true)}<span className="ns-month-tick" /></button>)}
  </div>;
}
