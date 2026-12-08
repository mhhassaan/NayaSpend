import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ApiError, errorText } from "../api/errors";
import { apiClient } from "../api/client";
import { showError, showSuccess } from "../components";
import { Greeting } from "../components/dashboard/Greeting";
import { MonthRuler } from "../components/dashboard/MonthRuler";
import { currentMonth } from "../components/dashboard/model";
import { fetchTransactions } from "../components/nav/queries";
import { PlanForm, type FormTarget } from "../components/budgets/PlanForm";
import { PlanSheet } from "../components/budgets/PlanSheet";
import { RebalanceLine } from "../components/budgets/RebalanceLine";
import { Shelves } from "../components/budgets/Shelves";
import { BudgetsSkeleton, ShelvesSkeleton } from "../components/budgets/Skeleton";
import { FirstRun, LoadError } from "../components/budgets/States";
import { buildView, budgetGreeting, excludedIn, excludedNote, rebalance, rs, suggestions, type MonthlyTrends, type Plan, type Suggestion, type View } from "../components/budgets/model";
import { saveError, useBudgetActions } from "../components/budgets/useBudgetActions";
import { useMonthHistory } from "../components/budgets/useMonthHistory";
import { useSessionUser } from "../lib/session";
import type { Budget } from "../types/transaction";
import "../components/dashboard/month-dashboard.css";
import "../components/budgets/budgets.css";
import { PageHint } from "../components/onboarding/PageHint";

// The Budgets page, built from draft D3 "Shelves": three shelves side by side, and a plan opens as a wide sheet
// that grows out of its card (?plan=<id> in the URL, so browser Back closes it).

export function Budgets() {
  const user = useSessionUser();
  const hour = new Date().getHours();
  const now = currentMonth();
  const [month, setMonth] = useState(now);
  const [form, setForm] = useState<FormTarget | null>(null);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const actions = useBudgetActions();
  const history = useMonthHistory();

  const budgetsQuery = useQuery({
    queryKey: ["budgets"],
    queryFn: async () => {
      const res = await apiClient.budgets.$get();
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as Budget[];
    },
  });
  const trendsQuery = useQuery({
    queryKey: ["trends", month],
    queryFn: async () => {
      const res = await apiClient.trends.$get({ query: { month } });
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as MonthlyTrends;
    },
  });
  const transactionsQuery = useQuery({ queryKey: ["transactions"], queryFn: fetchTransactions });

  useEffect(() => { if (budgetsQuery.isError) showError(errorText(budgetsQuery.error)); }, [budgetsQuery.isError, budgetsQuery.error]);
  useEffect(() => { if (trendsQuery.isError) showError(errorText(trendsQuery.error)); }, [trendsQuery.isError, trendsQuery.error]);

  const budgets = budgetsQuery.data;
  const view: View | null = useMemo(() => (budgets && trendsQuery.data ? buildView(month, budgets, trendsQuery.data) : null), [budgets, trendsQuery.data, month]);

  /* ---------- level 2: ?plan=<id> ---------- */
  const rawPlan = params.get("plan");
  const planId = rawPlan && /^\d+$/.test(rawPlan) ? Number(rawPlan) : null;
  const activePlan = view && planId != null ? view.plans.find((p) => p.id === planId) ?? null : null;
  const [sheet, setSheet] = useState(false);
  const last = useRef<{ plan: Plan; view: View } | null>(null);
  if (activePlan && view) last.current = { plan: activePlan, view };
  const pushed = useRef(false);
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => { if (activePlan) setSheet(true); }, [activePlan]);
  useEffect(() => { if (planId == null) pushed.current = false; }, [planId]);
  // A ?plan that matches nothing is dropped once the plans are known.
  useEffect(() => {
    if (view && planId != null && !activePlan && !sheet) setParams((p) => { const n = new URLSearchParams(p); n.delete("plan"); return n; }, { replace: true });
  }, [view, planId, activePlan, sheet, setParams]);
  useEffect(() => {
    pageRef.current?.toggleAttribute("inert", sheet);
    document.documentElement.classList.toggle("bd-sheet-open", sheet);
    return () => document.documentElement.classList.remove("bd-sheet-open");
  }, [sheet]);

  const openPlan = (plan: Plan) => {
    pushed.current = true;
    setParams((p) => { const n = new URLSearchParams(p); n.set("plan", String(plan.id)); return n; });
  };
  const closePlan = useCallback(() => {
    if (pushed.current) { pushed.current = false; navigate(-1); }
    else setParams((p) => { const n = new URLSearchParams(p); n.delete("plan"); return n; }, { replace: true });
  }, [navigate, setParams]);
  const exited = useCallback(() => {
    setSheet(false);
    const id = last.current?.plan.id;
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-plan-id="${id}"]`)?.focus({ preventScroll: true }));
  }, []);

  /* ---------- everything else ---------- */
  const everLoaded = useRef(false);
  if (view) everLoaded.current = true;
  const spend = useMemo(() => Object.fromEntries(history.months.map((m) => [m.month, m.spentCents])), [history.months]);
  const first = history.first < now ? history.first : now;
  const sug = useMemo(() => suggestions(history.months, now), [history.months, now]);
  const categories = useMemo(() => [...(budgets ?? []).map((b) => b.category), ...(view?.unplanned ?? []).map((u) => u.category), ...(sug?.items ?? []).map((s) => s.category)], [budgets, view, sug]);
  const retry = () => { void budgetsQuery.refetch(); void trendsQuery.refetch(); };

  const quickPlan = async (s: Suggestion) => {
    try {
      await actions.create(s.category, s.suggested);
      showSuccess(`${s.category} plan: ${rs(s.suggested)} a month`);
    } catch (err) { showError(saveError(err, s.category)); }
  };
  const openCreate = (category?: string, amount?: string) => setForm({ kind: "create", category, amount });

  const header = (body: React.ReactNode, canAdd: boolean) => (
    <header className="nd-head">
      <div className="nd-head-l">{body}</div>
      {canAdd && <div className="nd-acts"><button type="button" className="bd-btn primary" onClick={() => openCreate()}><span className="pl-i" aria-hidden="true">+</span> Add a plan</button></div>}
    </header>
  );

  const failed = budgetsQuery.isError || trendsQuery.isError;
  const monthLoading = !!budgets && trendsQuery.isPending && !failed;

  // The whole page is still loading.
  if (!failed && !everLoaded.current && (budgetsQuery.isPending || trendsQuery.isPending)) {
    return <div className="nd bd"><BudgetsSkeleton /></div>;
  }

  const plans = view?.plans ?? [];
  const ruler = budgets ? (
    <div className="bd-band"><MonthRuler month={month} first={first} now={now} spend={spend} onChange={setMonth} /></div>
  ) : null;

  let greeting: React.ReactNode;
  if (failed) greeting = <Greeting key="err" g={budgetGreeting(view ?? buildView(month, [], undefined), hour, user?.displayName, "error")} />;
  else if (view) greeting = <Greeting key={month} g={budgetGreeting(view, hour, user?.displayName)} />;
  else greeting = <span className="bd-sk" style={{ display: "block", height: 30, width: "min(560px,86%)" }} aria-hidden="true" />;

  let body: React.ReactNode;
  if (failed) {
    body = <LoadError message={errorText(budgetsQuery.error ?? trendsQuery.error)} onRetry={retry} />;
  } else if (monthLoading || !view) {
    body = <ShelvesSkeleton />;
  } else if (!plans.length) {
    body = <FirstRun suggestions={sug} onQuick={quickPlan} onPick={() => openCreate()} />;
  } else {
    const rb = rebalance(view);
    const note = transactionsQuery.data ? excludedNote(excludedIn(transactionsQuery.data, month)) : "";
    body = (
      <>
        {view.cur && view.noSpend && <p className="bd-nospend">Nothing has been spent yet this month. Plans fill up as purchases come in.</p>}
        <Shelves view={view} onOpen={openPlan} onMake={openCreate} />
        {rb && <RebalanceLine rb={rb} onApply={actions.applyRebalance} />}
        {note && <p className="bd-note">{note}</p>}
      </>
    );
  }

  const shown = sheet ? last.current : null;
  return (
    <>
      <div className="nd bd" ref={pageRef} data-busy={monthLoading}>
        {header(greeting, !failed && !!view && plans.length > 0)}
        <PageHint page="budgets" when={!failed && !!view && plans.length > 0} />
        {ruler}
        {body}
      </div>
      {createPortal(
        <div className="nd bd-layer">
          {shown && (
            <PlanSheet
              plan={shown.plan}
              view={shown.view}
              open={!!activePlan}
              tx={{ rows: transactionsQuery.data ?? null, failed: transactionsQuery.isError, retry: () => void transactionsQuery.refetch() }}
              onClose={closePlan}
              onExited={exited}
              onEdit={(focus) => setForm({ kind: "edit", plan: shown.plan, focus })}
              onDelete={async (p) => {
                await actions.deletePlan({ id: p.id, category: p.category, limit: p.limit });
                closePlan();
              }}
            />
          )}
          {form && <PlanForm target={form} categories={categories} actions={actions} onClose={() => setForm(null)} />}
        </div>,
        document.body,
      )}
    </>
  );
}

