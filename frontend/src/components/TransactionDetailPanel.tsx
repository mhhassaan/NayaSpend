import { ApiError, errorText } from "../api/errors";
import { motion, useReducedMotion } from "motion/react";
import type { TransactionSuggestion } from "../../../shared/categories";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { showError, showSuccess } from "./index";
import { CategorySelect } from "./CategorySelect";
import type { Transaction } from "../types/transaction";
import { formatCents, parseRupeesToCents } from "../utils/money";
import { maskAccountNumbers } from "../utils/mask";

export function TransactionDetailPanel({ transaction, onClose }: { transaction: Transaction | null; onClose: () => void }) {
  return transaction ? <DetailForm key={transaction.id} transaction={transaction} onClose={onClose} /> : null;
}

// Quarantined rows carry the adapter's own context for why they were held
// back (gmailAdapter.ts/statementAdapter.ts's buildQuarantinedRow) -- shown
// so the person resolving a row has something to correct it from.
type Provenance = { quarantineReason?: string; subject?: string; bodyExcerpt?: string; fileRef?: string; rowIndex?: number };

function parseProvenance(raw: string): Provenance | null {
  try {
    return JSON.parse(raw) as Provenance;
  } catch {
    return null;
  }
}

const SOURCE_LABEL: Record<Transaction["source"], string> = {
  gmail_email: "NayaPay email",
  statement_import: "Statement",
  manual_missed: "Typed by you",
};

function dedupLine(t: Transaction): string | null {
  if (t.dedupResolution === "pending") return "There’s another entry that may describe this purchase.";
  if (t.dedupResolution === "kept") return "Duplicate review: this entry was kept.";
  if (t.dedupResolution === "confirmed_distinct") return "Duplicate review: two separate purchases.";
  return null;
}

function DetailForm({ transaction, onClose }: { transaction: Transaction; onClose: () => void }) {
  const queryClient = useQueryClient();
  const reduceMotion = useReducedMotion();
  const [suggestion, setSuggestion] = useState(transaction.suggestionStatus === "pending" ? transaction.suggestion : null);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  useEffect(() => {
    setSuggestion(transaction.suggestionStatus === "pending" ? transaction.suggestion : null);
  }, [transaction.suggestion, transaction.suggestionStatus]);
  const suggestionMutation = useMutation({
    mutationFn: async (action: "suggest" | "dismiss") => {
      const endpoint = apiClient.transactions[":id"].suggestion;
      const args = { param: { id: String(transaction.id) } };
      const res = action === "dismiss" ? await endpoint.$delete(args) : await endpoint.$post(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
      const data = await res.json() as { suggestion: TransactionSuggestion | null; error?: { code: string; message: string; hint?: string } };
      if (data.error) throw new ApiError(data.error.code, data.error.message, 200, data.error.hint);
      return { action, suggestion: data.suggestion };
    },
    onMutate: () => setSuggestionError(null),
    onSuccess: data => {
      setSuggestion(data.suggestion);
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      if (data.action === "dismiss") showSuccess("Suggestion dismissed");
      else if (!data.suggestion) setSuggestionError("No suggestion available right now. You can still edit this transaction yourself.");
    },
    onError: (err) => {
      setSuggestionError(errorText(err));
      showError(errorText(err));
    },
  });
  const transactions = queryClient.getQueryData<Transaction[]>(["transactions"]) ?? [];
  const extraCategories = [...transactions.map(row => row.category), transaction.category];
  const [vendorRaw, setVendorRaw] = useState(transaction.vendorRaw);
  const [amount, setAmount] = useState(String(Math.abs(transaction.amount) / 100));
  const [direction, setDirection] = useState<"Money out" | "Money in">(transaction.amount > 0 ? "Money in" : "Money out");
  const [date, setDate] = useState(transaction.date);
  const [category, setCategory] = useState(transaction.category);
  const [clientError, setClientError] = useState<string | null>(null);
  const provenance = parseProvenance(transaction.provenance);

  const mutation = useMutation({
    mutationFn: async (category: string) => {
      // Backend routes validate the JSON body manually (no Hono zValidator
      // middleware), so hc<AppType>() can't infer a `json` input shape for
      // this call -- passing the args via a variable (not an inline
      // literal) avoids TS's excess-property check on the literal while
      // keeping `param`'s own type checked.
      const args = { param: { id: String(transaction.id) }, json: { category } };
      const res = await apiClient.transactions[":id"].category.$patch(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
      return res.json();
    },
    onSuccess: () => {
      showSuccess("Category updated");
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      onClose();
    },
    onError: (err) => showError(errorText(err)),
  });

  // A quarantined row starts as a zero-amount placeholder (buildQuarantinedRow
  // in the adapters) -- committing it unedited would write junk into the
  // ledger, so Commit saves the edited fields first and only resolves if
  // that succeeds. Validate a positive magnitude before either request fires.
  const commitMutation = useMutation({
    mutationFn: async () => {
      const magnitude = Math.abs(parseRupeesToCents(amount));
      const amountCents = direction === "Money out" ? -magnitude : magnitude;
      const patchArgs = { param: { id: String(transaction.id) }, json: { vendorRaw, amount: amountCents, date, category } };
      const patchRes = await apiClient.transactions[":id"].$patch(patchArgs);
      if (!patchRes.ok) throw await ApiError.fromResponse(patchRes);
      const resolveArgs = { param: { id: String(transaction.id) }, json: { action: "commit" as const } };
      const res = await apiClient.transactions[":id"]["resolve-review"].$post(resolveArgs);
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as { resolved: string; matched: boolean };
    },
    onSuccess: (data) => {
      showSuccess(data.matched ? "Committed - this matched a possible duplicate, check Dedup Review" : "Committed");
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      onClose();
    },
    onError: (err: Error) => {
      setClientError(errorText(err));
      showError(errorText(err));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async () => {
      const args = { param: { id: String(transaction.id) }, json: { action: "reject" as const } };
      const res = await apiClient.transactions[":id"]["resolve-review"].$post(args);
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as { resolved: string; matched: boolean };
    },
    onSuccess: () => {
      showSuccess("Rejected");
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      onClose();
    },
    onError: (err) => { setClientError(errorText(err)); showError(errorText(err)); },
  });

  function handleCommit() {
    const magnitude = Math.abs(parseRupeesToCents(amount));
    if (!Number.isFinite(magnitude) || magnitude <= 0) {
      setClientError("Enter an amount greater than zero before this can be committed.");
      return;
    }
    setClientError(null);
    commitMutation.mutate();
  }

  const pending = transaction.reviewStatus === "pending_review";
  const vendorShown = transaction.source === "statement_import" ? maskAccountNumbers(transaction.vendorRaw) : transaction.vendorRaw;
  const sign = transaction.amount < 0 ? "−" : transaction.amount > 0 ? "+" : "";
  const flow = transaction.amount < 0 ? "Money out" : transaction.amount > 0 ? "Money in" : "Amount still needed";
  const dedup = dedupLine(transaction);
  const hasEvidence = !!provenance && !!(provenance.quarantineReason || provenance.subject || provenance.bodyExcerpt || provenance.fileRef);

  return (
    <div data-detail-id={transaction.id}>
      <div className="row">
        <h2>Purchase details</h2>
        <button type="button" aria-label="Close transaction details" onClick={onClose} autoFocus>Close</button>
      </div>
      <p className="caption">{SOURCE_LABEL[transaction.source]} · {transaction.date}</p>
      <h2 className="detail-vendor">{vendorShown}</h2>
      <div className="figure">
        {sign && <span aria-hidden="true">{sign} </span>}
        <span>{transaction.amount === 0 ? "Rs. 0.00" : formatCents(Math.abs(transaction.amount))}</span>
      </div>
      <p>{flow}{pending ? " · Waiting for review; excluded from captured spending" : ""}</p>

      {dedup && (
        <div className="notice">
          <p>{dedup}</p>
          {transaction.dedupResolution === "pending" && <Link to="/dedup-review">Compare entries</Link>}
        </div>
      )}

      {suggestion && (
        <motion.section aria-label="Suggested" className="notice"
          initial={reduceMotion ? false : { opacity: 0, transform: "translateY(4px)" }}
          animate={{ opacity: 1, transform: "translateY(0px)" }}
          transition={{ duration: reduceMotion ? 0 : 0.18, ease: [0.23, 1, 0.32, 1] }}>
          <h3>Suggested</h3>
          <p>AI suggestion - check before accepting</p>
          {suggestion.category ? (
            <>
              <p>Suggested category: {suggestion.category}</p>
              <div className="tools">
                <button type="button" className="primary" disabled={mutation.isPending || suggestionMutation.isPending} onClick={() => mutation.mutate(suggestion.category!)}>Accept</button>
                <button type="button" disabled={suggestionMutation.isPending || mutation.isPending} onClick={() => suggestionMutation.mutate("dismiss")}>Dismiss</button>
              </div>
            </>
          ) : (
            <>
              <p>{suggestion.vendor}</p>
              <p>{formatCents(suggestion.amount ?? 0)} - {suggestion.direction === "in" ? "Money in" : "Money out"}</p>
              <div className="tools">
                <button type="button" className="primary" disabled={suggestionMutation.isPending} onClick={() => {
                  setVendorRaw(suggestion.vendor ?? "");
                  setAmount(String((suggestion.amount ?? 0) / 100));
                  setDirection(suggestion.direction === "in" ? "Money in" : "Money out");
                  setClientError(null);
                }}>Apply suggestion</button>
                <button type="button" disabled={suggestionMutation.isPending || mutation.isPending} onClick={() => suggestionMutation.mutate("dismiss")}>Dismiss</button>
              </div>
              <p className="caption">Review the fields, then Commit to save.</p>
            </>
          )}
        </motion.section>
      )}
      {!suggestion && (transaction.category === "Uncategorized" || pending) && (
        <div className="tools">
          <button type="button" disabled={suggestionMutation.isPending} onClick={() => suggestionMutation.mutate("suggest")}>
            {suggestionMutation.isPending ? "Suggesting..." : "Suggest"}
          </button>
        </div>
      )}
      {mutation.isError && <p role="alert" className="form-error">{errorText(mutation.error)}</p>}
      {suggestionError && <p role="status" className="caption">{suggestionError}</p>}

      {!pending ? (
        <>
          <label htmlFor={`category-${transaction.id}`}>Category</label>
          <CategorySelect id={`category-${transaction.id}`} aria-label="Category" value={category} onChange={setCategory} extraCategories={extraCategories} />
          <div className="detail-actions">
            <button type="button" className="primary" onClick={() => mutation.mutate(category)}>Save</button>
          </div>
        </>
      ) : (
        <>
          {hasEvidence && provenance && (
            <div className="evidence">
              {provenance.quarantineReason && <strong>{provenance.quarantineReason}</strong>}
              {provenance.subject && <p>{provenance.subject}</p>}
              {provenance.bodyExcerpt && <p>{provenance.bodyExcerpt}</p>}
              {provenance.fileRef && <p>{provenance.fileRef} (row {provenance.rowIndex})</p>}
            </div>
          )}
          <label>
            <span>Vendor</span>
            <input aria-label="Vendor" placeholder="e.g. Corner Store" value={vendorRaw} onChange={(e) => setVendorRaw(e.target.value)} />
          </label>
          <div role="group" aria-label="Transaction direction" className="tools">
            {(["Money out", "Money in"] as const).map((label) => (
              <button key={label} type="button" aria-pressed={direction === label} onClick={() => setDirection(label)}>
                {label}
              </button>
            ))}
          </div>
          <label>
            <span>Amount (Rs.)</span>
            <input aria-label="Amount" placeholder="e.g. 1250.00" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/-/g, ""))} />
          </label>
          <label>
            <span>Date</span>
            <input aria-label="Date" placeholder="YYYY-MM-DD" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            <span>Category</span>
            <CategorySelect aria-label="Category" value={category} onChange={setCategory} extraCategories={extraCategories} />
          </label>
          {clientError && <p className="form-error">{clientError}</p>}
          <div className="detail-actions">
            <button type="button" className="primary" onClick={handleCommit}>Commit</button>
            <button type="button" className="danger" onClick={() => rejectMutation.mutate()}>Reject</button>
          </div>
        </>
      )}

      <details>
        <summary>More purchase details</summary>
        <dl>
          <div><dt>Date</dt><dd>{transaction.date}</dd></div>
          <div><dt>Source</dt><dd>{SOURCE_LABEL[transaction.source]}</dd></div>
          <div><dt>Status</dt><dd>{pending ? "Needs review" : "Captured"}</dd></div>
        </dl>
      </details>
    </div>
  );
}
