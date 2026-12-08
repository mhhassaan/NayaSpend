import { useEffect, useMemo, useRef, useState } from "react";
import type { Transaction } from "../../types/transaction";
import { recentCategories } from "./model";
import { CatChip } from "./CatChip";

// The compact category picker: the three used most recently, a search box, and an "All categories (N)" chip at the end of the row.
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
  /** Adds a dashed "+ New category" chip (and offers to create what was searched for). The text typed so far is passed along. */
  onNew?: (suggest?: string) => void;
};

export function CategoryList({ current, rows, exceptId, categories, disabled, autoFocus, label = "Category choices", lead, expandAs = "inline", onPick, onNew }: Props) {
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
    <CatChip key={c} category={c} on={c === current} disabled={disabled} onClick={() => { onPick(c); after?.(); }} />
  );

  return (
    <div className="tx-cl" role="group" aria-label={label} ref={wrapRef}>
      <input
        type="search"
        enterKeyHint="search"
        autoCapitalize="none"
        autoCorrect="off"
        className="tx-cl-q"
        placeholder="Search categories"
        aria-label="Search categories"
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <p className="tx-cl-l">{term ? "Matches" : inlineAll ? "All categories" : "Recent"}</p>
      {list.length ? (
        <div className="tx-pchips">
          {list.map((c) => chip(c))}
          {/* The way to more is the last chip of the row, so it can never sit on top of the others. */}
          {!term && recent.length > 0 && (
            <button ref={toggleRef} type="button" className="tx-chip tx-cl-all" aria-expanded={showAll} aria-haspopup={popover ? "true" : undefined} onClick={() => setAll((v) => !v)}>
              {showAll && !popover ? "Show fewer" : `All categories (${everything.length})`}
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
            </button>
          )}
          {onNew && <NewChip onClick={() => onNew(term ? q.trim() : undefined)} />}
        </div>
      ) : (
        <div>
          <p className="tx-none">No category called “{q.trim()}”.</p>
          {onNew && <div className="tx-pchips" style={{ marginTop: 8 }}><NewChip label={`Create “${q.trim()}”`} onClick={() => onNew(q.trim())} /></div>}
        </div>
      )}
      {popOpen && (
        <div className="tx-cl-pop" role="dialog" aria-label="All categories">
          <div className="tx-cl-pop-h">
            <b>All categories</b>
            <button type="button" className="tx-cl-x" onClick={() => { setAll(false); toggleRef.current?.focus(); }}>Close</button>
          </div>
          <div className="tx-cl-pop-g">{everything.map((c) => chip(c, () => setAll(false)))}</div>
        </div>
      )}
    </div>
  );
}

/** The dashed "+ New category" chip: opens the inline name, icon and colour form. */
function NewChip({ onClick, label = "New category" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="tx-chip tx-cl-new" onClick={onClick}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M5 12h14M12 5v14" /></svg>
      {label}
    </button>
  );
}
