import { ApiError, errorText } from "../api/errors";
import { CategorySelect } from "../components/CategorySelect";
import { BudgetsEmptyIllustration } from "../components/illustrations";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { Button, Card, EmptyState, ListReveal, Modal, StatDisplay, showError, showSuccess } from "../components";
import type { Budget } from "../types/transaction";
import { formatCents, parseRupeesToCents } from "../utils/money";

type MonthlyTrends = {
  month: string;
  spentCents: number;
  receivedCents: number;
  byCategory: { category: string; totalCents: number }[];
  hasData: boolean;
};

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

function spentFor(category: string, trends: MonthlyTrends): number {
  return trends.byCategory.find((c) => c.category === category)?.totalCents ?? 0;
}

function CreateBudgetForm({ onDone, extraCategories }: { onDone: () => void; extraCategories: string[] }) {
  const [category, setCategory] = useState("Uncategorized");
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
      <label className="flex flex-col gap-1">
        <span className="font-body text-[13px] font-semibold text-text-secondary">Category</span>
        <CategorySelect aria-label="Category" value={category} onChange={setCategory} extraCategories={extraCategories} />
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
      <Button variant="primary" onClick={handleSave}>
        Save
      </Button>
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
    <div className="flex items-center gap-2">
      <label className="sr-only" htmlFor={`limit-${budget.id}`}>
        {`Edit limit for ${budget.category}`}
      </label>
      <input
        id={`limit-${budget.id}`}
        aria-label={`Edit limit for ${budget.category}`}
        className="rounded-sm border border-mid-grey px-2 py-1 text-[13px]"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      {mutation.isError && <p role="alert" className="text-sm text-danger">{errorText(mutation.error)}</p>}
      <button
        type="button"
        className="rounded-sm bg-accent px-3 py-1 text-[13px] font-semibold text-[var(--color-on-accent,#1e141e)]"
        onClick={() => mutation.mutate()}
      >
        Save
      </button>
    </div>
  );
}

function BudgetRow({ budget, trends }: { budget: Budget; trends: MonthlyTrends }) {
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const queryClient = useQueryClient();

  const spent = spentFor(budget.category, trends);
  const pct = budget.limitAmount > 0 ? Math.round((spent / budget.limitAmount) * 100) : 0;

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
    <Card>
      <div className="flex items-center justify-between">
        {editing ? (
          <LimitEditor budget={budget} onDone={() => setEditing(false)} />
        ) : (
          <button type="button" onClick={() => setEditing(true)} className="text-left">
            <StatDisplay
              label={budget.category}
              value={`${formatCents(spent)} / ${formatCents(budget.limitAmount)}`}
              trailingIcon={<span className="font-body text-[15px] font-semibold">{pct}%</span>}
            />
          </button>
        )}
        <button
          type="button"
          className="rounded-sm border border-mid-grey px-3 py-1 text-[13px]"
          onClick={() => setConfirmingDelete(true)}
        >
          Delete
        </button>
      </div>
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

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="font-body text-[20px] font-semibold">Budgets</h1>
        <Button variant="primary" onClick={() => setCreating(true)}>
          Create budget
        </Button>
      </div>

      {creating && (
        <Card>
          <CreateBudgetForm onDone={() => setCreating(false)} extraCategories={budgetsList.map(budget => budget.category)} />
        </Card>
      )}

      {budgetsList.length === 0 ? (
        <div className="flex min-h-[55vh] items-center justify-center">
          <EmptyState icon={<BudgetsEmptyIllustration />} message="No budgets yet." />
        </div>
      ) : (
        <ListReveal items={budgetsList.map((b) => (
            <BudgetRow key={b.id} budget={b} trends={trends} />
          ))} />
      )}
    </div>
  );
}
