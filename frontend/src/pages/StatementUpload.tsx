import { ApiError, errorText } from "../api/errors";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useReducedMotion } from "motion/react";
import { apiClient } from "../api/client";
import { showError, showSuccess } from "../components";
import { Art, Stepper } from "../components/draft";
import { CheckIcon, SpinnerIcon } from "../components/icons";

const ACCEPTED_CONTENT_TYPES = new Set(["text/csv", "text/plain", "application/vnd.ms-excel"]);

// Mirrors the backend's own looksLikeCsv check (statements.ts) so the user
// gets instant feedback instead of waiting on a round trip for the same
// rejection.
function looksLikeCsv(file: File): boolean {
  if (file.name.toLowerCase().endsWith(".csv")) return true;
  return ACCEPTED_CONTENT_TYPES.has(file.type);
}

type Result = { imported: number; message?: string; outcome?: string };

function resultLabel(result: Result): string {
  if (result.outcome === "statement_all_duplicates") return "No new transactions";
  if (result.outcome === "statement_zero_parsed" || result.outcome === "statement_unrecognised") return "Rows need review";
  return `Imported ${result.imported} row${result.imported === 1 ? "" : "s"}`;
}

// "Upload a statement": the draft's two-page Add flow, second page. The server parses and
// imports in one request, so the "Check" step is the import itself (no row preview to confirm).
export function StatementUpload() {
  const reduceMotion = useReducedMotion();
  const queryClient = useQueryClient();
  const [activeStep, setActiveStep] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [clientError, setClientError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async () => {
      // Hono's RPC client builds the FormData itself from a plain object
      // (args.form, via Object.entries) -- it does not accept an
      // already-constructed FormData instance here. Passing one silently
      // produces an empty body, since FormData's entries aren't
      // enumerable own properties: Object.entries(aFormData) is [].
      const args = { form: { file: file! } };
      const res = await apiClient.statements.$post(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as Result;
    },
    onSuccess: (data) => {
      setResult(data);
      setServerError(null);
      showSuccess(data.message ?? `Imported ${data.imported} row${data.imported === 1 ? "" : "s"}`);
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
    onError: (err: Error) => {
      setServerError(errorText(err));
      showError(errorText(err));
    },
  });

  useEffect(() => {
    if (!mutation.isPending) return;
    setActiveStep(0);
    // Illustrative activity only: the RPC exposes no per-stage progress.
    const interval = window.setInterval(() => setActiveStep((step) => Math.min(step + 1, 2)), 700);
    return () => window.clearInterval(interval);
  }, [mutation.isPending]);

  function handleUpload() {
    if (mutation.isPending) return;
    setResult(null);
    setServerError(null);
    if (!file) {
      setClientError("Choose a file first.");
      return;
    }
    if (!looksLikeCsv(file)) {
      setClientError("File must be a CSV (.csv extension or a CSV content type).");
      return;
    }
    if (file.size === 0 || file.size > 5 * 1024 * 1024) {
      setClientError(file.size === 0 ? "This file is empty. Export a CSV from NayaPay and try again." : "The statement is too large. The limit is 5 MiB; export a shorter date range.");
      return;
    }
    setClientError(null);
    mutation.mutate();
  }

  function chooseAnother() {
    setResult(null);
    setServerError(null);
    setClientError(null);
    setFile(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  const stage = result ? 2 : mutation.isPending ? 1 : 0;

  return (
    <div className="dp dpB">
      <header className="page-header">
        <div>
          <h1>Upload a statement</h1>
          <p>For bank statements, missed emails and cash purchases.</p>
        </div>
        <div className="header-actions" />
      </header>

      <Stepper active={stage} label="Upload progress" />

      <div className="workspace">
        <section aria-label="Upload a statement">

          {stage === 2 && result ? (
            <div className="answer" role="status">
              <h2>Your statement is checked.</h2>
              <p><span className="chip ok">{resultLabel(result)}</span></p>
              {result.message && <p>{result.message}</p>}
              <div className="actions">
                <button type="button" onClick={chooseAnother}>Choose another statement</button>
                <Link className="btn primary" to="/transactions">See transactions</Link>
              </div>
            </div>
          ) : (
            <>
              <div
                role="region"
                aria-label="Statement file drop zone"
                className={`drop-zone ${isDragging ? "dragging" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsDragging(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  setFile(e.dataTransfer.files[0] ?? null);
                  if (inputRef.current) inputRef.current.value = "";
                }}
              >
                <div>
                  <Art name="statement-upload" />
                  <h3>Bring in a bank statement.</h3>
                  <p>Drop a CSV here or choose a file below.</p>
                  {/* No `accept` filter: our own validation (mirroring the backend's looksLikeCsv)
                      is the one source of truth for what's rejected and why, rather than relying on
                      the OS file picker's inconsistent-across-browsers accept-attribute enforcement. */}
                  <input ref={inputRef} className="file-control" aria-label="Choose statement file" type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                </div>
              </div>

              {file && (
                <div className="file-line">
                  <span>{file.name}</span>
                  <button type="button" onClick={() => { setFile(null); if (inputRef.current) inputRef.current.value = ""; }}>Remove</button>
                </div>
              )}

              <p className="support">CSV with Date, Description and Amount columns. Money out uses a negative amount. Files are limited to 5 MiB.</p>
              <p className="form-error" role="alert">{clientError ?? serverError}</p>

              {mutation.isPending && (
                <div className="upload-status">
                  <p>Import activity</p>
                  <ol aria-label="Import activity" className="steps">
                    {["Uploading", "Parsing rows", "Importing"].map((label, index) => (
                      <li key={label} aria-current={activeStep === index ? "step" : undefined} className={index <= activeStep ? "done" : ""}>
                        {index < activeStep && <CheckIcon data-testid="step-complete-icon" aria-hidden="true" width={14} height={14} />} {label}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              <div className="actions">
                <button type="button" className="primary" onClick={handleUpload} disabled={mutation.isPending}>
                  {mutation.isPending && <SpinnerIcon data-testid="pending-icon" aria-hidden="true" className={reduceMotion ? "" : "animate-spin"} />}
                  {mutation.isPending ? "Importing..." : "Import statement"}
                </button>
              </div>
            </>
          )}
        </section>

        <aside className="quiet-panel" aria-label="What happens next">
          <Art name="statement-upload" />
          <h2>Check once, count once.</h2>
          <p>We read Date, Description and Amount. Possible duplicates wait in review and do not count twice.</p>
          <p>Everything stays in your own account, and nothing is shared with anyone else.</p>
          <div className="support-box">
            <p>Prefer to type a transaction?</p>
            <Link className="text-link" to="/log-transaction">Log a transaction</Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
