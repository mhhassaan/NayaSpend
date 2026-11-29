import { useEffect, useState } from "react";
import { GmailLogo } from "../GmailLogo";
import { PipeLink } from "../PipeLink";
import { landingArt } from "../landing/art";
import { Logo } from "../Logo";
import { dshort, plural, rsWhole } from "../transactions/model";
import { heldFacts, weekFacts, type BackfillTotals, type BfStatus, type Display, type Email } from "./model";

type Fact = { v: string; s: string; tone: "" | "good" | "bad" | "amber" | "muted" };

type Props = {
  display: Display;
  stateKey: string;
  emails: Email[];
  loading: boolean;
  now: number;
  bf: { status: BfStatus; totals: BackfillTotals; pages?: number };
  mail: string | null;
  onPipe: () => void;
};

export function Band({ display: d, stateKey, emails, loading, now, bf, mail, onPipe }: Props) {
  const [enter, setEnter] = useState(true);
  useEffect(() => { const t = window.setTimeout(() => setEnter(false), 700); return () => window.clearTimeout(t); }, []);
  const week = weekFacts(emails, now);
  const held = heldFacts(emails);
  const never = stateKey === "never";

  let a: Fact;
  if (never) a = { v: "—", s: "Nothing read yet", tone: "muted" };
  else if (loading) a = { v: "…", s: "Loading", tone: "muted" };
  else if (week.count) a = { v: week.out ? rsWhole(week.out) : String(week.count), s: week.out ? `${week.count} captured` : "captured", tone: "" };
  else {
    const last = emails.find((e) => !e.waiting);
    a = { v: "Nothing new", s: last ? `Last one ${dshort(last.date)}` : "No purchases yet", tone: d.cutoff ? d.gapTone : "muted" };
  }

  let b: Fact;
  if (never) b = { v: "—", s: "After you connect", tone: "muted" };
  else if (loading) b = { v: "…", s: "Loading", tone: "muted" };
  else b = held.count ? { v: plural(held.count, "email", "emails"), s: held.known ? `${rsWhole(held.known)} held out` : "Not counted yet", tone: "amber" } : { v: "None", s: "Everything is counted", tone: "good" };

  let c: Fact = d.next;
  const pastTotals = stateKey === "connecting" && !d.checking;
  if (pastTotals) {
    c = bf.status === "idle"
      ? { v: "At the top of the hour", s: "First check pending", tone: "" }
      : bf.status === "running" && bf.pages === 0 && bf.totals.processed === 0
      ? { v: "Reading…", s: "The first emails are on their way", tone: "" }
      : { v: `${bf.totals.processed.toLocaleString("en")} read`, s: `${bf.totals.committed} added so far`, tone: "" };
  }

  const fact = (label: string, f: Fact, extra?: "polite") => (
    <div className="cp-stat">
      <span className="cp-label">{label}</span>
      <span className={`cp-v ${f.tone}`} aria-live={extra}>{f.v}</span>
      <span className="cp-s">{f.s}</span>
    </div>
  );
  const { l1, l2, run, sub } = d.pipe;
  return (
    <div className="cp-band" aria-label="Capture at a glance">
      <div className="cp-facts">
        {fact("This week", a)}
        {fact("Waiting for a look", b)}
        {fact(pastTotals ? "Past emails" : "Next check", c, stateKey === "connecting" ? "polite" : undefined)}
      </div>
      <button type="button" className="cp-pipe" aria-label={`Connection: NayaPay to Gmail to NayaSpend. ${sub}. Show how it works.`} title="How the connection works" onClick={onPipe}>
        <span className={`cp-pp${enter ? " enter" : ""}`}>
          <span className={`cp-pn${l1 === "off" ? " off" : ""}`}><img src={landingArt("np-icon")} alt="" draggable={false} /></span>
          <PipeLink state={l1} />
          <span className={`cp-pn gm${l1 === "off" ? " off" : l2 === "warn" ? " warn" : l2 === "bad" ? " bad" : ""}`}><GmailLogo /></span>
          <PipeLink state={l2} run={run} />
          <span className={`cp-pn ns${l1 === "off" ? " off" : ""}`}><Logo variant="mark" /></span>
        </span>
        <span className="cp-pm">{mail && <b>{mail}</b>}<small>{sub}</small></span>
      </button>
    </div>
  );
}
