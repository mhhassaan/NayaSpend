import { useState } from "react";
import { FileCard, InfoIcon } from "./Parts";
import { RowList } from "./Rows";
import { FILTERS, countOf, n, plural, rowsFor, rs, willAdd, type Filter, type Preview as PreviewData } from "./model";

const PAGE = 60;

/**
 * U1 "Split preview". Left: the file, four counts that also filter the list, the totals and one Add button.
 * Right: the rows. Nothing has been written yet; this is the server's dry run.
 */
export function PreviewView({ file, preview, filter, onFilter, onAdd, onAnother }: { file: File; preview: PreviewData; filter: Filter; onFilter: (f: Filter) => void; onAdd: () => void; onAnother: () => void }) {
  const [shown, setShown] = useState(PAGE);
  const c = preview.counts;
  const add = willAdd(c);
  const rows = rowsFor(preview.rows, filter);
  const sameFile = c.total > 0 && c.alreadyThere === c.total;
  const active = FILTERS.find((f) => f.k === filter);
  const nothing = add + c.needsReview < 1;
  const pick = (k: Filter) => { setShown(PAGE); onFilter(filter === k ? "all" : k); };

  return (
    <div className="su-grid">
      <div className="su-side">
        <section className="su-card su-col" aria-label="This file">
          <FileCard file={file} rows={c.total} from={preview.from} to={preview.to} onRemove={onAnother} />
          {sameFile && <div className="su-note amber"><InfoIcon /><span>You have already added this exact file. Nothing in it is new.</span></div>}
          <div className="su-cnts" role="group" aria-label="What is in this file. Choose one to filter the rows.">
            {FILTERS.map((f) => {
              const v = countOf(c, f.k);
              return (
                <button key={f.k} type="button" className="su-cnt" data-tone={f.tone} aria-pressed={filter === f.k} disabled={v === 0} onClick={() => pick(f.k)}>
                  <i aria-hidden="true" /><b>{f.label}</b><span className="su-n">{n(v)}</span><small>{f.explain}</small>
                </button>
              );
            })}
          </div>
          <p className="su-tot">
            <span><span className="su-amt out">{rs(preview.spentCents)}</span> <span className="su-dim">out</span></span>
            <span><span className="su-amt in">{rs(preview.gotCents)}</span> <span className="su-dim">in</span></span>
          </p>
          <button type="button" className="su-btn primary big wide" onClick={onAdd} disabled={nothing}>
            {nothing ? "Nothing new to add" : add > 0 ? `Add ${plural(add, "transaction", "transactions")}` : `Add ${plural(c.needsReview, "row", "rows")} to Needs review`}
          </button>
          {c.matched > 0 && add > 0 && <p className="su-none">{plural(c.matched, "of these matches", "of these match")} an email you already have and waits in Dedup Review.</p>}
          {c.needsReview > 0 && add > 0 && <p className="su-none">The {plural(c.needsReview, "row", "rows")} we couldn't read {c.needsReview === 1 ? "is" : "are"} saved in Needs review.</p>}
          <button type="button" className="su-btn ghost wide" onClick={onAnother}>Choose a different file</button>
        </section>
      </div>
      <section className="su-card" aria-label="Rows in the file">
        <div className="su-listh">
          <h2>{active ? active.label : "Every row in the file"}</h2>
          <span className="su-dim">{plural(rows.length, "row", "rows")}</span>
        </div>
        <RowList rows={rows.slice(0, shown)} />
        {rows.length > shown && (
          <div className="su-more"><button type="button" className="su-btn" onClick={() => setShown((s) => s + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more of {n(rows.length - shown)}</button></div>
        )}
      </section>
    </div>
  );
}
