import type { CSSProperties, KeyboardEvent, RefObject } from "react";
import { asset, iconName, kOf } from "./art";
import { Ring } from "./Ring";
import { IV, IVLY, monthly, monthlyTotal, num, plural, rel, rs, short, shortName, type Row, type Tab } from "./model";

// The list on the left of the split, the share meter above it (All tab), and the Ended panel.

function ListRow({ s, on, onSelect }: { s: Row; on: boolean; onSelect: (id: number) => void }) {
  const trial = s.kind === "trial";
  const sub = trial
    ? (s.amountCents != null ? `then ${rs(s.amountCents)} / ${s.interval ? IV[s.interval] : "month"}` : <><span className="sp-qchip">Price?</span>after the trial</>)
    : (s.amountCents == null ? <><span className="sp-qchip">Amount?</span>{s.interval ? IVLY[s.interval] : ""}</> : `${rs(s.amountCents)} / ${s.interval ? IV[s.interval] : "time"}`);
  const end = trial
    ? <span className="sp-e sp-ringe"><Ring s={s} /><small>{s.daysLeft == null ? "length?" : s.daysLeft <= 0 ? "ends today" : "days left"}</small></span>
    : s.nextDueDate == null ? <span className="sp-e"><b>No date</b></span>
    : s.overdue ? <span className="sp-e sp-late"><b>late</b><small>{short(s.nextDueDate)}</small></span>
    : <span className="sp-e"><b>{short(s.nextDueDate)}</b><small>{rel(s.daysUntilDue as number)}</small></span>;
  return (
    <div className="sp-r" role="option" id={`sp-r${s.id}`} data-id={s.id} aria-selected={on} onClick={() => onSelect(s.id)}>
      <span className={`sp-art ${kOf(s.displayName)}`}><img src={asset(iconName(s.displayName))} alt="" width={40} height={40} /></span>
      <div className="sp-m"><b>{s.displayName}</b><small>{sub}</small></div>
      {end}
    </div>
  );
}

export function ListPane({ tab, list, sel, listRef, onSelect, onKeyDown }: {
  tab: Exclude<Tab, "ended">; list: Row[]; sel: number | null; listRef: RefObject<HTMLDivElement>;
  onSelect: (id: number) => void; onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
}) {
  const tot = monthlyTotal(list.filter((s) => s.kind !== "trial"));
  const one = tab === "trials" ? "trial" : tab === "soon" ? "renewal" : "subscription";
  const many = tab === "trials" ? "trials" : tab === "soon" ? "renewals" : "subscriptions";
  const T = { all: "by next renewal", trials: "by days left", soon: "next 2 weeks and anything late" }[tab];
  return (
    <div className="sp-lp">
      <div className="sp-lhead" id="sp-lhead"><span><b>{plural(list.length, one, many)}</b></span><span>{T}</span></div>
      <div className="sp-list" id="sp-list" role="listbox" aria-label="Subscriptions" tabIndex={0} ref={listRef} aria-activedescendant={sel != null && list.some((s) => s.id === sel) ? `sp-r${sel}` : undefined} onKeyDown={onKeyDown}>
        {list.length ? (
          <>
            {list.map((s) => <ListRow key={s.id} s={s} on={s.id === sel} onSelect={onSelect} />)}
            <div className="sp-lfoot">
              {tab === "trials" ? <><b>How to read this</b><ul><li>The ring counts the days left. It turns red inside 3 days.</li><li>Nothing is charged until a trial ends.</li><li>"Keep it" turns the trial into a subscription on your card.</li></ul></>
                : tab === "soon" ? <>Due in this window: <b>{rs(list.filter((s) => s.kind !== "trial" && !s.overdue).reduce((n, s) => n + (s.amountCents || 0), 0))}</b>, plus anything marked late.</>
                : <>Together about <b>{rs(tot)}</b> a month.</>}
            </div>
          </>
        ) : (
          <div className="sp-lempty"><p>{tab === "trials" ? "No trials running" : "Nothing coming up"}</p><span>{tab === "trials" ? "When a card is put on file for a free trial, it shows up here with a countdown." : "No renewals in the next two weeks."}</span></div>
        )}
      </div>
    </div>
  );
}

/** Each subscription's slice of the monthly total. A segment selects that subscription. */
export function ShareMeter({ subs, onPick }: { subs: Row[]; onPick: (id: number, kb: boolean, touch: boolean) => void }) {
  const byM = subs.filter((s) => monthly(s) > 0).sort((a, b) => monthly(b) - monthly(a));
  if (!byM.length) return null;
  const tot = byM.reduce((n, s) => n + monthly(s), 0), t1 = tot || 1;
  const pct = (s: Row) => Math.round((monthly(s) / t1) * 100);
  return (
    <div className="sp-share" id="sp-share">
      <div className="sp-sh-h"><span>Share of your monthly total</span><b>{rs(Math.round(tot))} a month</b></div>
      <div className="sp-split-meter" role="group" aria-label="Share of the monthly total, by subscription">
        {byM.map((s) => (
          <button
            key={s.id} type="button" className={kOf(s.displayName)} style={{ "--w": (monthly(s) / t1).toFixed(4) } as CSSProperties}
            data-hp={s.id} aria-label={`${s.displayName}, ${pct(s)}% of the monthly total`} title={`${shortName(s.displayName)} ${pct(s)}%`}
            onClick={(e) => onPick(s.id, e.detail === 0, (e.nativeEvent as PointerEvent).pointerType === "touch")}
          />
        ))}
      </div>
      <div className="sp-legend">
        {byM.slice(0, 4).map((s) => <span key={s.id} className={kOf(s.displayName)}><i /><b>{shortName(s.displayName)}</b>{pct(s)}%</span>)}
        {byM.length > 4 && <span>and {byM.length - 4} more</span>}
      </div>
    </div>
  );
}

export function EndedPanel({ rows, big, busy, onBack }: { rows: Row[]; big: boolean; busy: number | null; onBack: (s: Row) => void }) {
  if (!rows.length) {
    return (
      <section className="sp-card sp-ended" aria-label="Ended and dismissed">
        <div className="sp-ended-l"><img src={asset("tour-6")} alt="" width={190} height={160} /><p><b>Nothing ended or dismissed.</b></p><p>When you mark something "Not a subscription", or we see it stop, it waits here so you can bring it back.</p></div>
        <div className="sp-ended-r" />
      </section>
    );
  }
  const tot = monthlyTotal(rows);
  return (
    <section className="sp-card sp-ended" aria-label="Ended and dismissed">
      <div className="sp-ended-l">
        <img src={asset("mascot-piggy")} alt="" width={150} height={134} />
        <div className="sp-fig sp-num"><small>Rs.</small>{num(tot)}</div>
        <p><b>a month you no longer pay.</b> That's {rs(tot * 12)} a year{big ? ", and you can still change your mind" : ""}.</p>
        {big && <p>Bring any of these back if it was a mistake, and it goes straight onto your card's list.</p>}
      </div>
      <div className="sp-ended-r">
        {rows.map((s) => (
          <div key={s.id} className="sp-r" data-id={s.id}>
            <span className={`sp-art ${kOf(s.displayName)}`}><img src={asset(iconName(s.displayName))} alt="" width={40} height={40} /></span>
            <div className="sp-m">
              <b>{s.displayName}<span className="sp-tag">{s.status === "dismissed" ? "Dismissed" : "Ended"}</span></b>
              <small>{s.amountCents == null ? "Amount unknown" : `${rs(s.amountCents)} / ${s.interval ? IV[s.interval] : "time"}`}{s.lastChargedOn ? ` · last charged ${short(s.lastChargedOn)}` : ""}</small>
            </div>
            <button type="button" className="sp-btn sp-sm" disabled={busy === s.id} aria-label={`Bring back ${s.displayName}`} onClick={() => onBack(s)}>Bring back</button>
          </div>
        ))}
      </div>
    </section>
  );
}

