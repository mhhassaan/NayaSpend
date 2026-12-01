import { Link } from "react-router-dom";
import { Art } from "../draft";
import { InfoIcon, MailIcon, UndoIcon, WarnIcon } from "./Parts";
import { n, plural, range, rs, type Preview, type UploadResult } from "./model";

/** After Add: what happened, the honest counts from the server, what is next, and Undo. */
export function DoneView({ file, result, preview, undoing, onUndo, onAnother }: { file: File; result: UploadResult; preview: Preview | null; undoing: boolean; onUndo: () => void; onAnother: () => void }) {
  const fresh = result.added - result.matched;
  return (
    <section className="su-card su-col wide" role="status" aria-label="Upload finished">
      <div className="su-col tight">
        <h2 className="su-done-h">Added {plural(result.added, "transaction", "transactions")}</h2>
        <p className="su-dim">From {file.name}{preview?.from ? `, ${range(preview.from, preview.to)}` : ""}. They are in NayaSpend now.</p>
      </div>
      <div className="su-nums">
        <div><span className="su-v">{n(fresh)}</span><span className="su-l">new</span></div>
        {preview && <div><span className="su-v su-amt out">{rs(preview.spentCents)}</span><span className="su-l">money out added</span></div>}
        {preview && <div><span className="su-v su-amt in">{rs(preview.gotCents)}</span><span className="su-l">money in added</span></div>}
        {result.alreadyThere > 0 && <div><span className="su-v">{n(result.alreadyThere)}</span><span className="su-l">skipped, already added</span></div>}
      </div>
      {result.matched > 0 && (
        <div className="su-note plain"><MailIcon /><span><b>{plural(result.matched, "line matches", "lines match")} an email you already have.</b> Both are kept until you choose in Dedup Review, so nothing is counted twice meanwhile.</span></div>
      )}
      {result.needsReview > 0 && (
        <div className="su-note amber"><WarnIcon size={18} /><span><b>{plural(result.needsReview, "row", "rows")} we couldn't read.</b> They are saved in Transactions under Needs review so you can fix them by hand.</span></div>
      )}
      {result.added === 0 && result.needsReview === 0 && <div className="su-note plain"><InfoIcon /><span>Everything in this file was already in NayaSpend, so nothing changed.</span></div>}
      <div className="su-acts">
        <Link className="su-btn primary" to="/transactions">See them in Transactions</Link>
        {result.matched > 0 && <Link className="su-btn" to="/dedup-review">Review {plural(result.matched, "match", "matches")}</Link>}
        <button type="button" className="su-btn ghost" onClick={onUndo} disabled={undoing || (result.added === 0 && result.needsReview === 0)}><UndoIcon /> {undoing ? "Undoing…" : "Undo this upload"}</button>
        <button type="button" className="su-btn ghost" onClick={onAnother}>Upload another file</button>
      </div>
    </section>
  );
}

/** Beside the drop zone while nothing is chosen: what we read, how to get the file, and the other way in. */
export function Guide() {
  return (
    <div className="su-col">
      <section className="su-card su-col" aria-label="What we read">
        <Art name="statement-upload" className="su-guide-art" />
        <details className="su-how" open>
          <summary>What we read from your file</summary>
          <div className="su-hw">
            <p>NayaPay's CSV has a few lines about your account first, then one line per transaction. We use three columns and ignore the rest.</p>
            <ul>
              <li><b>Date</b> from TIMESTAMP, for example 28 Nov 2026 08:20 PM. The time is dropped.</li>
              <li><b>Merchant</b> from DESCRIPTION, first line only.</li>
              <li><b>Amount</b> from AMOUNT. A minus is money out, a plus is money in.</li>
            </ul>
            <p>TYPE and BALANCE are not used.</p>
          </div>
        </details>
        <details className="su-how">
          <summary>How to get the file from NayaPay</summary>
          <div className="su-hw">
            <ol>
              <li>Open the NayaPay app and go to your account statement.</li>
              <li>Choose the dates you want. One or two months is easiest.</li>
              <li>Export it as CSV and save it. Then drop it here.</li>
            </ol>
          </div>
        </details>
        <p className="su-none">Lines that match a NayaPay email you already have are added too, then wait in Dedup Review so you choose which to keep.</p>
        <Link className="su-link" to="/log-transaction">Log a single transaction instead</Link>
      </section>
    </div>
  );
}
