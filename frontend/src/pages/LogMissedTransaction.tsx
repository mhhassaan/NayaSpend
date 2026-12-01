import { useCallback, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { fetchTransactions } from "../components/nav/queries";
import { Greeting } from "../components/dashboard/Greeting";
import { logGreeting } from "../components/log/greeting";
import { useSessionUser } from "../lib/session";
import { todayIso } from "../components/log/dates";
import {
  amountText, blankForm, buildPlaces, cleanAmount, guessCategory, isValid, lookAlike, messages, parseAmount, usualPlaces,
  type Form, type Place, type Touched,
} from "../components/log/model";
import { AmountField, CategoryRow, DateRow, DirSwitch, LookNote, UsualPlaces, VisitList, WhoField } from "../components/log/parts";
import { useDeferredLog, type Entry } from "../components/log/useDeferredLog";
import "../components/dashboard/month-dashboard.css";
import "../components/log/log.css";

// Log a transaction, built from draft L1 "Amount first": the amount, who it was, done. The date stays on today, the category is
// the one this name had before, and "Log" opens a 7 second Undo window before anything is sent (see useDeferredLog).

const NO_TOUCH: Touched = { amount: false, vendor: false };

export function LogMissedTransaction() {
  const [today] = useState(todayIso);
  const [form, setForm] = useState<Form>(() => blankForm(today));
  const [touched, setTouched] = useState<Touched>(NO_TOUCH);
  const [submitted, setSubmitted] = useState(false);
  const [catOpen, setCatOpen] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const whoRef = useRef<HTMLInputElement>(null);
  const anywayRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef(form);
  formRef.current = form;

  const txQuery = useQuery({ queryKey: ["transactions"], queryFn: fetchTransactions });
  const places = useMemo(() => buildPlaces(txQuery.data), [txQuery.data]);
  const deferred = useDeferredLog();
  const visit = useMemo(() => deferred.entries.filter((e) => e.status !== "failed").map((e) => ({ vendor: e.vendor, cents: e.cents, dir: e.dir, date: e.date })), [deferred.entries]);

  const set = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }));
  const focus = (el: HTMLElement | null) => el?.focus({ preventScroll: true });
  const clear = () => { setTouched(NO_TOUCH); setSubmitted(false); setCatOpen(false); };

  const user = useSessionUser();
  const greeting = useMemo(() => logGreeting(new Date().getHours(), user?.displayName, txQuery.data, today), [user?.displayName, txQuery.data, today]);

  const msgs = messages(form, touched, submitted);
  const cents = parseAmount(form.amount);
  const guess = guessCategory(places, form.vendor);
  // The look-alike question appears once the name has been left (or Log was pressed): never while typing the name.
  const look = touched.vendor || submitted ? lookAlike(form, txQuery.data, visit) : null;
  const known = places.find((p) => p.key === form.vendor.trim().toLowerCase() && p.manual);
  const usual = known && !form.amount.trim() ? { cents: known.cents, onUse: () => { set({ amount: amountText(known.cents) }); focus(whoRef.current); } } : null;
  const metaFor = useCallback((vendor: string) => places.find((p) => p.key === vendor.trim().toLowerCase()), [places]);

  const log = (okDup?: string) => {
    const f: Form = okDup ? { ...form, okDup } : form;
    setSubmitted(true);
    const m = messages(f, touched, true);
    if (m.amount || m.vendor || !isValid(f)) { focus(m.amount ? amountRef.current : whoRef.current); return; }
    if (lookAlike(f, txQuery.data, visit)) { setTimeout(() => focus(anywayRef.current), 0); return; }
    const amountCents = parseAmount(f.amount)!;
    const chosen = f.cat || guessCategory(places, f.vendor)?.category || "";
    const vendor = f.vendor.trim();
    deferred.queue(
      {
        vendor, cents: amountCents, dir: f.dir, date: f.date, category: chosen, form: f,
        body: { vendorRaw: vendor, amountCents, date: f.date, direction: f.dir, ...(chosen ? { category: chosen } : {}) },
      },
      (back) => {
        const cur = formRef.current;
        if (cur.amount.trim() || cur.vendor.trim()) { toast("Undone. It was not saved."); return; }
        setForm({ ...back, okDup: "" });
        clear();
        setTimeout(() => focus(amountRef.current), 0);
      },
    );
    // The next entry: the date and direction stay, everything else starts again.
    setForm(blankForm(f.date, f.dir));
    clear();
    focus(amountRef.current);
  };

  const onSubmit = (e: FormEvent) => { e.preventDefault(); log(); };
  const pickPlace = (p: Place) => {
    set({ vendor: p.vendor, cat: "" });
    setTouched((t) => ({ ...t, vendor: true }));
    if (!form.amount.trim()) focus(amountRef.current);
  };
  const again = (e: Entry) => {
    setForm({ ...blankForm(today, e.dir), amount: amountText(e.cents), vendor: e.vendor, cat: e.form.cat });
    setTouched({ amount: false, vendor: true });
    setSubmitted(false);
    focus(amountRef.current);
  };
  const undoRow = (id: number) => { if (deferred.remove(id)) toast("Removed. It was not saved."); };
  const same = () => { setForm(blankForm(form.date, form.dir)); clear(); toast("Not logged. The one you already have stays."); focus(amountRef.current); };

  return (
    <div className="nd lt">
      <header className="nd-head">
        <div className="nd-head-l"><Greeting key={greeting.fx} g={greeting} /></div>
        <div className="nd-acts"><Link className="nd-btn is-primary" to="/statement-upload">Upload a statement</Link></div>
      </header>

      <div className="lt-g">
        <form className="lt-card lt-form" noValidate aria-label="Log a transaction" onSubmit={onSubmit}>
          <DirSwitch dir={form.dir} onChange={(dir) => set({ dir })} />
          <AmountField
            value={form.amount} dir={form.dir} message={msgs.amount} inputRef={amountRef} usual={usual}
            onChange={(v) => set({ amount: cleanAmount(v) })}
            onBlur={() => {
              setTouched((t) => ({ ...t, amount: true }));
              const p = parseAmount(formRef.current.amount);
              if (p) set({ amount: amountText(p) });
            }}
            onEnter={() => focus(whoRef.current)}
          />
          <WhoField
            value={form.vendor} places={places} message={msgs.vendor} inputRef={whoRef}
            onChange={(v) => set({ vendor: v })}
            onBlur={() => setTouched((t) => ({ ...t, vendor: true }))}
            onPick={pickPlace}
          />
          <DateRow date={form.date} today={today} message={msgs.date} onChange={(date) => set({ date })} />
          <CategoryRow cat={form.cat} guess={guess} open={catOpen} onToggle={() => setCatOpen((o) => !o)} onPick={(c) => set({ cat: c })} />
          {look && <LookNote look={look} anywayRef={anywayRef} onSame={same} onAnyway={() => log(look.key)} />}
          <div className="lt-save">
            <button type="submit" className="lt-btn primary big wide">
              {cents ? `Log ${form.dir === "in" ? "+" : ""}Rs. ${amountText(cents)}${form.dir === "in" ? " received" : ""}` : "Log it"}
            </button>
            <p className="lt-none">If a NayaPay email for this purchase arrives later, you would see it twice. Typed entries are not matched with emails yet.</p>
          </div>
        </form>

        <div className="lt-side">
          <VisitList entries={deferred.entries} today={today} meta={metaFor} onUndo={undoRow} onAgain={again} onRetry={deferred.retry} />
          <UsualPlaces places={usualPlaces(places)} loaded={!txQuery.isPending} failed={txQuery.isError} onPick={pickPlace} />
        </div>
      </div>
    </div>
  );
}
