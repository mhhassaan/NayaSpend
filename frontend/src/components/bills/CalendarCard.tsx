import { memo } from "react";
import { ChevronIcon, BackIcon } from "./parts";
import { addDays, dim, iso, long, monthLabel, parts, plural, type Item } from "./model";

// A small calendar: dates and dots only, no text in the cells. The next 14 days are tinted. Hover previews a day in the
// list (fine pointers only), a click or Enter pins it.

const HOVER = () => typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;

function Dots({ list }: { list: Item[] }) {
  return (
    <span className="bl-dd" aria-hidden="true">
      {list.slice(0, 3).map((i, k) => <i key={k} className={`bl-d ${i.kind}${i.projected ? " proj" : ""}`} />)}
      {list.length > 3 && <i className="bl-d more" />}
    </span>
  );
}

export const CalendarCard = memo(function CalendarCard({ y, m, today, isCur, windowDays, items, sel, canPrev, canNext, onPick, onHover, onMonth }: {
  y: number;
  m: number;
  today: string;
  isCur: boolean;
  windowDays: number;
  items: Item[];
  sel: string | null;
  canPrev: boolean;
  canNext: boolean;
  onPick: (date: string) => void;
  onHover: (date: string | null) => void;
  onMonth: (delta: number) => void;
}) {
  const by = new Map<number, Item[]>();
  for (const i of items) {
    const p = parts(i.date);
    if (p.y === y && p.m === m) by.set(p.d, [...(by.get(p.d) ?? []), i]);
  }
  const lead = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7;
  const winEnd = addDays(today, windowDays - 1);
  const cells = [];
  for (let k = 0; k < lead; k++) cells.push(<span key={`b${k}`} className="bl-cl blank" aria-hidden="true" />);
  for (let d = 1; d <= dim(y, m); d++) {
    const date = iso(y, m, d), list = by.get(d) ?? [], isToday = date === today, inWin = isCur && date >= today && date <= winEnd;
    const cls = `bl-cl${isToday ? " today" : ""}${inWin ? " inw" : ""}${list.length ? " has" : ""}${sel === date ? " sel" : ""}${isCur && date < today ? " past" : ""}`;
    const label = `${long(date)}${isToday ? ", today" : ""}${list.length ? `, ${plural(list.length, "bill", "bills")}` : ", nothing due"}`;
    cells.push(list.length ? (
      <button
        key={date}
        type="button"
        className={cls}
        data-date={date}
        aria-pressed={sel === date}
        aria-label={label}
        onClick={() => onPick(date)}
        onPointerEnter={() => { if (HOVER()) onHover(date); }}
        onPointerLeave={() => onHover(null)}
      >
        <b>{d}</b><Dots list={list} />
      </button>
    ) : (
      <span key={date} className={cls} {...(isToday ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
        <b>{d}</b><Dots list={list} />
      </span>
    ));
  }
  return (
    <section className="bl-calc" aria-label="Calendar">
      <div className="bl-calh">
        <div className="bl-month" role="group" aria-label="Month">
          <button type="button" aria-label="Previous month" disabled={!canPrev} onClick={() => onMonth(-1)}><BackIcon /></button>
          <span className="bl-mc" aria-live="polite">{monthLabel(y, m)}</span>
          <button type="button" aria-label="Next month" disabled={!canNext} onClick={() => onMonth(1)}><ChevronIcon /></button>
        </div>
      </div>
      <div className="bl-cg" role="group" aria-label={monthLabel(y, m)}>
        {["M", "T", "W", "T", "F", "S", "S"].map((w, i) => <span key={i} className="bl-wk" aria-hidden="true">{w}</span>)}
        {cells}
      </div>
      <div className="bl-leg" aria-hidden="true">
        <span><i className="bl-d due" />Due</span>
        <span><i className="bl-d paid" />Paid</span>
        <span><i className="bl-d overdue" />Past the date</span>
        <span><i className="bl-d due proj" />Expected</span>
      </div>
      {isCur && <p className="bl-none bl-inw-n"><i className="bl-bandk" /> The tinted days are the next {windowDays}.</p>}
    </section>
  );
});
