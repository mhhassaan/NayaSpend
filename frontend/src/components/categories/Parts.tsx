import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { errorText } from "../../api/errors";
import { showError } from "../ToastProvider";
import type { Budget, Category, CategoryRule, Transaction } from "../../types/transaction";
import { dshort, nameOf, plural, rs, rsWhole } from "../transactions/model";
import { CategoryChooser } from "./CategoryChooser";
import { CategoryForm } from "./CategoryForm";
import { CgDialog } from "./CgDialog";
import { CatIcon } from "./icons";
import { planFor, planNote, splitOf, UNCATEGORIZED, type CardData, type PageData } from "./model";
import { lookOf } from "./registry";
import type { useCategoryActions } from "./useCategories";

type Actions = ReturnType<typeof useCategoryActions>;
const cc = (category: string) => ({ "--cc": `var(--nd-${lookOf(category).color})` }) as CSSProperties;

/** A category's icon in a tinted tile. */
export function Ico({ category, size = 36 }: { category: string; size?: number }) {
  return <span className="cg-ico" style={{ ...cc(category), "--s": `${size}px` } as CSSProperties}><CatIcon name={lookOf(category).icon} size={Math.round(size * 0.52)} /></span>;
}

/* ---------- the month, as one stacked bar and a legend ---------- */
export function MonthCard({ page, rows, month, monthName }: { page: PageData; rows: Transaction[]; month: string; monthName: string }) {
  const parts = splitOf(page, rows, month);
  const total = parts.reduce((n, p) => n + p.sum, 0);
  return (
    <section className="tx-card cg-month" aria-label="This month">
      <p className="cg-muted">Out in {monthName}</p>
      <div className="cg-big">{rsWhole(total)}</div>
      {total > 0 ? (
        <>
          <div className="cg-stack" role="img" aria-label={`Spending by category: ${parts.map((p) => `${p.name} ${rsWhole(p.sum)}`).join(", ")}`}>
            {parts.map((p) => <i key={p.name} style={{ ...cc(p.name), flex: p.sum } as CSSProperties} />)}
          </div>
          <div className="cg-legend">
            {parts.map((p) => <span key={p.name} className="cg-pill" style={cc(p.name)}><i aria-hidden="true" />{p.name} {rsWhole(p.sum)}</span>)}
          </div>
        </>
      ) : <p className="cg-muted">Nothing counted yet. Quiet is fine.</p>}
    </section>
  );
}

/* ---------- payments that need a home ---------- */
const SHOWN = 5;

export function NeedsHome({ page, rows, categories, month }: { page: PageData; rows: Transaction[]; categories: string[]; month: string }) {
  const [sorting, setSorting] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const picked = sorting === null ? null : rows.find((t) => t.id === sorting) ?? null;
  const list = all ? page.needs : page.needs.slice(0, SHOWN);
  const hidden = page.needs.length - list.length;
  // Keep a payment's row while it is being sorted, so the question under it stays attached to it.
  const keep = picked && !page.needs.some((t) => t.id === picked.id);
  return (
    <section className="tx-card cg-home" aria-labelledby="cg-home-h">
      <div className="cg-hd"><h2 id="cg-home-h">Needs a home</h2><span className="cg-muted">{page.needs.length ? plural(page.needs.length, "payment", "payments") : ""}</span></div>
      {page.needs.length || keep ? (
        <div>
          {[...(keep && picked ? [picked] : []), ...list].map((t) => (
            <div key={t.id} className="cg-hrow">
              <span className="cg-avatar" aria-hidden="true">{initials(nameOf(t))}</span>
              <div className="cg-g"><div className="cg-nm">{nameOf(t)}</div><div className="cg-sub">{dshort(t.date)} · {rs(t.amount)}</div></div>
              <button type="button" className="cg-btn sm" aria-expanded={sorting === t.id} aria-label={`Sort ${nameOf(t)}, ${rs(t.amount)}`} onClick={() => setSorting(sorting === t.id ? null : t.id)}>Sort</button>
            </div>
          ))}
          {hidden > 0 && <button type="button" className="cg-btn quiet" onClick={() => setAll(true)}>Show {hidden} more</button>}
        </div>
      ) : <p className="cg-empty">{splitOf(page, rows, month).length ? "Everything has a home. Nicely done." : "Nothing to sort yet."}</p>}
      {picked && (
        <div className="cg-pickbox">
          <div><h3>Where does {nameOf(picked)} go?</h3><p className="cg-muted">{picked.amount < 0 ? "You paid" : "You got"} {rs(picked.amount)} on {dshort(picked.date)}.</p></div>
          <CategoryChooser key={picked.id} t={picked} rows={rows} categories={categories} onClose={() => setSorting(null)} />
        </div>
      )}
    </section>
  );
}
const initials = (n: string) => n.split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

/* ---------- a card per category ---------- */
export function CategoryCard({ card, fresh, monthName, onMenu, onEditRule, onDropRule }: {
  card: CardData; fresh: boolean; monthName: string;
  onMenu: (action: "edit" | "merge" | "delete", c: Category) => void;
  onEditRule: (r: CategoryRule) => void; onDropRule: (r: CategoryRule) => void;
}) {
  const { category: c } = card;
  const note = card.sum
    ? `${card.share}% of ${monthName}.${card.last ? ` Last month ${rsWhole(card.last)}.` : ""}`
    : `Nothing in ${monthName}. ${card.last ? `Last month ${rsWhole(card.last)}.` : "Quiet is fine."}`;
  return (
    <article className={`cg-card${fresh ? " is-fresh" : ""}`} aria-label={c.name} data-card={c.name}>
      <div className="cg-ct">
        <Ico category={c.name} size={44} />
        <div className="cg-g"><h3>{c.name}</h3><div className="cg-note">{plural(card.count, "payment", "payments")} in {monthName}{c.builtin ? "" : " · yours"}</div></div>
        {!c.builtin && <CardMenu name={c.name} onPick={(a) => onMenu(a, c)} />}
      </div>
      <div><div className="cg-total">{rsWhole(card.sum)}</div><div className="cg-note">{note}</div></div>
      <div className="cg-meter" style={{ ...cc(c.name), "--p": card.share / 100 } as CSSProperties} aria-hidden="true"><i /></div>
      <div className="cg-rules">
        <div className="cg-rh"><span>Rules</span></div>
        {card.rules.length ? card.rules.map((r) => (
          <div key={r.id} className="cg-rule">
            <div className="cg-rt"><b>{r.name}</b><span>{plural(r.payments, "payment", "payments")}</span></div>
            <button type="button" className="cg-icon" aria-label={`Edit rule for ${r.name}`} onClick={() => onEditRule(r)}><CatIcon name="pencil" size={18} /></button>
            <button type="button" className="cg-icon" aria-label={`Remove rule for ${r.name}`} onClick={() => onDropRule(r)}><CatIcon name="trash" size={18} /></button>
          </div>
        )) : <p className="cg-none">None yet. Sort a payment here and pick Always.</p>}
      </div>
    </article>
  );
}

function CardMenu({ name, onPick }: { name: string; onPick: (a: "edit" | "merge" | "delete") => void }) {
  const [open, setOpen] = useState(false);
  const host = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    host.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const off = (e: PointerEvent) => { if (!host.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); host.current?.querySelector<HTMLElement>("button")?.focus(); } };
    document.addEventListener("pointerdown", off, true);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", off, true); document.removeEventListener("keydown", key, true); };
  }, [open]);
  const item = (a: "edit" | "merge" | "delete", icon: string, label: string, danger = false) => (
    <button type="button" role="menuitem" className={danger ? "is-danger" : undefined} onClick={() => { setOpen(false); onPick(a); }}><CatIcon name={icon} size={18} />{label}</button>
  );
  return (
    <span className="cg-menuhost" ref={host}>
      <button type="button" className="cg-icon" aria-label={`More for ${name}`} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((o) => !o)}><CatIcon name="more" size={20} /></button>
      {open && <div id={id} className="cg-menu" role="menu" aria-label={`${name} options`}>{item("edit", "pencil", "Edit")}{item("merge", "merge", "Merge into…")}{item("delete", "trash", "Delete", true)}</div>}
    </span>
  );
}

/* ---------- dialogs ---------- */
type DialogProps = { actions: Actions; categories: Category[]; onClose: () => void };

export function NewCategoryDialog({ actions, categories, onClose, onMade }: DialogProps & { onMade: (c: Category) => void }) {
  return (
    <CgDialog label="New category" onClose={onClose}>
      <p className="cg-muted cg-lead">Pick a name, an icon and a colour.</p>
      <CategoryForm saveLabel="Create category" taken={categories.map((c) => c.name)} onCancel={onClose} onSave={async (draft) => {
        try { const made = await actions.create(draft); onMade(made); onClose(); } catch (err) { return errorText(err); }
      }} />
    </CgDialog>
  );
}

export function EditCategoryDialog({ actions, categories, category, onClose }: DialogProps & { category: Category }) {
  return (
    <CgDialog label="Edit category" onClose={onClose}>
      <CategoryForm
        initial={{ name: category.name, icon: category.icon, color: category.color }}
        saveLabel="Save"
        taken={categories.filter((c) => c.name !== category.name).map((c) => c.name)}
        onCancel={onClose}
        onSave={async (draft) => {
          const patch = Object.fromEntries(Object.entries(draft).filter(([k, v]) => v !== category[k as "name" | "icon" | "color"])) as Partial<typeof draft>;
          if (!Object.keys(patch).length) { onClose(); return; }
          try { await actions.update(category.id as number, patch); actions.notify("Saved."); onClose(); } catch (err) { return errorText(err); }
        }}
      />
    </CgDialog>
  );
}

/** Delete and merge are the same move: everything in the category goes to another one, then it goes away. */
export function MoveDialog({ mode, actions, categories, category, count, budgets, onClose }: DialogProps & { mode: "delete" | "merge"; category: Category; count: number; budgets: Budget[] | undefined }) {
  const merge = mode === "merge";
  const options = useMemo(() => categories.filter((c) => c.name !== category.name && !(merge && c.name === UNCATEGORIZED)), [categories, category.name, merge]);
  const [to, setTo] = useState(merge ? options[0]?.name ?? UNCATEGORIZED : UNCATEGORIZED);
  const [busy, setBusy] = useState(false);
  const uid = useId();
  const plan = planFor(budgets, category.name);
  const note = planNote(plan, to, !!planFor(budgets, to));

  async function go() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await actions.remove(category.id as number, to);
      actions.notify(merge ? `Merged into ${to}.` : `${category.name} deleted${res.moved ? `, ${res.moved} moved to ${to}` : ""}.`);
      onClose();
    } catch (err) { showError(errorText(err)); setBusy(false); }
  }

  return (
    <CgDialog
      label={merge ? `Merge ${category.name} into another` : `Delete ${category.name}?`}
      onClose={onClose}
      foot={<>
        <button type="button" className="cg-btn quiet" onClick={onClose}>{merge ? "Cancel" : "Keep it"}</button>
        <button type="button" className={`cg-btn ${merge ? "primary" : "danger"}`} disabled={busy} onClick={() => void go()}>{merge ? "Merge" : "Delete category"}</button>
      </>}
    >
      <p className="cg-muted cg-lead">
        {merge
          ? `All ${plural(count, "payment", "payments")} and its rules move across. ${category.name} goes away.`
          : count ? `Its ${plural(count, "payment", "payments")} need a new home. Pick one.` : "Nothing is in it, so this is quick."}
      </p>
      <div className="cg-field">
        <label htmlFor={`${uid}-to`}>{merge ? "Merge into" : "Move them to"}</label>
        <select id={`${uid}-to`} className="cg-input" value={to} onChange={(e) => setTo(e.target.value)}>
          {options.map((o) => <option key={o.name} value={o.name}>{o.name}</option>)}
        </select>
      </div>
      <p className="cg-muted cg-small">Rules pointing at {category.name} follow the payments, or go away if they land in Uncategorized. {note}</p>
    </CgDialog>
  );
}

export function EditRuleDialog({ rule, actions, categories, onClose }: DialogProps & { rule: CategoryRule }) {
  const options = categories.filter((c) => c.name !== UNCATEGORIZED);
  const [to, setTo] = useState(rule.category);
  const [move, setMove] = useState(false);
  const [busy, setBusy] = useState(false);
  const uid = useId();
  async function save() {
    if (busy) return;
    if (to === rule.category && !move) { onClose(); return; }
    setBusy(true);
    const ok = await actions.editRule(rule, to, move);
    setBusy(false);
    if (ok) onClose();
  }
  return (
    <CgDialog label="Edit rule" onClose={onClose} foot={<><button type="button" className="cg-btn quiet" onClick={onClose}>Cancel</button><button type="button" className="cg-btn primary" disabled={busy} onClick={() => void save()}>Save</button></>}>
      <p className="cg-muted cg-lead">Payments to {rule.name} go to…</p>
      <div className="cg-field">
        <label htmlFor={`${uid}-c`}>Category</label>
        <select id={`${uid}-c`} className="cg-input" value={to} onChange={(e) => setTo(e.target.value)}>{options.map((o) => <option key={o.name} value={o.name}>{o.name}</option>)}</select>
      </div>
      <label className="cg-check"><input type="checkbox" checked={move} onChange={(e) => setMove(e.target.checked)} /><span>Also move the earlier ones</span></label>
    </CgDialog>
  );
}
