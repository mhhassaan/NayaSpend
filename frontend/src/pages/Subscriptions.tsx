import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { errorText } from "../api/errors";
import { subscriptionsApi, type SubscriptionData } from "../api/subscriptions";
import { Greeting } from "../components/dashboard/Greeting";
import type { Greeting as GreetingText } from "../components/dashboard/greetingText";
import { sentence } from "../components/transactions/model";
import { useSessionUser } from "../lib/session";
import { AddDialog, ErrorStage, HeaderMenu, HowFound, SubscriptionsSkeleton, UndoToast, useWide, type ToastMsg } from "../components/subscriptions/Chrome";
import { Pick, SubDetail, TrialDetail } from "../components/subscriptions/Detail";
import { Hero } from "../components/subscriptions/Hero";
import { EndedPanel, ListPane, ShareMeter } from "../components/subscriptions/ListPane";
import {
  activesOf, allRows, calendar, cardInfo, listFor, monthlyTotal, plural, todayOf, kindLabel, type Row, type Tab, type View,
} from "../components/subscriptions/model";
import { useScan } from "../components/subscriptions/useScan";
import { useSubscriptionActions, type Say } from "../components/subscriptions/useSubscriptionActions";
import { worstCaseData } from "../components/subscriptions/worstCase";
import "../components/dashboard/month-dashboard.css";
import "../components/subscriptions/subscriptions.css";
import { PageHint } from "../components/onboarding/PageHint";

// The Subscriptions page, built from draft S6 "Calendar in the hero" (chosen 2026-11-28): the NayaPay card
// with what is charged to it and the next 30 days, then tabs over a list and the selected subscription.

const TABS: [Tab, string][] = [["all", "All"], ["trials", "Trials"], ["soon", "Coming up"], ["ended", "Ended"]];
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function say(view: View, scanFound: number, n: number, trials: number): GreetingTextParts {
  switch (view) {
    case "filled": return n
      ? { pre: "", fx: plural(n, "subscription", "subscriptions"), post: ` ${n === 1 ? "is" : "are"} on your card.`, emoji: "💳" }
      : { pre: "", fx: "No subscriptions", post: ` yet, but ${plural(trials, "trial is", "trials are")} running.`, emoji: "⏳" };
    case "disconnected": return { pre: "Connect Gmail and we'll find your ", fx: "subscriptions", post: ".", emoji: "📬" };
    case "nothing": return { pre: "Nothing found ", fx: "yet", post: ".", emoji: "🔍" };
    case "allended": return { pre: "", fx: "Nothing active", post: " is charging your card.", emoji: "🎉", tone: "good" };
    case "scanning": return { pre: "Looking through your email, ", fx: `${scanFound} found`, post: " so far.", emoji: "📨" };
    case "error": return { pre: "We couldn't load your ", fx: "subscriptions", post: ".", emoji: "😕", tone: "warn" };
    default: return { pre: "Getting your ", fx: "subscriptions", post: " ready.", emoji: "⏳" };
  }
}
type GreetingTextParts = { pre: string; fx: string; post: string; emoji: string; tone?: GreetingText["tone"] };

function Header({ greeting, gkey, children }: { greeting: GreetingText; gkey: string; children?: ReactNode }) {
  return (
    <header className="nd-head">
      <div className="nd-head-l"><Greeting key={gkey} g={greeting} /></div>
      {children && <div className="nd-acts">{children}</div>}
    </header>
  );
}
const greetingFor = (hour: number, name: string | undefined, parts: GreetingTextParts): GreetingText => ({ ...sentence(hour, name, parts), ...(parts.tone ? { tone: parts.tone } : {}) });

export function Subscriptions() {
  const user = useSessionUser();
  const hour = new Date().getHours();
  const [params] = useSearchParams();
  // Dev only: ?data=worst swaps in the break-ui worst-case fixture at the data boundary. Never in a production build.
  const worst = import.meta.env.DEV && params.get("data") === "worst";
  const demo = useMemo(() => (worst ? worstCaseData() : null), [worst]);
  const query = useQuery({ queryKey: ["subscriptions"], queryFn: subscriptionsApi.list, enabled: !worst });
  const data = demo ?? query.data;

  if (!data) {
    const failed = query.isError;
    return (
      <div className="nd sp">
        <Header greeting={greetingFor(hour, user?.displayName, say(failed ? "error" : "loading", 0, 0, 0))} gkey={failed ? "err" : "load"} />
        <div className="sp-view" id="sp-view">
          {failed ? <ErrorStage message={errorText(query.error)} onRetry={() => void query.refetch()} /> : <SubscriptionsSkeleton />}
        </div>
      </div>
    );
  }
  return <Workspace data={data} demo={!!demo} hour={hour} displayName={user?.displayName} />;
}

function Workspace({ data, demo, hour, displayName }: { data: SubscriptionData; demo: boolean; hour: number; displayName?: string }) {
  const wide = useWide();
  const [tab, setTabState] = useState<Tab>("all");
  const [sel, setSel] = useState<number | null>(null);
  const [edit, setEdit] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const toastTimer = useRef(0);
  const toastId = useRef(0);
  const how = useRef<"ptr" | "key">("key");
  const listRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const splitRef = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const scrollTo = useRef<{ id: number; instant: boolean } | null>(null);

  const toasting: Say = (message, undo) => {
    window.clearTimeout(toastTimer.current);
    setToast({ id: ++toastId.current, message, undo });
    toastTimer.current = window.setTimeout(() => setToast(null), undo ? 6000 : 2800);
  };
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const rows = useMemo(() => allRows(data), [data]);
  const today = useMemo(() => todayOf(rows), [rows]);
  const actions = useSubscriptionActions(today, demo, toasting);
  const { scan, start: startScan, close: closeScan, resumable } = useScan(data, demo);

  const actives = activesOf(data);
  const view: View = scan ? "scanning" : !actives.length && !data.trials.length ? (data.ended.length ? "allended" : data.connected ? "nothing" : "disconnected") : "filled";
  const cal = useMemo(() => calendar(actives, data.trials), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const card = useMemo(() => cardInfo(data), [data]);
  const endedMonthly = monthlyTotal(data.ended);
  const fresh = useMemo(() => new Set(scan?.phase === "done" ? scan.rows.map((r) => r.id) : []), [scan]);
  const list = tab === "ended" ? [] : listFor(tab, data);
  const selected = sel != null ? rows.find((r) => r.id === sel && r.status !== "ended" && r.status !== "dismissed") ?? null : null;

  /* ---------- selection ---------- */
  const sheetOpen = sheet && !wide && !!selected;
  const closeSheet = useCallback((silent = false) => {
    setSheet((open) => {
      if (open && !silent) {
        const back = opener.current && document.contains(opener.current) && opener.current !== document.body ? opener.current : listRef.current;
        setTimeout(() => back?.focus({ preventScroll: true }), 0);
      }
      return false;
    });
  }, []);
  useEffect(() => { if (wide) setSheet(false); }, [wide]);
  useEffect(() => {
    if (!sheetOpen) return;
    document.body.classList.add("sp-sheet-open");
    const id = requestAnimationFrame(() => closeRef.current?.focus({ preventScroll: true }));
    return () => { document.body.classList.remove("sp-sheet-open"); cancelAnimationFrame(id); };
  }, [sheetOpen]);

  function select(id: number, via: "ptr" | "key" | "pick") {
    how.current = via === "key" ? "key" : "ptr";
    actions.clearError();
    setEdit(false);
    const same = id === sel && wide && via !== "pick";
    setSel(same ? null : id);
    if (!same && !wide && via !== "key") { opener.current = document.activeElement as HTMLElement | null; setSheet(true); }
    if (via === "key") setTimeout(() => document.getElementById(`sp-r${id}`)?.scrollIntoView?.({ block: "nearest" }), 0);
  }
  function onTab(k: Tab, kb = false) {
    if (k === tab) return;
    setTabState(k); setEdit(false); closeSheet(true);
    if (sel != null && (k === "ended" || !listFor(k, data).some((s) => s.id === sel))) setSel(null);
    if (kb) setTimeout(() => document.getElementById(`sp-tab-${k}`)?.focus(), 0);
  }
  /** A strip icon, weekly dot, "+N" or share segment: select that subscription (switching tab if needed) and scroll to it. */
  function pick(id: number, kb: boolean) {
    const s = rows.find((r) => r.id === id);
    if (!s || view !== "filled" || s.status === "ended" || s.status === "dismissed") return;
    if (tab === "ended" || !listFor(tab, data).some((x) => x.id === id)) setTabState(s.kind === "trial" ? "trials" : "all");
    select(id, "pick");
    scrollTo.current = { id, instant: kb || reduced() };
  }
  useEffect(() => {
    const t = scrollTo.current; if (!t) return;
    scrollTo.current = null;
    const behavior: ScrollBehavior = t.instant ? "auto" : "smooth";
    const row = document.getElementById(`sp-r${t.id}`);
    if (wide) {
      const split = splitRef.current, seg = document.getElementById("sp-seg");
      if (split && seg && split.getBoundingClientRect().bottom > window.innerHeight + 4) window.scrollTo({ top: window.scrollY + seg.getBoundingClientRect().top - 64, behavior });
      const l = listRef.current;
      if (row && l) { const lr = l.getBoundingClientRect(), rr = row.getBoundingClientRect(); l.scrollTo?.({ top: l.scrollTop + (rr.top - lr.top) - (lr.height - rr.height) / 2, behavior }); }
    } else row?.scrollIntoView?.({ block: "center", behavior: "auto" });
  }, [sel, tab, wide]);

  function onListKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.metaKey || e.ctrlKey || e.altKey || !list.length) return;
    const i = list.findIndex((s) => s.id === sel);
    if (e.key === "ArrowDown" || e.key === "j") { e.preventDefault(); select(list[Math.min(list.length - 1, i + 1)].id, "key"); }
    else if (e.key === "ArrowUp" || e.key === "k") { e.preventDefault(); select(list[Math.max(0, i < 0 ? 0 : i - 1)].id, "key"); }
    else if (e.key === "Home") { e.preventDefault(); select(list[0].id, "key"); }
    else if (e.key === "End") { e.preventDefault(); select(list[list.length - 1].id, "key"); }
    else if (e.key === "Enter" && selected) {
      e.preventDefault();
      if (!wide) { opener.current = listRef.current; setSheet(true); }
      else detailRef.current?.querySelector<HTMLElement>("button, input")?.focus();
    }
  }
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const i = TABS.findIndex(([k]) => k === tab);
    onTab(TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length][0], true);
  }
  // Below 1000px the detail is a sheet: Escape closes it and Tab stays inside.
  const keys = useRef<(e: globalThis.KeyboardEvent) => void>();
  keys.current = (e) => {
    if (!sheetOpen || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") { e.preventDefault(); closeSheet(); }
    else if (e.key === "Tab" && detailRef.current) {
      const f = [...detailRef.current.querySelectorAll<HTMLElement>("button:not([disabled]),input:not([disabled]),select:not([disabled])")];
      if (!f.length) return;
      const a = f[0], z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
      else if (!detailRef.current.contains(document.activeElement)) { e.preventDefault(); a.focus(); }
    }
  };
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => keys.current?.(e);
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);

  /* ---------- actions ---------- */
  // The list drops the row at once; on success the selection goes with it, on failure it stays so the error shows beside it.
  async function dismiss(s: Row) { const ok = await actions.dismiss(s); if (ok) { setEdit(false); setSel(null); closeSheet(true); } return ok; }
  const wrapped = { ...actions, dismiss };
  function showEnded() {
    if (view === "filled") { onTab("ended"); setSel(null); }
    else if (view === "allended") document.getElementById("sp-ended")?.scrollIntoView?.({ block: "start", behavior: reduced() ? "auto" : "smooth" });
    else toasting("Nothing ended or dismissed yet.");
  }
  function onUndo() { const u = toast?.undo; window.clearTimeout(toastTimer.current); setToast(null); u?.(); }

  const gparts = say(view, scan?.found ?? 0, actives.length, data.trials.length);
  const greeting = greetingFor(hour, displayName, gparts);
  const label = selected ? `Details: ${selected.displayName}` : "Subscription details";
  const soonest = actives.filter((s) => s.daysUntilDue != null && s.daysUntilDue >= 0).sort((a, b) => (a.daysUntilDue as number) - (b.daysUntilDue as number)).slice(0, 3);

  const hero = (
    <Hero
      st={view} cal={cal} today={today} sel={selected?.id ?? null} fresh={fresh} endedMonthly={endedMonthly} card={card} scan={scan}
      onPick={(id, kb) => pick(id, kb)} onScan={() => void startScan()} onAdd={() => setAddOpen(true)}
      onStopScan={() => { closeScan(); toasting("Scan stopped. You can resume it from the menu."); }}
      onCloseScan={() => { closeScan(); setTabState("all"); }}
    />
  );
  const counts: Record<Tab, number | null> = { all: actives.length, trials: data.trials.length, soon: null, ended: data.ended.length };

  return (
    <div className="nd sp">
      <Header greeting={greeting} gkey={view + (view === "filled" ? actives.length : "")}>
        <button type="button" className="nd-btn is-primary" onClick={() => setAddOpen(true)}>+ Add a subscription</button>
        <HeaderMenu connected={data.connected} resumable={resumable} onScan={() => void startScan()} onEnded={showEnded} />
      </Header>
      <PageHint page="subscriptions" when={view === "filled" && !demo} />

      <div className="sp-view" id="sp-view">
        {hero}
        {view === "filled" && (
          <>
            <div className="sp-tabs">
              <div className="sp-seg" id="sp-seg" role="tablist" aria-label="Show" style={{ "--i": TABS.findIndex(([k]) => k === tab) } as CSSProperties} onKeyDown={onTabKey}>
                <span className="sp-thumb" aria-hidden="true" />
                {TABS.map(([k, t]) => (
                  <button key={k} type="button" role="tab" id={`sp-tab-${k}`} aria-selected={tab === k} tabIndex={tab === k ? 0 : -1} onClick={() => onTab(k)}>
                    {t}{counts[k] != null && <span className="sp-n">{counts[k]}</span>}
                  </button>
                ))}
              </div>
            </div>
            <div id="sp-panel" key={tab === "ended" ? "ended" : "list"}>
              {tab === "ended" ? (
                <EndedPanel rows={data.ended} big={false} busy={actions.busy} onBack={(s) => void actions.bringBack(s)} />
              ) : (
                <>
                  {tab === "all" && <ShareMeter subs={actives} onPick={(id, kb) => pick(id, kb)} />}
                  <section className="sp-card sp-split" id="sp-split" aria-label="Subscriptions" ref={splitRef}>
                    <ListPane tab={tab} list={list} sel={selected?.id ?? null} listRef={listRef} onSelect={(id) => select(id, "ptr")} onKeyDown={onListKey} />
                    <aside ref={detailRef} className="sp-detail" id="sp-detail" role={wide ? "region" : "dialog"} aria-modal={wide ? undefined : true} aria-label={label} data-open={sheetOpen}>
                      <div className="sp-d-top">
                        <span className="sp-grab" aria-hidden="true" />
                        <span className="sp-label">{selected ? kindLabel(selected) : "Subscriptions"}</span>
                        <button ref={closeRef} type="button" className="sp-x" aria-label="Close details" onClick={() => closeSheet()}>
                          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                        </button>
                      </div>
                      <div className="sp-dwrap" id="sp-dwrap">
                        {!selected ? <Pick soonest={soonest} onPick={(id) => select(id, "pick")} />
                          : selected.kind === "trial"
                            ? <TrialDetail key={selected.id} s={selected} today={today} actions={wrapped} edit={edit} setEdit={setEdit} animate={how.current === "ptr" && wide} />
                            : <SubDetail key={selected.id} s={selected} today={today} actions={wrapped} edit={edit} setEdit={setEdit} animate={how.current === "ptr" && wide} />}
                      </div>
                    </aside>
                  </section>
                </>
              )}
            </div>
          </>
        )}
        {view === "allended" && <div id="sp-ended"><EndedPanel rows={data.ended} big busy={actions.busy} onBack={(s) => void actions.bringBack(s)} /></div>}
        {(view === "disconnected" || view === "nothing") && <HowFound />}
      </div>

      <div className="sp-scrim" data-open={sheetOpen} onClick={() => closeSheet()} />
      {addOpen && (
        <AddDialog
          actions={actions}
          onClose={() => setAddOpen(false)}
          onAdded={(id) => { if (scan) closeScan(); setTabState("all"); setTimeout(() => select(id, "pick"), 0); }}
        />
      )}
      <UndoToast toast={toast} onUndo={onUndo} />
    </div>
  );
}
