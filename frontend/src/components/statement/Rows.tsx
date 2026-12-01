import { MerchantLogo } from "../MerchantLogo";
import { Art } from "../draft";
import { MailIcon, WarnIcon } from "./Parts";
import { long, rs, type PreviewRow, type RowOutcome } from "./model";

// One line per row of the file, grouped by day. A row says what adding it would do, in words as well as colour.

const PILL: Record<RowOutcome, { label: string; tone: string } | null> = {
  new: null,
  matched: { label: "Already from email", tone: "violet" },
  already: { label: "Already added", tone: "muted" },
  unreadable: { label: "Problem", tone: "bad" },
};

/** Art for a purchase from its name only (statement rows have no category yet). Names match the Transactions page art. */
export function vendorArt(vendor: string): string {
  const s = vendor.toLowerCase();
  if (/foodpanda|cafe|coffee|kfc|burger|pizza|restaurant|biryani|kolachi|bbq|sweets|bakery/.test(s)) return "food";
  if (/careem|uber|indrive|ride|parking|petrol|fuel|shell|pso|m-tag/.test(s)) return "transport";
  if (/electric|k-el|kelectric|sui |water|nayatel|stormfiber|ptcl|broadband|jazz|zong|ufone|telenor|top.?up|bill/.test(s)) return "utilities";
  if (/daraz|shop|mart|store|cart|imtiaz|naheed|carrefour|grocer/.test(s)) return "groceries";
  return "nayapay-receipt";
}

function Tile({ vendor, logoFileId, bad }: { vendor: string; logoFileId?: string | null; bad?: boolean }) {
  if (bad) return <span className="su-art bad" aria-hidden="true"><WarnIcon size={20} /></span>;
  return <span className="su-art" aria-hidden="true"><MerchantLogo fileId={logoFileId}><Art name={vendorArt(vendor)} /></MerchantLogo></span>;
}

export function StatementRow({ row }: { row: PreviewRow }) {
  const pill = PILL[row.outcome];
  if (row.outcome === "unreadable" || (row.outcome === "already" && row.vendor === undefined)) {
    return (
      <div className="su-row" data-o={row.outcome} role="listitem">
        <Tile vendor="" bad />
        <span className="su-mid">
          <span className="su-t">Row {row.rowIndex + 1} of the file</span>
          <span className="su-why bad">{row.reason}</span>
          {row.excerpt && <span className="su-why">{row.excerpt}</span>}
        </span>
        <span className="su-r">{pill && <span className="su-pill" data-tone={pill.tone}>{pill.label}</span>}</span>
      </div>
    );
  }
  const [name, ...rest] = (row.vendor ?? "").split("|");
  const cents = row.amountCents ?? 0;
  return (
    <div className="su-row" data-o={row.outcome} role="listitem">
      <Tile vendor={name} logoFileId={row.email?.logoFileId} />
      <span className="su-mid">
        <span className="su-t">{name}{rest.length > 0 && <small> {rest.join("|")}</small>}</span>
        {row.date && <span className="su-s">{long(row.date)}</span>}
        {row.outcome === "matched" && row.email && (
          <span className="su-why"><MailIcon /> Same as the NayaPay email for {row.email.vendor} on {long(row.email.date)}. You will choose which to keep in Dedup Review.</span>
        )}
        {row.outcome === "already" && <span className="su-why">Already in NayaSpend from an earlier upload. It is skipped.</span>}
      </span>
      <span className="su-r">
        <span className={`su-amt ${cents < 0 ? "out" : "in"}`}>{cents < 0 ? "−" : "+"}{rs(cents)}<span className="su-sr">{cents < 0 ? " money out" : " money in"}</span></span>
        {pill && <span className="su-pill" data-tone={pill.tone}>{pill.label}</span>}
      </span>
    </div>
  );
}

/** Rows grouped under a date heading each time the day changes. Unreadable rows have no date and are listed together. */
export function RowList({ rows }: { rows: PreviewRow[] }) {
  const groups: { key: string; date?: string; rows: PreviewRow[] }[] = [];
  for (const r of rows) {
    const g = groups[groups.length - 1];
    if (g && g.date === r.date) g.rows.push(r);
    else groups.push({ key: `${r.date ?? "none"}-${r.rowIndex}`, date: r.date, rows: [r] });
  }
  return (
    <div aria-label="Rows in the file">
      {groups.map((g) => (
        <section key={g.key} className="su-dayg" aria-label={g.date ? long(g.date) : "Rows we could not read"}>
          {g.date && <h3 className="su-day">{long(g.date)}</h3>}
          <div role="list">{g.rows.map((r) => <StatementRow key={r.rowIndex} row={r} />)}</div>
        </section>
      ))}
    </div>
  );
}
