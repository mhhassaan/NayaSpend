import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { DoneView, Guide } from "../components/statement/Done";
import { DropCard, Importing, ProblemCard, Reading } from "../components/statement/Parts";
import { PreviewView } from "../components/statement/Preview";
import { outcomeSentence } from "../components/statement/model";
import { useStatementUpload } from "../components/statement/useStatementUpload";
import "../components/dashboard/month-dashboard.css";
import "../components/statement/statement.css";

// The Upload a statement page, built from draft U1 "Split preview" (with U3's one-line outcome sentence in the header).
// Drop a file anywhere on the page or choose it; it is checked in the browser, then the server's dry run says what adding it
// would do (new / already from an email / already added / problems). One Add button, two-part progress, then Undo.

const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types ?? []).includes("Files");

export function StatementUpload() {
  const up = useStatementUpload();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const ingest = useRef(up.ingest);
  ingest.current = up.ingest;
  const choose = () => input.current?.click();

  // Drop anywhere on the page. A counter, because dragenter and dragleave fire for every element the file passes over.
  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; setDragging(true); };
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setDragging(false); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0; setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (!files.length) return;
      if (files.length > 1) toast(`One file at a time. Using ${files[0].name}.`);
      void ingest.current(files[0]);
    };
    window.addEventListener("dragenter", enter); window.addEventListener("dragover", over); window.addEventListener("dragleave", leave); window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragenter", enter); window.removeEventListener("dragover", over); window.removeEventListener("dragleave", leave); window.removeEventListener("drop", drop); };
  }, []);

  const { phase, file, problem, preview, result } = up;
  const sentence = phase === "preview" && preview ? outcomeSentence(preview.counts) : null;
  const say =
    phase === "reading" && file ? `Checking ${file.name}. Nothing is added yet.`
    : phase === "importing" && file ? `Adding ${file.name}. Keep this tab open.`
    : phase === "done" ? "All done."
    : phase === "idle" ? "Add what the emails missed. You see everything first."
    : phase === "error" ? "Nothing was added."
    : "";

  return (
    <div className="nd su" data-drag={dragging}>
      <header className="su-head">
        <h1>Upload a statement</h1>
        <p className="su-say" aria-live="polite">
          {sentence ? (
            <>
              {sentence.lead && <>{sentence.lead} </>}<mark data-tone={sentence.tone}>{sentence.mark}</mark>{sentence.tail && <> {sentence.tail}</>}
            </>
          ) : say}
        </p>
      </header>

      <input ref={input} className="su-sr" type="file" tabIndex={-1} aria-label="Choose statement file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void up.ingest(f); e.target.value = ""; }} />

      {phase === "idle" && <div className="su-grid"><DropCard onChoose={choose} over={dragging} /><Guide /></div>}
      {phase === "reading" && file && <div className="su-grid"><Reading file={file} /><Guide /></div>}
      {phase === "error" && problem && <div className="su-grid"><ProblemCard problem={problem} file={file} onChoose={choose} onRetry={up.retry} onRemove={up.reset} /><Guide /></div>}
      {phase === "preview" && file && preview && <PreviewView file={file} preview={preview} filter={up.filter} onFilter={up.setFilter} onAdd={() => void up.commit()} onAnother={up.reset} />}
      {phase === "importing" && file && preview && <Importing file={file} counts={preview.counts} stage={up.stage} />}
      {phase === "done" && file && result && <DoneView file={file} result={result} preview={preview} undoing={up.undoing} onUndo={() => void up.undo(result.fileRef, file.name)} onAnother={up.reset} />}

      {dragging && phase !== "idle" && phase !== "importing" && <p className="su-dropnote" role="status">Drop to use this file instead</p>}
    </div>
  );
}
