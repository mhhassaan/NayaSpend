import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import { apiClient } from "../../api/client";
import { ApiError, errorText } from "../../api/errors";
import { monthName } from "../dashboard/model";
import type { Transaction } from "../../types/transaction";
import { nameOf } from "../transactions/model";
import { Modal } from "./Modal";
import {
  biggest, chartNote, estimate, estimating, excludedIn, excludedNote, historyMonths, leftText, paceSeries, planSay, purchasesOf, rsx, shortDate, statusWord,
  type MonthlyTrends, type Plan, type View,
} from "./model";
import { PaceChart, PaceLegend } from "./PaceChart";
import { BackIcon, CloseIcon, DotsIcon, MailIcon, Say, Tile } from "./parts";

// Level 2: a wide sheet over the shelves that grows out of the tapped card and closes back into it. One animation
// object drives both directions, so it reverses mid-flight. Phone: a full-screen page pushed from the right.

const EASE = "cubic-bezier(.32,.72,0,1)";
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const small = () => typeof matchMedia === "function" && matchMedia("(max-width:699px)").matches;

export type TxState = { rows: Transaction[] | null; failed: boolean; retry: () => void };
type Tab = "pace" | "buys" | "hist";
const TABS: [Tab, string][] = [["pace", "Pace"], ["buys", "Purchases"], ["hist", "History"]];

function frames(el: HTMLElement, planId: number): Keyframe[] {
  if (reduced()) return [{ opacity: 0 }, { opacity: 1 }];
  if (small()) return [{ transform: "translateX(100%)" }, { transform: "none" }];
  const card = document.querySelector(`[data-plan-id="${planId}"]`);
  const sr = el.getBoundingClientRect();
  if (!card || !sr.width) return [{ transform: "scale(.94)", opacity: 0 }, { opacity: 1, offset: 0.4 }, { transform: "none", opacity: 1 }];
  const tr = card.getBoundingClientRect();
  const s = Math.max(0.18, Math.min(0.96, tr.width / sr.width));
  const dx = tr.left + tr.width / 2 - (sr.left + sr.width / 2), dy = tr.top + tr.height / 2 - (sr.top + sr.height / 2);
  return [{ transform: `translate(${dx}px,${dy}px) scale(${s})`, opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: "none", opacity: 1 }];
}

function Bar({ ratio, over }: { ratio: number; over: boolean }) {
  const target = ratio > 0 ? Math.max(0.02, Math.min(1, ratio)) : 0;
  const [p, setP] = useState(reduced() ? target : 0);
  useEffect(() => { const r = requestAnimationFrame(() => setP(target)); return () => cancelAnimationFrame(r); }, [target]);
  return (
    <span className="bd-pb">
      <span className="bd-pbar" data-tone={over ? "bad" : "calm"} style={{ ["--p" as string]: p }}><i /></span>
    </span>
  );
}

export function PlanSheet({ plan, view, open, tx, onClose, onExited, onEdit, onDelete }: {
  plan: Plan;
  view: View;
  open: boolean;
  tx: TxState;
  onClose: () => void;
  onExited: () => void;
  onEdit: (focus: "limit" | "category") => void;
  onDelete: (plan: Plan) => Promise<void>;
}) {
  const ref = useRef<HTMLElement>(null);
  const anim = useRef<Animation | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const exitedRef = useRef(onExited);
  exitedRef.current = onExited;
  const [tab, setTab] = useState<Tab>("pace");
  const [menu, setMenu] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [shown, setShown] = useState(false);
  const menuRef = useRef(menu);
  menuRef.current = menu;

  // Grow out of the tapped card; shrink back into it. No Web Animations (old engines, jsdom): just appear and go.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open) {
      // Re-open while closing: turn the running animation around. If it is already playing forwards (React
      // runs this effect twice on mount in development), leave it alone; reversing it would end invisible.
      if (anim.current) { if (anim.current.playbackRate < 0) anim.current.reverse(); return; }
      if (typeof el.animate !== "function") return;
      const a = el.animate(frames(el, plan.id), { duration: reduced() ? 160 : 360, easing: EASE, fill: "both" });
      a.onfinish = () => { if (!openRef.current) exitedRef.current(); };
      anim.current = a;
    } else if (anim.current) { if (anim.current.playbackRate > 0) anim.current.reverse(); }
    else exitedRef.current();
    // The origin card only matters when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    const r = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(r);
  }, []);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { ref.current?.toggleAttribute("inert", !open); }, [open]);

  // Escape closes the menu first, then the sheet. A dialog on top (edit, delete) handles its own Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("dialog[open]")) return;
      if (menuRef.current) { setMenu(false); return; }
      onClose();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Keep Tab inside the sheet while it is open.
  const trap = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Tab" || document.querySelector("dialog[open]")) return;
    const list = [...(ref.current?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])") ?? [])].filter((n) => n.offsetParent !== null || n === document.activeElement);
    if (!list.length) return;
    const first = list[0], last = list[list.length - 1], at = document.activeElement;
    if (e.shiftKey && (at === first || at === ref.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  };

  const mon = monthName(view.month);
  const over = plan.status === "over";
  const L = leftText(plan);
  const purchases = useMemo(() => (tx.rows ? biggest(purchasesOf(tx.rows, plan.category, view.month)) : []), [tx.rows, plan.category, view.month]);
  const series = useMemo(() => paceSeries(view, purchases), [view, purchases]);
  const held = tx.rows ? excludedNote(excludedIn(tx.rows, view.month)) : "";

  // The last three months before the one on screen, against today's limit (same cached reads as the ruler).
  const months = historyMonths(view.month);
  const hist = useQueries({
    queries: months.map((m) => ({
      queryKey: ["trends", m],
      queryFn: async () => {
        const res = await apiClient.trends.$get({ query: { month: m } });
        if (!res.ok) throw await ApiError.fromResponse(res);
        return (await res.json()) as MonthlyTrends;
      },
    })),
  });
  const histRows = months.map((m, i) => ({ month: m, data: hist[i].data, loading: hist[i].isPending, failed: hist[i].isError }));
  const firstWithData = histRows.findIndex((h) => h.data?.hasData);
  const shownHist = firstWithData < 0 ? [] : histRows.slice(firstWithData);
  const histLoading = histRows.some((h) => h.loading);

  const pickTab = (t: Tab) => setTab(t);
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const k = ({ ArrowRight: 1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    if (!k) return;
    e.preventDefault();
    const i = TABS.findIndex(([t]) => t === tab), n = TABS[(i + k + TABS.length) % TABS.length][0];
    setTab(n);
    requestAnimationFrame(() => document.getElementById(`bd-tb-${n}`)?.focus());
  };

  const confirmDelete = async () => {
    setDeleting(true);
    setDelError(null);
    try {
      await onDelete(plan);
      setConfirming(false);
    } catch (err) {
      setDelError(errorText(err));
    } finally { setDeleting(false); }
  };

  const txMissing = !tx.rows;
  const txNote = tx.failed
    ? <p className="bd-none">We couldn’t load your purchases. <button type="button" className="bd-lnk" onClick={tx.retry}>Try again</button></p>
    : <p className="bd-none">Getting your purchases…</p>;

  return (
    <>
      <div className="bd-scrim" data-show={shown && open} onClick={onClose} aria-hidden="true" />
      <section ref={ref} className="bd-sheet" role="dialog" aria-modal="true" aria-label={`${plan.category} plan`} tabIndex={-1} onKeyDown={trap}>
        <div className="bd-sh-in">
          <header className="bd-sh-h">
            <button type="button" className="bd-back" onClick={onClose}><BackIcon /><span>Your plans</span></button>
            <Tile category={plan.category} className="lg sh-art" />
            <div className="bd-sh-id">
              <h1>{plan.category}</h1>
              <span className="bd-pill" data-tone={over ? "bad" : "muted"}>{statusWord(plan, view)}</span>
            </div>
            <div className="bd-mn">
              <button type="button" className="bd-mn-b" aria-haspopup="menu" aria-expanded={menu} aria-label={`More for ${plan.category}`} onClick={() => setMenu((m) => !m)}>
                <DotsIcon />
              </button>
              {menu && (
                <div className="bd-mn-p" role="menu" onBlur={(e) => { if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node | null)) setMenu(false); }}>
                  <button type="button" role="menuitem" autoFocus onClick={() => { setMenu(false); onEdit("limit"); }}>Change limit</button>
                  <button type="button" role="menuitem" onClick={() => { setMenu(false); onEdit("category"); }}>Change category</button>
                  <button type="button" role="menuitem" className="bad" onClick={() => { setMenu(false); setDelError(null); setConfirming(true); }}>Delete this plan</button>
                </div>
              )}
            </div>
            <button type="button" className="bd-sx" aria-label="Close" onClick={onClose}><CloseIcon /></button>
          </header>

          <div className="bd-sh-sc">
            <div className="bd-sh-g">
              <div className="bd-sh-s">
                <div className="bd-fig" data-tone={over ? "bad" : ""}>{L.n}<small>{L.t}</small></div>
                <p className="bd-psay"><Say s={planSay(plan, view)} /></p>
                <Bar ratio={plan.ratio} over={over} />
                <p className="bd-used"><b>{rsx(plan.spent)}</b> of {rsx(plan.limit)} a month</p>
                {plan.alert && <p className="bd-mailed"><MailIcon />We emailed you at {plan.alert}%.</p>}
                <div className="bd-plan"><p className="bd-lim"><b>{rsx(plan.limit)}</b> <span>a month. It repeats every month until you change it.</span></p></div>
              </div>

              <div className="bd-sh-t">
                <div className="bd-tabs" role="tablist" aria-label={`More about ${plan.category}`}>
                  {TABS.map(([k, t]) => (
                    <button key={k} type="button" className="bd-tab" role="tab" id={`bd-tb-${k}`} aria-controls={`bd-tp-${k}`} aria-selected={tab === k} tabIndex={tab === k ? 0 : -1} onClick={() => pickTab(k)} onKeyDown={onTabKey}>{t}</button>
                  ))}
                </div>

                <div className="bd-tpanel" role="tabpanel" id="bd-tp-pace" aria-labelledby="bd-tb-pace" hidden={tab !== "pace"}>
                  <p className="bd-sh">Pace in {mon}</p>
                  {txMissing ? txNote : (
                    <>
                      <PaceChart plan={plan} view={view} series={series} />
                      <PaceLegend show={estimating(view, plan)} />
                      <p className="bd-sent">{chartNote(view, plan)}</p>
                      <p className="bd-sent est">{estimating(view, plan) && <span className="bd-tag">Estimate</span>} {estimate(view, plan)}</p>
                    </>
                  )}
                </div>

                <div className="bd-tpanel" role="tabpanel" id="bd-tp-buys" aria-labelledby="bd-tb-buys" hidden={tab !== "buys"}>
                  <p className="bd-sh">Biggest purchases in {mon}</p>
                  {txMissing ? txNote : !purchases.length ? <p className="bd-none">No purchases in {mon}.</p> : (
                    <>
                      <ol className="bd-pu">
                        {purchases.slice(0, 6).map((t) => (
                          <li key={t.id}><span className="pd">{shortDate(t.date)}</span><span className="pv">{nameOf(t)}</span><b className="pa">{rsx(-t.amount)}</b></li>
                        ))}
                      </ol>
                      <p className="bd-pf">
                        <Link to={`/transactions?month=${view.month}`}>{purchases.length > 6 ? `See all ${purchases.length} in Transactions` : "Open in Transactions"}</Link>
                        {held && <span>{held}</span>}
                      </p>
                    </>
                  )}
                </div>

                <div className="bd-tpanel" role="tabpanel" id="bd-tp-hist" aria-labelledby="bd-tb-hist" hidden={tab !== "hist"}>
                  <p className="bd-sh">The last 3 months</p>
                  {histLoading ? <p className="bd-none">Getting earlier months…</p> : !shownHist.length ? <p className="bd-none">No earlier months yet.</p> : (
                    <>
                      <ul className="bd-hq">
                        {shownHist.map((h) => {
                          const spent = h.data ? (h.data.byCategory.find((c) => c.category === plan.category)?.totalCents ?? 0) : null;
                          const d = spent == null ? 0 : spent - plan.limit;
                          return (
                            <li key={h.month}>
                              <span className="hm">{monthName(h.month)}</span>
                              <b>{spent == null ? "Not available" : rsx(spent)}</b>
                              <small className={d > 0 ? "bad" : ""}>{spent == null ? "We couldn’t load this month" : spent === 0 ? "Nothing spent" : d > 0 ? `${rsx(d)} over` : `${rsx(-d)} under`}</small>
                            </li>
                          );
                        })}
                      </ul>
                      <p className="bd-hn">Compared with today’s limit of {rsx(plan.limit)}.</p>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {confirming && (
        <Modal
          label="Delete this plan?"
          onClose={() => { if (!deleting) setConfirming(false); }}
          foot={
            <>
              <button type="button" className="bd-btn" disabled={deleting} onClick={() => setConfirming(false)}>Keep it</button>
              <button type="button" className="bd-btn danger" disabled={deleting} onClick={confirmDelete}>Delete plan</button>
            </>
          }
        >
          <p className="bd-rbp">Your purchases stay where they are. We just stop tracking {plan.category}.</p>
          <p className="bd-err" role="alert">{delError}</p>
        </Modal>
      )}
    </>
  );
}
