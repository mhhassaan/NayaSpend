import { ApiError, errorText } from "../api/errors";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { showError, showSuccess } from "../components";
import { BusyBlock, DraftDrawer, EmptyBlock, ErrorBlock, Art } from "../components/draft";
import type { Bill } from "../types/transaction";
import { formatCents, parseRupeesToCents } from "../utils/money";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Check the due date before submitting by round-tripping through Date --
// the regex alone accepts calendar-impossible values like "2026-02-31".
function isValidIsoDate(date: string): boolean {
  if (!ISO_DATE_PATTERN.test(date)) return false;
  return new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
}

type BillFormState = { vendor: string; expectedAmount: string; expectedInterval: string; nextDueDate: string };

function validateBillForm(form: BillFormState): string | null {
  if (!form.vendor.trim()) return "Enter a vendor name.";
  const expectedAmountCents = parseRupeesToCents(form.expectedAmount);
  if (!Number.isFinite(expectedAmountCents) || expectedAmountCents <= 0) {
    return "Enter an expected amount greater than zero.";
  }
  if (!isValidIsoDate(form.nextDueDate)) {
    return "Enter a valid due date in YYYY-MM-DD format.";
  }
  if (!form.expectedInterval.trim()) return "Enter how often this bill repeats (e.g. monthly).";
  return null;
}

const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const monthLong = (y: number, m: number) => new Date(Date.UTC(y, m, 1)).toLocaleDateString("en", { month: "long", timeZone: "UTC" });
const monthShort = (y: number, m: number) => new Date(Date.UTC(y, m, 1)).toLocaleDateString("en", { month: "short", timeZone: "UTC" });
const shortDate = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
const addDays = (isoDate: string, n: number) => new Date(Date.parse(`${isoDate}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// How many months a free-text interval repeats after. Null means we cannot
// project it, so only the saved due date is placed on the calendar.
function monthStep(interval: string): number | null {
  const s = interval.toLowerCase();
  if (/year|annual/.test(s)) return 12;
  if (/quarter/.test(s)) return 3;
  if (/month/.test(s)) return 1;
  return null;
}

type Occurrence = { day: number; projected: boolean };

function occurrencesIn(bill: Bill, y: number, m: number): Occurrence[] {
  const [by, bm, bd] = bill.nextDueDate.split("-").map(Number);
  const start = by * 12 + (bm - 1);
  const here = y * 12 + m;
  if (here === start) return [{ day: bd, projected: false }];
  if (here < start) return [];
  if (/week/i.test(bill.expectedInterval)) {
    const first = Date.UTC(by, bm - 1, bd);
    const out: Occurrence[] = [];
    for (let d = 1; d <= daysInMonth(y, m); d++) {
      const diff = Math.round((Date.UTC(y, m, d) - first) / 86400000);
      if (diff > 0 && diff % 7 === 0) out.push({ day: d, projected: true });
    }
    return out;
  }
  const step = monthStep(bill.expectedInterval);
  if (step && (here - start) % step === 0) return [{ day: Math.min(bd, daysInMonth(y, m)), projected: true }];
  return [];
}

type Due = { bill: Bill; date: string; projected: boolean };

function dueIn(bills: Bill[], y: number, m: number): Due[] {
  return bills.flatMap((b) => occurrencesIn(b, y, m).map((o) => ({ bill: b, date: iso(y, m, o.day), projected: o.projected })));
}

function BillForm({ initial, submitLabel, onSubmit, onDone, error, children }: {
  initial: BillFormState;
  submitLabel: string;
  onSubmit: (form: BillFormState) => void;
  onDone: () => void;
  error: string | null;
  children?: React.ReactNode;
}) {
  const [form, setForm] = useState<BillFormState>(initial);
  const [clientError, setClientError] = useState<string | null>(null);
  return (
    <form
      className="form-grid"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const problem = validateBillForm(form);
        if (problem) {
          setClientError(problem);
          return;
        }
        setClientError(null);
        onSubmit(form);
      }}
    >
      <label>
        Vendor
        <input aria-label="Vendor" placeholder="e.g. Netflix" value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} />
      </label>
      <label>
        Expected amount (Rs.)
        <input aria-label="Expected amount" placeholder="e.g. 1500" type="text" inputMode="decimal" value={form.expectedAmount} onChange={(e) => setForm({ ...form, expectedAmount: e.target.value })} />
      </label>
      <label>
        Expected interval
        <input aria-label="Expected interval" placeholder="e.g. monthly" value={form.expectedInterval} onChange={(e) => setForm({ ...form, expectedInterval: e.target.value })} />
      </label>
      <label>
        Next due date
        <input aria-label="Next due date" type="date" value={form.nextDueDate} onChange={(e) => setForm({ ...form, nextDueDate: e.target.value })} />
      </label>
      <p className="form-error" role="alert">{clientError ?? error}</p>
      <div className="actions">
        <button type="submit" className="primary">{submitLabel}</button>
        <button type="button" onClick={onDone}>Cancel</button>
      </div>
      {children}
    </form>
  );
}

function CreateBill({ date, onDone }: { date: string; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async (form: BillFormState) => {
      const args = { json: { vendor: form.vendor, expectedAmount: parseRupeesToCents(form.expectedAmount), expectedInterval: form.expectedInterval, nextDueDate: form.nextDueDate } };
      const res = await apiClient.bills.$post(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
      return res.json();
    },
    onSuccess: () => {
      showSuccess("Bill added");
      queryClient.invalidateQueries({ queryKey: ["bills"] });
      onDone();
    },
    onError: (err: Error) => {
      setError(errorText(err));
      showError(errorText(err));
    },
  });
  return (
    <>
      <div className="row">
        <h2>Add a bill</h2>
        <button type="button" onClick={onDone}>Close</button>
      </div>
      <BillForm initial={{ vendor: "", expectedAmount: "", expectedInterval: "monthly", nextDueDate: date }} submitLabel="Save bill" onSubmit={(f) => { setError(null); mutation.mutate(f); }} onDone={onDone} error={error} />
    </>
  );
}

function EditBill({ bill, onDone }: { bill: Bill; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const mutation = useMutation({
    mutationFn: async (form: BillFormState) => {
      const args = {
        param: { id: String(bill.id) },
        json: { vendor: form.vendor, expectedAmount: parseRupeesToCents(form.expectedAmount), expectedInterval: form.expectedInterval, nextDueDate: form.nextDueDate },
      };
      const res = await apiClient.bills[":id"].$patch(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
      return res.json();
    },
    onSuccess: () => {
      showSuccess("Bill updated");
      queryClient.invalidateQueries({ queryKey: ["bills"] });
      onDone();
    },
    onError: (err: Error) => {
      setError(errorText(err));
      showError(errorText(err));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const args = { param: { id: String(bill.id) } };
      const res = await apiClient.bills[":id"].$delete(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
    },
    onSuccess: () => {
      showSuccess("Bill deleted");
      queryClient.invalidateQueries({ queryKey: ["bills"] });
      onDone();
    },
    onError: (err) => showError(errorText(err)),
  });

  return (
    <>
      <div className="row">
        <h2>{bill.vendor}</h2>
        <button type="button" aria-label={`Close ${bill.vendor}`} onClick={onDone}>Close</button>
      </div>
      <BillForm
        initial={{ vendor: bill.vendor, expectedAmount: String(bill.expectedAmount / 100), expectedInterval: bill.expectedInterval, nextDueDate: bill.nextDueDate }}
        submitLabel="Save bill"
        onSubmit={(f) => { setError(null); mutation.mutate(f); }}
        onDone={onDone}
        error={error}
      >
        <p className="support">Last reminder: {bill.lastReminderSentForDueDate ? shortDate(bill.lastReminderSentForDueDate) : "Not sent for this due date"} (read-only)</p>
        {confirmingDelete ? (
          <div className="notice" role="alertdialog" aria-label={`Delete the ${bill.vendor} bill`}>
            <p>Delete the {bill.vendor} bill?</p>
            <p className="form-error" role="alert">{deleteMutation.isError ? errorText(deleteMutation.error) : ""}</p>
            <div className="actions">
              <button type="button" className="danger solid" onClick={() => deleteMutation.mutate()}>Confirm</button>
              <button type="button" onClick={() => setConfirmingDelete(false)}>Cancel</button>
            </div>
          </div>
        ) : (
          <button type="button" className="danger" onClick={() => setConfirmingDelete(true)}>Delete bill</button>
        )}
      </BillForm>
    </>
  );
}

function DueChip({ due, today }: { due: Due; today: string }) {
  if (due.projected) return <span className="pill">Expected repeat</span>;
  const diff = dayDiff(due.date, today);
  if (diff < 0) return <span className="pill warm">This date has passed</span>;
  return <span className="pill">{diff === 0 ? "Due today" : `Due in ${diff} day${diff === 1 ? "" : "s"}`}</span>;
}

export function Bills() {
  const [creatingOn, setCreatingOn] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const todayDate = new Date();
  const today = todayDate.toISOString().slice(0, 10);
  const [cursor, setCursor] = useState({ y: todayDate.getUTCFullYear(), m: todayDate.getUTCMonth() });
  const [selected, setSelected] = useState<string | null>(null);

  const billsQuery = useQuery({
    queryKey: ["bills"],
    queryFn: async () => {
      const res = await apiClient.bills.$get();
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as Bill[];
    },
  });

  useEffect(() => {
    if (billsQuery.isError) showError(errorText(billsQuery.error));
  }, [billsQuery.isError, billsQuery.error]);

  const billsList = useMemo(() => [...(billsQuery.data ?? [])].sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate)), [billsQuery.data]);

  const header = (hideAdd: boolean) => (
    <header className="page-header">
      <div>
        <h1>Know what is coming next.</h1>
        <p>Expected payments, with enough time to make room.</p>
      </div>
      <div className="header-actions">
        <Link className="btn" to="/log-transaction">+ Add transaction</Link>
        {!hideAdd && <button type="button" className="primary" onClick={() => setCreatingOn(today)}>+ Add bill</button>}
      </div>
    </header>
  );

  if (billsQuery.isPending) {
    return (
      <div className="dp dpB">
        {header(true)}
        <BusyBlock testId="bills-skeleton" title="Getting your captured details." copy="No figures are shown until your data is ready." />
      </div>
    );
  }

  if (billsQuery.isError) {
    return (
      <div className="dp dpB">
        {header(true)}
        <ErrorBlock title="We could not load your bills." message={errorText(billsQuery.error)} onRetry={() => billsQuery.refetch()} />
      </div>
    );
  }

  const createDrawer = (
    <DraftDrawer className="drawer" open={creatingOn !== null} label="Add a bill" onClose={() => setCreatingOn(null)}>
      {creatingOn !== null && <CreateBill key={creatingOn} date={creatingOn} onDone={() => setCreatingOn(null)} />}
    </DraftDrawer>
  );

  if (billsList.length === 0) {
    return (
      <div className="dp dpB">
        {header(true)}
        <EmptyBlock title="A clear place for your next bill." copy="There are no scheduled bills yet. Saved bills show up here as a calendar." art="bills-due">
          <button type="button" className="primary" onClick={() => setCreatingOn(today)}>Add bill</button>
        </EmptyBlock>
        {createDrawer}
      </div>
    );
  }

  const { y, m } = cursor;
  const isCurrent = y === todayDate.getUTCFullYear() && m === todayDate.getUTCMonth();
  const monthDue = dueIn(billsList, y, m);
  const lead = new Date(Date.UTC(y, m, 1)).getUTCDay();
  const total = daysInMonth(y, m);
  const weekEnd = addDays(today, 6);
  const weekDue = [
    ...dueIn(billsList, todayDate.getUTCFullYear(), todayDate.getUTCMonth()),
    ...(weekEnd.slice(0, 7) !== today.slice(0, 7) ? dueIn(billsList, Number(weekEnd.slice(0, 4)), Number(weekEnd.slice(5, 7)) - 1) : []),
  ].filter((d) => d.date >= today && d.date <= weekEnd);
  const stillDue = monthDue.filter((d) => !isCurrent || d.date >= today).reduce((n, d) => n + d.bill.expectedAmount, 0);
  const weekTotal = weekDue.reduce((n, d) => n + d.bill.expectedAmount, 0);
  const effectiveSelected = selected ?? (isCurrent ? today : iso(y, m, 1));
  const selectedDue = monthDue.filter((d) => d.date === effectiveSelected);
  const selectedDay = Number(effectiveSelected.slice(8, 10));
  const editing = billsList.find((b) => b.id === editingId) ?? null;
  const railMonths = [-2, -1, 0, 1, 2, 3].map((d) => {
    const t = y * 12 + m + d;
    return { y: Math.floor(t / 12), m: ((t % 12) + 12) % 12 };
  });
  const upcoming = billsList.filter((b) => b.nextDueDate >= today);
  let running = 0;

  const goTo = (target: { y: number; m: number }) => {
    setCursor(target);
    setSelected(null);
  };

  return (
    <div className="dp dpB">
      {header(false)}

      <nav className="month-rail" aria-label="Month">
        <span>{y}</span>
        {railMonths.map((r) => (
          <button key={`${r.y}-${r.m}`} type="button" aria-pressed={r.y === y && r.m === m} onClick={() => goTo(r)}>
            {monthShort(r.y, r.m)}{r.y !== y ? ` ’${String(r.y).slice(2)}` : ""}
          </button>
        ))}
      </nav>

      <div className="workspace">
        <section aria-label="Bills calendar">
          <div className="answer">
            <h2>{monthLong(y, m)} at a glance.</h2>
            <p>Choose a day to see what is scheduled.</p>
          </div>
          <div className="calendar-total">
            <span>Due this week · {shortDate(today)}–{shortDate(weekEnd)}<b>{formatCents(weekTotal)}</b></span>
            <span>{isCurrent ? `Still due ${monthLong(y, m)}` : `Due in ${monthLong(y, m)}`}<b>{formatCents(stillDue)}</b></span>
          </div>

          <div className="calendar">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <span key={d} className="weekday" aria-hidden="true">{d}</span>)}
            {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} aria-hidden="true" />)}
            {Array.from({ length: total }, (_, i) => {
              const day = i + 1;
              const date = iso(y, m, day);
              const due = monthDue.filter((d) => d.date === date);
              const first = due[0];
              const overdue = due.some((d) => !d.projected && d.date < today);
              const isSelected = date === effectiveSelected;
              return (
                <button
                  key={date}
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={`${day} ${monthLong(y, m)}${due.length ? `: ${due.map((d) => `${d.bill.vendor}${d.projected ? " (expected)" : ""}`).join(", ")}` : ""}${date === today ? ", today" : ""}`}
                  className={`${isSelected ? "selected" : ""} ${due.length ? "has-bill" : ""} ${overdue ? "overdue" : ""} ${date === today ? "today" : ""}`}
                  onClick={() => setSelected(date)}
                >
                  <b>{day}</b>
                  {first && <span className="cal-vendor">{first.bill.vendor}{due.length > 1 ? ` +${due.length - 1}` : ""}</span>}
                  {first && <span>{first.projected ? "Expected" : "Due"}</span>}
                </button>
              );
            })}
          </div>
          <p className="support section-gap">Violet: due · Orange: date has passed · Outline: today · "Expected" is a repeat projected from how often the bill recurs.</p>
        </section>

        <aside className="quiet-panel" aria-label="Selected day">
          <Art name="bills-due" />
          <h2>{selectedDay} {monthLong(y, m)}</h2>
          {selectedDue.length ? selectedDue.map((d) => (
            <div key={`${d.bill.id}-${d.date}`} className="bill-row">
              <div>
                <strong>{d.bill.vendor}</strong>
                <p>{formatCents(d.bill.expectedAmount)} · {shortDate(d.date)} · {d.bill.expectedInterval}</p>
                <DueChip due={d} today={today} />
              </div>
              <div className="actions"><button type="button" onClick={() => setEditingId(d.bill.id)}>Edit</button></div>
            </div>
          )) : <p>Nothing due on this day.</p>}
          <button type="button" onClick={() => setCreatingOn(effectiveSelected)}>Add bill on this day</button>
          <p>These are reminders, not confirmed payments. A bill counts as spending when you record or capture the payment.</p>
          <details>
            <summary>Running scheduled amount</summary>
            {upcoming.map((b) => {
              running += b.expectedAmount;
              return <p key={b.id}>{shortDate(b.nextDueDate)}: {formatCents(running)} due cumulatively</p>;
            })}
            {upcoming.length === 0 && <p>No saved due dates ahead.</p>}
            <p>No opening bank balance is available.</p>
          </details>
        </aside>
      </div>

      <DraftDrawer className="drawer" open={editing !== null} label={editing ? `Edit ${editing.vendor}` : "Edit bill"} onClose={() => setEditingId(null)}>
        {editing && <EditBill key={editing.id} bill={editing} onDone={() => setEditingId(null)} />}
      </DraftDrawer>
      {createDrawer}
    </div>
  );
}
