import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ApiError, errorText } from "../api/errors";
import { apiClient } from "../api/client";
import { Greeting } from "../components/dashboard/Greeting";
import type { Greeting as GreetingText } from "../components/dashboard/greetingText";
import { MonthRuler } from "../components/dashboard/MonthRuler";
import { currentMonth, monthName } from "../components/dashboard/model";
import { useSessionUser } from "../lib/session";
import { fetchTransactions } from "../components/nav/queries";
import { DetailSheet } from "../components/transactions/DetailSheet";
import { FirstRun } from "../components/transactions/FirstRun";
import { HeaderMenu } from "../components/transactions/HeaderMenu";
import { ListPane } from "../components/transactions/ListPane";
import { PurchaseDetail, type BudgetsState } from "../components/transactions/PurchaseDetail";
import { ReviewMode } from "../components/transactions/ReviewMode";
import { TransactionsSkeleton } from "../components/transactions/Skeleton";
import { useTransactionActions } from "../components/transactions/useTransactionActions";
import {
  byNewest, categoryList, live, matchRow, monthOf, nameOf, plural, reviewItems, reviewKeyOf, sentence, spendByMonth, validMonth, type Token,
} from "../components/transactions/model";
import type { Budget, Transaction } from "../types/transaction";
import "../components/dashboard/month-dashboard.css";
import "../components/transactions/transactions.css";
import { PageHint } from "../components/onboarding/PageHint";

// The Transactions page. First screen (draft E1): a greeting, the month ruler, a slim "N need you" strip, search and
// a plain ledger grouped by day, with nothing open. Review (F1) takes over the whole screen, one card at a time.
// A purchase opens in a docked panel beside the ledger (F3, desktop and tablet) or a bottom sheet (F4, phone).

const PHONE = "(max-width:767px)";
function usePhone() {
  const [phone, setPhone] = useState(() => typeof matchMedia === "function" && matchMedia(PHONE).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(PHONE);
    const on = () => setPhone(m.matches);
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return phone;
}

function Header({ greeting, gkey }: { greeting: GreetingText; gkey: string }) {
  return (
    <header className="nd-head">
      <div className="nd-head-l"><Greeting key={gkey} g={greeting} /></div>
      <div className="nd-acts">
        <Link className="nd-btn is-primary" to="/log-transaction">+ Add transaction</Link>
        <HeaderMenu />
      </div>
    </header>
  );
}

export function Transactions() {
  const user = useSessionUser();
  const hour = new Date().getHours();
  const query = useQuery({
    queryKey: ["transactions"],
    queryFn: fetchTransactions,
  });
  const budgetsQuery = useQuery({
    queryKey: ["budgets"],
    queryFn: async () => {
      const res = await apiClient.budgets.$get();
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as Budget[];
    },
  });

  const all = query.data;
  const rows = useMemo(() => (all ?? []).filter(live), [all]);

  if (!all) {
    const failed = query.isError;
    const say = failed
      ? { pre: "", fx: "We couldn’t reach", post: " your purchases right now.", emoji: "🌧️" }
      : { pre: "Getting ", fx: "your purchases", post: " ready.", emoji: "⏳" };
    return (
      <div className="nd tx">
        <Header greeting={sentence(hour, user?.displayName, say)} gkey={failed ? "err" : "load"} />
        {failed ? (
          <section className="tx-card tx-fail" role="alert">
            <h2>We couldn’t load your purchases.</h2>
            <p>{errorText(query.error)}</p>
            <button type="button" className="tx-btn primary" onClick={() => void query.refetch()}>Try again</button>
          </section>
        ) : <TransactionsSkeleton />}
      </div>
    );
  }

  if (!rows.length) {
    return (
      <div className="nd tx">
        <Header greeting={sentence(hour, user?.displayName, { pre: "", fx: "No purchases", post: " are recorded yet.", emoji: "🌱" })} gkey="first" />
        <FirstRun />
      </div>
    );
  }

  const budgets: BudgetsState = { data: budgetsQuery.data ?? null, loading: budgetsQuery.isPending, failed: budgetsQuery.isError, retry: () => void budgetsQuery.refetch() };
  return <Workspace all={all} rows={rows} budgets={budgets} hour={hour} displayName={user?.displayName} />;
}

type ReviewState = { open: boolean; startKey?: string; origin: DOMRect | null };

function Workspace({ all, rows, budgets, hour, displayName }: { all: Transaction[]; rows: Transaction[]; budgets: BudgetsState; hour: number; displayName?: string }) {
  const now = currentMonth();
  const phone = usePhone();
  const actions = useTransactionActions();
  const [params, setParams] = useSearchParams();
  const [tokens, setTokens] = useState<Token[]>([]);
  const [q, setQ] = useState("");
  const [review, setReview] = useState<ReviewState | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const bgRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const reviewOpener = useRef<HTMLElement | null>(null);

  /* ---------- where we are: ?month and ?id ---------- */
  const first = useMemo(() => {
    const months = rows.map(monthOf).filter((m) => m <= now).sort();
    return months[0] ?? now;
  }, [rows, now]);
  const rawId = params.get("id");
  const idNum = rawId && /^\d+$/.test(rawId) ? Number(rawId) : null;
  const idRow = idNum != null ? rows.find((t) => t.id === idNum) ?? null : null;
  const rawMonth = params.get("month");
  const wanted = validMonth(rawMonth) ? rawMonth : idRow ? monthOf(idRow) : now;
  const month = wanted > now ? now : wanted < first ? first : wanted;
  const selected = idRow && monthOf(idRow) === month ? idRow : null;

  const update = useCallback((patch: { month?: string | null; id?: number | null }) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) { if (v == null) next.delete(k); else next.set(k, String(v)); }
      return next;
    }, { replace: true });
  }, [setParams]);

  /* ---------- the month's rows, and what the search leaves ---------- */
  const monthRows = useMemo(() => rows.filter((t) => monthOf(t) === month).sort(byNewest), [rows, month]);
  const filtered = useMemo(() => monthRows.filter((t) => matchRow(t, tokens, q)), [monthRows, tokens, q]);
  const items = useMemo(() => reviewItems(monthRows, rows), [monthRows, rows]);
  const categories = useMemo(() => categoryList(all), [all]);
  const spend = useMemo(() => spendByMonth(rows), [rows]);

  /* ---------- the open purchase ---------- */
  // The shell keeps showing the last purchase while it slides away.
  const kept = useRef<Transaction | null>(null);
  if (selected) kept.current = selected;
  const shown = selected ?? kept.current;
  const detailOpen = !!selected;
  const sheetOpen = phone && detailOpen;
  const panelOpen = !phone && detailOpen;

  // A stale or foreign id goes away.
  useEffect(() => {
    if (idNum != null && !selected) update({ id: null });
  }, [idNum, selected, update]);

  // A link with ?id lands on that purchase.
  const landed = useRef(false);
  useEffect(() => {
    if (landed.current || !selected) return;
    landed.current = true;
    document.getElementById(`tx-r${selected.id}`)?.scrollIntoView?.({ block: "center" });
    // Only on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openDetail = useCallback((id: number) => update({ id, month }), [month, update]);
  const closeDetail = useCallback(() => {
    if (!selected) return;
    const back = document.getElementById(`tx-r${selected.id}`);
    update({ id: null });
    window.setTimeout(() => { (back && document.contains(back) ? back : searchRef.current)?.focus({ preventScroll: true }); }, 0);
  }, [selected, update]);

  /* ---------- review ---------- */
  const openReview = useCallback((from: HTMLElement | null, startKey?: string) => {
    if (!items.length) return;
    reviewOpener.current = from;
    setReview({ open: true, startKey, origin: from?.getBoundingClientRect() ?? null });
  }, [items.length]);
  const closeReview = useCallback(() => setReview((r) => (r ? { ...r, open: false } : r)), []);
  const reviewGone = useCallback(() => {
    setReview(null);
    const o = reviewOpener.current;
    window.setTimeout(() => { (o && document.contains(o) ? o : searchRef.current)?.focus({ preventScroll: true }); }, 0);
  }, []);

  // The page behind a full-screen mode or a sheet cannot be reached.
  const modal = !!review?.open || sheetOpen;
  useEffect(() => { bgRef.current?.toggleAttribute("inert", modal); }, [modal]);
  useEffect(() => { panelRef.current?.toggleAttribute("inert", !panelOpen); }, [panelOpen, phone]);

  /* ---------- search ---------- */
  const addToken = useCallback((t: Token) => setTokens((cur) => (cur.some((k) => k.id === t.id) ? cur : [...cur, t])), []);
  const removeToken = useCallback((id: string) => setTokens((cur) => cur.filter((k) => k.id !== id)), []);
  const clearAll = useCallback(() => { setTokens([]); setQ(""); }, []);

  function goMonth(ym: string) {
    if (ym === month) return;
    update({ month: ym, id: null });
  }

  function jump(id: number) {
    const o = rows.find((t) => t.id === id);
    if (!o) return;
    if (monthOf(o) !== month || !matchRow(o, tokens, q)) clearAll();
    update({ month: monthOf(o), id: o.id });
  }

  /* ---------- keyboard: "/" searches, Esc closes the open purchase, then clears the search ---------- */
  const keys = useRef<(e: KeyboardEvent) => void>();
  keys.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || review) return;
    const tg = e.target as HTMLElement;
    const typing = !!tg.matches?.("input,textarea,select,[contenteditable]");
    if (e.key === "/" && !typing) { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); return; }
    if (e.key !== "Escape" || tg.closest?.(".nd-menu")) return;
    if (selected) { e.preventDefault(); closeDetail(); }
    else if (!typing && (tokens.length || q)) clearAll();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current?.(e);
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);

  // Day headings sit just under the search box.
  useEffect(() => {
    const head = document.getElementById("tx-lhead");
    if (!head) return;
    const measure = () => rootRef.current?.style.setProperty("--tx-sh", `${head.offsetHeight}px`);
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(head);
    return () => ro?.disconnect();
  }, []);

  /* ---------- the sentence ---------- */
  const mn = monthName(month);
  const n = monthRows.length;
  const greeting = sentence(hour, displayName, {
    pre: n ? "You made " : "",
    fx: n ? plural(n, "purchase", "purchases") : "No purchases",
    post: n ? ` in ${mn}.` : ` are recorded for ${mn}.`,
    emoji: items.length ? "🧾" : "🌿",
  });

  const label = shown ? `Purchase details: ${nameOf(shown)}` : "Purchase details";
  const detail = shown && (
    <PurchaseDetail
      key={shown.id}
      t={shown}
      rows={rows}
      categories={categories}
      budgets={budgets}
      actions={actions}
      onJump={jump}
      onReview={(t) => openReview(document.getElementById(`tx-r${t.id}`), reviewKeyOf(t))}
    />
  );

  return (
    <div className="nd tx" ref={rootRef}>
      <div className="tx-bg" ref={bgRef}>
        <Header greeting={greeting} gkey={month} />
        <PageHint page="transactions" />

        <div className="tx-band">
          <MonthRuler month={month} first={first} now={now} spend={spend} onChange={goMonth} />
        </div>

        <div className="tx-dock" data-panel={panelOpen}>
          <div className="tx-main">
            {items.length ? (
              <button
                type="button"
                className="tx-inbox"
                aria-label={`${items.length} ${items.length === 1 ? "needs" : "need"} you. Review ${items.length === 1 ? "it" : "them one at a time"}.`}
                onClick={(e) => openReview(e.currentTarget)}
              >
                <i className="tx-dot" aria-hidden="true" />
                <span className="tx-itx">
                  <b>{items.length} {items.length === 1 ? "needs" : "need"} you</b>
                  <small>{needList(items.map((i) => nameOf(i.t)))}</small>
                </span>
                <span className="tx-go">Review <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg></span>
              </button>
            ) : <p className="tx-allok"><span aria-hidden="true">✓</span> Everything in {mn} is counted.</p>}

            <section className="tx-card tx-ledger">
              <ListPane
                month={month}
                first={first}
                rows={rows}
                monthRows={monthRows}
                filtered={filtered}
                tokens={tokens}
                q={q}
                openId={selected?.id ?? null}
                searchRef={searchRef}
                listRef={listRef}
                onQuery={setQ}
                onAddToken={(t) => { setQ(""); addToken(t); }}
                onRemoveToken={removeToken}
                onPopToken={() => setTokens((cur) => cur.slice(0, -1))}
                onClear={clearAll}
                onSelect={openDetail}
                onMonth={goMonth}
              />
            </section>
          </div>

          {!phone && (
            <aside ref={panelRef} className="tx-panel" role="region" aria-label={label} aria-hidden={!panelOpen || undefined}>
              <div className="tx-panel-in">
                <div className="tx-ptop">
                  <span className="tx-label">Purchase</span>
                  <button type="button" className="tx-x" aria-label="Close details" onClick={closeDetail}>
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                  </button>
                </div>
                <div className="tx-pbody">{detail}</div>
              </div>
            </aside>
          )}
        </div>
      </div>

      {phone && <DetailSheet open={sheetOpen} label={label} swapKey={shown?.id ?? 0} onClose={closeDetail}>{detail}</DetailSheet>}

      {review && (
        <ReviewMode
          open={review.open}
          items={items}
          rows={rows}
          categories={categories}
          actions={actions}
          startKey={review.startKey}
          origin={review.origin}
          onClose={closeReview}
          onExited={reviewGone}
        />
      )}
    </div>
  );
}

const short = (s: string) => (s.length > 26 ? `${s.slice(0, 24)}…` : s);
function needList(names: string[]) {
  const u = [...new Set(names)].map(short);
  return u.length > 2 ? `${u[0]}, ${u[1]} and ${u.length - 2} more` : u.join(" and ");
}
