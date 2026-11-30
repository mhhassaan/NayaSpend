import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Transaction } from "../../types/transaction";
import { catVar, recentCategories } from "./model";

// The compact category picker: the three used most recently, a search box, and an "All categories (N)" toggle beside the label.
// Never every chip at once. Used under a purchase (the full list opens inline; the panel scrolls) and inside a review card
// (expandAs="popover": the full list drops down over the card, every category in view, so the card keeps its size).

type Props = {
  current: string;
  rows: Transaction[];
  exceptId?: number;
  categories: string[];
  disabled?: boolean;
  autoFocus?: boolean;
  label?: string;
  /** A category worth offering first (the suggestion), ahead of the recent ones. */
  lead?: string;
  /** How "All categories" opens: inline under the label, or as a drop-down over the surrounding card. */
  expandAs?: "inline" | "popover";
  onPick: (category: string) => void;
};

export function CategoryList({ current, rows, exceptId, categories, disabled, autoFocus, label = "Category choices", lead, expandAs = "inline", onPick }: Props) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const recent = useMemo(() => { const r = recentCategories(rows, exceptId); return lead && lead !== "Uncategorized" ? [lead, ...r.filter((c) => c !== lead)].slice(0, 4) : r; }, [rows, exceptId, lead]);
  const everything = useMemo(() => [...new Set([...categories, current])], [categories, current]);
  const term = q.trim().toLowerCase();
  const popover = expandAs === "popover" && recent.length > 0;
  const showAll = all || !recent.length;
  const inlineAll = showAll && !popover;
  const list = term ? everything.filter((c) => c.toLowerCase().includes(term)) : inlineAll ? everything : recent;
  const popOpen = popover && all && !term;

  // The drop-down closes on Escape (without closing the review behind it) and on a click outside the picker.
  useEffect(() => {
    if (!popOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setAll(false); toggleRef.current?.focus(); } };
    const onDown = (e: PointerEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setAll(false); };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown);
    return () => { window.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown); };
  }, [popOpen]);

  const chip = (c: string, after?: () => void) => (
    <button key={c} type="button" className="tx-chip" style={{ "--cc": catVar(c) } as CSSProperties} aria-pressed={c === current} disabled={disabled} onClick={() => { onPick(c); after?.(); }}>
      <i />{c}
    </button>
  );

  return (
    <div className="tx-cl" role="group" aria-label={label} ref={wrapRef}>
      <input
        type="search"
        className="tx-cl-q"
        placeholder="Search categories"
        aria-label="Search categories"
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {/* The label and the all-categories toggle share one line above the chips, so "more" is visible without scrolling. */}
      <div className="tx-cl-h">
        <p className="tx-cl-l">{term ? "Matches" : inlineAll ? "All categories" : "Recent"}</p>
        {!term && recent.length > 0 && (
          <button ref={toggleRef} type="button" className="tx-cl-all" aria-expanded={showAll} aria-haspopup={popover ? "true" : undefined} onClick={() => setAll((v) => !v)}>
            {showAll && !popover ? "Show fewer" : `All categories (${everything.length})`}
          </button>
        )}
      </div>
      {list.length ? (
        <div className="tx-pchips">{list.map((c) => chip(c))}</div>
      ) : <p className="tx-none">No category called “{q.trim()}”.</p>}
      {popOpen && (
        <div className="tx-cl-pop" role="dialog" aria-label="All categories">
          <div className="tx-cl-pop-h">
            <b>All categories</b>
            <button type="button" className="tx-cl-all" onClick={() => { setAll(false); toggleRef.current?.focus(); }}>Close</button>
          </div>
          <div className="tx-cl-pop-g">{everything.map((c) => chip(c, () => setAll(false)))}</div>
        </div>
      )}
    </div>
  );
}
