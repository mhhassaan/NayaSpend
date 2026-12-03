import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { errorText } from "../../api/errors";
import { nameOf } from "../transactions/model";
import type { Bill } from "../../types/transaction";
import { BillForm } from "./BillForm";
import { BillArt, CheckIcon, CloseIcon, FoundInEmail, MailIcon } from "./parts";
import {
  amountOf, days, deltaText, diff, intervalLabel, long, looksPaid, looksText, markedInfo, nextAfterPay, rel, reminderText, rs, short, statusOf, step,
  type Ctx,
} from "./model";
import type { BillInput } from "./useBillActions";

// One sheet for a bill: its details, the form to change it, and the delete question. A side sheet on wide screens,
// a bottom sheet on phones. It slides in with transform and opacity only and reverses if closed mid-flight.

export type SheetMode = "detail" | "edit" | "add";
const reduced = () => typeof matchMedia !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches;

export function BillSheet({ bill, start, vendor, date, hint, open, ctx, onClose, onExited, onPay, onSave, onDelete }: {
  bill: Bill | null;
  start: SheetMode;
  vendor?: string;
  date?: string;
  hint?: "pay";
  open: boolean;
  ctx: Ctx;
  onClose: () => void;
  onExited: () => void;
  onPay: (bill: Bill) => void;
  onSave: (bill: Bill | null, patch: Partial<BillInput>) => Promise<void>;
  onDelete: (bill: Bill) => Promise<void>;
}) {
  const ref = useRef<HTMLElement>(null);
  const [on, setOn] = useState(false);
  const [mode, setMode] = useState<SheetMode>(start);
  const [confirming, setConfirming] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const exited = useRef(onExited);
  exited.current = onExited;

  // Slide in on the next frame (so the closed state is painted first); slide out, then let the page drop the sheet.
  useEffect(() => {
    if (open) { const r = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(r); }
    setOn(false);
    const t = setTimeout(() => exited.current(), reduced() ? 180 : 340);
    return () => clearTimeout(t);
  }, [open]);
  useEffect(() => { ref.current?.toggleAttribute("inert", !open); }, [open]);
  useEffect(() => { if (open && mode === "detail" && !confirming) ref.current?.focus({ preventScroll: true }); }, [open, mode, confirming]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onClose(); } };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Keep Tab inside the sheet while it is open.
  const trap = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Tab") return;
    const list = [...(ref.current?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex='-1'])") ?? [])].filter((n) => n.offsetParent !== null || n === document.activeElement);
    if (!list.length) return;
    const first = list[0], last = list[list.length - 1], at = document.activeElement;
    if (e.shiftKey && (at === first || at === ref.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  };

  const editing = mode !== "detail";
  const title = mode === "add" ? "Add a bill" : mode === "edit" ? "Edit bill" : bill?.vendor ?? "Bill";
  const status = bill ? statusOf(bill, ctx) : null;

  const confirmDelete = async () => {
    if (!bill) return;
    setDeleting(true);
    setDelError(null);
    try { await onDelete(bill); } catch (err) { setDelError(errorText(err)); setDeleting(false); }
  };

  return (
    <>
      <div className="bl-scrim" data-show={on} onClick={onClose} aria-hidden="true" />
      <section ref={ref} className="bl-sheet" data-open={on} role="dialog" aria-modal="true" aria-label={mode === "add" ? "Add a bill" : mode === "edit" ? `Edit ${bill?.vendor ?? "bill"}` : `${bill?.vendor ?? "Bill"} details`} tabIndex={-1} onKeyDown={trap}>
        <div className="bl-grab" aria-hidden="true" />
        <div className="bl-sh-in">
          <header className="bl-sh-h">
            {!editing && bill && <BillArt vendor={bill.vendor} logoFileId={bill.logoFileId} className="lg" />}
            <div className="bl-sh-id">
              <h2>{title}</h2>
              {editing ? (bill && <p className="bl-sh-sub">{bill.vendor}</p>) : status && <span className="bl-pill" data-tone={status.tone}>{status.word}</span>}
              {!editing && bill?.source === "email" && <FoundInEmail className="in-sheet" />}
            </div>
            <button type="button" className="bl-sx" aria-label="Close" onClick={onClose}><CloseIcon /></button>
          </header>
          <div className="bl-sh-sc">
            <div className="bl-sh-g" key={`${mode}-${confirming}`}>
              {confirming && bill ? (
                <div className="bl-cfm" role="alertdialog" aria-labelledby="bl-cft">
                  <p id="bl-cft"><b>Delete {bill.vendor}?</b></p>
                  <p>We’ll stop tracking it and stop its reminders. This can’t be undone.</p>
                  <p className="bl-err" role="alert">{delError}</p>
                  <div className="bl-acts2">
                    <button type="button" className="bl-btn" autoFocus disabled={deleting} onClick={() => setConfirming(false)}>Keep it</button>
                    <button type="button" className="bl-btn danger" disabled={deleting} onClick={() => void confirmDelete()}>Delete</button>
                  </div>
                </div>
              ) : editing ? (
                <BillForm
                  bill={mode === "edit" ? bill : null}
                  vendor={vendor}
                  date={date}
                  hint={hint}
                  today={ctx.today}
                  onCancel={() => { if (mode === "add" || !bill) onClose(); else setMode("detail"); }}
                  onSubmit={async (patch) => {
                    await onSave(mode === "edit" ? bill : null, patch);
                    if (mode === "edit") setMode("detail");
                  }}
                  onDelete={mode === "edit" && bill ? () => { setDelError(null); setConfirming(true); } : undefined}
                />
              ) : bill ? (
                <Detail bill={bill} ctx={ctx} onPay={onPay} onEdit={() => setMode("edit")} />
              ) : null}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function Detail({ bill, ctx, onPay, onEdit }: { bill: Bill; ctx: Ctx; onPay: (b: Bill) => void; onEdit: () => void }) {
  const paid = markedInfo(bill, ctx);
  const lp = paid ? null : looksPaid(bill, ctx);
  const st = step(bill.expectedInterval);
  const left = diff(bill.nextDueDate, ctx.today);
  const say = paid
    ? `Paid${paid.on ? ` ${short(paid.on)}` : ""} · next due ${short(bill.nextDueDate)}`
    : left < 0
      ? `${days(-left)} past ${short(bill.nextDueDate)}. Paid already? Mark it and we’ll move to the next date.`
      : `Due ${long(bill.nextDueDate)} · ${rel(bill.nextDueDate, ctx.today)}`;
  const hist = (ctx.history.get(bill.id) ?? []).slice(0, 5);
  const after = nextAfterPay(bill, ctx.today);
  return (
    <>
      <div className="bl-sh-main">
        <div className="bl-fig" data-tone={!paid && left < 0 ? "amber" : ""}>{rs(bill.expectedAmount)}<small>{intervalLabel(bill.expectedInterval).toLowerCase()}</small></div>
        <p className="bl-psay">{say}</p>
        {paid ? (
          <div className="bl-done"><CheckIcon /><span>All set for now</span></div>
        ) : lp ? (
          <div className="bl-lp">
            <span className="bl-lp-k">Looks paid</span>
            <p>{looksText(lp)}.</p>
            <button type="button" className="bl-btn primary" onClick={() => onPay(bill)}>Yes, mark paid</button>
          </div>
        ) : (
          <button type="button" className="bl-btn primary wide" onClick={() => onPay(bill)}><CheckIcon /> Mark as paid</button>
        )}
      </div>
      <div className="bl-sh-more">
        <section className="bl-sec">
          <p className="bl-sh">How often</p>
          <p className="bl-lim">
            {st && after ? `${intervalLabel(bill.expectedInterval)}. After you mark it paid, the next date is ${short(after)}.` : `“${bill.expectedInterval}”. We can’t read that, so we only show the date you saved.`}
          </p>
        </section>
        <section className="bl-sec">
          <p className="bl-sh">Reminder</p>
          <p className="bl-lim bl-mailed"><MailIcon /><span>{reminderText(bill, ctx.today)}</span></p>
        </section>
        <section className="bl-sec">
          <p className="bl-sh">Payments we’ve seen</p>
          {hist.length ? (
            <ul className="bl-hl">
              {hist.map((t) => {
                const d = amountOf(t) - bill.expectedAmount;
                return (
                  <li key={t.id}>
                    <span className="hd">{short(t.date)}</span>
                    <span className="hv">{nameOf(t)}{d !== 0 && <small>{deltaText(d)}</small>}</span>
                    <span className="ha">{rs(amountOf(t))}</span>
                  </li>
                );
              })}
            </ul>
          ) : !ctx.ready ? (
            <p className="bl-none">Getting your payments…</p>
          ) : (
            <p className="bl-none">Nothing captured for {bill.vendor} yet. When a payment shows up near the date, we’ll offer to mark it paid.</p>
          )}
        </section>
        <div className="bl-sh-foot"><button type="button" className="bl-btn" onClick={onEdit}>Edit</button></div>
      </div>
    </>
  );
}

