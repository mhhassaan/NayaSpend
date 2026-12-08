import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { rupees } from "../dashboard/greetingText";
import { buildChecklist, countDone, FOOD_LIMITS, nextUp, STRIP_LINE, type ChecklistId, type ChecklistInput, type ChecklistItem } from "./model";
import { Art, CheckMark, Count, Ring, useMedia, useReducedMotion } from "./parts";
import { useFoodPlan, type SetupFlow } from "./useSetup";
import "./onboarding.css";

// The top of the dashboard while setting up: what the first read of Gmail has found so far, and what is left to do.
// On a wide screen the list is a card; on a phone it is one slim "Next up" strip, so the page stays the page.

export type SetupData = {
  /** Budgets, bills and the pending count have all loaded, so nothing ticks wrongly while it loads. */
  ready: boolean;
  gmailConnected: boolean;
  hasData: boolean;
  review: number;
  budgets: ChecklistInput["budgets"];
  bills: ChecklistInput["bills"];
  /** The dashboard's first-run welcome card is showing; on a phone it says what the "Next up" strip would, so the strip steps aside. */
  firstRunCard?: boolean;
};

const initialOf = (name: string) => Array.from(name.trim())[0]?.toUpperCase() ?? "?";

function LiveCard({ flow, hasPlan }: { flow: SetupFlow; hasPlan: boolean }) {
  const p = flow.live.progress;
  const plan = useFoodPlan();
  const [picked, setPicked] = useState<number | null>(null);
  const choose = (rupeesPerMonth: number) => {
    setPicked(rupeesPerMonth);
    plan.mutate(rupeesPerMonth, { onError: () => setPicked(null) });
  };
  const counts: [string, number][] = [["Emails read", p?.emails ?? 0], ["Purchases", p?.purchases ?? 0], ["Bills", p?.bills ?? 0], ["Subscriptions", p?.subscriptions ?? 0]];
  return (
    <section className="ob-card ob-live" aria-label="Reading your NayaPay emails">
      <div className="ob-head">
        <h2>Reading your NayaPay emails</h2>
        <span className="ob-pill"><i className="ob-dot" aria-hidden="true" />Newest first</span>
      </div>
      <p className="ob-sub">Gmail won't tell us how many there are, so we just keep counting.</p>
      <dl className="ob-counts" role="status">
        {counts.map(([label, n]) => <div key={label}><dd><Count to={n} /></dd><dt>{label}</dt></div>)}
      </dl>
      <div className="ob-bar" aria-hidden="true" />
      {!!p?.recent.length && (
        <ul className="ob-feed" aria-label="Found so far">
          {p.recent.map((r) => (
            <li key={`${r.vendor}|${r.date}|${r.amount}`} className="ob-row">
              <span className="ob-av" aria-hidden="true">{initialOf(r.vendor)}</span>
              <span className="ob-m"><b>{r.vendor}</b><small>{r.kind === "income" ? "Money in" : "Purchase"}</small></span>
              <span className="ob-amt">{r.kind === "income" ? "+" : ""}{rupees(r.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      {(!hasPlan || picked !== null) && (
        <div className="ob-meanwhile">
          {picked !== null && !plan.isError ? (
            <p className="ob-sub" role="status">Noted. Food it is, {rupees(picked * 100)} a month. That's your first plan.</p>
          ) : (
            <>
              <h3>While we read: what should food cost you a month?</h3>
              <div className="ob-chips" role="group" aria-label="Food limit a month">
                {FOOD_LIMITS.map((v) => <button key={v} type="button" className="ob-chip" disabled={plan.isPending} onClick={() => choose(v)}>{rupees(v * 100)}</button>)}
              </div>
              <p className="ob-sub">Totally optional. It becomes your first plan.</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function FailureCard({ flow }: { flow: SetupFlow }) {
  return (
    <section className="ob-card" role="alert" aria-label="Reading stopped">
      <div className="ob-head"><h2>Gmail needs a look</h2></div>
      <p className="ob-sub">{flow.live.failure}</p>
      <div className="ob-actions">
        <button type="button" className="nd-btn is-primary" onClick={flow.live.retry}>Try again</button>
        <Link className="nd-btn" to="/capture-health">Open Capture Health</Link>
        <button type="button" className="ob-lnk" onClick={flow.live.carryOn}>Carry on without it</button>
      </div>
    </section>
  );
}

function Row({ item }: { item: ChecklistItem }) {
  return (
    <li className={item.done ? "is-done" : ""} data-id={item.id}>
      <span className="ob-bx" aria-hidden="true"><CheckMark /></span>
      <span className="ob-m"><b>{item.title}</b><small>{item.note}</small></span>
      {!item.done && !item.off ? <Link className="nd-btn ob-go" to={item.to}>Go</Link> : <span />}
      {item.done && <span className="ob-sr">Done</span>}
    </li>
  );
}

function Celebration({ onGone }: { onGone: () => void }) {
  const reduced = useReducedMotion();
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const a = setTimeout(() => setGone(true), reduced ? 2500 : 3800);
    const b = setTimeout(onGone, reduced ? 2600 : 4080);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [onGone, reduced]);
  return (
    <section className={`ob-card ob-done${gone ? " is-gone" : ""}`} role="status">
      <Art name="mascot-coin" className="ob-art" />
      <div><h2>That's the setup.</h2><p>The rest is just living. We'll keep count.</p></div>
    </section>
  );
}

function Checklist({ flow, items }: { flow: SetupFlow; items: ChecklistItem[] }) {
  const open = !flow.state?.dismissed;
  return (
    <section className="ob-card ob-list" aria-label="Getting set up">
      <div className="ob-head">
        <h2>Getting set up</h2>
        <span className="ob-tools">
          <Ring done={countDone(items)} total={items.length} />
          <button type="button" className="ob-lnk" aria-expanded={open} onClick={() => flow.patch({ dismissed: open })}>{open ? "Hide" : "Show"}</button>
        </span>
      </div>
      {open && <ul className="ob-ck">{items.map((x) => <Row key={x.id} item={x} />)}</ul>}
    </section>
  );
}

function Strip({ items }: { items: ChecklistItem[] }) {
  const [later, setLater] = useState<ChecklistId[]>([]);
  const next = nextUp(items, later);
  if (!next) return null;
  return (
    <section className="ob-strip" aria-label="Next setup step">
      <Ring done={countDone(items)} total={items.length} />
      <span className="ob-m"><small>Next up</small><b>{STRIP_LINE[next.id](next)}</b><small>{next.note}</small></span>
      <span className="ob-go-row">
        <Link className="nd-btn is-primary ob-go" to={next.to}>Go</Link>
        <button type="button" className="ob-lnk" onClick={() => setLater((l) => [...l, next.id])}>Later</button>
      </span>
    </section>
  );
}

export function SetupTop({ flow, data }: { flow: SetupFlow; data: SetupData }) {
  const { state, live } = flow;
  const phone = useMedia("(max-width: 699px)");
  const inSetup = !!state && !state.completedAt;
  const items = buildChecklist({
    gmailConnected: data.gmailConnected, hasData: data.hasData, reading: live.reading, emailsRead: live.progress?.emails ?? 0,
    review: data.review, budgets: data.budgets, bills: data.bills, hintsSeen: state?.hintsSeen ?? [], tipsOff: state?.tipsOff ?? false,
  });
  const allDone = items.every((x) => x.done);
  const ready = inSetup && data.ready;

  // Everything ticked: if it happened while watching, celebrate once; if it was already so on arrival, just close setup quietly.
  const sawOpen = useRef(false);
  const [celebrating, setCelebrating] = useState(false);
  const { patch } = flow;
  useEffect(() => {
    if (!ready || live.reading) return;
    if (!allDone) { sawOpen.current = true; return; }
    if (sawOpen.current) setCelebrating(true);
    else patch({ completed: true });
  }, [ready, allDone, live.reading, patch]);

  const finishCelebration = useCallback(() => { setCelebrating(false); patch({ completed: true }); }, [patch]);

  const showList = ready && !celebrating && !allDone && !(phone && data.firstRunCard);
  if (!live.reading && !live.failure && !(ready && celebrating) && !showList) return null;
  return (
    <div className={`ob-top${live.reading && showList && !phone ? " is-two" : ""}`}>
      {live.reading && <LiveCard flow={flow} hasPlan={data.budgets.some((b) => b.periodType === "monthly")} />}
      {!live.reading && live.failure && <FailureCard flow={flow} />}
      {ready && celebrating && <Celebration onGone={finishCelebration} />}
      {showList && (phone ? <Strip items={items} /> : <Checklist flow={flow} items={items} />)}
    </div>
  );
}
