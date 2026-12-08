import { useMemo, useState, type KeyboardEvent, type RefObject } from "react";
import { Link } from "react-router-dom";
import { categoryArt, monthName, shiftMonth } from "../dashboard/model";
import { CatIcon } from "../categories/icons";
import { lookOf, useCategoryLooks } from "../categories/registry";
import { Art } from "../draft";
import { MerchantLogo } from "../MerchantLogo";
import {
  absMonth, byNewest, catVar, counted, dayLabel, dayTotal, dirOf, isDup, monthYear, nameOf, needsReview, nearestMonth, plural, rs, rsWhole, signed, sumIn, sumOut, suggest,
  MINUS, type Token,
} from "./model";
import type { Transaction } from "../../types/transaction";

// The ledger: search on top, then every purchase in the month grouped by day. Plain on purpose: a tile, the merchant,
// a quiet category line and the amount. One orange dot where a purchase needs you. Nothing is selected until you ask.

type Props = {
  month: string;
  first: string;
  rows: Transaction[]; // every purchase, all months (for "nearest month")
  monthRows: Transaction[]; // this month, newest first
  filtered: Transaction[];
  tokens: Token[];
  q: string;
  openId: number | null; // the purchase open in the panel or sheet
  searchRef: RefObject<HTMLInputElement>;
  listRef: RefObject<HTMLElement>;
  onQuery: (q: string) => void;
  onAddToken: (t: Token) => void;
  onRemoveToken: (id: string) => void;
  onPopToken: () => void;
  onClear: () => void;
  onSelect: (id: number) => void;
  onMonth: (ym: string) => void;
};

export function ListPane(p: Props) {
  useCategoryLooks();
  const { monthRows, filtered, tokens, q } = p;
  const [focused, setFocused] = useState(false);
  const [idx, setIdx] = useState(-1);
  const [dismissed, setDismissed] = useState(false); // Esc closed the suggestions until the next keystroke

  const sug = useMemo(() => suggest(q, tokens, monthRows), [q, tokens, monthRows]);
  const open = focused && !dismissed && sug.length > 0;
  const active = open && idx >= 0 && idx < sug.length ? idx : -1;
  const total = monthRows.length;

  function choose(i: number) {
    const s = sug[i];
    if (!s) return;
    p.onAddToken(s);
    setIdx(-1);
    p.searchRef.current?.focus();
  }
  const firstRow = () => p.listRef.current?.querySelector<HTMLElement>(".tx-r")?.focus();

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (open) setIdx((i) => (e.key === "ArrowDown" ? (i + 1) % sug.length : (i - 1 + sug.length) % sug.length));
      else if (e.key === "ArrowDown") firstRow();
    } else if (e.key === "Enter") {
      if (active >= 0) { e.preventDefault(); choose(active); }
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (open) { setDismissed(true); setIdx(-1); }
      else if (q || tokens.length) p.onClear();
      else e.currentTarget.blur();
    } else if (e.key === "Backspace" && !e.currentTarget.value && tokens.length) {
      p.onPopToken();
    }
  }

  // Arrow keys walk the rows; Up from the first row goes back to the search box.
  function onListKeys(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...(p.listRef.current?.querySelectorAll<HTMLElement>(".tx-r") ?? [])];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    const n = i + (e.key === "ArrowDown" ? 1 : -1);
    if (n < 0) p.searchRef.current?.focus();
    else rows[Math.min(n, rows.length - 1)]?.focus();
  }

  const groups = useMemo(() => {
    const out: { date: string; rows: Transaction[] }[] = [];
    for (const t of [...filtered].sort(byNewest)) {
      const g = out[out.length - 1];
      if (g && g.date === t.date) g.rows.push(t);
      else out.push({ date: t.date, rows: [t] });
    }
    return out;
  }, [filtered]);

  return (
    <div className="tx-lp">
      <div className="tx-lhead" id="tx-lhead">
        <div className="tx-sf">
          <svg className="tx-mag" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></svg>
          {tokens.map((k) => (
            <span key={k.id} className="tx-tok">
              <span>{k.label}</span>
              <button type="button" aria-label={`Remove filter ${k.label}`} onClick={() => { p.onRemoveToken(k.id); p.searchRef.current?.focus(); }}>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </span>
          ))}
          <input
            ref={p.searchRef}
            type="text"
            value={q}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect="off"
            placeholder="Search purchases"
            aria-label="Search purchases"
            role="combobox"
            aria-expanded={open}
            aria-controls="tx-sug"
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 ? `tx-s${active}` : undefined}
            onChange={(e) => { setDismissed(false); setIdx(-1); p.onQuery(e.target.value); }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={onKeyDown}
          />
        </div>
        {open && (
          <div className="tx-sug" id="tx-sug" role="listbox" aria-label="Search suggestions" onPointerDown={(e) => e.preventDefault()}>
            {sug.map((s, i) => (
              <div key={s.id} id={`tx-s${i}`} role="option" aria-selected={i === active} className={i === active ? "on" : undefined} onClick={() => choose(i)}>{s.label}</div>
            ))}
          </div>
        )}
        <p className="tx-sr" role="status">{!total ? "No purchases this month" : tokens.length || q.trim() ? `${filtered.length} of ${plural(total, "purchase", "purchases")}` : ""}</p>
      </div>

      {filtered.length ? (
        <section ref={p.listRef} className="tx-list" aria-label="Purchases" onKeyDown={onListKeys}>
          {groups.map((g) => {
            const tot = dayTotal(g.rows);
            return (
              <div key={g.date} role="group" aria-label={dayLabel(g.date)}>
                <h3 className="tx-dayh"><span>{dayLabel(g.date)}</span>{tot && <span className={`tx-dtot ${tot.dir}`}>{tot.text}</span>}</h3>
                {g.rows.map((t) => <Row key={t.id} t={t} current={t.id === p.openId} onSelect={p.onSelect} />)}
              </div>
            );
          })}
          <Footer {...p} total={total} />
        </section>
      ) : (
        <section ref={p.listRef} className="tx-list tx-list-empty" aria-label="Purchases">
          <EmptyView {...p} total={total} />
        </section>
      )}
    </div>
  );
}

function Row({ t, current, onSelect }: { t: Transaction; current: boolean; onSelect: (id: number) => void }) {
  const held = !counted(t);
  const d = dirOf(t.amount);
  return (
    <button
      type="button"
      id={`tx-r${t.id}`}
      className={`tx-r${held ? " is-held" : ""}`}
      aria-current={current ? "true" : undefined}
      data-id={t.id}
      onClick={() => onSelect(t.id)}
    >
      <span className="tx-rart"><MerchantLogo fileId={t.logoFileId}><Art name={categoryArt(t.category)} /></MerchantLogo></span>
      <span className="tx-rm">
        <b>{nameOf(t)}</b>
        <small className="tx-rcat" style={{ ["--cc" as string]: catVar(t.category) }}><CatIcon name={lookOf(t.category).icon} size={12} />{t.category}</small>
      </span>
      <span className="tx-rend">
        {needsReview(t) ? <><i className="tx-dot" aria-hidden="true" /><span className="tx-sr">Needs review</span></>
          : isDup(t) ? <><i className="tx-dot" aria-hidden="true" /><span className="tx-sr">Possible duplicate</span></> : null}
        <span className={`tx-amt ${d}`}>{signed(t.amount)}</span>
      </span>
    </button>
  );
}

function Footer({ month, first, filtered, total, onMonth }: Props & { total: number }) {
  const mn = monthName(month);
  const all = filtered.length === total;
  const out = sumOut(filtered), inn = sumIn(filtered);
  const canGo = absMonth(month) > absMonth(first);
  return (
    <div className="tx-foot">
      <p>
        <b>{all ? `That's all for ${mn}` : `That's every match in ${mn}`}</b> · {plural(filtered.length, "purchase", "purchases")}
        {out ? <> · <span className="tx-amt out">{MINUS}{rsWhole(out)}</span></> : null}
        {inn ? <> · <span className="tx-amt in">+{rsWhole(inn)}</span></> : null}
      </p>
      {canGo
        ? <button type="button" className="tx-btn sm" onClick={() => onMonth(shiftMonth(month, -1))}>Go to {monthName(shiftMonth(month, -1))} <span aria-hidden="true">›</span></button>
        : <span className="tx-none">That is the first month on record.</span>}
    </div>
  );
}

// Why the list is empty, said with this month's own numbers, and the one thing to do about it.
function EmptyView(p: Props & { total: number }) {
  const { month, tokens, q, rows, monthRows, total } = p;
  const mn = monthName(month);
  const term = q.trim();
  const clear = (label: string) => <button type="button" className="tx-btn sm primary" onClick={() => { p.onClear(); p.searchRef.current?.focus(); }}>{label}</button>;
  let art = "share-month", title: string, sub = "", acts: JSX.Element | null;

  if (!total) {
    const near = nearestMonth(rows, month);
    art = "empty-month";
    title = `Nothing recorded in ${monthYear(month)}.`;
    sub = "Purchases from your emails and statements land here by themselves. You can also add one yourself.";
    acts = (
      <>
        <Link className="tx-btn sm primary" to="/log-transaction">Add a purchase from {mn}</Link>
        {near && <button type="button" className="tx-btn sm" onClick={() => p.onMonth(near)}>Go to {monthName(near)} <span aria-hidden="true">›</span></button>}
      </>
    );
  } else if (!term && tokens.length === 1 && tokens[0].id === "review") {
    art = "kept-savings";
    title = `Nothing left to review in ${mn}.`;
    sub = "Every purchase is counted in your totals.";
    acts = clear("Show all purchases");
  } else {
    const biggest = [...monthRows].filter((t) => counted(t) && t.amount < 0).sort((a, b) => a.amount - b.amount)[0];
    const over = tokens.length === 1 && !term && tokens[0].id.startsWith("over:") ? Number(tokens[0].id.slice(5)) : null;
    if (over != null) {
      title = `Nothing over ${rsWhole(over * 100)} in ${mn}.`;
      sub = biggest ? `The biggest was ${nameOf(biggest)}, ${rs(biggest.amount)}.` : "";
    } else {
      const labels = tokens.map((k) => k.label).join(" + ");
      const what = term && !labels ? `“${term}”` : `${labels}${term ? ` and “${term}”` : ""}`;
      title = `Nothing matches ${what} in ${mn}.`;
      sub = `${plural(total, "purchase", "purchases")} this month, ${rsWhole(sumOut(monthRows))} out${sumIn(monthRows) ? ` and ${rsWhole(sumIn(monthRows))} in` : ""}. Try fewer filters, or a merchant, a category or an amount.`;
    }
    acts = clear("Clear search");
  }
  return (
    <div className="tx-empty" role="status">
      <Art name={art} className="tx-eart" />
      <p>{title}</p>
      {sub && <span className="tx-why">{sub}</span>}
      <div className="tx-eacts">{acts}</div>
    </div>
  );
}
