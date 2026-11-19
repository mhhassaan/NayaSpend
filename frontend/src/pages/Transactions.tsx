import { ApiError, errorText } from "../api/errors";
import { motion, useReducedMotion } from "motion/react";
import { TransactionDetailPanel } from "../components/TransactionDetailPanel";
import { TransactionsEmptyIllustration } from "../components/illustrations";
import { useEffect, useMemo, useState } from "react";
import { NavLink } from "react-router-dom";
import { PlusIcon, StatementUploadIcon } from "../components/icons";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { Button, EmptyState, showError } from "../components";
import { MerchantMark } from "../components/MerchantMark";
import type { Transaction } from "../types/transaction";
import { formatCents } from "../utils/money";
import { maskAccountNumbers } from "../utils/mask";

// A statement-sourced vendorRaw is the statement's own Description column,
// which can carry an account number or IBAN verbatim -- mask it here
// (and everywhere outside the upload's own flow), never on the page the
// user views right after uploading.
function displayVendor(transaction: Transaction): string {
  return transaction.source === "statement_import" ? maskAccountNumbers(transaction.vendorRaw) : transaction.vendorRaw;
}

const SOURCE_LABEL: Record<Transaction["source"], string> = {
  gmail_email: "NayaPay email",
  statement_import: "Statement",
  manual_missed: "Typed by you",
};

// Pending and discarded rows stay visible in the feed but are left out of the
// month's totals until the person confirms them.
function isCounted(t: Transaction): boolean {
  return t.reviewStatus === "committed" && t.dedupResolution !== "discarded";
}

const monthOf = (t: Transaction) => t.date.slice(0, 7);

function monthLabel(key: string, short = false, withYear = false): string {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", short ? { month: "short", ...(withYear ? { year: "2-digit" } : {}), timeZone: "UTC" } : { month: "long", year: "numeric", timeZone: "UTC" });
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function dayLabel(date: string): string {
  const now = new Date();
  if (date === iso(now)) return "Today";
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (date === iso(y)) return "Yesterday";
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

function statusChips(t: Transaction): string[] {
  const chips: string[] = [];
  if (t.reviewStatus === "pending_review") chips.push("Needs review");
  if (t.dedupResolution === "pending") chips.push("Possible duplicate");
  else if (t.dedupResolution === "confirmed_distinct") chips.push("Separate purchase");
  else if (t.dedupResolution === "kept") chips.push("Duplicate kept");
  if (t.suggestion && t.suggestionStatus === "pending") chips.push("Suggested category");
  return chips;
}

function Amount({ cents }: { cents: number }) {
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap font-display text-[15px] font-medium tabular-nums text-text-primary">
      {cents !== 0 && <span aria-hidden="true">{cents < 0 ? "\u2212" : "+"}</span>}
      <span>{formatCents(Math.abs(cents))}</span>
    </span>
  );
}

function TransactionRow({ transaction, active, onOpen }: { transaction: Transaction; active: boolean; onOpen: (transaction: Transaction) => void }) {
  const chips = statusChips(transaction);
  const name = displayVendor(transaction);
  return (
    <li className={`flex items-center gap-3 border-b border-border px-2 py-3.5 last:border-b-0 ${active ? "rounded-md bg-light-purple" : ""}`}>
      <MerchantMark name={name} logoUrl={null} />
      <div className="min-w-0 flex-1">
        <p className="break-words font-body text-[15px] font-semibold text-text-primary">{name}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <button
            type="button"
            onClick={() => onOpen(transaction)}
            className="inline-flex min-h-[28px] items-center gap-1.5 rounded-full px-2.5 font-body text-[13px] text-text-secondary transition-transform duration-150 active:scale-[0.97] hover:bg-silver-frost"
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
            {transaction.category}
          </button>
          {chips.map((chip) => (
            <span key={chip} className="rounded-sm bg-light-purple px-2 py-0.5 font-body text-[12px] text-text-primary">
              {chip}
            </span>
          ))}
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <Amount cents={transaction.amount} />
        {transaction.reviewStatus === "pending_review" && (
          <button
            type="button"
            className="min-h-[32px] rounded-sm border border-border px-3 font-body text-[13px] font-semibold text-text-primary transition-transform duration-150 active:scale-[0.97] hover:bg-silver-frost"
            onClick={() => onOpen(transaction)}
          >
            Resolve
          </button>
        )}
      </div>
    </li>
  );
}

type Filters = { category: string; status: "" | "review" | "duplicate"; source: "" | Transaction["source"] };
const NO_FILTERS: Filters = { category: "", status: "", source: "" };

function matches(t: Transaction, search: string, f: Filters): boolean {
  const q = search.trim().toLowerCase();
  if (q) {
    const hay = [displayVendor(t), t.category, formatCents(Math.abs(t.amount)), String(Math.abs(t.amount) / 100)].join(" ").toLowerCase();
    if (!hay.includes(q)) return false;
  }
  if (f.category && t.category !== f.category) return false;
  if (f.status === "review" && t.reviewStatus !== "pending_review") return false;
  if (f.status === "duplicate" && t.dedupResolution !== "pending") return false;
  if (f.source && t.source !== f.source) return false;
  return true;
}

const selectClass = "min-h-[40px] rounded-sm border border-border bg-bg-surface px-3 font-body text-[14px] text-text-primary";
const PAGE = 60;

export function Transactions() {
  const [activeTransaction, setActiveTransaction] = useState<Transaction | null>(null);
  const reduceMotion = useReducedMotion();
  const [direction, setDirection] = useState<"All" | "Money out" | "Money in">("All");
  const [month, setMonth] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  const query = useQuery({
    queryKey: ["transactions"],
    queryFn: async () => {
      const res = await apiClient.transactions.$get({ query: {} });
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as Transaction[];
    },
  });

  useEffect(() => {
    if (query.isError) showError(errorText(query.error));
  }, [query.isError, query.error]);

  const transactions = query.data;
  const byDirection = useMemo(
    () => (transactions ?? []).filter((t) => (direction === "Money out" ? t.amount < 0 : direction === "Money in" ? t.amount > 0 : true)),
    [transactions, direction],
  );
  const months = useMemo(() => [...new Set(byDirection.map(monthOf))].sort().reverse(), [byDirection]);
  const activeMonth = month && months.includes(month) ? month : months[0];
  const inMonth = useMemo(() => byDirection.filter((t) => monthOf(t) === activeMonth), [byDirection, activeMonth]);
  const categories = useMemo(() => [...new Set((transactions ?? []).map((t) => t.category))].sort(), [transactions]);
  const visible = useMemo(
    () => inMonth.filter((t) => t.dedupResolution !== "discarded" && matches(t, search, filters)).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id),
    [inMonth, search, filters],
  );
  const pending = useMemo(() => (transactions ?? []).filter((t) => t.reviewStatus === "pending_review"), [transactions]);

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="font-body text-[20px] font-semibold">Transactions</h1>
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Transaction direction" className="flex flex-wrap gap-1">
          {(["All", "Money out", "Money in"] as const).map((label) => (
            <Button key={label} type="button" variant={direction === label ? "primary" : "secondary"}
              aria-pressed={direction === label} onClick={() => { setDirection(label); setLimit(PAGE); }} className="px-3 py-2">
              {label}
            </Button>
          ))}
        </div>
        <NavLink
          to="/statement-upload"
          className="flex items-center gap-2 rounded-sm border border-mid-grey bg-hyper-white px-4 py-2 font-body text-[15px] font-semibold text-blackberry"
        >
          <StatementUploadIcon aria-hidden="true" />
          Upload statement
        </NavLink>
        <NavLink
          to="/log-transaction"
          className="flex items-center gap-2 rounded-md bg-accent px-4 py-2 font-body text-[15px] font-semibold text-[var(--color-on-accent,#1e141e)]"
        >
          <PlusIcon />
          Log transaction
        </NavLink>
      </div>
    </div>
  );

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <div data-testid="transactions-skeleton" className="flex flex-col gap-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-xl bg-mid-grey" />
          ))}
        </div>
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <div className="flex flex-col items-center gap-4 p-8 text-center">
          <p className="font-body text-[18px] text-text-secondary">{errorText(query.error)}</p>
          <button
            type="button"
            className="rounded-md bg-accent px-6 py-3 font-body text-[15px] font-semibold text-[var(--color-on-accent,#1e141e)]"
            onClick={() => query.refetch()}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (byDirection.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <div className="flex min-h-[55vh] items-center justify-center">
          <EmptyState
            icon={<TransactionsEmptyIllustration />}
            message={(transactions ?? []).length === 0 || direction === "All"
              ? "No transactions yet."
              : direction === "Money out" ? "No outflow transactions yet." : "No inflow transactions yet."}
          />
        </div>
      </div>
    );
  }

  const spent = inMonth.filter((t) => isCounted(t) && t.amount < 0).reduce((n, t) => n - t.amount, 0);
  const received = inMonth.filter((t) => isCounted(t) && t.amount > 0).reduce((n, t) => n + t.amount, 0);
  const shown = visible.slice(0, limit);
  const days = [...new Set(shown.map((t) => t.date))];
  const activeFilterCount = Object.values(filters).filter(Boolean).length + (search.trim() ? 1 : 0);
  const clearAll = () => {
    setSearch("");
    setFilters(NO_FILTERS);
  };
  const open = activeTransaction ? (transactions ?? []).find((row) => row.id === activeTransaction.id) ?? activeTransaction : null;

  return (
    <div className="flex flex-col gap-6">
      {header}
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-10">
        <section aria-label="Transaction feed" className="min-w-0">
          <div className="pb-5">
            <h2 className="font-display text-[clamp(24px,2.4vw,36px)] font-semibold leading-tight text-text-primary">What went out this month?</h2>
            <p className="mt-2 font-display text-[clamp(30px,3.2vw,48px)] font-medium leading-tight tabular-nums text-text-primary">{formatCents(spent)}</p>
            <p className="mt-1 font-body text-[14px] text-text-secondary">Captured spending, {monthLabel(activeMonth)}</p>
          </div>

          {months.length > 1 && (
            <nav aria-label="Select month" className="mb-4 flex flex-wrap gap-2">
              {months.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={m === activeMonth}
                  onClick={() => { setMonth(m); setLimit(PAGE); }}
                  className="min-h-[36px] rounded-full border border-border px-4 font-body text-[14px] text-text-primary transition-transform duration-150 active:scale-[0.97] aria-pressed:border-transparent aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-[var(--color-on-accent,#1e141e)]"
                >
                  {monthLabel(m, true, m.slice(0, 4) !== months[0].slice(0, 4))}
                </button>
              ))}
            </nav>
          )}

          {pending.length > 0 && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-light-purple px-5 py-4">
              <div className="min-w-0">
                <p className="font-body text-[15px] font-semibold text-text-primary">
                  {pending.length === 1 ? "1 purchase needs a look" : `${pending.length} purchases need a look`}
                </p>
                <p className="font-body text-[13px] text-text-secondary">Each stays in the list, and out of the totals, until you confirm it.</p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTransaction(pending[0])}
                className="min-h-[40px] shrink-0 rounded-md bg-accent px-4 font-body text-[14px] font-semibold text-[var(--color-on-accent,#1e141e)] transition-transform duration-150 active:scale-[0.97]"
              >
                Review now
              </button>
            </div>
          )}

          <div className="mb-2 flex flex-col gap-3">
            <label className="sr-only" htmlFor="tx-search">Find a purchase</label>
            <input
              id="tx-search"
              type="search"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }}
              placeholder="Search merchant, amount or category"
              className="min-h-[48px] w-full rounded-lg border border-border bg-bg-surface px-4 font-body text-[16px] text-text-primary placeholder:text-text-secondary"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-expanded={filtersOpen}
                aria-controls="tx-filters"
                onClick={() => setFiltersOpen((v) => !v)}
                className="min-h-[36px] rounded-full border border-border px-4 font-body text-[14px] text-text-primary transition-transform duration-150 active:scale-[0.97]"
              >
                {filtersOpen ? "Hide filters" : "Filters"}
                {activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
              </button>
              {activeFilterCount > 0 && (
                <button type="button" onClick={clearAll} className="min-h-[36px] px-2 font-body text-[14px] text-text-secondary underline">
                  Clear all
                </button>
              )}
            </div>
            {filtersOpen && (
              <div id="tx-filters" className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-bg-surface p-4 sm:grid-cols-3">
                <label className="flex flex-col gap-1 font-body text-[13px] text-text-secondary">
                  Category
                  <select className={selectClass} value={filters.category} onChange={(e) => { setFilters({ ...filters, category: e.target.value }); setLimit(PAGE); }}>
                    <option value="">All</option>
                    {categories.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 font-body text-[13px] text-text-secondary">
                  Status
                  <select className={selectClass} value={filters.status} onChange={(e) => { setFilters({ ...filters, status: e.target.value as Filters["status"] }); setLimit(PAGE); }}>
                    <option value="">All</option>
                    <option value="review">Needs review</option>
                    <option value="duplicate">Possible duplicate</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 font-body text-[13px] text-text-secondary">
                  Source
                  <select className={selectClass} value={filters.source} onChange={(e) => { setFilters({ ...filters, source: e.target.value as Filters["source"] }); setLimit(PAGE); }}>
                    <option value="">All</option>
                    {(Object.keys(SOURCE_LABEL) as Transaction["source"][]).map((s) => (
                      <option key={s} value={s}>{SOURCE_LABEL[s]}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </div>

          {visible.length === 0 ? (
            <div className="mt-6 rounded-lg border border-border bg-bg-surface p-6">
              <h3 className="font-display text-[18px] font-semibold text-text-primary">No purchases match this view.</h3>
              <p className="mt-2 font-body text-[14px] text-text-secondary">Your search or filters are narrowing the list. Clear them to see {monthLabel(activeMonth)} again.</p>
              <button type="button" onClick={clearAll} className="mt-4 min-h-[40px] rounded-md border border-border px-4 font-body text-[14px] font-semibold text-text-primary">
                Clear filters
              </button>
            </div>
          ) : (
            days.map((day) => {
              const rows = shown.filter((t) => t.date === day);
              const daySpent = rows.filter((t) => isCounted(t) && t.amount < 0).reduce((n, t) => n - t.amount, 0);
              return (
                <section key={day} aria-label={dayLabel(day)} className="mt-4">
                  <div className="flex items-baseline justify-between gap-3 border-b border-border bg-bg-page py-2.5">
                    <h3 className="font-body text-[13px] font-semibold text-text-primary">{dayLabel(day)}</h3>
                    <span className="font-body text-[13px] text-text-secondary">Spent {formatCents(daySpent)}</span>
                  </div>
                  <ul>
                    {rows.map((t) => (
                      <TransactionRow key={t.id} transaction={t} active={open?.id === t.id} onOpen={setActiveTransaction} />
                    ))}
                  </ul>
                </section>
              );
            })
          )}

          {visible.length > limit ? (
            <button type="button" onClick={() => setLimit((n) => n + PAGE)} className="mt-6 min-h-[44px] rounded-md border border-border px-5 font-body text-[14px] font-semibold text-text-primary">
              Load earlier ({visible.length - limit} more)
            </button>
          ) : (
            visible.length > 0 && <p className="mt-6 font-body text-[13px] text-text-secondary">You're up to date for {monthLabel(activeMonth)}.</p>
          )}
        </section>

        {open ? (
          <motion.aside
            key="detail"
            aria-label="Transaction details"
            initial={reduceMotion ? false : { opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.23, 1, 0.32, 1] }}
            className="max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:max-h-[88dvh] max-lg:overflow-y-auto max-lg:rounded-t-xl max-lg:shadow-[0_-12px_40px_rgba(30,20,30,0.25)] lg:sticky lg:top-6 lg:self-start"
          >
            <TransactionDetailPanel transaction={open} onClose={() => setActiveTransaction(null)} />
          </motion.aside>
        ) : (
          <section aria-label="Month summary" className="h-fit border-t border-border pt-6 lg:sticky lg:top-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-2">
            <h2 className="font-display text-[18px] font-semibold text-text-primary">{monthLabel(activeMonth)}</h2>
            <p className="mt-3 font-display text-[22px] font-medium tabular-nums text-text-primary">Received {formatCents(received)}</p>
            <p className="mt-4 font-body text-[13px] leading-relaxed text-text-secondary">
              Open any row to see where it came from, change its category or add a note.
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
