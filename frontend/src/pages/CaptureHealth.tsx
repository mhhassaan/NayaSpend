import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { accountApi, type AccountData } from "../api/account";
import { apiClient } from "../api/client";
import { ApiError, errorText, GMAIL_DECLINED_MESSAGE, OAUTH_MESSAGES } from "../api/errors";
import { showError, showSuccess } from "../components";
import { Band } from "../components/capture/Band";
import { Evidence, Overview } from "../components/capture/DetailPane";
import { CaptureHeader } from "../components/capture/Header";
import { LastRead } from "../components/capture/LastRead";
import { ListPane } from "../components/capture/ListPane";
import { CaptureSkeleton } from "../components/capture/Skeleton";
import {
  connectingPoll, daysBefore, displayFor, emailsOf, matchEmail, maskEmail, refreshLine, situationOf, txLink, WINDOW_DAYS,
  type Act, type CaptureHealthData, type Display,
} from "../components/capture/model";
import { fetchCaptureHealth, fetchTransactions } from "../components/nav/queries";
import { useBackfill, type Backfill } from "../components/capture/useBackfill";
import { useCheckNow, type CheckNow } from "../components/capture/useCheckNow";
import type { Greeting as GreetingText } from "../components/dashboard/greetingText";
import { sentence } from "../components/transactions/model";
import { useTransactionActions } from "../components/transactions/useTransactionActions";
import { useSessionUser } from "../lib/session";
import type { Transaction } from "../types/transaction";
import "../components/dashboard/month-dashboard.css";
import "../components/capture/capture.css";

// The Capture Health page, built from draft C3 "Split, like Transactions" (decided 2026-11-28):
// a status sentence and pill on top, three facts and the connection in miniature, then one card with
// every email we read on the left and the evidence behind the selected one on the right.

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

type Tone = GreetingText["tone"];
const say = (hour: number, name: string | undefined, s: { pre: string; fx: string; post: string; emoji: string }, tone: string): GreetingText =>
  ({ ...sentence(hour, name, s), tone: tone as Tone });

export function CaptureHealth() {
  const user = useSessionUser();
  const hour = new Date().getHours();
  const [searchParams, setSearchParams] = useSearchParams();

  // The OAuth callback redirects here with ?connected=1. That flag only starts the automatic first read and
  // the "reconnected, checking" state (which is the one message about it: there is no separate notice); it is
  // read once and removed from the address.
  const connectedParam = searchParams.get("connected") === "1";
  const [justConnected, setJustConnected] = useState(connectedParam);
  const autoStarted = useRef(false);
  const errorReason = searchParams.get("error");

  // While Gmail waits for its first check after (re)connecting, re-read the server every few seconds so the
  // page moves on by itself; connectingPoll gives up after 3 minutes and the real state shows.
  const qc = useQueryClient();
  const accountQuery = useQuery({ queryKey: ["account"], queryFn: accountApi.get, refetchInterval: () => connectingPoll(qc.getQueryData<CaptureHealthData>(["capture-health"])) });
  const healthQuery = useQuery({
    queryKey: ["capture-health"],
    queryFn: fetchCaptureHealth,
    refetchInterval: (query) => connectingPoll(query.state.data),
  });
  // Captured emails are the purchases whose source is gmail_email; held-back ones need a look. Same list Transactions reads.
  const transactionsQuery = useQuery({
    queryKey: ["transactions"],
    queryFn: fetchTransactions,
  });

  const checkNow = useCheckNow();
  const backfill = useBackfill(() => { void healthQuery.refetch(); void transactionsQuery.refetch(); });

  // "Refresh status" cannot run a Gmail check from the browser: it re-reads what the server last recorded and says what it found.
  const checkMutation = useMutation({
    mutationFn: async () => {
      const [health] = await Promise.all([healthQuery.refetch(), accountQuery.refetch(), transactionsQuery.refetch()]);
      if (health.isError) throw health.error;
      return health.data as CaptureHealthData;
    },
    onSuccess: (data) => {
      const found = refreshLine(data, Date.now());
      if (found.ok) showSuccess(found.text);
      else showError(found.text);
    },
    onError: (err) => showError(errorText(err)),
  });

  useEffect(() => {
    if (healthQuery.isError) showError(errorText(healthQuery.error));
  }, [healthQuery.isError, healthQuery.error]);

  // Just connected: start reading the inbox straight away instead of waiting for the hourly check.
  useEffect(() => {
    if (!connectedParam || autoStarted.current) return;
    autoStarted.current = true;
    setJustConnected(true);
    const next = new URLSearchParams(searchParams);
    next.delete("connected");
    setSearchParams(next, { replace: true });
    void backfill.start(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectedParam]);

  function dismissError() {
    const next = new URLSearchParams(searchParams);
    next.delete("error");
    setSearchParams(next, { replace: true });
  }

  const notices = (
    <>
      {errorReason && (
        <div className="cp-note bad" role="alert">
          <p><strong>{errorReason === "access_denied" ? GMAIL_DECLINED_MESSAGE : OAUTH_MESSAGES[errorReason] ?? "Gmail could not be connected. Try again; contact the app owner if it continues."}</strong></p>
          <button type="button" className="cp-btn sm" onClick={dismissError}>Dismiss</button>
        </div>
      )}
    </>
  );

  if (healthQuery.isPending) {
    return (
      <div className="nd cap">
        <CaptureHeader greeting={say(hour, user?.displayName, { pre: "Checking on ", fx: "capture", post: "…", emoji: "⏳" }, "muted")} gkey="load" display={null} checking={false} onAct={() => {}} reviewTo="/transactions" onPast={() => {}} />
        {notices}
        <CaptureSkeleton />
      </div>
    );
  }
  if (healthQuery.isError) {
    return (
      <div className="nd cap">
        <CaptureHeader greeting={say(hour, user?.displayName, { pre: "We couldn't ", fx: "load capture status", post: ".", emoji: "😕" }, "bad")} gkey="err" display={null} checking={false} onAct={() => {}} reviewTo="/transactions" onPast={() => {}} />
        {notices}
        <section className="cp-card cp-fail" role="alert">
          <h2>We couldn’t load Gmail connection status.</h2>
          <p>{errorText(healthQuery.error)}</p>
          <p className="cp-failsafe">Your purchases so far are safe. This only affects this page, not your data.</p>
          <button type="button" className="cp-btn primary" onClick={() => void healthQuery.refetch()}>Try again</button>
        </section>
      </div>
    );
  }

  return (
    <Workspace
      health={healthQuery.data}
      account={accountQuery.data}
      transactions={transactionsQuery.data}
      transactionsFailed={transactionsQuery.isError}
      retryTransactions={() => void transactionsQuery.refetch()}
      backfill={backfill}
      checkNow={checkNow}
      justConnected={justConnected}
      checking={checkMutation.isPending}
      onRefresh={() => checkMutation.mutate()}
      notices={notices}
      hour={hour}
      displayName={user?.displayName}
    />
  );
}

type WorkspaceProps = {
  health: CaptureHealthData;
  account: AccountData | undefined;
  transactions: Transaction[] | undefined;
  transactionsFailed: boolean;
  retryTransactions: () => void;
  backfill: Backfill;
  checkNow: CheckNow;
  justConnected: boolean;
  checking: boolean;
  onRefresh: () => void;
  notices: ReactNode;
  hour: number;
  displayName?: string;
};

function Workspace({ health, account, transactions, transactionsFailed, retryTransactions, backfill, checkNow, justConnected, checking, onRefresh, notices, hour, displayName }: WorkspaceProps) {
  const wide = useWide();
  const navigate = useNavigate();
  const actions = useTransactionActions();
  const now = Date.now();
  const [selId, setSelId] = useState<number | null>(null);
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

  /* ---------- the connection, in one sentence ---------- */
  const emails = useMemo(() => emailsOf(transactions ?? []), [transactions]);
  const waiting = useMemo(() => emails.filter((e) => e.waiting), [emails]);
  const sit = situationOf(health, { accountStatus: account?.gmail?.status, justConnected, bf: backfill.status, now });
  const showAll = backfill.status !== "idle" || sit.key === "connecting";
  const since = daysBefore(now, WINDOW_DAYS - 1);
  const shown = useMemo(() => (showAll ? emails : emails.filter((e) => e.date >= since)), [emails, showAll, since]);
  const rows = useMemo(() => shown.filter((e) => matchEmail(e, q)), [shown, q]);
  const display: Display = displayFor(sit, { now, waiting: waiting.length, recent: shown.filter((e) => !e.waiting).length, bf: backfill.status, errorDetail: health.errorDetail });
  const loading = transactions === undefined && !transactionsFailed;
  const selected = selId != null ? emails.find((e) => e.id === selId) ?? null : null;
  const mail = sit.key === "never" ? null : maskEmail(account?.profile.email);
  const reviewTo = waiting[0] ? txLink(waiting[0]) : "/transactions";

  /* ---------- actions ---------- */
  const readOlder = useCallback(() => {
    if (display.readBlocked) { showError(display.readBlocked); return; }
    if (backfill.running) { showSuccess("Already reading your past emails."); return; }
    void backfill.start(true);
  }, [display.readBlocked, backfill]);

  const copyDetails = useCallback(async () => {
    const text = `Capture error: ${health.errorType ?? "unknown"} · ${health.errorDetail ?? "no detail"}`;
    try {
      await navigator.clipboard.writeText(text);
      showSuccess("Copied. Send it to the app owner, they need to fix this.");
    } catch {
      showError(`Couldn't copy automatically. Send this to the app owner: ${text}`);
    }
  }, [health.errorType, health.errorDetail]);

  const onAct = useCallback((act: Act) => {
    if (act === "refresh") onRefresh();
    // First connection goes through the setup's trust step (what Google will ask, and why) before Google's own screen.
    else if (act === "connect") navigate("/setup?step=trust");
    else if (act === "copy") void copyDetails();
    else if (act === "pause") backfill.pause();
    else if (act === "resume") void backfill.start(false);
    else if (act === "past") readOlder();
  }, [onRefresh, copyDetails, backfill, readOlder, navigate]);

  /* ---------- selection ---------- */
  const rescue = useCallback(() => {
    const a = document.activeElement;
    if (a && a !== document.body && document.contains(a)) return;
    (wide ? listRef.current : closeRef.current)?.focus({ preventScroll: true });
  }, [wide]);

  const select = useCallback((id: number | null, via: "ptr" | "key" = "key") => { how.current = via; setSelId(id); }, []);

  // A capture that is gone (removed as "not a purchase") takes the selection with it.
  useEffect(() => {
    if (selId != null && transactions && !selected) { setSelId(null); setTimeout(rescue, 60); }
  }, [selId, transactions, selected, rescue]);

  useEffect(() => {
    if (!selected) return;
    const wasKey = how.current === "key";
    if (wasKey) document.getElementById(`cap-r${selected.id}`)?.scrollIntoView?.({ block: "nearest" });
    if (detailRef.current) detailRef.current.scrollTop = 0;
  }, [selected?.id]);

  const move = useCallback((delta: number, edge?: "home" | "end") => {
    if (!rows.length) return;
    const i = rows.findIndex((e) => e.id === selId);
    const n = edge === "home" ? 0 : edge === "end" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, (i < 0 ? (delta > 0 ? -1 : 0) : i) + delta));
    select(rows[n].id, "key");
  }, [rows, selId, select]);

  /* ---------- below 1000px the evidence is a sheet ---------- */
  const openSheet = useCallback(() => {
    if (wide) return;
    opener.current = document.activeElement as HTMLElement | null;
    setSheet(true);
  }, [wide]);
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
  useEffect(() => {
    if (!sheetOpen) return;
    document.body.classList.add("cp-sheet-open");
    const id = requestAnimationFrame(() => closeRef.current?.focus({ preventScroll: true }));
    return () => { document.body.classList.remove("cp-sheet-open"); cancelAnimationFrame(id); };
  }, [sheetOpen]);

  const pick = useCallback((id: number) => {
    // Pressing the selected row again goes back to the overview (wide screens only).
    if (wide && id === selId) select(null, "ptr");
    else select(id, "ptr");
    if (!wide) { opener.current = listRef.current; setSheet(true); }
  }, [wide, selId, select]);
  const overview = useCallback(() => { select(null, "ptr"); }, [select]);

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
    if (typing || tg.closest?.(".cp-detail, .nd-more, .cp-pillwrap, .cp-band, .cp-note")) return;
    if (tg.closest?.("button,a") && tg !== listRef.current) return;
    const k = e.key;
    if (k === "ArrowDown" || k === "j") { e.preventDefault(); move(1); }
    else if (k === "ArrowUp" || k === "k") { e.preventDefault(); move(-1); }
    else if ((k === "Home" || k === "End") && tg === listRef.current) { e.preventDefault(); move(0, k === "Home" ? "home" : "end"); }
    else if (k === "Escape" && wide && selId != null) { select(null, "key"); }
    else if (k === "Enter" && tg === listRef.current) {
      e.preventDefault();
      if (!wide) openSheet();
      else detailRef.current?.querySelector<HTMLElement>("a[href], button:not([disabled])")?.focus();
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current?.(e);
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);

  /* ---------- layout: the card fills the screen under the band (desktop); day headings clear the search ---------- */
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
    const head = document.getElementById("cp-lhead");
    if (!head) return;
    const measure = () => rootRef.current?.style.setProperty("--cp-sh", `${head.offsetHeight}px`);
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(head);
    return () => ro?.disconnect();
  }, []);

  const greeting = say(hour, displayName, { pre: display.pre, fx: display.fx, post: display.post, emoji: display.emoji }, display.tone);
  const label = selected ? `Email evidence: ${selected.subject}` : "How the connection works";
  const gkey = `${sit.key}:${backfill.status === "running" ? "r" : ""}${waiting.length}`;
  const lastPurchase = emails.find((e) => !e.waiting);
  const animateIn = how.current === "ptr" && wide;

  return (
    <div className="nd cap" ref={rootRef}>
      <CaptureHeader greeting={greeting} gkey={gkey} display={display} checking={checking} onAct={onAct} reviewTo={reviewTo} onPast={readOlder} />
      {notices}
      <Band display={display} stateKey={sit.key} emails={emails} loading={loading} now={now} bf={{ status: backfill.status, totals: backfill.totals, pages: backfill.pages }} mail={mail} onPipe={() => { if (selId != null) select(null, "ptr"); if (!wide) { opener.current = document.activeElement as HTMLElement | null; setSheet(true); } }} />

      <LastRead health={health} now={now} check={checkNow} canCheck={sit.key !== "never" && account?.gmail?.status !== "not_connected" && account?.gmail?.status !== "needs_reconnect"} />

      <section className="cp-card cp-split" ref={splitRef} aria-label="Emails we read">
        <ListPane
          stateKey={sit.key}
          display={display}
          loading={loading}
          failed={transactionsFailed}
          onRetry={retryTransactions}
          shown={shown}
          rows={rows}
          waiting={waiting}
          showAll={showAll}
          selectedId={selected?.id ?? null}
          q={q}
          searchRef={searchRef}
          listRef={listRef}
          backfill={backfill}
          actions={actions}
          onQuery={setQ}
          onSelect={pick}
          onMove={(d) => move(d)}
          onOpenSheet={openSheet}
          onPast={readOlder}
          onResume={() => void backfill.start(false)}
        />
        <aside
          ref={detailRef}
          className="cp-detail"
          role={wide ? "region" : "dialog"}
          aria-modal={wide ? undefined : true}
          aria-label={label}
          data-open={sheetOpen}
        >
          <div className="cp-dtop">
            <span className="cp-grab" aria-hidden="true" />
            <span className="cp-dlabel">{selected ? "Email" : "Connection"}</span>
            <button ref={closeRef} type="button" className="cp-x" aria-label="Close details" onClick={() => closeSheet()}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <div className="cp-dwrap">
            {selected
              ? <Evidence key={selected.id} e={selected} emails={emails} actions={actions} animateIn={animateIn} onPick={(id) => select(id, "ptr")} onOverview={overview} />
              : <Overview key="ov" display={display} stateKey={sit.key} now={now} attempt={sit.attempt} waiting={waiting} lastPurchase={lastPurchase} errorDetail={health.errorDetail ?? null} animateIn={animateIn} onPick={pick} />}
          </div>
        </aside>
      </section>
      <div className="cp-scrim" data-open={sheetOpen} onClick={() => closeSheet()} />
    </div>
  );
}
