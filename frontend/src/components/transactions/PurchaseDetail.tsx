import { useEffect, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Art } from "../draft";
import { MerchantLogo } from "../MerchantLogo";
import { categoryArt, monthName } from "../dashboard/model";
import { maskAccountNumbers } from "../../utils/mask";
import type { Budget, Transaction } from "../../types/transaction";
import type { TransactionActions } from "./useTransactionActions";
import { CategoryChooser } from "../categories/CategoryChooser";
import { CatIcon } from "../categories/icons";
import { lookOf, useCategoryLooks } from "../categories/registry";
import { useSessionUser } from "../../lib/session";
import {
  catVar, categoryContext, dirOf, dshort, flagged, gmailLink, mailboxOf, MINUS, merchantContext, monthOf, nameOf, parseProvenance, plural, rs, rsWhole, signed, SOURCE_LABEL, weekday,
} from "./model";

export type BudgetsState = { data: Budget[] | null; loading: boolean; failed: boolean; retry: () => void };

// One purchase: amount, merchant, date and source, category, the email it came from, merchant history, Not my purchase.
// The same content sits in the docked panel (desktop, tablet) and the bottom sheet (phone); only the shell differs.

type Props = {
  t: Transaction;
  rows: Transaction[];
  categories: string[];
  budgets: BudgetsState;
  actions: TransactionActions;
  onJump: (id: number) => void;
  onReview: (t: Transaction) => void;
};

export function PurchaseDetail({ t, rows, categories, budgets, actions, onJump, onReview }: Props) {
  useCategoryLooks();
  const dir = dirOf(t.amount);
  const prov = parseProvenance(t.provenance);
  const [tick, setTick] = useState(false);
  useEffect(() => {
    if (!actions.saved) return;
    setTick(true);
    const id = window.setTimeout(() => setTick(false), 1600);
    return () => window.clearTimeout(id);
  }, [actions.saved]);

  const [picking, setPicking] = useState(false);
  const [sureReject, setSureReject] = useState(false);
  const [history, setHistory] = useState(false);
  const [fit, setFit] = useState(false);
  const busy = actions.busy === t.id;

  const source = t.source === "gmail_email"
    ? "From a NayaPay email"
    : t.source === "statement_import"
      ? `From your ${monthName(monthOf(t))} statement${typeof prov?.rowIndex === "number" ? ` · row ${prov.rowIndex}` : ""}`
      : "You typed this in";
  const catError = actions.error && actions.error.id === t.id && actions.error.scope === "category" ? actions.error.message : null;
  const reviewError = actions.error && actions.error.id === t.id && actions.error.scope === "review" ? actions.error.message : null;
  const excerpt = prov?.bodyExcerpt ? maskAccountNumbers(prov.bodyExcerpt) : null;
  const subject = prov?.subject ? maskAccountNumbers(prov.subject) : null;
  const user = useSessionUser();
  const mail = t.source === "gmail_email" && t.gmailMessageId ? gmailLink(t.gmailMessageId, mailboxOf(user)) : null;
  const evidence = t.source === "gmail_email" && (subject || excerpt || mail);

  function pickKeys(e: KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setPicking(false); }
  }

  return (
    <div className="tx-din">
      {flagged(t) && (
        <div className="tx-need">
          <i className="tx-dot" aria-hidden="true" />
          <span>{t.dedupResolution === "pending" ? "This might be a duplicate." : t.amount === 0 ? "This one needs an amount." : "This one needs you."}</span>
          <button type="button" className="tx-lnk" onClick={() => onReview(t)}>Review it</button>
        </div>
      )}

      <div className="tx-dhead">
        <span className="tx-dart"><MerchantLogo fileId={t.logoFileId}><Art name={categoryArt(t.category)} /></MerchantLogo></span>
        <div className="tx-dmeta">
          <span className="tx-label">{t.category}</span>
          <h2 className="tx-dm">{nameOf(t)}</h2>
        </div>
      </div>
      <p className={`tx-fig ${dir}`}>
        {dir === "nil" ? "No amount yet" : <><small>{dir === "in" ? "+" : MINUS}Rs.</small>{rs(t.amount).slice(4)}</>}
      </p>
      <p className="tx-dd">{weekday(t.date)}, {dshort(t.date)} {t.date.slice(0, 4)}</p>
      <p className="tx-src"><b>{source}</b>{t.source === "manual_missed" ? "" : ` · ${SOURCE_LABEL[t.source]}`}</p>

      <section className="tx-sec" aria-label="Category">
        <h3 className="tx-sh">Category<span className={`tx-saved${tick ? " on" : ""}`} role="status">{tick ? "Saved" : ""}</span></h3>
        <button
          type="button"
          className="tx-catbtn"
          style={{ "--cc": catVar(t.category) } as CSSProperties}
          aria-expanded={picking}
          aria-controls={`tx-pick-${t.id}`}
          aria-label={`Category: ${t.category}. Change`}
          onClick={() => setPicking((o) => !o)}
        >
          <i aria-hidden="true"><CatIcon name={lookOf(t.category).icon} size={13} /></i><span>{t.category}</span>
          <svg className="tx-chev" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
        </button>
        {picking && (
          <div id={`tx-pick-${t.id}`} className="tx-pick" onKeyDown={pickKeys}>
            <CategoryChooser t={t} rows={rows} categories={categories} onClose={() => setPicking(false)} />
          </div>
        )}
        {catError && <p className="tx-err" role="alert">{catError} Your change was undone.</p>}
      </section>

      {evidence && (
        <section className="tx-ev" aria-label="From your NayaPay email">
          <h3 className="tx-sh">From your NayaPay email</h3>
          {subject && <p className="tx-ev-s">{subject}</p>}
          {excerpt && <p className="tx-ev-q">{excerpt}</p>}
          {mail && (
            <a className="tx-ev-a" href={mail} target="_blank" rel="noopener noreferrer" aria-label="Open this email in Gmail (opens in a new tab)">
              Open in Gmail
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>
            </a>
          )}
        </section>
      )}

      <section className="tx-more" aria-label="More about this purchase">
        <Disclosure label="More from this merchant" hint={merchantHint(t, rows)} open={history} onToggle={() => setHistory((o) => !o)}>
          <MerchantContext t={t} rows={rows} onJump={onJump} />
        </Disclosure>
        <Disclosure label={`How it fits in ${t.amount > 0 ? "this month" : t.category}`} open={fit} onToggle={() => setFit((o) => !o)}>
          <CategoryContext t={t} rows={rows} budgets={budgets} onJump={onJump} />
        </Disclosure>
      </section>

      {t.reviewStatus === "pending_review" && (
        <div className="tx-nmp">
          {sureReject ? (
            <>
              <p>Remove this purchase? It won’t count anywhere, and it can’t be brought back from here.</p>
              <div className="tx-nmp-b">
                <button type="button" className="tx-btn sm primary" disabled={busy} onClick={() => void actions.reject(t)}>Yes, remove it</button>
                <button type="button" className="tx-btn sm" disabled={busy} onClick={() => setSureReject(false)}>Keep it</button>
              </div>
            </>
          ) : <button type="button" className="tx-quiet is-warn" disabled={busy} onClick={() => setSureReject(true)}>Not my purchase</button>}
          {reviewError && <p className="tx-err" role="alert">{reviewError}</p>}
        </div>
      )}
    </div>
  );
}

function merchantHint(t: Transaction, rows: Transaction[]) {
  const c = merchantContext(t, rows);
  const visits = rows.filter((x) => x.vendorNormalized === t.vendorNormalized).length;
  return visits > 1 ? plural(visits, "visit", "visits") : c.bars.length <= 1 ? "first visit" : "";
}

function Disclosure({ label, hint, open, onToggle, children }: { label: string; hint?: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className="tx-dis" data-open={open}>
      <button type="button" className="tx-dis-b" aria-expanded={open} onClick={onToggle}>
        <span>{label}</span>{hint ? <small>{hint}</small> : null}
        <svg className="tx-chev" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && <div className="tx-dis-c">{children}</div>}
    </div>
  );
}

/* ---------- context: this merchant ---------- */

function MerchantContext({ t, rows, onJump }: { t: Transaction; rows: Transaction[]; onJump: (id: number) => void }) {
  const c = merchantContext(t, rows);
  const mn = monthName(c.month);
  const max = Math.max(...c.bars.map((x) => Math.abs(x.amount)), 1);
  const first = c.bars.length <= 1 && !c.similar.length;
  return (
    <section className="tx-cx" aria-label="At this merchant">
      <div className="tx-kvs">
        <div className="tx-kv"><span>In {mn}</span><b>{c.hasCounted ? rsWhole(c.total) : "—"}</b></div>
        <div className="tx-kv"><span>Visits</span><b>{c.visits}<em>this is #{c.nth}</em></b></div>
        <div className="tx-kv"><span>Average</span><b>{c.hasCounted ? rsWhole(c.average) : "—"}</b></div>
      </div>
      {c.bars.length > 1 ? (
        <>
          <div className="tx-vb" role="img" aria-label={`Amounts of your last ${c.bars.length} visits, this one highlighted`}>
            {c.bars.map((x) => <i key={x.id} className={x.id === t.id ? "cur" : ""} style={{ "--h": `${Math.max(6, Math.round((Math.abs(x.amount) / max) * 100))}%` } as CSSProperties} title={`${dshort(x.date)} · ${x.amount ? signed(x.amount) : "No amount"}`} />)}
          </div>
          <div className="tx-vl"><span>{dshort(c.bars[0].date)}</span><span>{dshort(c.bars[c.bars.length - 1].date)}</span></div>
        </>
      ) : first ? <p className="tx-none" style={{ marginTop: 12 }}>First visit on record.</p> : null}
      <h4 className="tx-sh2">Similar purchases</h4>
      {c.similar.length
        ? c.similar.map((x) => (
          <button key={x.id} type="button" className="tx-sim" onClick={() => onJump(x.id)}>
            <span className="tx-sd">{dshort(x.date)}</span><span className="tx-sc">{x.category}</span><span className={`tx-sa ${dirOf(x.amount)}`}>{signed(x.amount)}</span>
          </button>
        ))
        : <p className="tx-none">No other purchases here yet.</p>}
    </section>
  );
}

/* ---------- context: this category ---------- */

function CategoryContext({ t, rows, budgets, onJump }: { t: Transaction; rows: Transaction[]; budgets: BudgetsState; onJump: (id: number) => void }) {
  const c = categoryContext(t, rows, budgets.data);
  const mn = monthName(c.month);
  const cat = t.category;
  const others = c.best.filter((x) => x.id !== t.id).length;
  const pctText = c.pct === null ? null : c.pct < 1 ? "under 1" : String(Math.round(c.pct));
  const what = c.inn ? "money that came in" : `your ${cat}`;
  const share = pctText === null
    ? `Add the amount to see how it fits into ${c.inn ? "this month" : cat}.`
    : c.isCounted ? <>This is <b>{pctText}%</b> of {what} in {mn}.</> : <>Once confirmed, this will be <b>{pctText}%</b> of {what} in {mn}.</>;

  let meter: JSX.Element;
  if (c.inn) meter = <p className="tx-figs"><b>{rsWhole(c.sum)}</b> received in {mn} · {plural(c.count, "payment", "payments")}</p>;
  else if (budgets.loading) meter = <><p className="tx-figs"><b>{rsWhole(c.sum)}</b> spent in {mn}</p><span className="tx-sk tx-sk-line" style={{ width: "60%", marginTop: 8 }} aria-label="Checking your plan" role="status" /></>;
  else if (budgets.failed) meter = <><p className="tx-figs"><b>{rsWhole(c.sum)}</b> spent in {mn}</p><p className="tx-noplan">Plans unavailable · <button type="button" className="tx-lnk" onClick={budgets.retry}>Retry</button></p></>;
  else if (c.plan) {
    const over = c.sum > c.plan;
    meter = (
      <>
        <div className="tx-meter" role="img" aria-label={`${rsWhole(c.sum)} of ${rsWhole(c.plan)} planned for ${cat}`}><i className={over ? "over" : ""} style={{ "--p": Math.min(100, (c.sum / c.plan) * 100).toFixed(1) } as CSSProperties} /></div>
        <div className="tx-meter-row"><span><b>{rsWhole(c.sum)}</b> of {rsWhole(c.plan)}</span><span className={over ? "ov" : undefined}>{over ? `${rsWhole(c.sum - c.plan)} over` : <><b>{rsWhole(c.plan - c.sum)}</b> left</>}</span></div>
      </>
    );
  } else meter = <><p className="tx-figs"><b>{rsWhole(c.sum)}</b> spent in {mn}</p><p className="tx-noplan">No plan for {cat} · <Link className="tx-lnk" to="/budgets">Set one in Budgets <span aria-hidden="true">›</span></Link></p></>;

  return (
    <section className="tx-cx" aria-label={c.inn ? "Money in this month" : `In ${cat} this month`}>
      {meter}
      <p className="tx-share">{share}</p>
      <h4 className="tx-sh2">{c.best.length > 1 ? `Biggest ${c.best.length}` : "Biggest"} {c.inn ? "payments" : "purchases"}</h4>
      {c.best.length
        ? c.best.map((x) => (
          <button key={x.id} type="button" className="tx-sim top" aria-current={x.id === t.id || undefined} onClick={() => onJump(x.id)}>
            <span className="tx-sd">{dshort(x.date)}</span><span className="tx-sc tx-nm2">{nameOf(x)}</span><span className={`tx-sa ${dirOf(x.amount)}`}>{signed(x.amount)}</span>
          </button>
        ))
        : <p className="tx-none">Nothing counted yet.</p>}
      {c.best.length > 0 && others === 0 && <p className="tx-none" style={{ marginTop: 6 }}>No other purchases in {c.inn ? "money in" : cat} this month.</p>}
    </section>
  );
}
