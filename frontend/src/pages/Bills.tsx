import { ApiError, errorText } from "../api/errors";
import { BillsEmptyIllustration } from "../components/illustrations";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { Button, Card, EmptyState, Modal, Pill, showError, showSuccess } from "../components";
import { MerchantMark } from "../components/MerchantMark";
import { PlusIcon } from "../components/icons";
import { artSrc } from "../components/dashboard/model";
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

function BillFormFields({ form, onChange }: { form: BillFormState; onChange: (form: BillFormState) => void }) {
  return (
    <>
      <label className="flex flex-col gap-1">
        <span className="font-body text-[13px] font-semibold text-text-secondary">Vendor</span>
        <input
          aria-label="Vendor" placeholder="e.g. Netflix"
          className="rounded-sm border border-mid-grey px-3 py-2"
          value={form.vendor}
          onChange={(e) => onChange({ ...form, vendor: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-body text-[13px] font-semibold text-text-secondary">Expected amount (Rs.)</span>
        <input
          aria-label="Expected amount" placeholder="e.g. 1500"
          type="text"
          inputMode="numeric"
          className="rounded-sm border border-mid-grey px-3 py-2"
          value={form.expectedAmount}
          onChange={(e) => onChange({ ...form, expectedAmount: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-body text-[13px] font-semibold text-text-secondary">Expected interval</span>
        <input
          aria-label="Expected interval" placeholder="e.g. monthly"
          className="rounded-sm border border-mid-grey px-3 py-2"
          value={form.expectedInterval}
          onChange={(e) => onChange({ ...form, expectedInterval: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-body text-[13px] font-semibold text-text-secondary">Next due date</span>
        <input
          aria-label="Next due date" placeholder="YYYY-MM-DD"
          className="rounded-sm border border-mid-grey px-3 py-2"
          value={form.nextDueDate}
          onChange={(e) => onChange({ ...form, nextDueDate: e.target.value })}
        />
      </label>
    </>
  );
}

function CreateBillForm({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState<BillFormState>({ vendor: "", expectedAmount: "", expectedInterval: "", nextDueDate: "" });
  const [clientError, setClientError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async () => {
      const args = {
        json: { vendor: form.vendor, expectedAmount: parseRupeesToCents(form.expectedAmount), expectedInterval: form.expectedInterval, nextDueDate: form.nextDueDate },
      };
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
      setClientError(errorText(err));
      showError(errorText(err));
    },
  });

  function handleSave() {
    const error = validateBillForm(form);
    if (error) {
      setClientError(error);
      return;
    }
    setClientError(null);
    mutation.mutate();
  }

  return (
    <div className="flex flex-col gap-3">
      <BillFormFields form={form} onChange={setForm} />
      {clientError && <p className="font-body text-[13px] text-danger">{clientError}</p>}
      <Button variant="primary" onClick={handleSave}>
        Save
      </Button>
    </div>
  );
}

function EditBillForm({ bill, onDone }: { bill: Bill; onDone: () => void }) {
  const [form, setForm] = useState<BillFormState>({
    vendor: bill.vendor,
    expectedAmount: String(bill.expectedAmount / 100),
    expectedInterval: bill.expectedInterval,
    nextDueDate: bill.nextDueDate,
  });
  const [clientError, setClientError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async () => {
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
      setClientError(errorText(err));
      showError(errorText(err));
    },
  });

  function handleSave() {
    const error = validateBillForm(form);
    if (error) {
      setClientError(error);
      return;
    }
    setClientError(null);
    mutation.mutate();
  }

  return (
    <div className="flex flex-col gap-3">
      <BillFormFields form={form} onChange={setForm} />
      {clientError && <p className="font-body text-[13px] text-danger">{clientError}</p>}
      <Button variant="primary" onClick={handleSave}>
        Save
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Calendar view. The calendar only shows dots (no vendor text) so each bill's
// name and amount appear once, in the list below it; picking a day filters
// that list.
// ---------------------------------------------------------------------------

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const monthLong = (y: number, m: number) => new Date(Date.UTC(y, m, 1)).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" });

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

const pressable =
  "transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none";

function BillsCalendar({
  bills,
  cursor,
  onCursor,
  selected,
  onSelect,
  today,
}: {
  bills: Bill[];
  cursor: { y: number; m: number };
  onCursor: (c: { y: number; m: number }) => void;
  selected: string | null;
  onSelect: (date: string | null) => void;
  today: string;
}) {
  const { y, m } = cursor;
  const lead = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7;
  const total = daysInMonth(y, m);
  const shift = (delta: number) => {
    const t = y * 12 + m + delta;
    onCursor({ y: Math.floor(t / 12), m: ((t % 12) + 12) % 12 });
    onSelect(null);
  };
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: total }, (_, i) => i + 1)];

  return (
    <section aria-label="Bills calendar" className="rounded-xl border border-border bg-bg-surface p-5">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="font-display text-[18px] font-semibold text-text-primary">{monthLong(y, m)}</h2>
        <div className="flex gap-1">
          <button type="button" onClick={() => shift(-1)} className={`${pressable} min-h-[40px] rounded-sm border border-border px-3 font-body text-[13px] text-text-primary [@media(hover:hover)]:hover:bg-silver-frost`}>
            Previous
          </button>
          <button type="button" onClick={() => shift(1)} className={`${pressable} min-h-[40px] rounded-sm border border-border px-3 font-body text-[13px] text-text-primary [@media(hover:hover)]:hover:bg-silver-frost`}>
            Next
          </button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center font-body text-[12px] text-text-secondary" aria-hidden="true">
        {WEEKDAYS.map((d) => (
          <span key={d} className="py-1">{d}</span>
        ))}
      </div>
      <div role="group" aria-label={`Days of ${monthLong(y, m)}`} className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((day, i) => {
          if (day === null) return <span key={`b${i}`} aria-hidden="true" />;
          const date = iso(y, m, day);
          const due = bills.flatMap((b) => occurrencesIn(b, y, m).filter((o) => o.day === day).map((o) => ({ bill: b, ...o })));
          const isSelected = selected === date;
          const isToday = date === today;
          return (
            <button
              key={date}
              type="button"
              aria-pressed={isSelected}
              aria-label={`${day} ${monthLong(y, m).split(" ")[0]}${due.length ? `: ${due.map((d) => `${d.bill.vendor}${d.projected ? " (expected)" : ""}`).join(", ")}` : ""}${isToday ? ", today" : ""}`}
              onClick={() => onSelect(isSelected ? null : date)}
              className={`${pressable} relative flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-md font-body text-[14px] text-text-primary ${
                isSelected ? "bg-accent font-semibold text-[var(--color-on-accent,#1e141e)]" : "[@media(hover:hover)]:hover:bg-silver-frost"
              } ${isToday && !isSelected ? "ring-1 ring-inset ring-accent" : ""}`}
            >
              <span className="tabular-nums">{day}</span>
              <span className="flex h-1.5 gap-0.5" aria-hidden="true">
                {due.slice(0, 3).map((d, j) => (
                  <i
                    key={j}
                    className={`block h-1.5 w-1.5 rounded-full ${d.projected ? "border border-current bg-transparent" : isSelected ? "bg-[#1e141e]" : "bg-accent"}`}
                  />
                ))}
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-4 font-body text-[12px] text-text-secondary">A filled dot is a saved due date. A hollow dot is an expected repeat, based on how often the bill recurs.</p>
    </section>
  );
}

function BillRow({ bill, today }: { bill: Bill; today: string }) {
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const queryClient = useQueryClient();

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const args = { param: { id: String(bill.id) } };
      const res = await apiClient.bills[":id"].$delete(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
    },
    onSuccess: () => {
      showSuccess("Bill deleted");
      queryClient.invalidateQueries({ queryKey: ["bills"] });
      setConfirmingDelete(false);
    },
    onError: (err) => showError(errorText(err)),
  });

  if (editing) {
    return (
      <Card>
        <EditBillForm bill={bill} onDone={() => setEditing(false)} />
      </Card>
    );
  }

  const overdue = bill.nextDueDate < today;

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <MerchantMark name={bill.vendor} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="break-words font-body font-semibold text-text-primary">{bill.vendor}</span>
          <span className="font-body text-[13px] text-text-secondary">
            {bill.expectedInterval}
            {overdue ? " · this date has passed" : ""}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-body text-[15px] font-semibold tabular-nums text-text-primary">{formatCents(bill.expectedAmount)}</span>
          <Pill tone={overdue ? "warning" : "neutral"}>{bill.nextDueDate}</Pill>
          <button type="button" className={`${pressable} min-h-[40px] rounded-sm border border-mid-grey px-3 text-[13px] [@media(hover:hover)]:hover:bg-silver-frost`} onClick={() => setEditing(true)}>
            Edit
          </button>
          <button
            type="button"
            className={`${pressable} min-h-[40px] rounded-sm border border-mid-grey px-3 text-[13px] [@media(hover:hover)]:hover:bg-silver-frost`}
            onClick={() => setConfirmingDelete(true)}
          >
            Delete
          </button>
        </div>
      </div>
      <Modal open={confirmingDelete} onClose={() => setConfirmingDelete(false)}>
        <div className="flex flex-col gap-4">
          <p className="font-body text-[15px]">Delete the {bill.vendor} bill?</p>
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

export function Bills() {
  const [creating, setCreating] = useState(false);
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

  if (billsQuery.isPending) {
    return (
      <div data-testid="bills-skeleton" className="flex flex-col gap-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-16 animate-pulse rounded-xl bg-mid-grey" />
        ))}
      </div>
    );
  }

  if (billsQuery.isError) {
    return (
      <div className="flex flex-col items-center gap-4 p-8 text-center">
        <p className="font-body text-[18px] text-text-secondary">{errorText(billsQuery.error)}</p>
        <button
          type="button"
          className="rounded-md bg-accent px-6 py-3 font-body text-[15px] font-semibold text-[var(--color-on-accent,#1e141e)]"
          onClick={() => billsQuery.refetch()}
        >
          Retry
        </button>
      </div>
    );
  }

  const billsList = [...billsQuery.data!].sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));
  const next = billsList.find((b) => b.nextDueDate >= today) ?? billsList[0];
  const monthBills = billsList.flatMap((b) => occurrencesIn(b, cursor.y, cursor.m).map((o) => ({ bill: b, ...o })));
  const monthTotal = monthBills.reduce((n, o) => n + o.bill.expectedAmount, 0);
  const shown = selected
    ? billsList.filter((b) => occurrencesIn(b, Number(selected.slice(0, 4)), Number(selected.slice(5, 7)) - 1).some((o) => iso(Number(selected.slice(0, 4)), Number(selected.slice(5, 7)) - 1, o.day) === selected))
    : billsList;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-body text-[20px] font-semibold">Bills</h1>
          <p className="mt-1 font-body text-[14px] text-text-secondary">Expected payments, with enough time to make room.</p>
        </div>
        <Button variant="primary" onClick={() => setCreating(true)}>
          <PlusIcon aria-hidden="true" className="mr-2 inline h-4 w-4 align-[-3px]" />
          Add bill
        </Button>
      </div>

      {creating && (
        <Card>
          <CreateBillForm onDone={() => setCreating(false)} />
        </Card>
      )}

      {billsList.length === 0 ? (
        <div className="flex min-h-[55vh] items-center justify-center">
          <EmptyState icon={<BillsEmptyIllustration />} message="No bills yet." />
        </div>
      ) : (
        <>
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(280px,1fr)] lg:gap-10">
            <BillsCalendar bills={billsList} cursor={cursor} onCursor={setCursor} selected={selected} onSelect={setSelected} today={today} />
            <section aria-label="Coming up" className="flex flex-col gap-4 rounded-xl border border-border bg-bg-surface p-6">
              <img src={artSrc("bills-due")} alt="" draggable={false} className="h-auto w-full max-w-[150px] self-center" />
              <div>
                <h2 className="font-display text-[18px] font-semibold text-text-primary">{next && next.nextDueDate >= today ? "Coming up next." : "Your latest saved bill."}</h2>
                {next && (
                  <p className="mt-2 font-body text-[14px] text-text-secondary">
                    {next.vendor} &middot; {formatCents(next.expectedAmount)} on {next.nextDueDate}
                  </p>
                )}
              </div>
              <p className="border-t border-border pt-3 font-body text-[14px] text-text-secondary">
                Due in {monthLong(cursor.y, cursor.m)}: {formatCents(monthTotal)} across {monthBills.length} {monthBills.length === 1 ? "bill" : "bills"}.
              </p>
              <p className="font-body text-[12px] text-text-secondary">These are reminders, not confirmed payments. A bill counts as spending when you record or capture the payment.</p>
            </section>
          </div>

          <section aria-label="All bills" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-[16px] font-semibold text-text-primary">{selected ? `Due on ${selected}` : "All bills"}</h2>
              {selected && (
                <button type="button" className={`${pressable} min-h-[40px] px-2 font-body text-[13px] text-text-secondary underline`} onClick={() => setSelected(null)}>
                  Show all bills
                </button>
              )}
            </div>
            {shown.length === 0 ? (
              <p className="font-body text-[14px] text-text-secondary">Nothing due on this day.</p>
            ) : (
              shown.map((b) => <BillRow key={b.id} bill={b} today={today} />)
            )}
          </section>
        </>
      )}
    </div>
  );
}
