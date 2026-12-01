import type { Transaction } from "../../types/transaction";
import { FileIcon, MailIcon } from "./parts";
import { evidenceOf, long, nameOf, type Analysis, type Pair } from "./model";

// The two entries of one purchase side by side, opened in place under a row. Differences are tinted and read out.

function Side({ t, other, suggest, vendorClose }: { t: Transaction; other: Transaction; suggest: boolean; vendorClose: boolean }) {
  const email = t.source === "gmail_email";
  const ev = evidenceOf(t);
  const rows: { k: string; v: string; differs: boolean }[] = [
    { k: "Date", v: long(t.date), differs: t.date !== other.date },
    { k: "Category", v: t.category, differs: t.category !== other.category },
    ...(vendorClose ? [] : [{ k: "Merchant text", v: "Not alike", differs: true }]),
  ];
  return (
    <section className="dd-sd" data-suggest={suggest} aria-label={email ? "NayaPay email" : "Statement"}>
      <div className="dd-sd-h">
        <span className="dd-src">{email ? <MailIcon /> : <FileIcon />}{email ? "NayaPay email" : "Statement"}</span>
        {suggest && <span className="dd-sd-rec">Suggested to keep</span>}
      </div>
      <h3 className="dd-sd-v">{nameOf(t)}</h3>
      <dl className="dd-sd-d">
        {rows.map((r) => (
          <div key={r.k} className={r.differs ? "df" : undefined}>
            <dt>{r.k}</dt>
            <dd>{r.v}{r.differs && <span className="dd-sr"> (differs)</span>}</dd>
          </div>
        ))}
      </dl>
      {(ev.subject || ev.excerpt || ev.row) && (
        <p className="dd-sd-ev">
          {ev.row}
          {ev.subject}
          {ev.excerpt && <q>{ev.excerpt}</q>}
        </p>
      )}
    </section>
  );
}

export function Compare({ pair, an }: { pair: Pair; an: Analysis }) {
  // The email is suggested only when we are fairly sure; for "Worth a look" neither side is.
  const suggest = an.verdict !== "check";
  return (
    <div className="dd-xc">
      <ul className="dd-facts">{an.facts.map(([t, ok]) => <li key={t} data-ok={ok}>{t}</li>)}</ul>
      {an.notes.length > 0 && <ul className="dd-notes">{an.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      <div className="dd-cmp">
        <Side t={pair.email} other={pair.statement} suggest={suggest} vendorClose={an.vendorClose} />
        <Side t={pair.statement} other={pair.email} suggest={false} vendorClose={an.vendorClose} />
      </div>
    </div>
  );
}
