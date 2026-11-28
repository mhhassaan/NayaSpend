import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ApiError, errorText } from "../api/errors";
import { apiClient } from "../api/client";
import { Greeting } from "../components/dashboard/Greeting";
import type { Greeting as GreetingText } from "../components/dashboard/greetingText";
import { MonthRuler } from "../components/dashboard/MonthRuler";
import { currentMonth, monthName } from "../components/dashboard/model";
import { useSessionUser } from "../lib/session";
import { FirstRun } from "../components/transactions/FirstRun";
import { HeaderMenu } from "../components/transactions/HeaderMenu";
import { ListPane } from "../components/transactions/ListPane";
import { MonthOverview, PurchaseDetail, type BudgetsState } from "../components/transactions/DetailPane";
import { TransactionsSkeleton } from "../components/transactions/Skeleton";
import { useTransactionActions } from "../components/transactions/useTransactionActions";
import {
  byNewest, categoryList, categoryToken, flagged, live, matchRow, monthOf, nameOf, plural, REVIEW_TOKEN, sentence, spendByMonth, validMonth, type Token,
} from "../components/transactions/model";
import type { Budget, Transaction } from "../types/transaction";
import "../components/dashboard/month-dashboard.css";
import "../components/transactions/transactions.css";

// The Transactions page, built from draft T5 "Split + context" (decided 2026-11-28):
// a month ruler over one card, the list on the left, the selected purchase (or the month) on the right.

const WIDE = "(min-width:1000px)";
function useWide() {
  const [wide, setWide] = useState(() => typeof matchMedia !== "function" || matchMedia(WIDE).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(WIDE);
    const on = () => setWide(m.matches);
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return wide;
}

function Header({ greeting, gkey, review }: { greeting: GreetingText; gkey: string; review?: { count: number; on: boolean; toggle: () => void } }) {
  return (
    <header className="nd-head">
      <div className="nd-head-l"><Greeting key={gkey} g={greeting} /></div>
      <div className="nd-acts">
        {review && (review.count > 0
          ? (
            <button
              type="button"
              className="tx-pill"
              aria-pressed={review.on}
              aria-label={review.on ? `${review.count} to review, showing only these. Press to show everything.` : `${review.count} to review. Press to show only these.`}
              onClick={review.toggle}
            >
              <i className="tx-dot" aria-hidden="true" />
              <span>{review.count} to review</span>
            </button>
          )
          : <span className="tx-allok">All counted <span aria-hidden="true">✓</span></span>)}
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
    queryFn: async () => {
      const res = await apiClient.transactions.$get({ query: {} });
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as Transaction[];
    },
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

function Workspace({ all, rows, budgets, hour, displayName }: { all: Transaction[]; rows: Transaction[]; budgets: BudgetsState; hour: number; displayName?: string }) {
  const now = currentMonth();
  const wide = useWide();
  const actions = useTransactionActions();
  const [params, setParams] = useSearchParams();
  const [tokens, setTokens] = useState<Token[]>([]);
  const [q, setQ] = useState("");
  const [sheet, setSheet] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const splitRef = useRef<HTMLElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const how = useRef<"ptr" | "key">("key");
  const centre = useRef(false);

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
  const reviewN = useMemo(() => monthRows.filter(flagged).length, [monthRows]);
  const categories = useMemo(() => categoryList(all), [all]);
  const spend = useMemo(() => spendByMonth(rows), [rows]);
  const reviewOn = tokens.some((k) => k.id === REVIEW_TOKEN.id);

  /* ---------- selection ---------- */
  const rescue = useCallback(() => {
    const a = document.activeElement;
    if (a && a !== document.body && document.contains(a)) return;
    (wide ? listRef.current : closeRef.current)?.focus({ preventScroll: true });
  }, [wide]);

  const select = useCallback((id: number | null, via: "ptr" | "key" = "key") => {
    how.current = via;
    update({ id, month: id == null ? undefined : month });
  }, [month, update]);

  // On load: the first purchase that needs a look in this month, otherwise the month overview.
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    if (idNum != null) return;
    const pick = monthRows.find(flagged);
    if (pick) { centre.current = true; update({ id: pick.id, month }); }
    // Runs once, with the first data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the place: a stale id goes away, and a purchase the search no longer shows hands over to its neighbour.
  const lastIdx = useRef(0);
  useEffect(() => {
    if (idNum == null) return;
    if (!selected) { update({ id: null }); return; }
    const i = filtered.findIndex((t) => t.id === selected.id);
    if (i >= 0) { lastIdx.current = i; return; }
    const next = filtered[Math.min(lastIdx.current, filtered.length - 1)];
    update({ id: next?.id ?? null });
    setTimeout(rescue, 60);
  }, [idNum, selected, filtered, update, rescue]);

  useEffect(() => {
    if (!selected) return;
    const row = document.getElementById(`tx-r${selected.id}`);
    row?.scrollIntoView?.({ block: centre.current ? "center" : "nearest" });
    centre.current = false;
    if (detailRef.current) detailRef.current.scrollTop = 0;
  }, [selected?.id]);

  const move = useCallback((delta: number, edge?: "home" | "end") => {
    if (!filtered.length) return;
    const i = filtered.findIndex((t) => t.id === selected?.id);
    const n = edge === "home" ? 0 : edge === "end" ? filtered.length - 1 : Math.max(0, Math.min(filtered.length - 1, (i < 0 ? (delta > 0 ? -1 : 0) : i) + delta));
    select(filtered[n].id, "key");
  }, [filtered, selected?.id, select]);

  /* ---------- below 1000px the detail is a sheet ---------- */
  const openSheet = useCallback(() => {
    if (wide || !selected) return;
    opener.current = document.activeElement as HTMLElement | null;
    setSheet(true);
  }, [wide, selected]);
  const closeSheet = useCallback((silent = false) => {
    setSheet((open) => {
      if (open && !silent) {
        const back = opener.current && document.contains(opener.current) && opener.current !== document.body ? opener.current : listRef.current;
        setTimeout(() => back?.focus({ preventScroll: true }), 0);
      }
      return false;
    });
  }, []);
  const sheetOpen = sheet && !wide;
  useEffect(() => { if (wide) setSheet(false); }, [wide]);
  useEffect(() => { setSheet(false); }, [month]);
  useEffect(() => {
    if (!sheetOpen) return;
    document.body.classList.add("tx-sheet-open");
    const id = requestAnimationFrame(() => closeRef.current?.focus({ preventScroll: true }));
    return () => { document.body.classList.remove("tx-sheet-open"); cancelAnimationFrame(id); };
  }, [sheetOpen]);

  /* ---------- search ---------- */
  const addToken = useCallback((t: Token) => setTokens((cur) => (cur.some((k) => k.id === t.id) ? cur : [...cur, t])), []);
  const removeToken = useCallback((id: string) => setTokens((cur) => cur.filter((k) => k.id !== id)), []);
  const clearAll = useCallback(() => { setTokens([]); setQ(""); }, []);
  const toggleReview = useCallback(() => setTokens((cur) => (cur.some((k) => k.id === REVIEW_TOKEN.id) ? cur.filter((k) => k.id !== REVIEW_TOKEN.id) : [...cur, REVIEW_TOKEN])), []);

  function goMonth(ym: string) {
    if (ym === month) return;
    setSheet(false);
    update({ month: ym, id: null });
  }

  function jump(id: number) {
    const o = rows.find((t) => t.id === id);
    if (!o) return;
    if (monthOf(o) !== month || !matchRow(o, tokens, q)) clearAll();
    how.current = "ptr";
    centre.current = true;
    update({ month: monthOf(o), id: o.id });
  }

  /* ---------- keyboard ---------- */
  const keys = useRef<(e: KeyboardEvent) => void>();
  keys.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tg = e.target as HTMLElement;
    if (sheetOpen) {
      if (e.key === "Escape") { e.preventDefault(); closeSheet(); }
      else if (e.key === "Tab" && detailRef.current) {
        const f = [...detailRef.current.querySelectorAll<HTMLElement>("button:not([disabled]),input:not([disabled]),a[href]")].filter((n) => !n.closest("[aria-hidden=true]"));
        if (!f.length) return;
        const a = f[0], z = f[f.length - 1];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
        else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
        else if (!detailRef.current.contains(document.activeElement)) { e.preventDefault(); a.focus(); }
      }
      return;
    }
    const typing = !!tg.matches?.("input,textarea,select,[contenteditable]");
    if (e.key === "/" && !typing) { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); return; }
    if (e.key === "Escape" && !typing && (tokens.length || q) && !tg.closest?.(".nd-menu, .tx-pop")) { clearAll(); return; }
    if (typing || tg.closest?.(".nd-ruler, .nd-more, .tx-tok, .tx-detail, .tx-sug")) return;
    if (tg.closest?.("button,a") && tg !== listRef.current) return;
    const k = e.key;
    if (k === "ArrowDown" || k === "j") { e.preventDefault(); move(1); }
    else if (k === "ArrowUp" || k === "k") { e.preventDefault(); move(-1); }
    else if ((k === "Home" || k === "End") && tg === listRef.current) { e.preventDefault(); move(0, k === "Home" ? "home" : "end"); }
    else if (k === "Enter" && tg === listRef.current) {
      e.preventDefault();
      if (!wide) openSheet();
      else detailRef.current?.querySelector<HTMLElement>(".tx-rv button:not([disabled]), .tx-chip")?.focus();
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current?.(e);
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);

  /* ---------- layout: the card fills the screen under the ruler (desktop), the day headings clear the search ---------- */
  useLayoutEffect(() => {
    const el = splitRef.current, root = rootRef.current;
    if (!el || !root) return;
    const fit = () => {
      if (!wide || window.innerHeight < 640) { el.style.height = ""; return; }
      el.style.height = `${Math.max(520, window.innerHeight - el.getBoundingClientRect().top - 16)}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    ro?.observe(root);
    return () => { window.removeEventListener("resize", fit); ro?.disconnect(); };
  }, [wide]);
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
    emoji: reviewN ? "🧾" : "🌿",
  });

  const label = selected ? `Purchase details: ${nameOf(selected)}` : `${mn} overview`;
  return (
    <div className="nd tx" ref={rootRef}>
      <Header greeting={greeting} gkey={month} review={{ count: reviewN, on: reviewOn, toggle: toggleReview }} />

      <div className="tx-band">
        <MonthRuler month={month} first={first} now={now} spend={spend} onChange={goMonth} />
      </div>

      <section className="tx-card tx-split" ref={splitRef} aria-label="Transactions">
        <ListPane
          month={month}
          first={first}
          now={now}
          rows={rows}
          monthRows={monthRows}
          filtered={filtered}
          tokens={tokens}
          q={q}
          selectedId={selected?.id ?? null}
          searchRef={searchRef}
          listRef={listRef}
          onQuery={setQ}
          onAddToken={(t) => { setQ(""); addToken(t); }}
          onRemoveToken={removeToken}
          onPopToken={() => setTokens((cur) => cur.slice(0, -1))}
          onClear={clearAll}
          onSelect={(id) => { select(id, "ptr"); if (!wide) { opener.current = listRef.current; setSheet(true); } }}
          onMove={(d) => move(d)}
          onOpenSheet={openSheet}
          onMonth={goMonth}
        />
        <aside
          ref={detailRef}
          className="tx-detail"
          role={wide ? "region" : "dialog"}
          aria-modal={wide ? undefined : true}
          aria-label={label}
          data-open={sheetOpen}
        >
          <div className="tx-dtop">
            <span className="tx-grab" aria-hidden="true" />
            <span className="tx-label">{selected ? "Purchase" : "Overview"}</span>
            <button ref={closeRef} type="button" className="tx-x" aria-label="Close details" onClick={() => closeSheet()}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <div className="tx-dwrap">
            {selected
              ? (
                <PurchaseDetail
                  key={selected.id}
                  t={selected}
                  rows={rows}
                  categories={categories}
                  budgets={budgets}
                  actions={actions}
                  animateIn={how.current === "ptr" && wide}
                  onJump={jump}
                  onRescue={rescue}
                />
              )
              : <MonthOverview month={month} rows={rows} onCategory={(c) => addToken(categoryToken(c))} onReview={() => addToken(REVIEW_TOKEN)} onMonth={goMonth} />}
          </div>
        </aside>
      </section>
      <div className="tx-scrim" data-open={sheetOpen} onClick={() => closeSheet()} />
    </div>
  );
}
