import { ApiError, errorText } from "../api/errors";
import { CategorySelect } from "../components/CategorySelect";
import { BudgetsEmptyIllustration } from "../components/illustrations";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { Button, Card, EmptyState, Modal, showError, showSuccess } from "../components";
import type { Budget } from "../types/transaction";
import { formatCents, parseRupeesToCents } from "../utils/money";
import { artSrc, categoryArt } from "../components/dashboard/model";
import { PlusIcon } from "../components/icons";

type MonthlyTrends = {
  month: string;
  spentCents: number;
  receivedCents: number;
  byCategory: { category: string; totalCents: number }[];
  hasData: boolean;
};

// Fixed hues (not palette tokens) so every segment stays visible in dark mode.
const SEGMENT_COLORS = ["#ff5018", "#c4b8ff", "#ffc6d4", "#9048c4", "#8c8085", "#ffab8c"];

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

function spentFor(category: string, trends: MonthlyTrends): number {
  return trends.byCategory.find((c) => c.category === category)?.totalCents ?? 0;
}

function monthTitle(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en", { month: "long", timeZone: "UTC" });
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
    <div className="flex flex-col gap-3">
      <h2 className="font-display text-[18px] font-semibold text-text-primary">Add a category plan</h2>
      <label className="flex flex-col gap-1">
        <span className="font-body text-[13px] font-semibold text-text-secondary">Category</span>
        <CategorySelect aria-label="Category" value={category} onChange={setCategory} extraCategories={[...extraCategories, initialCategory]} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-body text-[13px] font-semibold text-text-secondary">Limit (Rs.)</span>
        <input
          aria-label="Limit" placeholder="e.g. 10000"
          type="text"
          inputMode="numeric"
          className="rounded-sm border border-mid-grey px-3 py-2"
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
        />
      </label>
      {clientError && <p className="font-body text-[13px] text-danger">{clientError}</p>}
      <div className="flex gap-2">
        <Button variant="primary" onClick={handleSave}>
          Save
        </Button>
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function LimitEditor({ budget, onDone }: { budget: Budget; onDone: () => void }) {
  const [value, setValue] = useState(String(budget.limitAmount / 100));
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
    <div className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`limit-${budget.id}`}>
        {`Edit limit for ${budget.category}`}
      </label>
      <input
        id={`limit-${budget.id}`}
        aria-label={`Edit limit for ${budget.category}`}
        className="min-h-[40px] rounded-sm border border-mid-grey bg-bg-surface px-3 text-[14px] text-text-primary"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <button
        type="button"
        className="min-h-[40px] rounded-sm bg-accent px-4 text-[13px] font-semibold text-[var(--color-on-accent,#1e141e)]"
        onClick={() => mutation.mutate()}
      >
        Save
      </button>
      <button type="button" className="min-h-[40px] px-2 text-[13px] text-text-secondary underline" onClick={onDone}>
        Cancel
      </button>
      {mutation.isError && <p role="alert" className="w-full text-sm text-danger">{errorText(mutation.error)}</p>}
    </div>
  );
}

function Meter({ spent, limit }: { spent: number; limit: number }) {
  const ratio = limit > 0 ? spent / limit : 0;
  return (
    <span className="block h-1.5 overflow-hidden rounded-full bg-mid-grey" aria-hidden="true">
      <i
        className={`block h-full origin-left rounded-full transition-transform duration-[400ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${ratio > 1 ? "bg-danger" : "bg-accent"}`}
        style={{ transform: `scaleX(${Math.max(0.001, Math.min(1, ratio))})` }}
      />
    </span>
  );
}

function BudgetCard({ budget, trends, color, open, onToggle }: { budget: Budget; trends: MonthlyTrends; color: string; open: boolean; onToggle: () => void }) {
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const queryClient = useQueryClient();

  const spent = spentFor(budget.category, trends);
  const pct = budget.limitAmount > 0 ? Math.round((spent / budget.limitAmount) * 100) : 0;
  const left = budget.limitAmount - spent;

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const args = { param: { id: String(budget.id) } };
      const res = await apiClient.budgets[":id"].$delete(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
    },
    onSuccess: () => {
      showSuccess("Budget deleted");
      queryClient.invalidateQueries({ queryKey: ["budgets"] });
      setConfirmingDelete(false);
    },
    onError: (err) => showError(errorText(err)),
  });

  return (
    <Card className="flex flex-col gap-3" data-budget-id={budget.id}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full flex-col gap-2 text-left transition-transform duration-150 active:scale-[0.99]"
      >
        <span className="flex items-center gap-3">
          <img src={artSrc(categoryArt(budget.category))} alt="" draggable={false} className="h-14 w-14 shrink-0 object-contain" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />
              <strong className="break-words font-body text-[16px] text-text-primary">{budget.category}</strong>
            </span>
            <span className="font-body text-[14px] text-text-secondary">
              {formatCents(Math.abs(left))} {left >= 0 ? "left" : "above plan"}, {pct}% used
            </span>
          </span>
        </span>
        <Meter spent={spent} limit={budget.limitAmount} />
        <small className="font-body text-[13px] text-text-secondary">
          {formatCents(spent)} spent of {formatCents(budget.limitAmount)} plan
        </small>
      </button>

      {open && (
        <div className="flex flex-col gap-3 border-t border-border pt-3">
          {editing ? (
            <LimitEditor budget={budget} onDone={() => setEditing(false)} />
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="min-h-[40px] rounded-sm border border-border px-4 font-body text-[13px] font-semibold text-text-primary"
                onClick={() => setEditing(true)}
              >
                Change plan
              </button>
              <button
                type="button"
                className="min-h-[40px] rounded-sm border border-border px-4 font-body text-[13px] font-semibold text-text-primary"
                onClick={() => setConfirmingDelete(true)}
              >
                Delete
              </button>
            </div>
          )}
        </div>
      )}

      <Modal open={confirmingDelete} onClose={() => setConfirmingDelete(false)}>
        <div className="flex flex-col gap-4">
          <p className="font-body text-[15px]">Delete the {budget.category} budget?</p>
          {deleteMutation.isError && <p role="alert" className="text-sm text-danger">{errorText(deleteMutation.error)}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded-sm bg-hot-red px-4 py-2 text-[13px] font-semibold text-hyper-white"
              onClick={() => deleteMutation.mutate()}
            >
              Confirm
            </button>
            <button
              type="button"
              className="rounded-sm border border-mid-grey px-4 py-2 text-[13px]"
              onClick={() => setConfirmingDelete(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}

export function Budgets() {
  const [creating, setCreating] = useState(false);
  const [createFor, setCreateFor] = useState<string | undefined>(undefined);
  const [openId, setOpenId] = useState<number | null>(null);
  const month = currentMonth();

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

  useEffect(() => {
    if (budgetsQuery.isError) showError(errorText(budgetsQuery.error));
  }, [budgetsQuery.isError, budgetsQuery.error]);

  useEffect(() => {
    if (trendsQuery.isError) showError(errorText(trendsQuery.error));
  }, [trendsQuery.isError, trendsQuery.error]);

  if (budgetsQuery.isPending || trendsQuery.isPending) {
    return (
      <div data-testid="budgets-skeleton" className="flex flex-col gap-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-16 animate-pulse rounded-xl bg-mid-grey" />
        ))}
      </div>
    );
  }

  if (budgetsQuery.isError || trendsQuery.isError) {
    return (
      <div className="flex flex-col items-center gap-4 p-8 text-center">
        <p className="font-body text-[18px] text-text-secondary">{errorText(budgetsQuery.error ?? trendsQuery.error)}</p>
        <button
          type="button"
          className="rounded-md bg-accent px-6 py-3 font-body text-[15px] font-semibold text-[var(--color-on-accent,#1e141e)]"
          onClick={() => {
            budgetsQuery.refetch();
            trendsQuery.refetch();
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  const budgetsList = budgetsQuery.data!;
  const trends = trendsQuery.data!;
  const monthly = budgetsList.filter((b) => b.periodType === "monthly" || !b.periodType);
  const planned = monthly.reduce((n, b) => n + b.limitAmount, 0);
  const plannedSpent = monthly.reduce((n, b) => n + spentFor(b.category, trends), 0);
  const left = planned - plannedSpent;
  const unplanned = trends.byCategory.filter((c) => c.totalCents > 0 && !budgetsList.some((b) => b.category === c.category));
  const today = new Date();
  const dayOf = today.getUTCDate();
  const daysInMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).getUTCDate();

  const openCreate = (category?: string) => {
    setCreateFor(category);
    setCreating(true);
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-body text-[20px] font-semibold">Budgets</h1>
          <p className="mt-1 font-body text-[14px] text-text-secondary">Give each category a plan. Change it as life happens.</p>
        </div>
        <Button variant="primary" onClick={() => openCreate()}>
          <PlusIcon aria-hidden="true" className="mr-2 inline h-4 w-4 align-[-3px]" />
          Create budget
        </Button>
      </div>

      {creating && (
        <Card>
          <CreateBudgetForm
            key={createFor ?? "new"}
            onDone={() => setCreating(false)}
            extraCategories={budgetsList.map((budget) => budget.category)}
            initialCategory={createFor}
          />
        </Card>
      )}

      {budgetsList.length === 0 ? (
        <div className="flex min-h-[55vh] items-center justify-center">
          <EmptyState icon={<BudgetsEmptyIllustration />} message="No budgets yet." />
        </div>
      ) : (
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-12">
          <div className="flex min-w-0 flex-col gap-6">
            <section aria-label="Your plan for the month" className="grid items-center gap-4 rounded-xl border border-border bg-bg-surface p-6 sm:grid-cols-[minmax(0,1fr)_170px]">
              <div className="min-w-0">
              <h2 className="font-display text-[clamp(22px,2.2vw,32px)] font-semibold leading-tight text-text-primary">Your plan for {monthTitle(month)}.</h2>
              <p className="mt-3 font-display text-[clamp(30px,3.2vw,48px)] font-medium leading-tight tabular-nums text-text-primary">{formatCents(planned)}</p>
              <p className="mt-1 font-body text-[14px] text-text-secondary">planned &middot; {formatCents(plannedSpent)} captured spending in these plans</p>
              {planned > 0 && (
                <div className="mt-5 flex h-3 gap-1 overflow-hidden rounded-full" role="img" aria-label={`Plan split across ${monthly.length} categories`}>
                  {monthly.map((b, i) => (
                    <button
                      key={b.id}
                      type="button"
                      tabIndex={-1}
                      aria-hidden="true"
                      onClick={() => setOpenId(openId === b.id ? null : b.id)}
                      className="h-full min-w-[6px] rounded-full"
                      style={{ flexGrow: b.limitAmount, flexBasis: 0, background: SEGMENT_COLORS[i % SEGMENT_COLORS.length] }}
                    />
                  ))}
                </div>
              )}
              </div>
              <img src={artSrc("budget-buffer")} alt="" draggable={false} className="hidden h-auto w-full max-w-[170px] justify-self-center sm:block" />
            </section>

            <section aria-label="Category plans" className="grid gap-4 sm:grid-cols-2">
              {monthly.map((b, i) => (
                <BudgetCard
                  key={b.id}
                  budget={b}
                  trends={trends}
                  color={SEGMENT_COLORS[i % SEGMENT_COLORS.length]}
                  open={openId === b.id}
                  onToggle={() => setOpenId(openId === b.id ? null : b.id)}
                />
              ))}
            </section>

            {unplanned.length > 0 && (
              <section aria-label="Spending outside a plan" className="rounded-xl border border-border p-5">
                <h2 className="font-display text-[16px] font-semibold text-text-primary">Not in a plan yet</h2>
                <p className="mt-1 font-body text-[13px] text-text-secondary">Captured this month, but not covered by any category plan.</p>
                <ul className="mt-3 flex flex-col">
                  {unplanned.map((c) => (
                    <li key={c.category} className="flex items-center justify-between gap-3 border-b border-border py-2.5 last:border-b-0">
                      <span className="flex min-w-0 items-center gap-3 font-body text-[14px] text-text-primary">
                        <img src={artSrc(categoryArt(c.category))} alt="" draggable={false} className="h-10 w-10 shrink-0 object-contain" />
                        <span className="break-words">
                          {c.category} <span className="text-text-secondary">&middot; {formatCents(c.totalCents)}</span>
                        </span>
                      </span>
                      <button
                        type="button"
                        className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-sm border border-border px-3 font-body text-[13px] font-semibold text-text-primary"
                        onClick={() => openCreate(c.category)}
                      >
                        <PlusIcon aria-hidden="true" className="h-3.5 w-3.5" />
                        Add a plan
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          <section aria-label="The month in context" className="border-t border-border pt-6 lg:sticky lg:top-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-2">
            <h2 className="font-display text-[18px] font-semibold text-text-primary">The month, in context.</h2>
            <dl className="mt-4 flex flex-col gap-3 font-body text-[14px]">
              <div className="flex justify-between gap-3">
                <dt className="text-text-secondary">Total planned</dt>
                <dd className="font-semibold tabular-nums text-text-primary">{formatCents(planned)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-text-secondary">Spent in plans</dt>
                <dd className="font-semibold tabular-nums text-text-primary">{formatCents(plannedSpent)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-text-secondary">{left >= 0 ? "Left in plans" : "Above plans by"}</dt>
                <dd className="font-semibold tabular-nums text-text-primary">{formatCents(Math.abs(left))}</dd>
              </div>
            </dl>
            <div className="mt-5">
              <p className="font-body text-[13px] text-text-secondary">Day {dayOf} of {daysInMonth}</p>
              <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-mid-grey" aria-hidden="true">
                <i className="block h-full origin-left rounded-full bg-[#c4b8ff]" style={{ transform: `scaleX(${dayOf / daysInMonth})` }} />
              </span>
            </div>
            <p className="mt-4 font-body text-[13px] leading-relaxed text-text-secondary">A plan is a guide, not a promise. Spending rarely happens evenly through the month.</p>
          </section>
        </div>
      )}
    </div>
  );
}
