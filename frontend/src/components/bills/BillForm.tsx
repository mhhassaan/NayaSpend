import { useEffect, useRef, useState } from "react";
import { errorText } from "../../api/errors";
import { DateField } from "../DateField";
import type { Bill } from "../../types/transaction";
import type { BillInput } from "./useBillActions";
import { INTERVAL_SEG, INTERVAL_TEXT, QUICK, kindOf, long, nextDayOfMonth, numText, ord, parseAmount, parts, validDate, type Kind4 } from "./model";

// One short form to add a bill or change one. Only what changed is sent. A date the server can't read never leaves the page.

type Errors = Partial<Record<"vendor" | "amount" | "other" | "date" | "form", string>>;

export function BillForm({ bill, vendor: vendor0 = "", date: date0 = "", hint, today, onSubmit, onCancel, onDelete }: {
  bill: Bill | null;
  vendor?: string;
  date?: string;
  hint?: "pay";
  today: string;
  onSubmit: (patch: Partial<BillInput>) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [vendor, setVendor] = useState(bill?.vendor ?? vendor0);
  const [amount, setAmount] = useState(bill ? numText(bill.expectedAmount) : "");
  const [kind, setKind] = useState<Kind4>(bill ? kindOf(bill.expectedInterval) : "monthly");
  const [other, setOther] = useState(bill && kindOf(bill.expectedInterval) === "other" ? bill.expectedInterval : "");
  const [date, setDate] = useState(bill?.nextDueDate ?? date0);
  const [quickNote, setQuickNote] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const clear = (k: keyof Errors) => setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e));
  const submitting = useRef(false);
  const vendorRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLButtonElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const otherRef = useRef<HTMLInputElement>(null);

  useEffect(() => { (hint === "pay" ? dateRef : vendorRef).current?.focus({ preventScroll: true }); }, [hint]);

  async function submit() {
    if (submitting.current) return;
    const errs: Errors = {};
    const name = vendor.trim(), cents = parseAmount(amount), when = date.trim();
    const interval = kind === "other" ? other.trim() : bill && kindOf(bill.expectedInterval) === kind ? bill.expectedInterval : INTERVAL_TEXT[kind];
    if (!name) errs.vendor = "Enter a name, like K-Electric.";
    if (!Number.isFinite(cents)) errs.amount = "Enter an amount above zero.";
    if (!interval) errs.other = "Say how often, like “every 2 months”.";
    if (!validDate(when)) errs.date = "Pick a valid date.";
    setErrors(errs);
    const first = (["vendor", "amount", "other", "date"] as const).find((k) => errs[k]);
    if (first) { ({ vendor: vendorRef, amount: amountRef, other: otherRef, date: dateRef })[first].current?.focus(); return; }
    const patch: Partial<BillInput> = {};
    if (!bill || name !== bill.vendor) patch.vendor = name;
    if (!bill || cents !== bill.expectedAmount) patch.expectedAmount = cents;
    if (!bill || interval !== bill.expectedInterval) patch.expectedInterval = interval;
    if (!bill || when !== bill.nextDueDate) patch.nextDueDate = when;
    submitting.current = true;
    setBusy(true);
    try { await onSubmit(patch); } catch (err) { setErrors({ form: errorText(err) }); } finally { submitting.current = false; setBusy(false); }
  }

  const pickDay = (d: number) => {
    const next = nextDayOfMonth(d, today);
    setDate(next);
    clear("date");
    setQuickNote(`Next one: ${long(next)} ${parts(next).y}`);
  };

  return (
    <form className="bl-form" id="bl-bill-form" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {hint === "pay" && bill && <p className="bl-note">We can’t tell when “{bill.expectedInterval}” comes round, so pick the next date yourself.</p>}
      <label className="bl-fld">
        <span>Who is it for?</span>
        <input ref={vendorRef} aria-label="Vendor" name="vendor" autoComplete="off" autoCapitalize="words" enterKeyHint="next" placeholder="K-Electric, Nayatel, landlord" value={vendor} aria-invalid={!!errors.vendor} onChange={(e) => { setVendor(e.target.value); clear("vendor"); }} />
      </label>
      <p className="bl-err" role="alert">{errors.vendor}</p>
      {!bill && !vendor && (
        <div className="bl-chips tight" role="group" aria-label="Quick names">
          {QUICK.map((q) => <button key={q} type="button" className="bl-chip" onClick={() => { setVendor(q); vendorRef.current?.focus(); }}>{q}</button>)}
        </div>
      )}
      <label className="bl-fld">
        <span>Amount you usually pay</span>
        <span className="bl-money" data-invalid={!!errors.amount}>
          <i aria-hidden="true">Rs.</i>
          <input ref={amountRef} aria-label="Expected amount" name="amount" inputMode="decimal" enterKeyHint="next" autoComplete="off" placeholder="8,000" value={amount} aria-invalid={!!errors.amount} onChange={(e) => { setAmount(e.target.value); clear("amount"); }} />
        </span>
      </label>
      <p className="bl-err" role="alert">{errors.amount}</p>
      <fieldset className="bl-fld">
        <legend>How often</legend>
        <div className="bl-segw" role="group" aria-label="How often">
          {INTERVAL_SEG.map(([k, t]) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); if (k === "other") requestAnimationFrame(() => otherRef.current?.focus()); }}>{t}</button>
          ))}
        </div>
        {kind === "other" && <input ref={otherRef} className="bl-oth" aria-label="Expected interval" name="other" autoComplete="off" enterKeyHint="done" placeholder="e.g. every 2 months" value={other} aria-invalid={!!errors.other} onChange={(e) => { setOther(e.target.value); clear("other"); }} />}
        <p className="bl-err" role="alert">{errors.other}</p>
      </fieldset>
      <div className="bl-fld">
        <span>Next due date</span>
        <DateField triggerRef={dateRef} label="Next due date" name="date" value={date} invalid={!!errors.date} onChange={(d) => { setDate(d); setQuickNote(""); clear("date"); }} />
      </div>
      <div className="bl-chips tight" role="group" aria-label="Quick dates">
        <small className="bl-dq">Quick:</small>
        {[1, 5, 10, 15, 20, 25].map((d) => <button key={d} type="button" className="bl-chip" onClick={() => pickDay(d)}>{ord(d)}</button>)}
        <button type="button" className="bl-chip" onClick={() => pickDay(31)}>Last day</button>
      </div>
      <p className="bl-hint">{quickNote || "Quick dates pick the next one from today."}</p>
      <p className="bl-err" role="alert">{errors.date}</p>
      <p className="bl-err" role="alert">{errors.form}</p>
      <div className="bl-acts2">
        {onDelete && <button type="button" className="bl-btn danger left" onClick={onDelete}>Delete bill</button>}
        <button type="button" className="bl-btn" onClick={onCancel}>Cancel</button>
        <button type="submit" className="bl-btn primary" disabled={busy}>{bill ? "Save bill" : "Add bill"}</button>
      </div>
    </form>
  );
}
