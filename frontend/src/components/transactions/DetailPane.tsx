import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { Art } from "../draft";
import { categoryArt, monthName } from "../dashboard/model";
import type { Budget, Transaction } from "../../types/transaction";
import type { TransactionActions } from "./useTransactionActions";
import {
  catVar, categoryContext, dshort, duplicatePair, flagged, merchantContext, monthOf, monthOverview, monthYear, nameOf, nearestMonth,
  parseProvenance, plural, reviewType, rs, rsWhole, signed, SOURCE_LABEL, weekday, whyText,
} from "./model";

export type BudgetsState = { data: Budget[] | null; loading: boolean; failed: boolean; retry: () => void };

/* ======================================================================== the selected purchase */

type DetailProps = {
  t: Transaction;
  rows: Transaction[];
  categories: string[];
  budgets: BudgetsState;
  actions: TransactionActions;
  animateIn: boolean;
  onJump: (id: number) => void;
  onRescue: () => void; // focus went with the review card: put it somewhere sensible
};

export function PurchaseDetail({ t, rows, categories, budgets, actions, animateIn, onJump, onRescue }: DetailProps) {
  const inn = t.amount > 0, nil = t.amount === 0;
  const prov = parseProvenance(t.provenance);
  const [tick, setTick] = useState(false);
  useEffect(() => {
    if (!actions.saved) return;
    setTick(true);
    const id = window.setTimeout(() => setTick(false), 1600);
    return () => window.clearTimeout(id);
  }, [actions.saved]);

  // The review card folds away once the purchase stops needing a look: keep a copy of it for the fold.
  const [leaving, setLeaving] = useState<Transaction | null>(null);
  const prev = useRef<{ t: Transaction; needs: boolean } | null>(null);
  useLayoutEffect(() => {
    const last = prev.current, needs = flagged(t);
    prev.current = { t, needs };
    if (last && last.t.id === t.id && last.needs && !needs) {
      setLeaving(last.t);
      const id = window.setTimeout(() => { setLeaving(null); window.setTimeout(onRescue, 0); }, 560);
      return () => window.clearTimeout(id);
    }
  }, [t]);

  const source = t.source === "gmail_email"
    ? `From a NayaPay email on ${dshort(t.date)}${prov?.subject ? ` · “${prov.subject}”` : ""}`
    : t.source === "statement_import"
      ? `From your ${monthName(monthOf(t))} statement${typeof prov?.rowIndex === "number" ? ` · row ${prov.rowIndex}` : ""}`
      : "You typed this in";
  const catError = actions.error && actions.error.id === t.id && actions.error.scope === "category" ? actions.error.message : null;

  return (
    <div className={`tx-din${animateIn ? " in" : ""}`}>
      {leaving && <ReviewCard t={leaving} rows={rows} categories={categories} actions={actions} folding />}
      {flagged(t) && <ReviewCard key={`${t.id}:${reviewType(t)}`} t={t} rows={rows} categories={categories} actions={actions} />}

      <div className="tx-dhead">
        <span className="tx-dart"><Art name={categoryArt(t.category)} /></span>
        <div className="tx-dmeta">
          <span className="tx-label">{t.category}</span>
          <h2 className="tx-dm">{nameOf(t)}</h2>
        </div>
      </div>
      <p className={`tx-fig${inn ? " in" : nil ? " nil" : ""}`}>
        {nil ? "No amount yet" : <><small>{inn ? "+Rs." : "Rs."}</small>{rs(t.amount).slice(4)}</>}
      </p>
      <p className="tx-dd">{weekday(t.date)}, {dshort(t.date)} {t.date.slice(0, 4)}</p>
      <p className="tx-src">{t.source === "manual_missed" ? <b>{source}</b> : <><b>{SOURCE_LABEL[t.source]}</b> · {source}</>}</p>

      <section className="tx-sec" aria-label="Category">
        <h3 className="tx-sh">Category<span className={`tx-saved${tick ? " on" : ""}`} role="status">{tick ? "Saved" : ""}</span></h3>
        <div className="tx-chips" role="group" aria-label="Category">
          {categories.map((c) => (
            <button key={c} type="button" className="tx-chip" style={{ "--cc": catVar(c) } as CSSProperties} aria-pressed={t.category === c} onClick={() => void actions.setCategory(t, c)}>
              <i />{c}
            </button>
          ))}
        </div>
        {catError && <p className="tx-err" role="alert">{catError} Your change was undone.</p>}
      </section>

      <div className="tx-ctx">
        <MerchantContext t={t} rows={rows} onJump={onJump} />
        <CategoryContext t={t} rows={rows} budgets={budgets} onJump={onJump} />
      </div>
    </div>
  );
}

/* ---------- review card ---------- */

function parseAmount(v: string): number | null {
  const s = v.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(parseFloat(s) * 100);
  return cents > 0 ? cents : null;
}

function ReviewCard({ t, rows, categories, actions, folding = false }: { t: Transaction; rows: Transaction[]; categories: string[]; actions: TransactionActions; folding?: boolean }) {
  const type = reviewType(t);
  const pair = type === "dup" ? duplicatePair(t, rows) : [t];
  const busy = folding || actions.busy === t.id;
  const error = !folding && actions.error?.id === t.id && actions.error.scope === "review" ? actions.error.message : null;
  const wrap = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState(false);
  useLayoutEffect(() => {
    if (!folding) return;
    void wrap.current?.offsetWidth; // let the open state paint once so the fold can transition
    setGone(true);
  }, [folding]);

  const [val, setVal] = useState("");
  const [dir, setDir] = useState<"out" | "in">(t.suggestion?.direction === "in" ? "in" : "out");
  const cents = parseAmount(val);
  const sugAmount = t.suggestion?.amount && t.suggestion.amount > 0 && t.suggestionStatus === "pending" ? t.suggestion.amount : null;

  const [pop, setPop] = useState(false);
  const [sureReject, setSureReject] = useState(false);
  useEffect(() => setSureReject(false), [t.id]);
  const popRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!pop) return;
    popRef.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => { if (!popRef.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setPop(false); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [pop]);
  function popKeys(e: KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setPop(false); trigger.current?.focus(); }
  }

  const sugCat = t.suggestion?.category;
  const reason = type === "amount" || type === "confirm" ? parseProvenance(t.provenance)?.quarantineReason : undefined;
  const allCats = [...new Set([...categories, t.category])];

  return (
    <div ref={wrap} className={`tx-rvw${gone ? " gone" : ""}`} aria-hidden={folding || undefined}>
      <div className="tx-rvin">
        <article className="tx-rv" aria-label={type === "dup" ? "Possible duplicate" : "Needs a look"}>
          <p className="tx-rvk"><i className={`tx-dot${type === "dup" ? " is-dup" : ""}`} />{type === "dup" ? "Possible duplicate" : "Needs a look"}</p>
          <p className="tx-rvwhy">{whyText(t, type, pair)}{reason ? <span className="tx-rvsub">{reason}</span> : null}</p>

          {type === "dup" && (
            <div className="tx-pair">
              {pair.map((r) => (
                <div key={r.id} className={`tx-pr${r.id === t.id ? " me" : ""}`}>
                  <b>{r.source === "statement_import" ? "From your statement" : r.source === "gmail_email" ? "From a NayaPay email" : "Typed by you"}{r.id === t.id ? " · this one" : ""}</b>
                  <span className="tx-pamt">{rs(r.amount)}</span>
                  <small>{dshort(r.date)} · {SOURCE_LABEL[r.source]}</small>
                </div>
              ))}
            </div>
          )}

          {type === "amount" && sugAmount && (
            <p className="tx-rvsub">
              Suggested: {rs(sugAmount)} · {t.suggestion?.direction === "in" ? "money in" : "money out"}{" "}
              <button type="button" className="tx-lnk" disabled={busy} onClick={() => { setVal(String(sugAmount / 100)); setDir(t.suggestion?.direction === "in" ? "in" : "out"); }}>Use it</button>
            </p>
          )}

          <div className="tx-rvacts">
            {type === "confirm" && (
              <>
                <button type="button" className="tx-btn sm primary" disabled={busy} onClick={() => void actions.confirm(t)}>Confirm</button>
                <button ref={trigger} type="button" className="tx-btn sm" disabled={busy} aria-haspopup="dialog" aria-expanded={pop} onClick={() => setPop((o) => !o)}>Change category</button>
                {pop && (
                  <div ref={popRef} className="tx-pop" role="dialog" aria-label="Choose a category" onKeyDown={popKeys}>
                    <p className="tx-hint">Pick one to confirm it.</p>
                    <div className="tx-pchips">
                      {allCats.map((c) => (
                        <button key={c} type="button" className="tx-chip" style={{ "--cc": catVar(c) } as CSSProperties} aria-pressed={t.category === c} disabled={busy} onClick={() => { setPop(false); void actions.confirmIn(t, c); }}>
                          <i />{c}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
            {type === "suggest" && sugCat && (
              <>
                <button type="button" className="tx-btn sm primary" disabled={busy} onClick={() => void actions.confirmIn(t, sugCat)}>Use {sugCat}</button>
                <button type="button" className="tx-btn sm" disabled={busy} onClick={() => void actions.dismissSuggestion(t)}>Not this time</button>
              </>
            )}
            {type === "amount" && (
              <>
                <label className="tx-amtin">
                  {dir === "in" ? "+Rs." : "Rs."}
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="0"
                    aria-label="Amount in rupees"
                    autoComplete="off"
                    value={val}
                    disabled={busy}
                    onChange={(e) => setVal(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && cents) { e.preventDefault(); void actions.saveAmount(t, dir === "out" ? -cents : cents); } }}
                  />
                </label>
                <button type="button" className="tx-btn sm primary" disabled={busy || !cents} onClick={() => cents && void actions.saveAmount(t, dir === "out" ? -cents : cents)}>Save</button>
              </>
            )}
            {type === "dup" && (
              <>
                <button type="button" className="tx-btn sm primary" disabled={busy} onClick={() => void actions.resolveDuplicate(t, "kept")}>Same purchase</button>
                <button type="button" className="tx-btn sm" disabled={busy} onClick={() => void actions.resolveDuplicate(t, "confirmed_distinct")}>Keep both</button>
              </>
            )}
          </div>
          {t.reviewStatus === "pending_review" && type !== "dup" && (
            <p className="tx-rvsub tx-reject">
              {sureReject ? (
                <>
                  Remove this purchase? It won’t count anywhere.{" "}
                  <button type="button" className="tx-lnk is-warn" disabled={busy} onClick={() => void actions.reject(t)}>Yes, remove it</button>{" "}
                  <button type="button" className="tx-lnk" disabled={busy} onClick={() => setSureReject(false)}>Keep it</button>
                </>
              ) : (
                <button type="button" className="tx-lnk" disabled={busy} onClick={() => setSureReject(true)}>Not my purchase</button>
              )}
            </p>
          )}
          {error && <p className="tx-err" role="alert">{error}</p>}
        </article>
      </div>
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
      <h3 className="tx-sh">At this merchant</h3>
      <div className="tx-kvs">
        <div className="tx-kv"><span>In {mn}</span><b>{c.hasCounted ? rsWhole(c.total) : "—"}</b></div>
        <div className="tx-kv"><span>Visits</span><b>{c.visits}<em>this is #{c.nth}</em></b></div>
        <div className="tx-kv"><span>Average</span><b>{c.hasCounted ? rsWhole(c.average) : "—"}</b></div>
      </div>
      {c.bars.length > 1 ? (
        <>
          <div className="tx-vb" role="img" aria-label={`Amounts of your last ${c.bars.length} visits, this one highlighted`}>
            {c.bars.map((x) => <i key={x.id} className={x.id === t.id ? "cur" : ""} style={{ "--h": `${Math.max(6, Math.round((Math.abs(x.amount) / max) * 100))}%` } as CSSProperties} title={`${dshort(x.date)} · ${x.amount ? rs(x.amount) : "No amount"}`} />)}
          </div>
          <div className="tx-vl"><span>{dshort(c.bars[0].date)}</span><span>{dshort(c.bars[c.bars.length - 1].date)}</span></div>
        </>
      ) : first ? <p className="tx-none" style={{ marginTop: 12 }}>First visit on record.</p> : null}
      <h4 className="tx-sh2">Similar purchases</h4>
      {c.similar.length
        ? c.similar.map((x) => (
          <button key={x.id} type="button" className="tx-sim" onClick={() => onJump(x.id)}>
            <span className="tx-sd">{dshort(x.date)}</span><span className="tx-sc">{x.category}</span><span className="tx-sa">{signed(x.amount)}</span>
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
      <h3 className="tx-sh">{c.inn ? `Money in, ${mn}` : `In ${cat} this month`}</h3>
      {meter}
      <p className="tx-share">{share}</p>
      <h4 className="tx-sh2">{c.best.length > 1 ? `Biggest ${c.best.length}` : "Biggest"} {c.inn ? "payments" : "purchases"}</h4>
      {c.best.length
        ? c.best.map((x) => (
          <button key={x.id} type="button" className="tx-sim top" aria-current={x.id === t.id || undefined} onClick={() => onJump(x.id)}>
            <span className="tx-sd">{dshort(x.date)}</span><span className="tx-sc tx-nm2">{nameOf(x)}</span><span className="tx-sa">{signed(x.amount)}</span>
          </button>
        ))
        : <p className="tx-none">Nothing counted yet.</p>}
      {c.best.length > 0 && others === 0 && <p className="tx-none" style={{ marginTop: 6 }}>No other purchases in {c.inn ? "money in" : cat} this month.</p>}
    </section>
  );
}

/* ======================================================================== nothing selected */

type OverviewProps = {
  month: string;
  rows: Transaction[];
  onCategory: (c: string) => void;
  onReview: () => void;
  onMonth: (ym: string) => void;
};

export function MonthOverview({ month, rows, onCategory, onReview, onMonth }: OverviewProps) {
  const ov = monthOverview(rows, month);
  const mn = monthName(month);

  if (!ov.count) {
    const near = nearestMonth(rows, month);
    const nearOv = near ? monthOverview(rows, near) : null;
    return (
      <div className="tx-din tx-ov">
        <h2 className="tx-dm">{monthYear(month)}</h2>
        <Art name="empty-month" className="tx-eart" />
        <p className="tx-dd">Nothing recorded yet.</p>
        <section className="tx-sec">
          <h3 className="tx-sh">What you can do</h3>
          <Link className="tx-next" to="/log-transaction"><span><b>Add a purchase from {mn}</b><small>Type one in yourself</small></span><span className="tx-go" aria-hidden="true">›</span></Link>
          <Link className="tx-next" to="/statement-upload" style={{ marginTop: 8 }}><span><b>Upload a statement</b><small>Its rows land in the right month</small></span><span className="tx-go" aria-hidden="true">›</span></Link>
          {near && nearOv && (
            <button type="button" className="tx-next" style={{ marginTop: 8 }} onClick={() => onMonth(near)}>
              <span><b>Go to {monthName(near)}</b><small>{plural(nearOv.count, "purchase", "purchases")} · {rsWhole(nearOv.spent)} spent</small></span><span className="tx-go" aria-hidden="true">›</span>
            </button>
          )}
        </section>
      </div>
    );
  }

  const top = ov.top, mx = top.length ? top[0][1] : 1;
  return (
    <div className="tx-din tx-ov">
      <h2 className="tx-dm">{mn} so far</h2>
      <p className="tx-fig"><small>Rs.</small>{rsWhole(ov.spent).slice(4)}</p>
      <p className="tx-dd">spent</p>
      <div className="tx-facts3">
        <div className="tx-stat"><span className="tx-label">Received</span><span className="tx-v">{rsWhole(ov.received)}</span></div>
        <div className="tx-stat"><span className="tx-label">Purchases</span><span className="tx-v">{ov.count}</span></div>
        <div className="tx-stat"><span className="tx-label">Categories</span><span className="tx-v">{ov.categories}</span></div>
      </div>
      <section className="tx-sec">
        <h3 className="tx-sh">Where it went</h3>
        {top.length ? (
          <div className="tx-tcs">
            {top.map(([c, v]) => (
              <button key={c} type="button" className="tx-tc" style={{ "--cc": catVar(c) } as CSSProperties} onClick={() => onCategory(c)}>
                <i className="tx-cd" /><span className="tx-tn">{c}</span><b>{rsWhole(v)}</b>
                <span className="tx-tb"><i style={{ "--p": ((v / mx) * 100).toFixed(1) } as CSSProperties} /></span>
              </button>
            ))}
          </div>
        ) : <p className="tx-none">Nothing counted yet.</p>}
      </section>
      <section className="tx-sec">
        <h3 className="tx-sh">Next</h3>
        {ov.review
          ? <button type="button" className="tx-next" onClick={onReview}><span><b>{plural(ov.review, "purchase", "purchases")} to review</b><small>Held out of your totals until you decide</small></span><span className="tx-go" aria-hidden="true">›</span></button>
          : <div className="tx-next ok"><span><b>All counted ✓</b><small>Everything in {mn} is in your totals.</small></span></div>}
        <p className="tx-hintline">Pick a purchase on the left to see its story.</p>
      </section>
    </div>
  );
}
