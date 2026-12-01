import { Art } from "../draft";
import { bytes, plural, range, type Counts, type Problem } from "./model";

const svg = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
export const UpIcon = () => <svg {...svg} width="20" height="20" strokeWidth="2.2"><path d="M12 16V5M7 10l5-5 5 5M5 19h14" /></svg>;
export const FileIcon = ({ size = 22 }: { size?: number }) => <svg {...svg} width={size} height={size} strokeWidth="2"><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5M10 13h6M10 17h6" /></svg>;
export const XIcon = () => <svg {...svg} width="18" height="18" strokeWidth="2.4"><path d="M6 6l12 12M18 6L6 18" /></svg>;
export const WarnIcon = ({ size = 22 }: { size?: number }) => <svg {...svg} width={size} height={size} strokeWidth="2.2"><path d="M12 7v6M12 17v.01" /><circle cx="12" cy="12" r="9" /></svg>;
export const MailIcon = () => <svg {...svg} width="15" height="15" strokeWidth="2"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M4 8l8 6 8-6" /></svg>;
export const InfoIcon = () => <svg {...svg} width="18" height="18" strokeWidth="2.2"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8v.01" /></svg>;
export const UndoIcon = () => <svg {...svg} width="18" height="18" strokeWidth="2"><path d="M9 8H5V4" /><path d="M5 8a8 8 0 1 1-1.5 6" /></svg>;
export const CheckIcon = ({ size = 12 }: { size?: number }) => <svg {...svg} width={size} height={size} strokeWidth="3.2"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;

/** The file you picked: name, size, rows and the dates it covers. The X chooses another file. */
export function FileCard({ file, rows, from, to, onRemove }: { file: File; rows?: number; from?: string | null; to?: string | null; onRemove?: () => void }) {
  const meta = [bytes(file.size), rows ? plural(rows, "row", "rows") : "", range(from ?? null, to ?? null)].filter(Boolean).join(" · ");
  return (
    <div className="su-file">
      <span className="su-fi"><FileIcon /></span>
      <span className="su-fm"><b>{file.name}</b><small>{meta}</small></span>
      {onRemove && <button type="button" className="su-x" onClick={onRemove} aria-label="Remove this file and choose another"><XIcon /></button>}
    </div>
  );
}

/** Idle: drop anywhere on the page, or choose. The accepted formats are stated plainly. */
export function DropCard({ onChoose, over }: { onChoose: () => void; over: boolean }) {
  return (
    <section className="su-card su-drop" data-over={over} aria-label="Choose a statement file">
      <Art name="nayapay-receipt" className="su-drop-art" />
      <h2>Drop your NayaPay statement here</h2>
      <p>Or choose the CSV file from your phone or computer. You will see what it contains before anything is added.</p>
      <button type="button" className="su-btn primary big" onClick={onChoose}><UpIcon /> Choose a file</button>
      <ul className="su-accept" aria-label="What we accept">
        <li><FileIcon size={16} /> CSV from NayaPay</li>
        <li>Up to 5 MB</li>
        <li>One file at a time</li>
      </ul>
    </section>
  );
}

/** A file we can't use, or a request that failed. Plain reason, what to do, and a way out. */
export function ProblemCard({ problem, file, onChoose, onRetry, onRemove }: { problem: Problem & { retry?: "check" | "add" }; file: File | null; onChoose: () => void; onRetry: () => void; onRemove: () => void }) {
  return (
    <section className="su-card su-col" aria-label="Problem with this file">
      <div className="su-problem" role="alert">
        <WarnIcon />
        <div><b>{problem.title}</b><p>{problem.body}</p><p className="su-fix">{problem.fix}</p></div>
      </div>
      {file && <FileCard file={file} onRemove={onRemove} />}
      <div className="su-acts">
        {problem.retry && <button type="button" className="su-btn primary" onClick={onRetry}>Try again</button>}
        <button type="button" className={`su-btn${problem.retry ? "" : " primary"}`} onClick={onChoose}>Choose a different file</button>
      </div>
    </section>
  );
}

/** Reading and checking the file: an indeterminate bar, because the server says nothing about how far it is. */
export function Reading({ file }: { file: File }) {
  return (
    <section className="su-card su-col" role="status" aria-live="polite">
      <FileCard file={file} />
      <div className="su-prog" data-ind="true" aria-hidden="true"><i /></div>
      <p className="su-none">Checking {file.name}…</p>
    </section>
  );
}

/** Two parts, as the server really works: send the file, then add the rows and look for email matches. */
export function Importing({ file, counts, stage }: { file: File; counts: Counts; stage: 0 | 1 }) {
  const rows = counts.added;
  return (
    <section className="su-card su-col su-narrow" role="status" aria-live="polite">
      <FileCard file={file} />
      <div className="su-col tight">
        <b className="su-stage">{stage === 0 ? "Sending your file" : `Adding ${plural(rows, "transaction", "transactions")} and matching with emails`}</b>
        <div className="su-prog" data-stage={stage} role="progressbar" aria-label={stage === 0 ? "Sending your file" : "Adding and matching"}><i /></div>
      </div>
      <ol className="su-steps">
        <li data-s={stage > 0 ? "done" : "on"}><i>{stage > 0 && <CheckIcon />}</i>Send the file</li>
        <li data-s={stage > 0 ? "on" : ""}><i />Add {plural(rows, "transaction", "transactions")} and look for email matches</li>
      </ol>
      <p className="su-none">Keep this tab open. Nothing is added twice if you upload this same file again.</p>
    </section>
  );
}
