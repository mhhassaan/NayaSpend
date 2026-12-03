import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { asset } from "./art";
import { DateField } from "../DateField";
import { INTERVALS, IV_LABEL, parseAmount } from "./model";
import type { SubscriptionActions } from "./useSubscriptionActions";
import type { Interval, SubscriptionInput } from "../../api/subscriptions";

// The page's smaller pieces: the header menu, the add dialog, the undo toast, the loading skeleton,
// the load-error card and the "how subscriptions are found" steps.

const WIDE = "(min-width:1000px)";
export function useWide() {
  const [wide, setWide] = useState(() => typeof matchMedia !== "function" || matchMedia(WIDE).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(WIDE), on = () => setWide(m.matches);
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return wide;
}

/** The header's ⋯ menu: the secondary actions, out of the way of the one primary button. */
export function HeaderMenu({ connected, resumable, onScan, onEnded }: { connected: boolean; resumable: boolean; onScan: () => void; onEnded: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus());
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!open) return;
    const items = [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === "Tab") setOpen(false);
  }
  const pick = (fn: () => void) => () => { setOpen(false); fn(); };
  return (
    <div className="nd-more" ref={box} onKeyDown={onKeyDown}>
      <button ref={trigger} type="button" className="nd-btn is-icon" aria-label="More actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
      </button>
      <div className="nd-menu" role="menu" aria-label="More actions" hidden={!open}>
        {connected
          ? <button type="button" role="menuitem" onClick={pick(onScan)}>{resumable ? "Resume email scan" : "Scan email history"}</button>
          : <Link role="menuitem" to="/capture-health" onClick={() => setOpen(false)}>Connect Gmail</Link>}
        <button type="button" role="menuitem" onClick={pick(onEnded)}>Show ended &amp; dismissed</button>
      </div>
    </div>
  );
}

/** Add something we haven't found. A small modal: focus moves in, Tab stays inside, Escape and the backdrop close it. */
export function AddDialog({ actions, onClose, onAdded }: { actions: SubscriptionActions; onClose: () => void; onAdded: (id: number) => void }) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [interval, setInterval] = useState<Interval>("monthly");
  const [date, setDate] = useState("");
  const [err, setErr] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);
  useEffect(() => {
    const was = opener.current as HTMLElement | null;
    return () => { if (was && document.contains(was)) was.focus({ preventScroll: true }); };
  }, []);
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.key !== "Tab" || !box.current) return;
    const f = [...box.current.querySelectorAll<HTMLElement>("button:not([disabled]),input:not([disabled]),select:not([disabled])")];
    if (!f.length) return;
    const a = f[0], z = f[f.length - 1];
    if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
    else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setErr("Give it a name first."); return; }
    const cents = parseAmount(amount);
    if (cents === undefined) { setErr("Enter an amount in rupees, like 1,100 or 1100.50."); return; }
    setErr("");
    const input: SubscriptionInput = { name: name.trim(), amountCents: cents, interval, nextDueDate: date || null };
    const row = await actions.add(input);
    if (row) { onClose(); onAdded(row.id); }
  }
  const own = actions.error && actions.error.id === -1 ? actions.error.message : "";
  return (
    <div className="sp-dlgwrap" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} onKeyDown={onKeyDown}>
      <div className="sp-adddlg" role="dialog" aria-modal="true" aria-labelledby="sp-addt" ref={box}>
        <form onSubmit={(e) => void submit(e)} noValidate>
          <h2 id="sp-addt">Add a subscription</h2>
          <p className="sp-muted">For anything we haven't found. It counts toward your totals straight away.</p>
          <label className="sp-fld"><span>Name</span><input name="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoCapitalize="words" enterKeyHint="next" placeholder="Netflix, gym, Nayatel" maxLength={200} autoFocus /></label>
          <div className="sp-fld2">
            <label className="sp-fld"><span>Amount (Rs.)</span><input name="amount" inputMode="decimal" enterKeyHint="done" value={amount} onChange={(e) => setAmount(e.target.value)} autoComplete="off" placeholder="1,100" /></label>
            <label className="sp-fld"><span>How often</span>
              <select name="interval" value={interval} onChange={(e) => setInterval(e.target.value as Interval)}>{INTERVALS.map((k) => <option key={k} value={k}>{IV_LABEL[k]}</option>)}</select>
            </label>
          </div>
          <div className="sp-fld"><span>Next charge</span><DateField label="Next charge" name="date" value={date} onChange={setDate} /></div>
          <p className="sp-err" role="alert">{err || own}</p>
          <div className="sp-dlg-acts"><button type="button" className="sp-btn" onClick={onClose}>Cancel</button><button type="submit" className="sp-btn sp-primary" disabled={actions.busy === -1}>Add it</button></div>
        </form>
      </div>
    </div>
  );
}

export type ToastMsg = { id: number; message: string; undo?: () => void };
export function UndoToast({ toast, onUndo }: { toast: ToastMsg | null; onUndo: () => void }) {
  return (
    <div className="sp-toast" role="status" data-show={!!toast}>
      {toast && <><span>{toast.message}</span>{toast.undo && <button type="button" onClick={onUndo}>Undo</button>}</>}
    </div>
  );
}

export function SubscriptionsSkeleton() {
  const row = (i: number) => <div key={i} className="sp-sk-row"><span className="sp-sk" /><span className="sp-sk-lines"><span className="sp-sk" style={{ height: 13, width: "58%" }} /><span className="sp-sk" style={{ height: 11, width: "36%" }} /></span><span className="sp-sk" style={{ height: 13, width: 48 }} /></div>;
  const tiles = [2, 5, 8, 13, 17, 22, 27];
  return (
    <div aria-busy="true" aria-label="Loading your subscriptions" role="status" data-testid="subscriptions-skeleton">
      <span className="sp-sr">Loading your subscriptions…</span>
      <section className="sp-card sp-hero" aria-hidden="true">
        <div className="sp-hero-top">
          <div className="sp-hc-l"><span className="sp-sk sp-sk-card" /><span className="sp-sk-lines" style={{ gap: 12 }}><span className="sp-sk" style={{ height: 18, width: 170 }} /><span className="sp-sk" style={{ height: 34, width: 200 }} /></span></div>
          <div className="sp-hc-r"><div className="sp-facts">{[0, 1].map((i) => <div key={i} className="sp-stat"><span className="sp-sk" style={{ display: "block", height: 12, width: 70 }} /><span className="sp-sk" style={{ display: "block", height: 26, width: 100, marginTop: 10 }} /></div>)}</div></div>
        </div>
        <div className="sp-hero-cal">
          <div className="sp-cal-h"><span className="sp-sk" style={{ height: 16, width: 110 }} /></div>
          <div className="sp-tl-sk">{Array.from({ length: 31 }, (_, i) => <span key={i} className="sp-sk-c">{tiles.includes(i) && <><span className="sp-sk sp-t" /><span className="sp-sk sp-a" /></>}<i /></span>)}</div>
          <div className="sp-hsum"><span className="sp-sk" style={{ width: 28, height: 28, borderRadius: 9 }} /><span className="sp-sk" style={{ height: 14, width: "min(420px,70%)" }} /></div>
        </div>
      </section>
      <div className="sp-tabs"><span className="sp-sk" style={{ display: "block", height: 48, maxWidth: 640, borderRadius: 16 }} /></div>
      <section className="sp-card sp-split" aria-hidden="true">
        <div className="sp-lp">{[0, 1, 2, 3, 4, 5].map(row)}</div>
        <aside className="sp-detail" style={{ padding: "28px 32px" }}>
          <span className="sp-sk" style={{ display: "block", width: 84, height: 84, borderRadius: 24 }} />
          <span className="sp-sk" style={{ display: "block", height: 44, width: "60%", marginTop: 22 }} />
          <span className="sp-sk" style={{ display: "block", height: 14, width: "80%", marginTop: 16 }} />
          <span className="sp-sk" style={{ display: "block", height: 56, marginTop: 28 }} />
        </aside>
      </section>
    </div>
  );
}

export function ErrorStage({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <section className="sp-card sp-stage" role="alert">
      <div className="sp-art"><img src={asset("ppl-1")} alt="" width={150} height={300} /></div>
      <div>
        <h2>That didn't load</h2>
        <p className="sp-lede">We couldn't reach the server, so we can't show your subscriptions right now. Nothing was changed or lost.</p>
        {message && <p className="sp-lede">{message}</p>}
        <div className="sp-eacts"><button type="button" className="sp-btn sp-primary" onClick={onRetry}>Try again</button></div>
      </div>
    </section>
  );
}

const STEPS: [string, string, string][] = [
  ["tour-1", "We read billing emails", "Receipts, renewal notices and free-trial emails from Netflix, Spotify, iCloud and the like."],
  ["ic-cal", "You see what renews, and when", "Each one lands here with its price, its next date and what you've paid so far."],
  ["tour-5", "Trials get a countdown", "When a card goes on file for a free trial, you see the days left before it starts charging."],
];
export function HowFound() {
  return (
    <section aria-label="How subscriptions are found">
      <p className="sp-sh sp-how-h">How subscriptions are found</p>
      <div className="sp-steps">
        {STEPS.map(([img, h, p], i) => (
          <div key={h} className="sp-card sp-step"><img src={asset(img)} alt="" width={110} height={110} /><div><span className="sp-label">Step {i + 1}</span><b>{h}</b><p>{p}</p></div></div>
        ))}
      </div>
    </section>
  );
}
