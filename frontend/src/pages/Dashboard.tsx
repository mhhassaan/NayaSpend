import { errorText } from "../api/errors";
import { showError } from "../components";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { Link, Navigate } from "react-router-dom";
import { useSessionUser } from "../lib/session";
import { fetchCaptureHealth, fetchPendingCount } from "../components/nav/queries";
import { useReducedDashboardMotion } from "../components/dashboard/useReducedDashboardMotion";
import { ShareRecapModal } from "../components/ShareRecapModal";
import { DetailTabs, EverydayFeed } from "../components/dashboard/DetailTabs";
import { tabSummaries } from "../components/dashboard/TabStrip";
import { CategoryDonut } from "../components/dashboard/CategoryDonut";
import { PaceBars } from "../components/dashboard/PaceBars";
import { BillGroups } from "../components/dashboard/BillGroups";
import { ComparePanel } from "../components/dashboard/ComparePanel";
import { MonthRuler } from "../components/dashboard/MonthRuler";
import { SummaryCard } from "../components/dashboard/SummaryCard";
import { MoreMenu } from "../components/dashboard/MoreMenu";
import { Greeting } from "../components/dashboard/Greeting";
import { greetingFor, helloFor, firstName } from "../components/dashboard/greetingText";
import { useDashboardData } from "../components/dashboard/useDashboardData";
import { DashboardFirstRun, LiveSkeleton } from "../components/onboarding/FirstRun";
import { PageHint } from "../components/onboarding/PageHint";
import { SetupTop } from "../components/onboarding/SetupTop";
import { useSetup } from "../components/onboarding/useSetup";
import { artSrc, currentMonth, dueThisMonth, monthlyBudgets, monthName, shiftMonth, type DetailTab } from "../components/dashboard/model";
import "../components/dashboard/dashboard.css";
import "../components/dashboard/calm-dashboard.css";
import "../components/dashboard/month-dashboard.css";

// The dashboard (round 12, decided 2026-11-26/27; docs/DESIGN-DECISIONS.md):
// a one-line greeting, one summary card with the month ruler on top, and four tabs.
export function Dashboard() {
  const now = currentMonth();
  const [month, setMonth] = useState(now);
  const [share, setShare] = useState(false);
  const [compare, setCompare] = useState(false);
  const [tab, setTab] = useState<DetailTab>("Everyday");
  const stage = useRef<HTMLDivElement>(null);
  const reduce = useReducedDashboardMotion();
  const user = useSessionUser();
  const data = useDashboardData(month);
  const loadError = data.monthQuery.error ?? data.history.error ?? data.daily.error ?? data.years.error ?? data.budgets.error ?? data.bills.error ?? data.transactions.error;
  useEffect(() => { if (loadError) showError(errorText(loadError)); }, [loadError]);

  // Month change: the card's numbers crossfade with a whisper of blur, so two values never read as two.
  const pending = useRef<{ keyboard: boolean } | null>(null);
  const displayedMonth = data.monthQuery.data?.month;
  useEffect(() => {
    const p = pending.current;
    if (!p || displayedMonth !== month) return;
    pending.current = null;
    if (p.keyboard) return;
    const frames = reduce ? [{ opacity: 0.6 }, { opacity: 1 }] : [{ opacity: 0.3, filter: "blur(2px)" }, { opacity: 1, filter: "blur(0)" }];
    const animations = [...(stage.current?.querySelectorAll<HTMLElement>(".nd-swap") ?? [])].map((el) => el.animate?.(frames, { duration: 200, easing: "cubic-bezier(0.23,1,0.32,1)" }));
    return () => animations.forEach((a) => a?.cancel());
  }, [displayedMonth, month, reduce]);
  function changeMonth(next: string) {
    if (next === month || next > now) return;
    pending.current = { keyboard: document.documentElement.dataset.nsInput === "keyboard" };
    setMonth(next);
    setShare(false);
  }
  const retry = () => { void data.monthQuery.refetch(); data.history.refetch(); };

  const m = data.monthQuery.data;
  const budgets = monthlyBudgets(data.budgets.data ?? []);
  const budget = data.budgets.isSuccess && budgets.length ? budgets.reduce((s, b) => s + b.limitAmount, 0) : null;
  const budgetSpent = m?.byCategory.filter((c) => budgets.some((b) => b.category === c.category)).reduce((s, c) => s + c.totalCents, 0) ?? 0;
  const transactions = (data.transactions.data ?? []).filter((t) => t.date.startsWith(month));
  const firstRun = m && !m.hasData && data.years.isSuccess && data.years.data.years.length === 0;
  const isCurrent = m?.month === now;

  // Purchases awaiting review are held out of the dashboard's committed list, so count them separately.
  const pendingQuery = useQuery({
    queryKey: ["transactions", "pending-count"],
    queryFn: fetchPendingCount,
    retry: false,
  });

  // Setup: the saved step, the live read of Gmail, and what the checklist needs. Gmail's state is the same query the nav keeps.
  const setup = useSetup();
  const healthQuery = useQuery({ queryKey: ["capture-health"], queryFn: fetchCaptureHealth, retry: false });
  const gmailConnected = !!healthQuery.data?.connectedAt;

  const spend = useMemo(() => {
    const out: Record<string, number> = {};
    for (const h of data.history.months) out[h.month] = h.spentCents;
    if (m) out[m.month] = m.spentCents;
    return out;
  }, [data.history.months, m]);
  const previous = m && data.history.months.find((h) => h.month === shiftMonth(m.month, -1));
  const summaries = m ? tabSummaries({ transactions, budgets, byCategory: m.byCategory, days: data.daily.data?.days, bills: data.bills.data }) : undefined;
  const hour = new Date().getHours();
  const greeting = m && !firstRun
    ? greetingFor({ hour, displayName: user?.displayName, month: m.month, isCurrent: !!isCurrent, today: new Date().toISOString().slice(0, 10), spentCents: m.spentCents, budget, budgetSpent, bills: data.bills.data, comingCents: dueThisMonth({ today: new Date().toISOString().slice(0, 10), month: m.month, bills: data.bills.data, subscriptions: data.subscriptions.data?.subscriptions }).totalCents })
    : null;
  const helloOnly = (() => { const h = helloFor(hour), n = firstName(user?.displayName); return `${h.lead}${n ? `, ${n}` : ""}${h.question ? "?" : "."}`; })();
  const budgetStatus = data.budgets.isPending ? "loading" : data.budgets.isError ? "error" : "ready";
  const billsStatus = data.bills.isPending ? "loading" : data.bills.isError ? "error" : "ready";

  // A new person goes through the first screens before the dashboard (coming back from Google is the exception).
  if (setup.toSetup) return <Navigate to="/setup" replace />;

  const reading = setup.live.reading;
  const stateLoading = setup.state === undefined;
  return (
    <div
      className="ns-dashboard nd"
      data-reduced-motion={!!reduce}
      onKeyDownCapture={() => { document.documentElement.dataset.nsInput = "keyboard"; }}
      onPointerDownCapture={() => { document.documentElement.dataset.nsInput = "pointer"; }}
    >
      <header className="nd-head">
        <div className="nd-head-l">{greeting ? <Greeting key={m!.month} g={greeting} /> : <h1 className="nd-greet">{helloOnly}</h1>}</div>
        <div className="nd-acts">
          <Link className="nd-btn is-primary" to="/log-transaction">+ Add transaction</Link>
          <MoreMenu onCompare={() => setCompare(true)} onShare={() => setShare(true)} canShare={!!m?.hasData} />
        </div>
      </header>

      <SetupTop
        flow={setup}
        data={{
          ready: data.monthQuery.isSuccess && data.budgets.isSuccess && data.bills.isSuccess && data.years.isSuccess && pendingQuery.isSuccess,
          gmailConnected,
          hasData: !!m && !firstRun,
          firstRunCard: !!firstRun && !reading,
          review: pendingQuery.data ?? 0,
          budgets: data.budgets.data ?? [],
          bills: data.bills.data ?? [],
        }}
      />

      <PageHint page="dashboard" when={!!m?.hasData && !reading} />

      {loadError && !data.monthQuery.isError && (
        <div role="alert" className="ns-card ns-error">
          <p>{errorText(loadError)}</p>
          <button onClick={() => { data.history.refetch(); void data.daily.refetch(); void data.years.refetch(); void data.budgets.refetch(); void data.bills.refetch(); void data.transactions.refetch(); }}>Retry missing data</button>
        </div>
      )}

      {data.monthQuery.isPending || stateLoading ? (
        <div data-testid="dashboard-skeleton" role="status" aria-label="Loading dashboard" className="ns-skeleton"><div /><div /><div /></div>
      ) : data.monthQuery.isError ? (
        <div className="ns-card ns-error" role="alert"><h2>Your spending couldn’t load.</h2><p>{errorText(data.monthQuery.error)}</p><button onClick={retry}>Retry</button></div>
      ) : (
        m && (
          <div ref={stage}>
            {firstRun ? (
              reading ? <LiveSkeleton /> : <DashboardFirstRun gmailConnected={gmailConnected} />
            ) : (
              <>
                <SummaryCard
                  ruler={<MonthRuler month={month} first={data.firstMonth} now={now} spend={spend} onChange={changeMonth} />}
                  data={m}
                  previous={previous}
                  isCurrent={!!isCurrent}
                  now={now}
                  budget={budget}
                  budgetSpent={budgetSpent}
                  budgetStatus={budgetStatus}
                  bills={data.bills.data}
                  subscriptions={data.subscriptions.data?.subscriptions}
                  previousDays={data.previousDaily.data?.days}
                  previousLoading={data.previousDaily.isPending}
                  billsStatus={billsStatus}
                  review={pendingQuery.data ?? 0}
                  updating={data.monthQuery.isPlaceholderData}
                  onNow={() => changeMonth(now)}
                  onRetryBudgets={() => { void data.budgets.refetch(); }}
                  onRetryBills={() => { void data.bills.refetch(); }}
                />
                {!m.hasData && (
                  <div className="ns-month-empty">
                    <img src={artSrc("empty-month")} alt="" />
                    <div><h2>A fresh page for {monthName(month)}.</h2><p>No spending recorded yet for this month.</p><Link to="/log-transaction">Add a transaction to start this month’s picture</Link></div>
                  </div>
                )}
              </>
            )}
            {compare && <ComparePanel key={`compare-${m.month}`} data={m} onClose={() => setCompare(false)} />}
            {!firstRun && (
              <DetailTabs tab={tab} onTab={setTab} summaries={summaries}>
                {tab === "Everyday" && <EverydayFeed transactions={transactions} error={data.transactions.isError} loading={data.transactions.isPending} onRetry={() => { void data.transactions.refetch(); }} />}
                {tab === "Categories" && <CategoryDonut budgetsStatus={budgetStatus} key={`categories-${month}`} data={m} budgets={budgets} />}
                {tab === "Days" && <PaceBars key={month} month={month} days={data.daily.data?.days} budget={budget} transactions={transactions} error={data.daily.isError} transactionsError={data.transactions.isError} onRetry={() => { void data.daily.refetch(); void data.transactions.refetch(); }} />}
                {tab === "Bills" && <BillGroups bills={data.bills.data} error={data.bills.isError} onRetry={() => { void data.bills.refetch(); }} />}
              </DetailTabs>
            )}
            <ShareRecapModal key={`share-${month}`} open={share && m.hasData && !data.monthQuery.isPlaceholderData} onClose={() => setShare(false)} month={m.month} spentCents={m.spentCents} byCategory={m.byCategory} />
          </div>
        )
      )}
    </div>
  );
}
