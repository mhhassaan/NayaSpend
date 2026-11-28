import { ApiError, errorText } from "../api/errors";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { showError, showSuccess } from "../components";
import { Art, BusyBlock, DraftDrawer, EmptyBlock, ErrorBlock } from "../components/draft";
import type { Transaction } from "../types/transaction";
import { formatCents } from "../utils/money";
import { maskAccountNumbers } from "../utils/mask";

function displayVendor(transaction: Transaction): string {
  return transaction.source === "statement_import" ? maskAccountNumbers(transaction.vendorRaw) : transaction.vendorRaw;
}

const SOURCE_LABEL: Record<Transaction["source"], string> = {
  gmail_email: "NayaPay email",
  statement_import: "Statement",
  manual_missed: "Typed by you",
};

type DedupAction = "kept" | "discarded" | "confirmed_distinct";
type Pair = [Transaction, Transaction];

function groupPairs(transactions: Transaction[]): Pair[] {
  const byGroup = new Map<string, Transaction[]>();
  for (const t of transactions) {
    if (t.dedupResolution !== "pending" || !t.dedupGroupId) continue;
    const list = byGroup.get(t.dedupGroupId) ?? [];
    list.push(t);
    byGroup.set(t.dedupGroupId, list);
  }
  const pairs: Pair[] = [];
  for (const list of byGroup.values()) {
    if (list.length === 2) pairs.push([list[0], list[1]]);
  }
  return pairs;
}

type HistoryRow = { key: string; merchant: string; label: string; detail: string };

// Resolved pairs, rebuilt from the transactions list. A discarded entry is
// hidden by the API (it is soft-deleted), so a "kept" pair shows its surviving side.
function resolvedHistory(transactions: Transaction[]): HistoryRow[] {
  const byGroup = new Map<string, Transaction[]>();
  for (const t of transactions) {
    if (!t.dedupGroupId || !t.dedupResolution || t.dedupResolution === "pending") continue;
    const list = byGroup.get(t.dedupGroupId) ?? [];
    list.push(t);
    byGroup.set(t.dedupGroupId, list);
  }
  const rows: HistoryRow[] = [];
  for (const [key, list] of byGroup) {
    const kept = list.find((t) => t.dedupResolution === "kept");
    if (kept) rows.push({ key, merchant: displayVendor(kept), label: `${SOURCE_LABEL[kept.source]} kept`, detail: "One entry kept, the other discarded" });
    else if (list.every((t) => t.dedupResolution === "confirmed_distinct")) rows.push({ key, merchant: displayVendor(list[0]), label: "Separate purchases · both kept", detail: "Both entries confirmed as distinct" });
  }
  return rows;
}

const sameFields = [["amount", "amount"], ["date", "date"], ["source", "source"], ["vendorRaw", "vendor string"]] as const;

function signedMoney(t: Transaction): string {
  return `${t.amount < 0 ? "− " : t.amount > 0 ? "+ " : ""}${formatCents(Math.abs(t.amount))}`;
}

type Provenance = { subject?: string; bodyExcerpt?: string; fileRef?: string; rowIndex?: number };
function evidenceOf(t: Transaction): string[] {
  try {
    const p = JSON.parse(t.provenance) as Provenance;
    return [p.subject, p.bodyExcerpt, p.fileRef ? `${p.fileRef}${p.rowIndex !== undefined ? ` (row ${p.rowIndex})` : ""}` : undefined].filter((s): s is string => !!s);
  } catch {
    return [];
  }
}

function recommendation(strong: boolean, recommended: Transaction | undefined): string {
  if (strong && recommended) return "Same amount and merchant, and one entry came from your NayaPay email. Probably the same purchase. Keep the email version unless the original evidence suggests otherwise.";
  if (strong) return "Same amount and merchant. Compare the dates and sources before deciding.";
  return "The details differ. Compare the original entries before deciding.";
}

export function DedupReview() {
  const queryClient = useQueryClient();
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [historyOpen, setHistoryOpen] = useState(false);

  const query = useQuery({
    queryKey: ["transactions"],
    queryFn: async () => {
      const res = await apiClient.transactions.$get({ query: {} });
      if (!res.ok) throw await ApiError.fromResponse(res);
      return (await res.json()) as Transaction[];
    },
  });

  async function resolveDedupPair(id: number, action: DedupAction) {
    const args = { param: { id: String(id) }, json: { action } };
    const res = await apiClient.transactions[":id"]["resolve-dedup"].$post(args);
    if (!res.ok) throw await ApiError.fromResponse(res);
    return res.json();
  }

  const resolveMutation = useMutation({
    mutationFn: ({ id, action }: { id: number; action: DedupAction }) => resolveDedupPair(id, action),
    onSuccess: () => {
      showSuccess("Resolved");
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
    onError: (err) => showError(errorText(err)),
  });

  useEffect(() => {
    if (query.isError) showError(errorText(query.error));
  }, [query.isError, query.error]);

  const header = (
    <header className="page-header">
      <div>
        <h1>Duplicate review</h1>
        <p>A little context before you decide.</p>
      </div>
      <div className="header-actions" />
    </header>
  );

  if (query.isPending) {
    return (
      <div className="dp dpA">
        {header}
        <BusyBlock testId="dedup-review-skeleton" title={"Loading candidate pairs…"} copy="Keeping your place." />
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="dp dpA">
        {header}
        <ErrorBlock title={"We couldn’t load duplicate candidates."} message={errorText(query.error)} onRetry={() => query.refetch()} />
      </div>
    );
  }

  const all = query.data!;
  const pairs = groupPairs(all);
  const history = resolvedHistory(all);

  function toggleSelected(groupId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  // A pair opens on request; a lone pair starts open (there is nothing else to look at).
  function toggleOpen(groupId: string, single: boolean) {
    setOpened((prev) => ({ ...prev, [groupId]: !(prev[groupId] ?? single) }));
  }

  // Bulk-resolving is limited to "confirmed_distinct" -- "kept" discards
  // the *other* side of the pair, and there is no per-pair UI here to say
  // which side that should be, so applying it in bulk would soft-delete an
  // arbitrary row (whichever the API happened to list first). Marking a
  // batch as distinct is the one action safe to apply without that choice.
  async function resolveSelected() {
    setBulkError(null);
    let succeeded = 0;
    let failed = 0;
    let failure: unknown;
    for (const groupId of selected) {
      const pair = pairs.find(([a]) => a.dedupGroupId === groupId);
      if (!pair) continue;
      try {
        await resolveDedupPair(pair[0].id, "confirmed_distinct");
        succeeded++;
      } catch (err) {
        failed++;
        failure = err;
      }
    }
    setSelected(new Set());
    queryClient.invalidateQueries({ queryKey: ["transactions"] });
    if (failed === 0) {
      showSuccess(`Confirmed ${succeeded} pair${succeeded === 1 ? "" : "s"} as distinct`);
    } else {
      setBulkError(errorText(failure, "Select the unresolved pairs and try again."));
      showError(`Confirmed ${succeeded} pair${succeeded === 1 ? "" : "s"}, ${failed} failed. ${errorText(failure, "Select the unresolved pairs and try again.")}`);
    }
  }

  const tools = (
    <>
      <details className="more-tools">
        <summary>More review tools</summary>
        <div className="tools">
          <button type="button" onClick={() => setHistoryOpen(true)}>View resolution history</button>
        </div>
        {pairs.length > 0 && (
          <>
            <p>Select pairs to confirm they are separate purchases. Both entries will be kept.</p>
            {pairs.map(([a]) => (
              <label key={a.dedupGroupId} className="checkbox-label">
                <input
                  type="checkbox"
                  aria-label={`select this pair: ${displayVendor(a)}`}
                  checked={selected.has(a.dedupGroupId!)}
                  onChange={() => toggleSelected(a.dedupGroupId!)}
                />
                {displayVendor(a)}
              </label>
            ))}
            {selected.size > 0 && <p className="caption" aria-live="polite">{selected.size} {selected.size === 1 ? "pair" : "pairs"} selected</p>}
            <p className="caption">Confirming distinct keeps both entries in every selected pair.</p>
            <div className="tools">
              <button type="button" disabled={selected.size === 0} onClick={resolveSelected}>
                Confirm selected as distinct{selected.size ? ` (${selected.size})` : ""}
              </button>
            </div>
          </>
        )}
      </details>
      <details>
        <summary>Resolution history · {history.length}</summary>
        {history.length ? history.map((h) => (
          <div key={h.key} className="history-row"><strong>{h.merchant}</strong><p>{h.label}</p><small>{h.detail}</small></div>
        )) : <p>Resolved pairs will stay here, with the version kept clearly named.</p>}
      </details>
    </>
  );

  const historyDrawer = (
    <DraftDrawer open={historyOpen} label="Resolution history" onClose={() => setHistoryOpen(false)}>
      <div className="row">
        <h2>Resolution history</h2>
        <button type="button" onClick={() => setHistoryOpen(false)}>Close</button>
      </div>
      {history.length ? history.map((h) => (
        <p key={h.key}>{h.merchant} · {h.label}<br />{h.detail}</p>
      )) : <p>No resolved pairs yet. Nothing is waiting for review in this view.</p>}
    </DraftDrawer>
  );

  if (pairs.length === 0) {
    return (
      <div className="dp dpA">
        {header}
        {bulkError && <p role="alert" className="form-error">{bulkError}</p>}
        <EmptyBlock title="Nothing to review." copy="No possible duplicates are waiting. Resolved decisions stay in history." art="kept-savings">
          <button type="button" className="primary" onClick={() => setHistoryOpen(true)}>View resolution history</button>
        </EmptyBlock>
        {tools}
        {historyDrawer}
      </div>
    );
  }

  return (
    <div className="dp dpA">
      {header}
      {bulkError && <p role="alert" className="form-error">{bulkError}</p>}
      {resolveMutation.isError && <p role="alert" className="form-error">{errorText(resolveMutation.error)}</p>}
      <div className="two-col">
        <section aria-label="Duplicate candidates">
          <div className="main-answer">
            <h2>A second look, when you’re ready.</h2>
            <p>{pairs.length} {pairs.length === 1 ? "pair is" : "pairs are"} waiting. Each choice is saved as soon as you make it.</p>
          </div>

          <div className="pair-list">
            {pairs.map(([a, b]) => {
              const gid = a.dedupGroupId!;
              const single = pairs.length === 1;
              const open = opened[gid] ?? single;
              const strong = a.amount === b.amount && displayVendor(a).trim().toLowerCase() === displayVendor(b).trim().toLowerCase();
              const emailSides = [a, b].filter((t) => t.source === "gmail_email");
              const recommended = emailSides.length === 1 ? emailSides[0] : undefined;
              return (
                <details key={gid} open={open} data-pair-details={gid}>
                  <summary onClick={(event) => { event.preventDefault(); toggleOpen(gid, single); }} aria-expanded={open}>
                    <span className="pair-summary">
                      {displayVendor(a)}
                      <small>{strong ? "Strong match" : "Needs a closer look"} · 2 entries</small>
                    </span>
                    <span className="pair-total">{formatCents(Math.abs(a.amount))}</span>
                  </summary>
                  {open && (
                    <div>
                      <div className="tools" aria-label="Transaction comparison">
                        {sameFields.map(([field, label]) => (
                          <span key={field} className="status-chip">{a[field] === b[field] ? "Same" : "Different"} {label}</span>
                        ))}
                      </div>
                      <div className="comparison">
                        {[a, b].map((t, i) => {
                          const other = i === 0 ? b : a;
                          const evidence = evidenceOf(t);
                          return (
                            <article key={t.id} className={`entry ${recommended?.id === t.id ? "recommended" : ""}`}>
                              <small>{recommended?.id === t.id ? "Recommended to keep" : `Entry ${i === 0 ? "A" : "B"}`} · {SOURCE_LABEL[t.source]}</small>
                              <h3>{displayVendor(t)}</h3>
                              <div className="figure">{signedMoney(t)}</div>
                              <p>{t.amount < 0 ? "Money out" : t.amount > 0 ? "Money in" : "Amount needed"}</p>
                              <dl>
                                <div><dt>Date</dt><dd className={t.date !== other.date ? "difference" : ""}>{t.date}</dd></div>
                                <div><dt>Category</dt><dd className={t.category !== other.category ? "difference" : ""}>{t.category}</dd></div>
                                <div><dt>Source</dt><dd className={t.source !== other.source ? "difference" : ""}>{SOURCE_LABEL[t.source]}</dd></div>
                              </dl>
                              <button type="button" aria-describedby={`keep-${t.id}`} onClick={() => resolveMutation.mutate({ id: t.id, action: "kept" })}>
                                Keep this one
                              </button>
                              <p id={`keep-${t.id}`} className="caption">Keeps entry {i === 0 ? "A" : "B"} and discards entry {i === 0 ? "B" : "A"}.</p>
                              {evidence.length > 0 && (
                                <details>
                                  <summary>Original evidence</summary>
                                  {evidence.map((line) => <p key={line} className="caption">{line}</p>)}
                                </details>
                              )}
                            </article>
                          );
                        })}
                      </div>
                      <p className="recommendation">{recommendation(strong, recommended)}</p>
                      <div className="pair-decisions">
                        {recommended && (
                          <button type="button" className="primary" onClick={() => resolveMutation.mutate({ id: recommended.id, action: "kept" })}>
                            They are the same
                          </button>
                        )}
                        <button type="button" aria-describedby={`distinct-${a.id}`} onClick={() => resolveMutation.mutate({ id: a.id, action: "confirmed_distinct" })}>
                          Keep both
                        </button>
                        <span id={`distinct-${a.id}`} className="sr-only">Keeps both entries and clears this duplicate flag.</span>
                        <button type="button" onClick={() => toggleOpen(gid, single)}>Decide later</button>
                      </div>
                    </div>
                  )}
                </details>
              );
            })}
          </div>

          {tools}
        </section>

        <aside className="context" aria-label="About this page">
          <h2>Start with the clearest matches.</h2>
          <p>Pairs with the same merchant and amount are the clearest. Open one to compare the two entries side by side.</p>
          <Art name="kept-savings" />
          <p>“They are the same” keeps the NayaPay email entry. “Keep this one” lets you choose either version.</p>
          <details>
            <summary>How matching works here</summary>
            <p>Amount, merchant and date are cues, not proof. NayaSpend flags entries that look alike and you decide what they are.</p>
          </details>
        </aside>
      </div>
      {historyDrawer}
    </div>
  );
}
