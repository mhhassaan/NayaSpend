import type { Transaction } from "../../types/transaction";
import { maskAccountNumbers } from "../../utils/mask";

// Pure helpers for the Dedup Review page (draft R2A "Plan bar"). No React in here.
//
// What the data really is (backend/src/services/dedupEngine.ts): a pair is exactly two transactions sharing one
// dedup_group_id, one from a NayaPay email (gmail_email) and one from a statement (statement_import), with the same
// signed amount, dates at most 3 days apart and similar vendor text. The API lists live rows only, so a hidden
// (discarded) side never comes back; settled history is rebuilt from the side that survived.

/** Which entry stays: the NayaPay email, the statement line, or both (two real purchases). */
export type Out = "email" | "statement" | "both";
export type Verdict = "sure" | "likely" | "check";

export type Pair = { gid: string; email: Transaction; statement: Transaction };

/** What one decision sends: the id to resolve and the action. `both` is confirmed_distinct, which keeps both rows. */
export type Decision = { gid: string; out: Out; id: number; action: "kept" | "confirmed_distinct"; logoFileId?: string | null; vendor: string; amount: number; category: string; date: string };

/** The name a transaction is shown under: statement text can carry account numbers, so it is masked. */
export const nameOf = (t: Transaction) => (t.source === "statement_import" ? maskAccountNumbers(t.vendorRaw) : t.vendorRaw);

/** Pending possible duplicates, grouped into pairs of exactly two. The email side comes first. */
export function buildPairs(transactions: Transaction[]): Pair[] {
  const byGroup = new Map<string, Transaction[]>();
  for (const t of transactions) {
    if (t.dedupResolution !== "pending" || !t.dedupGroupId || t.deletedAt) continue;
    const list = byGroup.get(t.dedupGroupId) ?? [];
    list.push(t);
    byGroup.set(t.dedupGroupId, list);
  }
  const pairs: Pair[] = [];
  for (const [gid, list] of byGroup) {
    if (list.length !== 2) continue;
    const email = list.find((t) => t.source === "gmail_email") ?? list[0];
    pairs.push({ gid, email, statement: list.find((t) => t !== email)! });
  }
  return pairs;
}

/* ---------- money and dates ---------- */
const grouped = (n: number, dp: number) => n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
/** "1,250" or "1,250.50": whole rupees unless there are paisa. */
export const plain = (cents: number) => grouped(Math.abs(cents) / 100, Math.abs(cents) % 100 ? 2 : 0);
/** "Rs. 1,250" */
export const rs = (cents: number) => `Rs. ${plain(cents)}`;
export const MINUS = "−";
export const signed = (cents: number) => `${cents < 0 ? MINUS : "+"}${rs(cents)}`;
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const dayGap = (a: string, b: string) => Math.round((utc(a) - utc(b)) / 86400000);
export const short = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;
export const long = (iso: string) => `${DOW[new Date(utc(iso)).getUTCDay()]} ${short(iso)}`;
const gapText = (n: number) => (n === 0 ? "Same day" : n === 1 ? "1 day apart" : `${n} days apart`);

/* ---------- reading a pair, from fields we already have ---------- */
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2);
/** Merchant names are alike when at least half of the first name's words (3+ letters) appear in the second. */
const alike = (a: string, b: string) => {
  const ta = tokens(a), tb = tokens(b).join(" ");
  return ta.length > 0 && ta.filter((w) => tb.includes(w)).length >= Math.ceil(ta.length / 2);
};

export type Analysis = {
  verdict: Verdict;
  gap: number;
  vendorClose: boolean;
  notes: string[];
  facts: [string, boolean][];
  why: string;
};

/**
 * The confidence thresholds are ours (the server only says "possible duplicate"), computed from the pair and the
 * ledger already loaded; there is no percentage because there is no model behind it.
 *  - Almost certainly the same: same signed amount (always true for a pair), same day, merchant names share their main
 *    words, and no twin or mirror nearby.
 *  - Probably the same: as above but one day apart.
 *  - Worth a look: everything else: two or three days apart, merchant names that differ, a twin (another pending pair
 *    with the same amount and merchant within 3 days, e.g. two Rs. 450 rides on one day), or a mirror (a row of the
 *    opposite sign, same amount, same merchant, within 14 days, e.g. a refund).
 */
export function analyse(p: Pair, pairs: Pair[], ledger: Transaction[]): Analysis {
  const gap = Math.abs(dayGap(p.email.date, p.statement.date));
  const vendorClose = alike(p.email.vendorRaw, p.statement.vendorRaw);
  const twin = pairs.find((q) => q.gid !== p.gid && q.email.amount === p.email.amount && alike(q.email.vendorRaw, p.email.vendorRaw) && Math.abs(dayGap(q.email.date, p.email.date)) <= 3);
  const mirror = ledger.find((t) => !t.deletedAt && t.dedupGroupId !== p.gid && t.amount === -p.email.amount && alike(t.vendorRaw, p.email.vendorRaw) && Math.abs(dayGap(t.date, p.email.date)) <= 14);
  const notes: string[] = [];
  if (twin) notes.push(`You have another ${rs(p.email.amount)} to ${twin.email.vendorRaw} on ${short(twin.email.date)}. These could be two separate purchases.`);
  if (mirror) {
    notes.push(p.email.amount < 0
      ? `A ${rs(mirror.amount)} refund from ${nameOf(mirror)} arrived on ${short(mirror.date)}. If you returned this order, it isn't a duplicate.`
      : `A ${rs(mirror.amount)} payment to ${nameOf(mirror)} went out on ${short(mirror.date)}. If this was sent back, it isn't a duplicate.`);
  }
  let verdict: Verdict = "check";
  if (!twin && !mirror && vendorClose) verdict = gap === 0 ? "sure" : gap === 1 ? "likely" : "check";
  const why = verdict === "sure" ? "Same amount, same day and the merchant names match."
    : verdict === "likely" ? "Same amount and a similar merchant, one day apart."
    : twin ? "A second payment of the same amount sits close by."
    : mirror ? "A refund of the same amount arrived nearby."
    : gap >= 2 ? `The dates are ${gap} days apart.`
    : "The merchant names are quite different.";
  const facts: [string, boolean][] = [["Same amount", true], [gapText(gap), gap === 0], [vendorClose ? "Merchant names look alike" : "Merchant names differ", vendorClose]];
  return { verdict, gap, vendorClose, notes, facts, why };
}

/** The two groups we pre-fill with "keep the NayaPay email". "Worth a look" is never pre-filled. */
export const PREFILL: Verdict[] = ["sure", "likely"];

export const GROUPS: { k: Verdict; title: string; blurb: string; pre: string }[] = [
  { k: "sure", title: "Almost certainly the same", blurb: "Same amount, same day, matching merchant.", pre: "We'd keep the NayaPay email." },
  { k: "likely", title: "Probably the same", blurb: "Same amount and merchant, a day apart.", pre: "We'd keep the NayaPay email." },
  { k: "check", title: "Worth a look", blurb: "Something doesn't line up, so we don't suggest anything.", pre: "Your call." },
];

export const OUTS: { k: Out; label: string; full: string; status: string }[] = [
  { k: "email", label: "Email", full: "Keep the NayaPay email", status: "Keeping the email" },
  { k: "statement", label: "Statement", full: "Keep the statement line", status: "Keeping the statement line" },
  { k: "both", label: "Both", full: "Keep both entries", status: "Keeping both" },
];

/** Newest first, then by id, so the order never jumps between renders. */
export const byNewest = (a: Pair, b: Pair) => b.email.date.localeCompare(a.email.date) || b.email.id - a.email.id;

/* ---------- the plan ---------- */
/** What a set of decisions does to the totals: the hidden side stops counting. Spending and money in stay apart. */
export function impact(items: { out: Out; amount: number }[]) {
  let spent = 0, got = 0;
  for (const it of items) {
    if (it.out === "both") continue;
    if (it.amount < 0) spent += -it.amount;
    else got += it.amount;
  }
  return { spent, got };
}

export function toDecision(p: Pair, out: Out): Decision {
  const side = out === "statement" ? p.statement : p.email;
  return { gid: p.gid, out, id: side.id, action: out === "both" ? "confirmed_distinct" : "kept", logoFileId: p.email.logoFileId, vendor: p.email.vendorRaw, amount: p.email.amount, category: p.email.category, date: p.email.date };
}

/** The toast line for a batch of decisions. */
export function sentence(ds: Decision[]): string {
  if (ds.length === 1) {
    const d = ds[0];
    return d.out === "both" ? `Kept both ${d.vendor} entries` : d.out === "email" ? `Kept the NayaPay email for ${d.vendor}, hid the statement line` : `Kept the statement line for ${d.vendor}, hid the email`;
  }
  const { spent, got } = impact(ds);
  const bits = [spent ? `${rs(spent)} no longer counted twice` : "", got ? `+${rs(got)} of money in` : ""].filter(Boolean);
  return `Resolved ${ds.length} pairs${bits.length ? ` · ${bits.join(" · ")}` : ""}`;
}

/** After the server accepted a decision: mirror it in the cached list (a kept pair drops its hidden side). */
export function applyLocally(rows: Transaction[], d: Decision): Transaction[] {
  const target = rows.find((t) => t.id === d.id);
  const group = target?.dedupGroupId;
  if (!target || !group) return rows;
  return rows
    .filter((t) => !(d.action === "kept" && t.dedupGroupId === group && t.id !== d.id))
    .map((t) => (t.dedupGroupId === group ? { ...t, dedupResolution: d.action } : t));
}

/* ---------- settled ---------- */
export type Settled = { key: string; logoFileId?: string | null; vendor: string; amount: number; category: string; date: string; out: Out; source: Transaction["source"]; saving: boolean; sending?: boolean; gid: string };

/**
 * Settled pairs, from what the list returns: a "kept" row (its partner is hidden, so it is the only side we can see) or
 * two "confirmed_distinct" rows. The API stores no decision date, so none is shown; rows sort by purchase date.
 */
export function settledRows(transactions: Transaction[]): Settled[] {
  const byGroup = new Map<string, Transaction[]>();
  for (const t of transactions) {
    if (!t.dedupGroupId || !t.dedupResolution || t.dedupResolution === "pending" || t.deletedAt) continue;
    const list = byGroup.get(t.dedupGroupId) ?? [];
    list.push(t);
    byGroup.set(t.dedupGroupId, list);
  }
  const rows: Settled[] = [];
  for (const [gid, list] of byGroup) {
    const kept = list.find((t) => t.dedupResolution === "kept");
    if (kept) {
      if (kept.source === "manual_missed") continue;
      rows.push({ key: gid, gid, logoFileId: kept.logoFileId, vendor: nameOf(kept), amount: kept.amount, category: kept.category, date: kept.date, out: kept.source === "gmail_email" ? "email" : "statement", source: kept.source, saving: false });
    } else if (list.every((t) => t.dedupResolution === "confirmed_distinct")) {
      const first = list.find((t) => t.source === "gmail_email") ?? list[0];
      rows.push({ key: gid, gid, logoFileId: first.logoFileId, vendor: nameOf(first), amount: first.amount, category: first.category, date: first.date, out: "both", source: first.source, saving: false });
    }
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
}

export const whatHappened = (out: Out) => (out === "email" ? "Kept the email, hid the statement line" : out === "statement" ? "Kept the statement line, hid the email" : "Kept both, they are two purchases");
export const diagramLabel = (out: Out) => (out === "both" ? "Email and statement line both kept" : out === "email" ? "Email kept, statement line hidden" : "Statement line kept, email hidden");

export function effectText(spent: number, got: number): string {
  if (!spent && !got) return "Both entries stay on every pair";
  return [spent ? `${rs(spent)} no longer counted twice` : "", got ? `+${rs(got)} of money in` : ""].filter(Boolean).join(" · ");
}

/* ---------- source text ---------- */
type Provenance = { subject?: string; bodyExcerpt?: string; fileRef?: string; rowIndex?: number };
export function evidenceOf(t: Transaction): { subject?: string; excerpt?: string; row?: string } {
  let p: Provenance | null = null;
  try {
    const v = JSON.parse(t.provenance);
    p = v && typeof v === "object" ? (v as Provenance) : null;
  } catch { /* an unreadable note simply shows no evidence */ }
  if (!p) return {};
  if (t.source === "gmail_email") return { subject: p.subject, excerpt: p.bodyExcerpt };
  return p.fileRef ? { row: `${p.rowIndex !== undefined ? `Row ${p.rowIndex} of ` : ""}${p.fileRef}` } : {};
}
