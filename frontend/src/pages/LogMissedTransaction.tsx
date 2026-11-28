import { ApiError, errorText } from "../api/errors";
import { formatCents, parseRupeesToCents } from "../utils/money";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useReducedMotion } from "motion/react";
import { apiClient } from "../api/client";
import { showError, showSuccess } from "../components";
import { Art, Stepper } from "../components/draft";
import { SpinnerIcon } from "../components/icons";

type Direction = "Money out" | "Money in";
const today = () => new Date().toISOString().slice(0, 10);
const prettyDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// "Log a transaction": the draft's two-page Add flow, first page. Choose -> Check -> Done.
// The merchant rule and category chips from the draft are not here: the backend picks the
// category for a typed purchase, and it can be changed afterwards from Transactions.
export function LogMissedTransaction() {
  const reduceMotion = useReducedMotion();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [vendor, setVendor] = useState("");
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<Direction>("Money out");
  const [date, setDate] = useState(today());
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<{ category: string } | null>(null);
  const [logged, setLogged] = useState<{ vendor: string; cents: number; direction: Direction } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const magnitude = Math.abs(parseRupeesToCents(amount));

  const mutation = useMutation({
    mutationFn: async () => {
      const amountCents = direction === "Money out" ? -magnitude : magnitude;
      const args = { json: { vendorRaw: vendor, amountCents, date } };
      const res = await apiClient["missed-transactions"].$post(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as { id: number; category: string };
    },
    onSuccess: (data) => {
      setResult({ category: data.category });
      setLogged({ vendor, cents: magnitude, direction });
      setErrorMessage(null);
      showSuccess("Transaction logged");
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      setStep(2);
    },
    onError: (err: Error) => {
      setErrorMessage(errorText(err));
      showError(errorText(err));
    },
  });

  function check() {
    if (!vendor.trim()) return setFormError("Enter a merchant name.");
    if (!Number.isFinite(magnitude) || magnitude <= 0) return setFormError("Enter an amount greater than zero.");
    if (!date) return setFormError("Choose a date.");
    setFormError(null);
    setErrorMessage(null);
    setStep(1);
  }

  function reset() {
    setVendor("");
    setAmount("");
    setDirection("Money out");
    setDate(today());
    setResult(null);
    setLogged(null);
    setErrorMessage(null);
    setFormError(null);
    setStep(0);
  }

  return (
    <div className="dp dpB">
      <header className="page-header">
        <div>
          <h1>Log a transaction</h1>
          <p>For cash purchases and missed emails.</p>
        </div>
        <div className="header-actions" />
      </header>

      <Stepper active={step} label="Entry progress" />

      <div className="workspace">
        <section aria-label="Log a transaction">

          {step === 0 && (
            <form
              className="form-grid entry-form"
              noValidate
              onSubmit={(e) => { e.preventDefault(); check(); }}
            >
              <label>
                Amount (Rs.)
                <input
                  aria-label="Amount"
                  className="amount-field"
                  inputMode="decimal"
                  placeholder="0.00"
                  autoFocus
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/-/g, ""))}
                />
              </label>
              <label>
                Merchant
                <input aria-label="Merchant" placeholder="e.g. Kolachi" maxLength={200} value={vendor} onChange={(e) => setVendor(e.target.value)} />
              </label>
              <div className="chips" role="group" aria-label="Transaction direction">
                {(["Money out", "Money in"] as const).map((label) => (
                  <button key={label} type="button" aria-pressed={direction === label} onClick={() => setDirection(label)}>{label}</button>
                ))}
              </div>
              <label>
                Date
                <input aria-label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
              <p className="form-error" role="alert">{formError}</p>
              <button type="submit" className="primary">Check transaction</button>
              <p className="support">The category is chosen for you, and you can change it afterwards in Transactions.</p>
            </form>
          )}

          {step === 1 && (
            <div className="answer">
              <h2>Does this look right?</h2>
              <div className="big">{formatCents(magnitude)}</div>
              <p>{vendor.trim()} · {prettyDate(date)} · {direction}</p>
              <p className="support">A later same-amount import within ten days is flagged for matching, so nothing is counted twice.</p>
              {errorMessage && (
                <div className="notice" role="alert">
                  <strong>Failed</strong>
                  <p>{errorMessage}</p>
                </div>
              )}
              <div className="actions">
                <button type="button" className="primary" disabled={mutation.isPending} onClick={() => { if (!mutation.isPending) mutation.mutate(); }}>
                  {mutation.isPending && <SpinnerIcon data-testid="pending-icon" aria-hidden="true" className={reduceMotion ? "" : "animate-spin"} />}
                  {mutation.isPending ? "Logging..." : "Confirm transaction"}
                </button>
                <button type="button" disabled={mutation.isPending} onClick={() => setStep(0)}>Edit entry</button>
              </div>
            </div>
          )}

          {step === 2 && logged && result && (
            <div className="answer" role="status">
              <h2>Added to your captured activity.</h2>
              <p>{formatCents(logged.cents)} · {logged.vendor} · {logged.direction}</p>
              <p>Logged as <span className="chip ok">{result.category}</span></p>
              <div className="actions">
                <button type="button" onClick={reset}>Add another</button>
                <Link className="btn" to="/transactions">See transactions</Link>
              </div>
            </div>
          )}
        </section>

        <aside className="quiet-panel" aria-label="About logging">
          <Art name="kept-savings" />
          <h2>For the purchases that slip through.</h2>
          <p>Most NayaPay transactions arrive from Gmail or a statement. Use this for cash, a missed email or another uncaptured purchase.</p>
          <p>Captured spending excludes pending review. This is not your bank balance.</p>
          <div className="support-box">
            <p>Have a bank statement instead?</p>
            <Link className="text-link" to="/statement-upload">Upload a statement</Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
