import type { Transaction } from "../types/transaction";

export type Pair = [Transaction, Transaction];

/** Pending possible-duplicate purchases, grouped into their pairs (a group of exactly two). */
export function groupPairs(transactions: Transaction[]): Pair[] {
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
