import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { todayIso } from "./log/dates";
import {
  WEEK, addDays, addMonths, clampDate, fullDate, isIso, longDate, monthEnd, monthStart, monthTitle, monthWeeks, shortDate, weekdayIndex,
} from "./dateMath";
import "./DateField.css";

// The one date picker of the app. A field button that shows the date ("Mon, 1 Dec 2026") and opens a small calendar:
// a popover under the field on wide screens, a bottom sheet on phones (700px and narrower). Values stay "YYYY-MM-DD" strings.
//
// The calendar is a dialog holding a grid. Arrows move a day or a week, PageUp/PageDown a month (with Shift a year),
// Home/End the start/end of the week, Enter or Space picks, Escape closes and returns focus to the field, Tab stays inside.
// The popover lives in the browser's top layer when it can (so no card or sheet clips it) and is positioned from the field.

const PHONE = "(max-width: 699px)";
const isPhone = () => typeof matchMedia === "function" && matchMedia(PHONE).matches;

const svg = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true, focusable: false };
const CalIcon = () => <svg {...svg} width="18" height="18" strokeWidth="2"><rect x="4" y="5" width="16" height="15" rx="3" /><path d="M8 3v4M16 3v4M4 10h16" /></svg>;
const Chevron = ({ dir }: { dir: "left" | "right" }) => <svg {...svg} width="18" height="18" strokeWidth="2.2"><path d={dir === "left" ? "M14.5 6l-6 6 6 6" : "M9.5 6l6 6-6 6"} /></svg>;

export type DateFieldProps = {
  value: string;
  onChange: (iso: string) => void;
  /** What the field is, for screen readers: "Next due date". The visible label belongs to the page. */
  label: string;
  min?: string;
  max?: string;
  id?: string;
  name?: string;
  invalid?: boolean;
  describedBy?: string;
  /** "field" is a full-width input look; "chip" sits in a row of chips (Log a transaction). */
  variant?: "field" | "chip";
  /** What a chip shows for the current value. */
  chipText?: (iso: string) => ReactNode;
  /** True when the chip should look selected. */
  on?: boolean;
  triggerRef?: Ref<HTMLButtonElement>;
  className?: string;
};

export function DateField({ value, onChange, label, min, max, id, name, invalid, describedBy, variant = "field", chipText, on, triggerRef, className }: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(() => clampDate(isIso(value) ? value : todayIso(), min, max));
  const uid = useId();
  const btn = useRef<HTMLButtonElement | null>(null);
  const pop = useRef<HTMLDivElement>(null);
  const keyMove = useRef(false);
  const today = todayIso();
  const valid = isIso(value);

  const setBtn = (el: HTMLButtonElement | null) => {
    btn.current = el;
    if (typeof triggerRef === "function") triggerRef(el);
    else if (triggerRef) (triggerRef as { current: HTMLButtonElement | null }).current = el;
  };

  const openIt = () => { setFocus(clampDate(valid ? value : today, min, max)); keyMove.current = true; setOpen(true); };
  const close = (back: boolean) => { setOpen(false); if (back) btn.current?.focus({ preventScroll: true }); };
  const pick = (d: string) => { onChange(d); close(true); };

  // Show in the top layer, then place under (or over) the field. On phones the stylesheet makes it a bottom sheet.
  useLayoutEffect(() => {
    const el = pop.current;
    if (!open || !el) return;
    try { (el as HTMLElement & { showPopover?: () => void }).showPopover?.(); } catch { /* already showing */ }
    const place = () => {
      const b = btn.current;
      if (isPhone() || !b) { el.style.cssText = ""; el.dataset.sheet = "true"; return; }
      delete el.dataset.sheet;
      const r = b.getBoundingClientRect();
      const w = el.offsetWidth, h = el.offsetHeight, vw = innerWidth, vh = innerHeight;
      const below = vh - r.bottom - 12, above = r.top - 12;
      const side = below >= h || below >= above ? "bottom" : "top";
      const left = Math.max(8, Math.min(r.left, vw - w - 8));
      const top = side === "bottom" ? Math.min(r.bottom + 6, Math.max(8, vh - h - 8)) : Math.max(8, r.top - 6 - h);
      el.style.top = `${Math.round(top)}px`;
      el.style.left = `${Math.round(left)}px`;
      el.style.transformOrigin = `${Math.round(Math.min(Math.max(r.left + Math.min(r.width, 48) / 2 - left, 16), w - 16))}px ${side === "bottom" ? "0" : "100%"}`;
      el.dataset.side = side;
    };
    place();
    addEventListener("resize", place);
    addEventListener("scroll", place, true);
    return () => { removeEventListener("resize", place); removeEventListener("scroll", place, true); };
  }, [open]);

  // Move focus to the day (on open and after every key move), never after a mouse click on a month arrow.
  useEffect(() => {
    if (!open || !keyMove.current) return;
    keyMove.current = false;
    pop.current?.querySelector<HTMLButtonElement>(`[data-iso="${focus}"]`)?.focus({ preventScroll: true });
  }, [open, focus]);

  // A press outside closes it. Positions count too: on a phone the dimmed backdrop belongs to the popover element itself.
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const el = pop.current, t = e.target as Node;
      if (!el || btn.current?.contains(t)) return;
      const r = el.getBoundingClientRect();
      const inside = el.contains(t) && (r.width === 0 || (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom));
      if (!inside) close(false);
    };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [open]);

  const move = (to: string) => { keyMove.current = true; setFocus(clampDate(to, min, max)); };
  const onGridKey = (e: KeyboardEvent<HTMLElement>) => {
    const f = focus;
    const to =
      e.key === "ArrowLeft" ? addDays(f, -1)
      : e.key === "ArrowRight" ? addDays(f, 1)
      : e.key === "ArrowUp" ? addDays(f, -7)
      : e.key === "ArrowDown" ? addDays(f, 7)
      : e.key === "PageUp" ? addMonths(f, e.shiftKey ? -12 : -1)
      : e.key === "PageDown" ? addMonths(f, e.shiftKey ? 12 : 1)
      : e.key === "Home" ? addDays(f, -weekdayIndex(f))
      : e.key === "End" ? addDays(f, 6 - weekdayIndex(f))
      : null;
    if (to) { e.preventDefault(); move(to); }
  };

  const onPopKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); return; }
    if (e.key !== "Tab" || !pop.current) return;
    e.stopPropagation(); // a surrounding sheet keeps its own Tab loop; this one is ours
    const items = Array.from(pop.current.querySelectorAll<HTMLElement>("button:not([disabled]):not([tabindex='-1'])"));
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1], now = document.activeElement;
    if (e.shiftKey && (now === first || !pop.current.contains(now))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (now === last || !pop.current.contains(now))) { e.preventDefault(); first.focus(); }
  };

  const weeks = monthWeeks(focus);
  const canPrev = !min || monthEnd(addMonths(monthStart(focus), -1)) >= min;
  const canNext = !max || monthStart(addMonths(monthStart(focus), 1)) <= max;
  const todayOk = (!min || today >= min) && (!max || today <= max);
  const titleId = `${uid}-t`;
  const text = variant === "chip" && chipText ? chipText(value) : valid ? longDate(value) : "Choose a date";
  const popover = { popover: "manual" } as Record<string, string>;

  return (
    <div className={`df ${variant === "chip" ? "df-chip" : variant}${className ? ` ${className}` : ""}`} data-open={open} data-empty={!valid}>
      <button
        type="button" ref={setBtn} id={id} className="df-btn" data-on={variant === "chip" ? !!on : undefined}
        aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? `${uid}-d` : undefined}
        aria-label={variant === "field" ? `${label}: ${valid ? fullDate(value) : "no date chosen"}` : undefined}
        aria-invalid={invalid || undefined} aria-describedby={describedBy}
        onClick={() => (open ? close(false) : openIt())}
      >
        <CalIcon />
        <span className="df-val">{text}</span>
      </button>
      {name && <input type="hidden" name={name} value={value} />}
      {open && (
        <div
          ref={pop} id={`${uid}-d`} className="df-pop" role="dialog" aria-modal={isPhone() || undefined} aria-label={`${label}, choose a date`}
          onKeyDown={onPopKey} {...popover}
        >
          <div className="df-grab" aria-hidden="true" />
          <div className="df-head">
            <button type="button" className="df-nav" aria-label="Previous month" disabled={!canPrev} onClick={() => setFocus(clampDate(addMonths(focus, -1), min, max))}><Chevron dir="left" /></button>
            <h2 className="df-title" id={titleId} aria-live="polite">{monthTitle(focus)}</h2>
            <button type="button" className="df-nav" aria-label="Next month" disabled={!canNext} onClick={() => setFocus(clampDate(addMonths(focus, 1), min, max))}><Chevron dir="right" /></button>
          </div>
          <div className="df-grid" role="grid" aria-labelledby={titleId} onKeyDown={onGridKey}>
            <div role="row" className="df-row df-wk">
              {WEEK.map((w) => <span key={w} role="columnheader" className="df-dow" aria-label={w}>{w.slice(0, 3)}</span>)}
            </div>
            {weeks.map((wk, i) => (
              <div role="row" className="df-row" key={i}>
                {wk.map((d, j) => {
                  if (!d) return <span role="gridcell" className="df-empty" key={j} aria-hidden="true" />;
                  const off = (!!min && d < min) || (!!max && d > max);
                  const sel = d === value;
                  return (
                    <span role="gridcell" key={d} aria-selected={sel}>
                      <button
                        type="button" className="df-day" data-iso={d} data-today={d === today || undefined} data-sel={sel || undefined}
                        tabIndex={d === focus ? 0 : -1} disabled={off} aria-label={fullDate(d)} aria-current={d === today ? "date" : undefined}
                        onClick={() => pick(d)}
                      >{+d.slice(8, 10)}</button>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="df-foot">
            <span className="df-sel" aria-hidden="true">{valid ? shortDate(value) : "No date chosen"}</span>
            <button type="button" className="df-today" disabled={!todayOk} onClick={() => pick(today)}>Today</button>
          </div>
        </div>
      )}
    </div>
  );
}
