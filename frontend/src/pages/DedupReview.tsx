import { ApiError, errorText } from "../api/errors";
import { DedupEmptyIllustration } from "../components/illustrations";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { Button, Card, EmptyState, Pill, showError, showSuccess } from "../components";
import { MerchantMark } from "../components/MerchantMark";
import { PlusIcon } from "../components/icons";
import { artSrc } from "../components/dashboard/model";
import type { Transaction } from "../types/transaction";
import { formatCents } from "../utils/money";
import { maskAccountNumbers } from "../utils/mask";

function displayVendor(transaction: Transaction): string {
  return transaction.source === "statement_import" ? maskAccountNumbers(transaction.vendorRaw) : transaction.vendorRaw;
}

type DedupAction = "kept" | "discarded" | "confirmed_distinct";

function groupPairs(transactions: Transaction[]): [Transaction, Transaction][] {
  const byGroup = new Map<string, Transaction[]>();
  for (const t of transactions) {
    if (t.dedupResolution !== "pending" || !t.dedupGroupId) continue;
    const list = byGroup.get(t.dedupGroupId) ?? [];
    list.push(t);
    byGroup.set(t.dedupGroupId, list);
  }
  const pairs: [Transaction, Transaction][] = [];
  for (const list of byGroup.values()) {
    if (list.length === 2) pairs.push([list[0], list[1]]);
  }
  return pairs;
}

export function DedupReview() {
  const queryClient = useQueryClient();
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // null = nothing chosen yet, so only the first pair is open.
  const [opened, setOpened] = useState<Set<string> | null>(null);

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

  if (query.isPending) {
    return (
      <div data-testid="dedup-review-skeleton" className="flex flex-col gap-3">
        {[1, 2].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-xl bg-mid-grey" />
        ))}
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="flex flex-col items-center gap-4 p-8 text-center">
        <p className="font-body text-[18px] text-text-secondary">{errorText(query.error)}</p>
        <button
          type="button"
          className="rounded-md bg-accent px-6 py-3 font-body text-[15px] font-semibold text-[var(--color-on-accent,#1e141e)]"
          onClick={() => query.refetch()}
        >
          Retry
        </button>
      </div>
    );
  }

  const pairs = groupPairs(query.data!);

  if (pairs.length === 0) {
    return (
      <div className="flex min-h-[55vh] items-center justify-center">
        <EmptyState icon={<DedupEmptyIllustration />} message="No duplicates to review." />
      </div>
    );
  }

  function toggleSelected(groupId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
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

  return (
    <div className="flex flex-col gap-4">
      {bulkError && <p role="alert" className="text-sm text-danger">{bulkError}</p>}
      {resolveMutation.isError && <p role="alert" className="text-sm text-danger">{errorText(resolveMutation.error)}</p>}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-[20px] font-semibold">Duplicate candidates</h1>
          <p className="mt-2 text-sm text-text-secondary">Compare the details, then choose what to keep.</p>
        </div>
        <div className="flex items-center gap-4">
          <img src={artSrc("nayapay-receipt")} alt="" draggable={false} className="hidden h-16 w-auto sm:block" />
          <Pill>{pairs.length} {pairs.length === 1 ? "pair" : "pairs"} waiting</Pill>
        </div>
      </div>
      <Card className="flex flex-col gap-4 border border-border !bg-silver-frost sm:flex-row sm:items-center sm:justify-between">
        <div>
          {selected.size > 0 && <p className="font-semibold" aria-live="polite">{selected.size} {selected.size === 1 ? "pair" : "pairs"} selected</p>}
          <p className="text-sm text-text-secondary">Confirming distinct keeps both entries in every selected pair.</p>
        </div>
        <Button variant="primary" disabled={selected.size === 0} onClick={resolveSelected}>
          Confirm selected as distinct
        </Button>
      </Card>

      <div className="flex flex-col gap-3">
        {pairs.map(([a, b], index) => {
          const gid = a.dedupGroupId!;
          const open = opened ? opened.has(gid) : index === 0;
          const strong = a.amount === b.amount && displayVendor(a).trim().toLowerCase() === displayVendor(b).trim().toLowerCase();
          const toggle = () => {
            const next = new Set(opened ?? (pairs[0] ? [pairs[0][0].dedupGroupId!] : []));
            if (next.has(gid)) next.delete(gid);
            else next.add(gid);
            setOpened(next);
          };
          return (
            <Card key={gid} className="overflow-hidden border border-border !p-0">
              <div className="flex items-center gap-3 p-4">
                <input
                  type="checkbox"
                  aria-label="select this pair"
                  className="h-5 w-5 shrink-0 accent-[var(--color-accent)]"
                  checked={selected.has(gid)}
                  onChange={() => toggleSelected(gid)}
                />
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`pair-${gid}`}
                  onClick={toggle}
                  className="flex min-h-[48px] min-w-0 flex-1 items-center gap-3 rounded-md text-left transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.99] motion-reduce:transition-none"
                >
                  <MerchantMark name={displayVendor(a)} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="break-words font-body text-[15px] font-semibold text-text-primary">{open ? (strong ? "Strong match" : "Needs a closer look") : displayVendor(a)}</span>
                    <span className="font-body text-[13px] text-text-secondary">{open ? "Compare the two entries below" : `${strong ? "Strong match" : "Needs a closer look"} \u00b7 2 entries`}</span>
                  </span>
                  <span className="font-display text-[15px] font-medium tabular-nums text-text-primary">{formatCents(a.amount)}</span>
                  <PlusIcon
                    aria-hidden="true"
                    className={`h-4 w-4 shrink-0 text-text-secondary transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${open ? "rotate-45" : ""}`}
                  />
                </button>
              </div>
              {open && (
                <div id={`pair-${gid}`} className="border-t border-border">
                  <div className="p-4">
                    <div className="mb-4 flex flex-wrap gap-2" aria-label="Transaction comparison">
                      {([ ["amount", "amount"], ["date", "date"], ["source", "source"], ["vendorRaw", "vendor string"] ] as const).map(([field, label]) => (
                        <Pill key={field} tone={a[field] === b[field] ? "neutral" : "warning"}>
                          {a[field] === b[field] ? "Same" : "Different"} {label}
                        </Pill>
                      ))}
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {[a, b].map((t, i) => (
                        <Card key={t.id} className="min-w-0 border border-border">
                          <p className="text-xs font-semibold text-text-secondary">ENTRY {i === 0 ? "A" : "B"}</p>
                          <h2 className="mt-2 break-words font-body font-semibold">{displayVendor(t)}</h2>
                          <p className="mt-4 text-3xl font-bold tabular-nums">{formatCents(t.amount)}</p>
                          <dl className="my-4 flex flex-col gap-2 text-sm">
                            <div className="flex flex-wrap gap-3"><dt className="text-text-secondary">Date</dt><dd>{t.date}</dd></div>
                            <div className="flex flex-wrap gap-3"><dt className="text-text-secondary">Source</dt><dd className="break-words">{t.source}</dd></div>
                          </dl>
                          <Button type="button" className="w-full" aria-describedby={`keep-${t.id}`}
                            onClick={() => resolveMutation.mutate({ id: t.id, action: "kept" })}>
                            Keep this one
                          </Button>
                          <p id={`keep-${t.id}`} className="mt-2 text-center text-xs text-text-secondary">Keeps entry {i === 0 ? "A" : "B"} and discards entry {i === 0 ? "B" : "A"}.</p>
                        </Card>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-col gap-4 bg-light-purple p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div><p className="font-semibold">Two separate purchases</p>
                    <p id={`distinct-${a.id}`} className="text-sm text-text-secondary">Keeps both entries and clears this duplicate flag.</p></div>
                    <Button type="button" variant="secondary" aria-describedby={`distinct-${a.id}`}
                      onClick={() => resolveMutation.mutate({ id: a.id, action: "confirmed_distinct" })}>
                      Confirm distinct
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
