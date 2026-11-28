import { ApiError, errorText } from "../api/errors";
import { CategorySelect } from "../components/CategorySelect";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { showError, showSuccess } from "../components";
import { Art, BusyBlock, DraftDrawer, EmptyBlock, ErrorBlock } from "../components/draft";
import type { Budget, Transaction } from "../types/transaction";
import { formatCents, parseRupeesToCents } from "../utils/money";
import { maskAccountNumbers } from "../utils/mask";
import { categoryArt, shiftMonth } from "../components/dashboard/model";

type MonthlyTrends = {
  month: string;
  spentCents: number;
  receivedCents: number;
  byCategory: { category: string; totalCents: number }[];
  hasData: boolean;
};

// The draft's segment colours. The blackberry one is swapped for a light tone in
// dark mode by the theme layer.
const SEGMENT_COLORS = ["#c4b8ff", "#381d2a", "#ffc6d4", "#d9d2d5", "#ff5018"];

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

function spentFor(category: string, trends: MonthlyTrends): number {
  return trends.byCategory.find((c) => c.category === category)?.totalCents ?? 0;
}

const monthName = (month: string, short = false) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en", { month: short ? "short" : "long", timeZone: "UTC" });

const SOURCE_LABEL: Record<Transaction["source"], string> = { gmail_email: "NayaPay email", statement_import: "Statement", manual_missed: "Typed by you" };
const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function Meter({ spent, limit }: { spent: number; limit: number }) {
  const ratio = limit > 0 ? spent / limit : 0;
  const state = ratio > 1 ? "over" : ratio > 0.9 ? "close" : "";
  return (
    <div className={`meter ${state}`} role="img" aria-label={`${formatCents(spent)} spent of plan; ${formatCents(limit)} planned`}>
      <i style={{ transform: `scaleX(${Math.max(0.001, Math.min(1, ratio))})` }} />
    </div>
  );
}

function CreateBudgetForm({ onDone, extraCategories, initialCategory = "Uncategorized" }: { onDone: () => void; extraCategories: string[]; initialCategory?: string }) {
  const [category, setCategory] = useState(initialCategory);
  const [limit, setLimit] = useState("");
  const [clientError, setClientError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async () => {
      const limitAmount = parseRupeesToCents(limit);
      const args = { json: { category, limitAmount, periodType: "monthly" as const } };
      const res = await apiClient.budgets.$post(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
      return res.json();
    },
    onSuccess: () => {
      showSuccess("Budget created");
      queryClient.invalidateQueries({ queryKey: ["budgets"] });
      onDone();
    },
    onError: (err: Error) => {
      setClientError(errorText(err));
      showError(errorText(err));
    },
  });

  function handleSave() {
    const limitAmount = parseRupeesToCents(limit);
    // Client-side pre-submit check for a positive limit.
    if (!Number.isInteger(limitAmount) || limitAmount <= 0) {
      setClientError("Enter a limit greater than zero.");
      return;
    }
    setClientError(null);
    mutation.mutate();
  }

  return (
    <form className="form-grid" onSubmit={(e) => { e.preventDefault(); handleSave(); }} noValidate>
      <label>
        Category
        <CategorySelect aria-label="Category" value={category} onChange={setCategory} extraCategories={[...extraCategories, initialCategory]} />
      </label>
      <label>
        Monthly plan (Rs.)
        <input aria-label="Monthly plan" placeholder="e.g. 10000" type="text" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} />
      </label>
      <p className="form-error" role="alert">{clientError}</p>
      <div className="actions">
        <button type="submit" className="primary">Save plan</button>
        <button type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function LimitEditor({ budget, onDone }: { budget: Budget; onDone: () => void }) {
  const [value, setValue] = useState(String(budget.limitAmount / 100));
  const [clientError, setClientError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async () => {
      const limitAmount = parseRupeesToCents(value);
      const args = { param: { id: String(budget.id) }, json: { limitAmount } };
      const res = await apiClient.budgets[":id"].$patch(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
      return res.json();
    },
    onSuccess: () => {
      showSuccess("Budget updated");
      queryClient.invalidateQueries({ queryKey: ["budgets"] });
      onDone();
    },
    onError: (err) => showError(errorText(err)),
  });

  return (
    <form
      className="form-grid"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const cents = parseRupeesToCents(value);
        if (!Number.isInteger(cents) || cents <= 0) {
          setClientError("Enter a limit greater than zero.");
          return;
        }
        setClientError(null);
        mutation.mutate();
      }}
    >
      <label>
        Monthly plan (Rs.)
        <input aria-label={`Edit limit for ${budget.category}`} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
      </label>
      <p className="form-error" role="alert">{clientError ?? (mutation.isError ? errorText(mutation.error) : "")}</p>
      <div className="actions">
        <button type="submit" className="primary">Save plan</button>
        <button type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function PlanDetail({ budget, month, trends, transactions, onClose }: { budget: Budget; month: string; trends: MonthlyTrends; transactions: Transaction[]; onClose: () => void }) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const queryClient = useQueryClient();
  const spent = spentFor(budget.category, trends);

  const last3 = [shiftMonth(month, -2), shiftMonth(month, -1), month];
  const history = useQueries({
    queries: last3.map((m) => ({
      queryKey: ["trends", m],
      queryFn: async () => {
        const res = await apiClient.trends.$get({ query: { month: m } });
        if (!res.ok) throw await ApiError.fromResponse(res);
        return (await res.json()) as MonthlyTrends;
      },
    })),
  });
  const scale = Math.max(budget.limitAmount, ...history.map((q) => (q.data ? spentFor(budget.category, q.data) : 0)), 1);

  const purchases = transactions
    .filter((t) => t.category === budget.category && t.date.slice(0, 7) === month && t.reviewStatus === "committed" && t.dedupResolution !== "discarded" && t.amount < 0)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 12);

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const args = { param: { id: String(budget.id) } };
      const res = await apiClient.budgets[":id"].$delete(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
    },
    onSuccess: () => {
      showSuccess("Budget deleted");
      queryClient.invalidateQueries({ queryKey: ["budgets"] });
      onClose();
    },
    onError: (err) => showError(errorText(err)),
  });

  return (
    <>
      <div className="row">
        <h2>{budget.category}</h2>
        <button type="button" aria-label={`Close ${budget.category} plan`} onClick={onClose}>Close</button>
      </div>
      <div className="detail-content">
        <p>{formatCents(spent)} captured spending · {formatCents(budget.limitAmount)} planned.</p>
        <LimitEditor budget={budget} onDone={onClose} />

        <h3>This month’s purchases</h3>
        {purchases.length ? (
          <div className="purchases">
            {purchases.map((t) => (
              <div key={t.id} className="purchase-line">
                <span>{t.source === "statement_import" ? maskAccountNumbers(t.vendorRaw) : t.vendorRaw}<small>{shortDate(t.date)} · {SOURCE_LABEL[t.source]}</small></span>
                <b>{formatCents(Math.abs(t.amount))}</b>
              </div>
            ))}
          </div>
        ) : <p>No captured purchases here yet.</p>}

        <h3>Last three months</h3>
        <p className="support">Plan in grey · spent in violet. Rupees, same scale in every month.</p>
        {last3.map((m, i) => {
          const actual = history[i].data ? spentFor(budget.category, history[i].data!) : 0;
          return (
            <div key={m} className="history-row">
              <span>{monthName(m, true)}</span>
              <div><small>Plan {formatCents(budget.limitAmount)}</small><div className="mini-bar plan" style={{ width: `${Math.min(100, (budget.limitAmount / scale) * 100)}%` }} /></div>
              <div><small>Spent {formatCents(actual)}</small><div className="mini-bar" style={{ width: `${Math.min(100, (actual / scale) * 100)}%` }} /></div>
            </div>
          );
        })}
        <p className="support">Plans are the same every month, so earlier months compare against today’s plan.</p>

        {confirmingDelete ? (
          <div className="notice" role="alertdialog" aria-label={`Delete the ${budget.category} budget`}>
            <p>Delete the {budget.category} budget?</p>
            <p className="form-error" role="alert">{deleteMutation.isError ? errorText(deleteMutation.error) : ""}</p>
            <div className="actions">
              <button type="button" className="danger solid" onClick={() => deleteMutation.mutate()}>Confirm</button>
              <button type="button" onClick={() => setConfirmingDelete(false)}>Cancel</button>
            </div>
          </div>
        ) : (
          <button type="button" className="danger" onClick={() => setConfirmingDelete(true)}>Delete this plan</button>
        )}
      </div>
    </>
  );
}

export function Budgets() {
  const [creating, setCreating] = useState(false);
  const [createFor, setCreateFor] = useState<string | undefined>(undefined);
  const [openId, setOpenId] = useState<number | null>(null);
  const today = currentMonth();
  const [month, setMonth] = useState(today);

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
    // Keep the last month on screen while the next one loads, so the page doesn't flash.
    placeholderData: (previous) => previous,
  });

  // Same list the Transactions page reads; only used for the purchases inside a plan.
  const transactionsQuery = useQuery({
    queryKey: ["transactions"],
    queryFn: async () => {
      const res = await apiClient.transactions.$get({ query: {} });
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as Transaction[];
    },
  });

  useEffect(() => {
    if (budgetsQuery.isError) showError(errorText(budgetsQuery.error));
  }, [budgetsQuery.isError, budgetsQuery.error]);

  useEffect(() => {
    if (trendsQuery.isError) showError(errorText(trendsQuery.error));
  }, [trendsQuery.isError, trendsQuery.error]);

  const months = useMemo(() => [-5, -4, -3, -2, -1, 0].map((d) => shiftMonth(today, d)), [today]);

  const header = (hideAdd: boolean) => (
    <header className="page-header">
      <div>
        <h1>A little room for what matters.</h1>
        <p>Give each category a plan. Change it as life happens.</p>
      </div>
      <div className="header-actions">
        <Link className="btn" to="/log-transaction">+ Add transaction</Link>
        {!hideAdd && <button type="button" className="primary" onClick={() => { setCreateFor(undefined); setCreating(true); }}>Add a plan</button>}
      </div>
    </header>
  );

  if (budgetsQuery.isPending || (trendsQuery.isPending && !trendsQuery.data)) {
    return (
      <div className="dp dpB">
        {header(true)}
        <BusyBlock testId="budgets-skeleton" title="Getting your captured details." copy="No figures are shown until your data is ready." />
      </div>
    );
  }

  if (budgetsQuery.isError || (trendsQuery.isError && !trendsQuery.data)) {
    return (
      <div className="dp dpB">
        {header(true)}
        <ErrorBlock
          title={"We could not load your budgets."}
          message={errorText(budgetsQuery.error ?? trendsQuery.error)}
          onRetry={() => { budgetsQuery.refetch(); trendsQuery.refetch(); }}
        />
      </div>
    );
  }

  const budgetsList = budgetsQuery.data!;
  const trends = trendsQuery.data!;
  const monthly = budgetsList.filter((b) => b.periodType === "monthly" || !b.periodType);
  const planned = monthly.reduce((n, b) => n + b.limitAmount, 0);
  const unplanned = trends.byCategory.filter((c) => c.totalCents > 0 && !budgetsList.some((b) => b.category === c.category));
  const now = new Date();
  const isCurrent = month === today;
  const dayOf = now.getUTCDate();
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const forecast = isCurrent && dayOf > 0 ? Math.round((trends.spentCents / dayOf) * daysInMonth) : trends.spentCents;
  const openBudget = monthly.find((b) => b.id === openId) ?? null;

  const openCreate = (category?: string) => {
    setCreateFor(category);
    setCreating(true);
  };

  const createDrawer = (
    <DraftDrawer className="drawer" open={creating} label="Add a plan" onClose={() => setCreating(false)}>
      <div className="row">
        <h2>Add a plan</h2>
        <button type="button" onClick={() => setCreating(false)}>Close</button>
      </div>
      <CreateBudgetForm
        key={createFor ?? "new"}
        onDone={() => setCreating(false)}
        extraCategories={budgetsList.map((budget) => budget.category)}
        initialCategory={createFor}
      />
    </DraftDrawer>
  );

  if (budgetsList.length === 0) {
    return (
      <div className="dp dpB">
        {header(true)}
        <EmptyBlock title="Start with a plan that fits." copy="There are no category plans yet. Captured spending is separate from your saved plans." art="budget-buffer">
          <button type="button" className="primary" onClick={() => openCreate()}>Add a plan</button>
        </EmptyBlock>
        {createDrawer}
      </div>
    );
  }

  return (
    <div className="dp dpB">
      {header(false)}

      <nav className="month-rail" aria-label="Month">
        <span>{month.slice(0, 4)}</span>
        {months.map((m) => (
          <button key={m} type="button" aria-pressed={m === month} onClick={() => setMonth(m)}>{monthName(m, true)}</button>
        ))}
      </nav>

      <div className="workspace">
        <div>
          <section className="answer" aria-label="Your plan for the month">
            <h2>Your plan for {monthName(month)}.</h2>
            <div className="big">{formatCents(planned)}</div>
            <p>planned · {formatCents(trends.spentCents)} captured spending</p>
            {planned > 0 && (
              <>
                <div className="segmented" aria-label="Explore category plan">
                  {monthly.map((b, i) => (
                    <button
                      key={b.id}
                      type="button"
                      style={{ ["--share" as string]: b.limitAmount, ["--segment" as string]: SEGMENT_COLORS[i % SEGMENT_COLORS.length] }}
                      aria-label={`${b.category}: ${formatCents(b.limitAmount)} planned`}
                      onClick={() => setOpenId(b.id)}
                    />
                  ))}
                </div>
                <div className="legend">
                  {monthly.map((b, i) => (
                    <button key={b.id} type="button" style={{ ["--segment" as string]: SEGMENT_COLORS[i % SEGMENT_COLORS.length] }} onClick={() => setOpenId(b.id)}>
                      <i />{b.category}
                    </button>
                  ))}
                </div>
              </>
            )}
          </section>

          <section className="two-grid" aria-label="Category plans">
            {monthly.map((b) => {
              const spent = spentFor(b.category, trends);
              const pct = b.limitAmount > 0 ? Math.round((spent / b.limitAmount) * 100) : 0;
              const left = b.limitAmount - spent;
              return (
                <button key={b.id} type="button" className="plan-card" data-budget-id={b.id} onClick={() => setOpenId(b.id)}>
                  <Art name={categoryArt(b.category)} className="spot" />
                  <strong>{b.category}</strong>
                  <p>{formatCents(Math.abs(left))} {left >= 0 ? "left" : "above plan"}, {pct}% used</p>
                  <Meter spent={spent} limit={b.limitAmount} />
                  <small>{formatCents(spent)} spent of {formatCents(b.limitAmount)} plan</small>
                </button>
              );
            })}
          </section>

          {unplanned.length > 0 && (
            <section className="section-gap" aria-label="Spending outside a plan">
              <h3>Not in a plan yet</h3>
              <p className="support">Captured this month, but not covered by any category plan.</p>
              <div className="purchases">
                {unplanned.map((c) => (
                  <div key={c.category} className="purchase-line">
                    <span>{c.category}<small>{formatCents(c.totalCents)}</small></span>
                    <button type="button" onClick={() => openCreate(c.category)}>Add a plan</button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        <aside className="quiet-panel" aria-label="The month in context">
          <Art name="budget-buffer" />
          <h2>The month, in context.</h2>
          <dl className="figures">
            <div><dt>Total planned</dt><dd>{formatCents(planned)}</dd></div>
            <div><dt>Captured spending</dt><dd>{formatCents(trends.spentCents)}</dd></div>
            <div><dt>{isCurrent ? "Simple month-end forecast" : "Month total"}</dt><dd>{formatCents(forecast)}</dd></div>
          </dl>
          {isCurrent && <p>Forecast assumes the first {dayOf} days repeat at the same daily rate. It is an estimate, not a promise.</p>}
          <p className="support">Pending review and duplicate candidates are excluded. Plans are monthly.</p>
        </aside>
      </div>

      <DraftDrawer className="drawer" open={openBudget !== null} label={openBudget ? `${openBudget.category} plan` : "Plan"} onClose={() => setOpenId(null)}>
        {openBudget && (
          <PlanDetail
            key={openBudget.id}
            budget={openBudget}
            month={month}
            trends={trends}
            transactions={transactionsQuery.data ?? []}
            onClose={() => setOpenId(null)}
          />
        )}
      </DraftDrawer>
      {createDrawer}
    </div>
  );
}
