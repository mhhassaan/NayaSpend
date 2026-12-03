import { useState, type CSSProperties, type FormEvent } from "react";
import { asset, Icon, iconName, kOf } from "./art";
import { DateField } from "../DateField";
import { Ring } from "./Ring";
import type { SubscriptionActions } from "./useSubscriptionActions";
import {
  addInt, diff, IV, IV_LABEL, IVLY, INTERVALS, kindLabel, mon, num, parseAmount, plural, rel, riseOf, rs, short, monthly, TRIAL_DAYS, trialLength, wd, type Row,
} from "./model";
import type { Interval } from "../../api/subscriptions";

// The right-hand side of the split: nothing selected (the soonest renewals), a subscription, or a trial.

const AMOUNT_HELP = "Enter an amount in rupees, like 1,200 or 1200.50.";

export function Pick({ soonest, onPick }: { soonest: Row[]; onPick: (id: number) => void }) {
  return (
    <div className="sp-pick sp-d-in">
      <img className="sp-art" src={asset("tour-4")} alt="" width={180} height={227} />
      <h2>Pick a subscription to see its history</h2>
      <p className="sp-why">Charges, price changes and what you've paid so far show up here.</p>
      {soonest.length > 0 && (
        <div className="sp-soonest">
          <p className="sp-sh">Coming up first</p>
          {soonest.map((s) => (
            <button key={s.id} type="button" className="sp-next" onClick={() => onPick(s.id)}>
              <Icon name={s.displayName} size={40} />
              <span><b>{s.displayName}</b><small>{short(s.nextDueDate as string)}, {rel(s.daysUntilDue as number)}</small></span>
              <span className="sp-am">{s.amountCents == null ? "Amount?" : rs(s.amountCents)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function CardLine({ s }: { s: Row }) {
  return (
    <div className="sp-cardline">
      <img src={asset("np-card")} alt="" width={22} height={31} />
      <span>{s.kind === "trial" && s.authorizedOn ? <>Card put on file <b>{short(s.authorizedOn)}</b>, </> : "Charged to "}<b>{s.cardLabel ?? "Card not recorded"}</b></span>
    </div>
  );
}

/** The selected subscription's own future: its next three dates on a mini strip like the hero's. */
function NextThree({ s, today }: { s: Row; today: string }) {
  const first = s.kind === "trial" ? s.trialEndsOn : s.nextDueDate;
  if (!first || !s.interval) return null;
  const dates = [0, 1, 2].map((k) => addInt(first, s.interval as Interval, k)), off = dates.map((d) => diff(today, d));
  const late = off[0] < 0, span = Math.max(1, off[2] - off[0]);
  const am = s.amountCents == null ? "Amount?" : rs(s.amountCents);
  const label = s.kind === "trial" ? "First 3 charges" : "Next 3 renewals";
  return (
    <div className="sp-sec">
      <p className="sp-sh"><span>{label}</span><span>{IVLY[s.interval]}</span></p>
      <div className={`sp-ns${late ? " sp-nl" : ""}`} role="img" aria-label={`${label}: ${dates.map(short).join(", ")}, ${am} each`}>
        <i className="sp-ln" />
        {!late && <span className="sp-td"><i /><em>Today</em></span>}
        {dates.map((d, i) => (
          <div key={d} className={`sp-nr${i === 0 && late ? " sp-late" : ""}`} style={{ "--x": (((off[i] - off[0]) / span) * 100).toFixed(2) } as CSSProperties}>
            <span className={`sp-nd ${kOf(s.displayName)}`}><img src={asset(iconName(s.displayName))} alt="" width={28} height={28} /></span>
            <b>{short(d)}</b><small>{i === 0 && late ? "late" : am}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

function AmountBox({ s, actions, text }: { s: Row; actions: SubscriptionActions; text: string }) {
  const [v, setV] = useState("");
  const [err, setErr] = useState("");
  const submit = async () => {
    const cents = parseAmount(v);
    if (cents == null) { setErr(AMOUNT_HELP); return; }
    setErr("");
    await actions.saveAmount(s, cents);
  };
  return (
    <div className="sp-rev">
      <p>{text}</p>
      <div className="sp-row2">
        <label className="sp-field">Rs.<input data-amt inputMode="decimal" enterKeyHint="done" placeholder="e.g. 2,000" aria-label="Amount in rupees" value={v} onChange={(e) => { setV(e.target.value); setErr(""); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void submit(); } }} /></label>
        <button type="button" className="sp-btn sp-sm" disabled={actions.busy === s.id} onClick={() => void submit()}>Save amount</button>
      </div>
      {err && <p className="sp-err" role="alert">{err}</p>}
    </div>
  );
}

function EditForm({ s, actions, onClose }: { s: Row; actions: SubscriptionActions; onClose: () => void }) {
  const trial = s.kind === "trial";
  const [name, setName] = useState(s.displayName);
  const [amount, setAmount] = useState(s.amountCents == null ? "" : String(s.amountCents / 100));
  const [interval, setInterval] = useState<Interval | "">(s.interval ?? "");
  const [date, setDate] = useState((trial ? s.trialEndsOn : s.nextDueDate) ?? "");
  const [err, setErr] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setErr("Give it a name."); return; }
    const cents = parseAmount(amount);
    if (cents === undefined) { setErr(AMOUNT_HELP); return; }
    setErr("");
    const base = { name: name.trim(), amountCents: cents, interval: interval || null };
    const ok = await actions.save(s, trial ? { ...base, trialEndsOn: date || null } : { ...base, nextDueDate: date || null });
    if (ok) onClose();
  };
  const own = actions.error && actions.error.id === s.id ? actions.error.message : "";
  return (
    <form className="sp-eform" onSubmit={(e) => void submit(e)} noValidate aria-label={`Edit ${s.displayName}`}>
      <label className="sp-fld"><span>Name</span><input name="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoCapitalize="words" enterKeyHint="next" maxLength={200} autoFocus /></label>
      <div className="sp-fld2">
        <label className="sp-fld"><span>{trial ? "Price after the trial (Rs.)" : "Amount (Rs.)"}</span><input name="amount" inputMode="decimal" enterKeyHint="done" value={amount} onChange={(e) => setAmount(e.target.value)} autoComplete="off" /></label>
        <label className="sp-fld"><span>How often</span>
          <select name="interval" value={interval} onChange={(e) => setInterval(e.target.value as Interval | "")}>
            <option value="">Not set</option>
            {INTERVALS.map((k) => <option key={k} value={k}>{IV_LABEL[k]}</option>)}
          </select>
        </label>
      </div>
      <div className="sp-fld"><span>{trial ? "Trial ends" : "Next charge"}</span><DateField label={trial ? "Trial ends" : "Next charge"} name="date" value={date} onChange={setDate} /></div>
      <p className="sp-err" role="alert">{err || own}</p>
      <div className="sp-row3"><button type="submit" className="sp-btn sp-primary sp-sm" disabled={actions.busy === s.id}>Save</button><button type="button" className="sp-btn sp-sm" onClick={onClose}>Cancel</button></div>
    </form>
  );
}

function Actions({ s, actions, edit, setEdit }: { s: Row; actions: SubscriptionActions; edit: boolean; setEdit: (v: boolean) => void }) {
  const [asking, setAsking] = useState(false);
  const trial = s.kind === "trial", busy = actions.busy === s.id;
  const own = actions.error && actions.error.id === s.id && !edit ? actions.error.message : "";
  if (edit) return <EditForm s={s} actions={actions} onClose={() => setEdit(false)} />;
  return (
    <>
      <div className="sp-acts2">
        {trial && <button type="button" className="sp-btn sp-primary sp-sm" disabled={busy} onClick={() => void actions.keep(s)}>Keep it</button>}
        {!trial && <button type="button" className="sp-btn sp-sm" onClick={() => setEdit(true)}>Edit</button>}
        <button type="button" className={`sp-btn sp-sm${trial ? "" : " sp-ghost"}`} disabled={busy} onClick={() => void actions.dismiss(s)}>{trial ? "Not a trial" : "Not a subscription"}</button>
        {trial && <button type="button" className="sp-btn sp-sm sp-ghost" onClick={() => setEdit(true)}>Edit</button>}
        {s.source === "manual" && !asking && <button type="button" className="sp-btn sp-sm sp-ghost" onClick={() => setAsking(true)}>Delete</button>}
      </div>
      {asking && (
        <div className="sp-del" role="alertdialog" aria-label={`Delete ${s.displayName}`}>
          <span>Delete this one for good?</span>
          <button type="button" className="sp-btn sp-sm" disabled={busy} onClick={() => void actions.remove(s)}>Yes, delete</button>
          <button type="button" className="sp-btn sp-sm sp-ghost" onClick={() => setAsking(false)}>Keep it</button>
        </div>
      )}
      {own && <p className="sp-note sp-err" role="alert">{own}</p>}
    </>
  );
}

export function SubDetail({ s, today, actions, edit, setEdit, animate }: { s: Row; today: string; actions: SubscriptionActions; edit: boolean; setEdit: (v: boolean) => void; animate: boolean }) {
  const unknown = s.amountCents == null;
  const rise = riseOf(s), h = s.chargeHistory.slice(-8), max = Math.max(...h.map((c) => c.amountCents || 0), 1);
  const riseIdx = rise ? rise.i - (s.chargeHistory.length - h.length) : -1;
  const paid = s.chargeHistory.reduce((n, c) => n + (c.amountCents || 0), 0);
  const d = s.daysUntilDue as number;
  const nxt = !s.nextDueDate ? <p className="sp-next-s">Next date unknown. Edit it so this shows up in what's coming.</p>
    : s.overdue ? <p className="sp-next-s sp-late"><b>Was due {wd(s.nextDueDate).slice(0, 3)}, {short(s.nextDueDate)}</b>, {rel(d)}. We haven't seen the charge yet.</p>
    : <p className="sp-next-s">Renews <b>{wd(s.nextDueDate).slice(0, 3)}, {short(s.nextDueDate)}</b>, {rel(d)}{unknown ? "" : ` for ${rs(s.amountCents as number)}`}.</p>;
  return (
    <div className={`sp-d-in${animate ? " sp-in" : ""}`} data-sub={s.id}>
      <div className="sp-dhead"><Icon name={s.displayName} size={84} /><div className="sp-dmeta"><span className="sp-label">{kindLabel(s)}</span><h2 className="sp-dm">{s.displayName}</h2></div></div>
      {unknown ? <div className="sp-fig sp-nil">Amount unknown</div> : <div className="sp-fig"><small>Rs.</small>{num(s.amountCents as number)}<span>/ {s.interval ? IV[s.interval] : "time"}</span></div>}
      {nxt}
      {(s.overdue || rise || s.convertedFromTrial || (s.interval === "yearly" && !unknown)) && <div className="sp-pills">
        {s.overdue && <span className="sp-pill sp-late">Late</span>}
        {rise && <span className="sp-pill">Price rose in {mon(rise.date)}</span>}
        {s.convertedFromTrial ? <span className="sp-pill sp-cool">Started as a free trial</span> : null}
        {s.interval === "yearly" && !unknown && <span className="sp-pill sp-cool">Yearly plan, about {rs(monthly(s))} a month</span>}
      </div>}
      {unknown && <AmountBox s={s} actions={actions} text="We saw this one on your card but not what it costs. Add the amount so it counts in your totals." />}
      <CardLine s={s} />
      <NextThree s={s} today={today} />
      <div className="sp-sec">
        <p className="sp-sh"><span>Charge history</span><span>{h.length ? plural(s.chargeHistory.length, "charge", "charges") : ""}</span></p>
        {h.length ? (
          <>
            <div className="sp-vb" role="img" aria-label={`Last ${h.length} charges`}>
              {h.map((c, i) => <i key={`${c.date}-${i}`} className={i === riseIdx ? "sp-rise" : ""} style={{ "--h": `${Math.max(8, Math.round((c.amountCents / max) * 100))}%` } as CSSProperties} title={`${short(c.date)}: ${rs(c.amountCents)}`} />)}
            </div>
            <div className="sp-vl"><span>{short(h[0].date)}</span><span>{short(h[h.length - 1].date)}</span></div>
            {rise && <p className="sp-rise-n"><b>{rs(rise.from)} → {rs(rise.to)}</b> in {mon(rise.date)}. That's {rs(rise.to - rise.from)} more each time.</p>}
          </>
        ) : <p className="sp-none sp-muted">No charges seen yet{unknown ? "" : ", so there's no history to show."}</p>}
      </div>
      <p className="sp-since">With you since <b>{mon(s.firstSeenOn)}</b>{paid ? <> · <b>{rs(paid)}</b> paid so far</> : " · no charges seen yet"}</p>
      <Actions s={s} actions={actions} edit={edit} setEdit={setEdit} />
    </div>
  );
}

export function TrialDetail({ s, today, actions, edit, setEdit, animate }: { s: Row; today: string; actions: SubscriptionActions; edit: boolean; setEdit: (v: boolean) => void; animate: boolean }) {
  const L = s.daysLeft;
  const when = L == null ? "Trial length unknown" : L < 0 ? `Ended ${rel(L)}` : L === 0 ? "Ends today" : L === 1 ? "Ends tomorrow" : `Ends in ${L} days`;
  const date = s.trialEndsOn ? `${wd(s.trialEndsOn).slice(0, 3)}, ${short(s.trialEndsOn)}` : "";
  const price = s.amountCents != null ? `then ${rs(s.amountCents)} a ${s.interval ? IV[s.interval] : "month"}` : "price after the trial is unknown";
  const len = trialLength(s), busy = actions.busy === s.id;
  return (
    <div className={`sp-d-in${animate ? " sp-in" : ""}`} data-sub={s.id}>
      <div className="sp-dhead"><Icon name={s.displayName} size={84} /><div className="sp-dmeta"><span className="sp-label">Free trial</span><h2 className="sp-dm">{s.displayName}</h2></div></div>
      <div className="sp-tbig"><Ring s={s} big /><div className="sp-tx"><b>{when}</b><span>{date ? `${date} · ` : ""}{price}</span></div></div>
      {s.authorizedOn && (
        <div className={L == null ? "sp-rev" : "sp-sec"}>
          {L == null
            ? <p>A card went on file for this on {short(s.authorizedOn)}, but we don't know how long the trial lasts. How long is it?</p>
            : <p className="sp-sh"><span>Trial length</span><span>{len != null ? plural(len, "day", "days") : ""}</span></p>}
          <div className="sp-chips" role="group" aria-label="Trial length" style={L == null ? { marginTop: 10 } : undefined}>
            {TRIAL_DAYS.map((n) => <button key={n} type="button" className="sp-chip" aria-pressed={len === n} disabled={busy} onClick={() => void actions.setTrialDays(s, n)}>{n} days</button>)}
          </div>
        </div>
      )}
      {s.amountCents == null && <AmountBox s={s} actions={actions} text="What does it cost after the trial? Add it so you know what you'd pay." />}
      <CardLine s={s} />
      <NextThree s={s} today={today} />
      <div className="sp-trial-art" style={{ marginTop: 20 }}><img src={asset("tour-5")} alt="" width={116} height={136} /><p className="sp-muted" style={{ fontSize: 14, textWrap: "pretty" } as CSSProperties}>A trial costs nothing until it ends. Keep it if you use it, or tell us it isn't a trial and we'll stop watching.</p></div>
      <Actions s={s} actions={actions} edit={edit} setEdit={setEdit} />
    </div>
  );
}
