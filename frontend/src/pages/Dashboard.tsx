import { errorText } from "../api/errors";
import { showError } from "../components";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useReducedDashboardMotion } from "../components/dashboard/useReducedDashboardMotion";
import { ShareRecapModal } from "../components/ShareRecapModal";
import { CalmHero } from "../components/dashboard/CalmHero";
import { GlanceRow, type DetailTab } from "../components/dashboard/GlanceRow";
import { BillsPanel, DetailTabs, EverydayFeed } from "../components/dashboard/DetailTabs";
import { MonthRail } from "../components/dashboard/MonthRail";
import { CategoryDonut } from "../components/dashboard/CategoryDonut";
import { DayMonthYearPanel } from "../components/dashboard/DayMonthYearPanel";
import { ComparePanel } from "../components/dashboard/ComparePanel";
import { useDashboardData } from "../components/dashboard/useDashboardData";
import { artSrc, currentMonth, monthlyBudgets, monthName, shiftMonth } from "../components/dashboard/model";
import "../components/dashboard/dashboard.css";
import "../components/dashboard/calm-dashboard.css";
export function Dashboard() {
  const [month, setMonth] = useState(currentMonth);
  const [share, setShare] = useState(false);
  const [compare, setCompare] = useState(false);
  const [tab, setTab] = useState<DetailTab>("Everyday");
  const stage = useRef<HTMLDivElement>(null);
  const reduce = useReducedDashboardMotion();
  const data = useDashboardData(month);
  const loadError = data.monthQuery.error ?? data.history.error ?? data.daily.error ?? data.years.error ?? data.budgets.error ?? data.bills.error ?? data.transactions.error;
  useEffect(() => { if (loadError) showError(errorText(loadError)); }, [loadError]);
  const pendingTransition = useRef<{
    direction: number;
    keyboard: boolean;
  } | null>(null);
  const displayedMonth = data.monthQuery.data?.month;
  useEffect(() => {
    const pending = pendingTransition.current;
    if (!pending || displayedMonth !== month) return;
    pendingTransition.current = null;
    if (pending.keyboard) return;
    const animation = stage.current?.animate?.(reduce ? [{
      opacity: .7
    }, {
      opacity: 1
    }] : [{
      opacity: .65,
      transform: `translateX(${pending.direction * 16}px)`
    }, {
      opacity: 1,
      transform: "translateX(0)"
    }], {
      duration: 220,
      easing: "cubic-bezier(0.23,1,0.32,1)"
    });
    return () => animation?.cancel();
  }, [displayedMonth, month, reduce]);
  function changeMonth(next: string) {
    if (next === month) return;
    pendingTransition.current = {
      direction: next > month ? 1 : -1,
      keyboard: document.documentElement.dataset.nsInput === "keyboard"
    };
    setMonth(next);
    setShare(false);
  }
  const retry = () => {
    void data.monthQuery.refetch();
    void data.history.refetch();
  };
  const m = data.monthQuery.data;
  const budgets = monthlyBudgets(data.budgets.data ?? []);
  const budget = data.budgets.isSuccess && budgets.length ? budgets.reduce((s, b) => s + b.limitAmount, 0) : null;
  const budgetSpent = m?.byCategory.filter(c => budgets.some(b => b.category === c.category)).reduce((s, c) => s + c.totalCents, 0) ?? 0;
  const transactions = (data.transactions.data ?? []).filter(t => t.date.startsWith(month));
  const firstRun = m && !m.hasData && data.years.isSuccess && data.years.data.years.length === 0;
  return <div className="ns-dashboard" data-reduced-motion={!!reduce} onKeyDownCapture={() => {
    document.documentElement.dataset.nsInput = "keyboard";
  }} onPointerDownCapture={() => {
    document.documentElement.dataset.nsInput = "pointer";
  }}>
 <div className="ns-intro"><div><h1>How is your month going?</h1><p>{monthName(month)}{month === currentMonth() ? " is still unfolding. Here’s where you stand." : ", a little more clearly."}</p></div><div className="ns-tools"><Link className="ns-primary" to="/log-transaction">+ Add transaction</Link><button aria-expanded={compare} onClick={() => setCompare(!compare)}>Compare months</button></div></div>
 {loadError && !data.monthQuery.isError && <div role="alert" className="ns-card ns-error"><p>{errorText(loadError)}</p><button onClick={() => { void data.history.refetch(); void data.daily.refetch(); void data.years.refetch(); void data.budgets.refetch(); void data.bills.refetch(); void data.transactions.refetch(); }}>Retry missing data</button></div>}
 <nav className="ns-actions" aria-label="Quick actions"><Link to="/statement-upload">Upload statement</Link><Link to="/budgets">Budgets</Link><Link to="/bills">Bills</Link>{m?.hasData && <button onClick={() => setShare(true)}>Share your month</button>}</nav>
 {data.monthQuery.isPending ? <div data-testid="dashboard-skeleton" role="status" aria-label="Loading dashboard" className="ns-skeleton"><div /><div /><div /></div> : data.monthQuery.isError ? <div className="ns-card ns-error" role="alert"><h2>Your spending couldn’t load.</h2><p>{errorText(data.monthQuery.error)}</p><button onClick={retry}>Retry</button></div> : m && <div ref={stage}>
 {firstRun ? <section className="ns-card ns-empty"><MonthRail month={month} onChange={changeMonth} /><img src={artSrc("empty-month")} alt="A wallet beside an empty calendar" /><div><h2>Welcome. A clear month starts with one purchase.</h2><p>No spending recorded yet for this month.</p><Link className="ns-primary" to="/log-transaction">Add your first transaction</Link><p>Next step: enter the merchant, amount and purchase date, then save.</p><Link to="/statement-upload">Or upload a statement</Link></div></section> : <><CalmHero data={m} month={month} previous={data.history.data?.months.find(h => h.month === shiftMonth(m.month, -1))} updating={data.monthQuery.isPlaceholderData} budget={budget} budgetSpent={budgetSpent} onMonth={changeMonth} /><GlanceRow data={m} budget={budget} budgetSpent={budgetSpent} budgetStatus={data.budgets.isPending ? "loading" : data.budgets.isError ? "error" : "ready"} bills={data.bills.data} billsStatus={data.bills.isPending ? "loading" : data.bills.isError ? "error" : "ready"} onTab={setTab} onRetryBudgets={() => { void data.budgets.refetch(); }} onRetryBills={() => { void data.bills.refetch(); }} />{!m.hasData && <div className="ns-month-empty"><img src={artSrc("empty-month")} alt="" /><div><h2>A fresh page for {monthName(month)}.</h2><p>No spending recorded yet for this month.</p><Link to="/log-transaction">Add a transaction to start this month’s picture</Link></div></div>}</>}
 {compare && <ComparePanel key={`compare-${m.month}`} data={m} onClose={() => setCompare(false)} />}
 {!firstRun && <DetailTabs tab={tab} onTab={setTab}>
 {tab === "Everyday" && <EverydayFeed transactions={transactions} error={data.transactions.isError} loading={data.transactions.isPending} onRetry={() => { void data.transactions.refetch(); }} />}
 {tab === "Categories" && <CategoryDonut budgetsStatus={data.budgets.isPending ? "loading" : data.budgets.isError ? "error" : "ready"} key={`categories-${month}`} data={m} budgets={budgets} />}
 {tab === "Days" && <DayMonthYearPanel key={month} month={month} days={data.daily.data?.days} history={data.history.data?.months} years={data.years.data?.years} transactions={transactions} dailyError={data.daily.isError} historyError={data.history.isError} yearsError={data.years.isError} transactionsError={data.transactions.isError} transactionsLoading={data.transactions.isPending} onRetry={() => { void data.daily.refetch(); void data.history.refetch(); void data.years.refetch(); void data.transactions.refetch(); }} onMonth={changeMonth} />}
 {tab === "Bills" && <BillsPanel bills={data.bills.data} error={data.bills.isError} onRetry={() => { void data.bills.refetch(); }} />}
 </DetailTabs>}
 <ShareRecapModal key={`share-${month}`} open={share && m.hasData && !data.monthQuery.isPlaceholderData} onClose={() => setShare(false)} month={m.month} spentCents={m.spentCents} byCategory={m.byCategory} /></div>}
 </div>;
}
