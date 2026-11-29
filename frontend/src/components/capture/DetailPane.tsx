import { Fragment } from "react";
import { Link } from "react-router-dom";
import { Art } from "../draft";
import { landingArt } from "../landing/art";
import { monthName } from "../dashboard/model";
import { counted, dshort, monthOf, nameOf, rs } from "../transactions/model";
import type { TransactionActions } from "../transactions/useTransactionActions";
import { RejectControl } from "./Reject";
import {
  amountPattern, artFor, datePattern, highlight, longDate, merchantPattern, KIND_LABEL, stamp, SUBJECTS, txLink,
  type Display, type Email, type Kind,
} from "./model";

const ARROW = (
  <svg viewBox="0 0 36 36" width="32" height="32" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="18" cy="18" r="16.5" strokeWidth="1.5" /><path d="M18 11v13M12.5 19l5.5 5.5 5.5-5.5" /></svg>
);

/* ======================================================================== the selected email */

export function Evidence({ e, emails, actions, animateIn, onPick, onOverview }: { e: Email; emails: Email[]; actions: TransactionActions; animateIn: boolean; onPick: (id: number) => void; onOverview: () => void }) {
  const t = e.row;
  const inn = t.amount > 0;
  const mn = monthName(monthOf(t));
  // The merchant of a held-back email is just the sender address, so only look for it in purchases.
  const merchant = e.waiting ? null : nameOf(t);
  const { segs, found } = highlight(e.excerpt, [
    { kind: "a", pattern: amountPattern(t.amount) },
    { kind: "m", pattern: merchant ? merchantPattern(merchant) : null },
    { kind: "d", pattern: datePattern(t.date) },
  ]);

  type Chip = { kind: Kind; value: string | null; note: string };
  const chips: Chip[] = [
    { kind: "a", value: found.a ? `${inn ? "+" : ""}${rs(t.amount)}` : null, note: "in the email" },
    { kind: "m", value: found.m && merchant ? merchant : null, note: "in the email" },
    found.d ? { kind: "d", value: longDate(t.date), note: "in the email" } : e.waiting ? { kind: "d", value: longDate(t.date), note: "from the day it arrived" } : { kind: "d", value: null, note: "" },
  ];
  const read = chips.filter((c) => c.value).length;
  const heading = read === 3 ? "We read these three things" : read === 0 ? "We couldn't read any of these three things" : `We could only read ${read === 1 ? "one" : "two"} of these three things`;

  const same = e.waiting ? [] : emails.filter((x) => x.id !== e.id && !x.waiting && x.row.vendorNormalized === t.vendorNormalized).slice(0, 3);

  return (
    <div className={`cp-din${animateIn ? " in" : ""}`}>
      <div className="cp-from">
        <img src={landingArt("np-icon")} alt="" draggable={false} />
        <span className="cp-flabel">From <b>NayaPay</b> · {stamp(e.date)}</span>
        <button type="button" className="cp-back" aria-label="Back to how the connection works" onClick={onOverview}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>Overview
        </button>
      </div>
      <h2 className="cp-dm">{e.subject}</h2>
      <blockquote className="cp-quote">
        <span className="cp-qk">What the email said</span>
        {e.excerpt
          ? segs.map((s, i) => (s.kind ? <mark key={i} className={`cp-hit ${s.kind}`}>{s.text}</mark> : <Fragment key={i}>{s.text}</Fragment>))
          : "We didn't keep the text of this email."}
      </blockquote>
      <div className="cp-read">
        <h3 className="cp-sh">{heading}</h3>
        <ul className="cp-three">
          {chips.map((c) => (
            <li key={c.kind} className={c.value ? c.kind : "x"}>
              <span><i />{KIND_LABEL[c.kind]}</span>
              <b>{c.value ?? "Not found"}</b>
              <small>{c.value ? c.note : "not in the email"}</small>
            </li>
          ))}
        </ul>
      </div>

      {e.waiting ? (
        <>
          <div className="cp-arrow" aria-hidden="true">{ARROW}<b>Waiting</b><hr /></div>
          <article className="cp-why-card" aria-label="Why it's waiting">
            <p className="cp-rvk"><i className="cp-dot" />Why it's waiting</p>
            <p className="cp-rvwhy">{e.reason}</p>
            <p className="cp-mini">Until you decide, it stays out of your {mn} totals.</p>
            <div className="cp-rvacts">
              <Link className="cp-btn sm primary" to={txLink(e)}>Review in Transactions</Link>
              <RejectControl email={e} actions={actions} />
            </div>
          </article>
        </>
      ) : (
        <>
          <div className="cp-arrow" aria-hidden="true">{ARROW}<b>Became</b><hr /></div>
          <div className="cp-became">
            <Art name={artFor(t.category)} />
            <span className="cp-bm"><b>{nameOf(t)}</b><small>{t.category}</small></span>
            <span className={`cp-ba${inn ? " in" : ""}`}>{inn ? "+" : ""}{rs(t.amount)}</span>
            <div className="cp-bf">
              <span>{counted(t) ? (inn ? `Counted as money in for ${mn}` : `Counted in your ${mn} spending`) : "Held out of your totals while a duplicate is checked"}</span>
              <Link className="cp-btn sm" to={txLink(e)}>Open in Transactions <span aria-hidden="true">›</span></Link>
            </div>
          </div>
        </>
      )}

      {!e.waiting && (
        <section className="cp-sec">
          <h3 className="cp-sh">From the same merchant</h3>
          {same.length
            ? same.map((x) => (
              <button key={x.id} type="button" className="cp-sim" onClick={() => onPick(x.id)}>
                <span className="cp-sd">{dshort(x.date)}</span>
                <span className="cp-sc">{x.row.category}</span>
                <span className="cp-sa">{rs(x.row.amount)}</span>
              </button>
            ))
            : <p className="cp-none">This is the only email from {nameOf(t)} so far.</p>}
        </section>
      )}
    </div>
  );
}

/* ======================================================================== nothing selected: the connection, explained */

export type OverviewProps = {
  display: Display;
  stateKey: string;
  now: number;
  attempt: number | null;
  waiting: Email[];
  lastPurchase: Email | undefined;
  errorDetail: string | null;
  animateIn: boolean;
  onPick: (id: number) => void;
};

export function Overview({ display: d, stateKey, now, attempt, waiting, lastPurchase, errorDetail, animateIn, onPick }: OverviewProps) {
  const L = d.lead;
  const healthy = stateKey === "healthy";
  const mins = healthy && attempt != null ? Math.ceil((attempt + 36e5 - now) / 6e4) : null;
  const when = attempt != null ? Math.max(0, Math.round((now - attempt) / 60000)) : null;
  const agoShort = when == null ? null : when < 1 ? "just now" : when < 60 ? `${when} min ago` : when < 1440 ? `${Math.round(when / 60)} h ago` : `${Math.round(when / 1440)} days ago`;

  return (
    <div className={`cp-din cp-ov${animateIn ? " in" : ""}`}>
      <div className="cp-lead" data-tone={L.tone}>
        <img className="cp-lart" src={landingArt(L.art)} alt="" draggable={false} />
        <div>
          <span className="cp-label">{L.kicker}</span>
          <h2 className="cp-dm">{L.title}</h2>
          <p>{L.cause}</p>
          {L.works && <p className="cp-works"><b>What still works</b> {L.works}</p>}
          {d.problem && errorDetail && (
            <details className="cp-tech">
              <summary>Technical details</summary>
              <p>{errorDetail}</p>
            </details>
          )}
          {healthy && waiting.length > 0 && (
            <div className="cp-btns"><button type="button" className="cp-btn sm primary" onClick={() => onPick(waiting[0].id)}>Show me the first one</button></div>
          )}
        </div>
      </div>

      <section className="cp-how">
        <img src={landingArt("privacy-lock")} alt="" draggable={false} />
        <div>
          <h3>What we read</h3>
          <p>Only emails from <b>nayapay.com</b> with these subjects. Read-only, so we can never send, delete or change anything.</p>
          <div className="cp-subs">{SUBJECTS.map((s) => <span key={s}>{s}</span>)}</div>
          <p className="cp-gap-top">We keep <b>the amount, merchant, date, the email's subject and the first part of its text</b>. Nothing else from the email is stored.</p>
        </div>
      </section>

      <section className="cp-how">
        <img src={landingArt("tour-5")} alt="" draggable={false} />
        <div>
          <h3>How often</h3>
          {stateKey === "never"
            ? <p>Once connected, we check <b>every hour</b> on our servers, and new purchases show up within the hour.</p>
            : (
              <p>
                We check <b>every hour</b>, on our servers.{" "}
                {agoShort ? <>Last {healthy ? "checked" : "tried"} <b>{agoShort}</b></> : <>No check has run yet</>}
                {mins != null ? <>, next {mins <= 0 ? <b>any minute</b> : <>in about <b>{mins >= 60 ? "1 h" : `${mins} min`}</b></>}</> : null}
                . {lastPurchase ? <>Last purchase brought in: <b>{dshort(lastPurchase.date)}</b>. </> : null}
                Refresh status only re-reads this page; it can't run the check from your browser.
              </p>
            )}
        </div>
      </section>

      <section className="cp-how">
        <img src={landingArt("statement-upload")} alt="" draggable={false} />
        <div>
          <h3>If you'd rather not connect Gmail</h3>
          <p>Upload a NayaPay statement instead. Purchases from it count the same way.</p>
          <Link className="cp-btn sm" to="/statement-upload">Upload a statement instead</Link>
        </div>
      </section>
      <p className="cp-hintline">Pick an email on the left to see what we read from it.</p>
    </div>
  );
}
