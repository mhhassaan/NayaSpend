import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { BatchItem } from "drizzle-orm/batch";
import { bills, captureSkippedMessages, transactions } from "../db/schema";
import type { BillNotice } from "../adapters/parseBillNotice";
import { TAX_OR_GOVERNMENT } from "../adapters/parseNayaPayEmail";
import { karachiDateFromInternalDate, karachiToday } from "../utils/karachiDate";

// What a NayaPay bill notice and a NayaPay "You paid your <biller> bill" receipt do to the Bills page.
//
//  - A notice ("new bill", "due tomorrow") finds the user's bill for that biller, or creates one, and sets its
//    next due date and amount.
//  - A payment receipt finds the bill and marks this cycle paid (next due date moves on), like "Mark as paid".
//
// Both are planned in memory first (oldest email first, so the latest one wins) and come out as plain
// INSERT/UPDATE statements the caller runs in the same D1 batch as the rest of its work.

/** Skip-record reasons (capture_skipped_messages): the notice was read and applied, or could not be read. */
export const BILL_NOTICE_APPLIED = "bill_notice_applied";
export const BILL_NOTICE_UNPARSED = "bill_notice_unparsed";
/** The reason capture used before notices were read: also "not looked at yet", which the catch-up picks up. */
export const BILL_NOTICE_PENDING = "bill_notice";

export type BillNoticeEvent = { type: "notice"; messageId: string; receivedMs: number; notice: BillNotice };
/** A captured bill payment: `vendor` as stored on the transaction ("PTCL bill"), `date` the receipt date. */
export type BillPaidEvent = { type: "paid"; messageId: string; receivedMs: number; vendor: string; date: string };
export type BillEvent = BillNoticeEvent | BillPaidEvent;

/** A payment counts for a bill when its date is within this many days of the bill's current due date. */
export const PAID_WINDOW_DAYS = 20;
/** A notice whose due date is older than this many days is not worth a new bill (it is only used to update an existing one). */
export const STALE_NOTICE_DAYS = 60;

/* ---------- which bill is this ---------- */
const NOISE_WORDS = new Set(["bill", "bills", "invoice", "voucher"]);
const ALIASES: [RegExp, string][] = [
  [/^pakistan telecommunications?( company)?( limited| ltd)?$/, "ptcl"],
  [/^federal board of revenue$/, "fbr"],
];

/**
 * The comparable form of a biller or bill name: lower case, punctuation and emoji gone, whitespace collapsed,
 * the words bill/bills/invoice/voucher dropped ("PTCL bill" = "PTCL"), and a few known long names mapped to
 * their short form ("Pakistan Telecommunication Company Limited" = "PTCL").
 */
export function billKey(name: string): string {
  const words = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const kept = words.filter((w) => !NOISE_WORDS.has(w));
  const key = (kept.length ? kept : words).join(" ");
  return ALIASES.find(([pattern]) => pattern.test(key))?.[1] ?? key;
}

/** 2 = same name (spacing aside: "K-Electric" = "KElectric"), 1 = one name is the other's leading words ("PTCL" and "PTCL Internet"), 0 = different bills. */
export function matchTier(a: string, b: string): 0 | 1 | 2 {
  const x = billKey(a), y = billKey(b);
  if (!x || !y) return 0;
  if (x === y || x.replace(/ /g, "") === y.replace(/ /g, "")) return 2;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 3 && long.startsWith(`${short} `) ? 1 : 0;
}

/* ---------- dates and cycles (the same rules as the Bills page, frontend/src/components/bills/model.ts) ---------- */
type Step = { m: number } | { d: number };
const U = (s: string) => Date.parse(`${s}T00:00:00Z`);
const addDays = (s: string, n: number) => new Date(U(s) + n * 86_400_000).toISOString().slice(0, 10);
const diffDays = (a: string, b: string) => Math.round((U(a) - U(b)) / 86_400_000);
function addMonths(s: string, n: number): string {
  const year = Number(s.slice(0, 4)), month = Number(s.slice(5, 7)) - 1, day = Number(s.slice(8, 10));
  const total = year * 12 + month + n;
  const y = Math.floor(total / 12), m = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return `${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

/** Months or days between repeats, from the bill's free-text interval, or null when it cannot be read. */
export function intervalStep(text: string): Step | null {
  const s = String(text || "").toLowerCase();
  let k: RegExpMatchArray | null;
  if (/year|annual/.test(s)) return { m: 12 };
  if (/quarter/.test(s)) return { m: 3 };
  if ((k = s.match(/(\d+)\s*month/))) return +k[1] > 0 ? { m: +k[1] } : null;
  if ((k = s.match(/(\d+)\s*week/))) return +k[1] > 0 ? { d: 7 * +k[1] } : null;
  if (/week/.test(s)) return { d: 7 };
  if (/fortnight/.test(s)) return { d: 14 };
  if (/month/.test(s)) return { m: 1 };
  return null;
}
const plus = (s: string, st: Step) => ("m" in st ? addMonths(s, st.m) : addDays(s, st.d));

/**
 * "Mark as paid": the due date moves to the next one. A bill that was very late jumps to the first date that is
 * not more than 3 days before `reference` (the page uses today; a payment email uses the payment date, so a late
 * read of an old email cannot push the bill beyond the cycle that was actually paid). Null when the interval cannot be read.
 */
export function nextAfterPay(interval: string, dueDate: string, reference: string): string | null {
  const st = intervalStep(interval);
  if (!st) return null;
  let next = plus(dueDate, st);
  for (let guard = 0; guard < 60 && next < addDays(reference, -3); guard++) next = plus(next, st);
  return next;
}

/** A new bill's repeat: tax and government bills (property tax, vehicle token tax) come yearly, everything else monthly. */
export const intervalForBiller = (biller: string) => (TAX_OR_GOVERNMENT.test(biller) ? "yearly" : "monthly");

/* ---------- planning ---------- */
type Sim = {
  id: number | null; vendor: string; amount: number; interval: string; due: string; source: "manual" | "email"; logo: string | null; dirty: boolean;
};

export type BillPlan = { statements: BatchItem<"sqlite">[]; created: number; updated: number; markedPaid: number };

const ordered = (events: BillEvent[]) =>
  [...events].sort((a, b) => a.receivedMs - b.receivedMs || (a.type === b.type ? 0 : a.type === "notice" ? -1 : 1) || a.messageId.localeCompare(b.messageId));

/** The best bill for a name: same name beats leading-words, then the one whose due date is closest to `near`, then the oldest. */
function pickBill(sims: Sim[], name: string, near: string, accept: (b: Sim) => boolean = () => true): Sim | null {
  let best: { sim: Sim; tier: number; gap: number } | null = null;
  for (const sim of sims) {
    const tier = matchTier(name, sim.vendor);
    if (!tier || !accept(sim)) continue;
    const gap = Math.abs(diffDays(sim.due, near));
    if (!best || tier > best.tier || (tier === best.tier && gap < best.gap)) best = { sim, tier, gap };
  }
  return best?.sim ?? null;
}

/** A payment to this biller already captured around a new bill's due date, after the notice arrived: that cycle is paid. */
async function paymentForNewBill(db: DrizzleD1Database, userId: number, biller: string, due: string, receivedMs: number): Promise<string | null> {
  const announced = karachiDateFromInternalDate(String(receivedMs)) ?? "0000-01-01";
  const rows = await db.select({ vendor: transactions.vendorRaw, date: transactions.date }).from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.source, "gmail_email"), eq(transactions.reviewStatus, "committed"), isNull(transactions.deletedAt),
      lte(transactions.amount, -1), gte(transactions.date, addDays(due, -PAID_WINDOW_DAYS)), lte(transactions.date, addDays(due, PAID_WINDOW_DAYS)),
      sql`CASE WHEN json_valid(${transactions.provenance}) THEN json_extract(${transactions.provenance}, '$.kind') ELSE NULL END = 'bill_paid'`));
  const dates = rows.filter((r) => matchTier(biller, r.vendor) > 0 && r.date >= announced).map((r) => r.date).sort();
  return dates.at(-1) ?? null;
}

/**
 * Turns bill events into statements for one user. Events are applied oldest email first, against the user's
 * current bills plus whatever earlier events in this call created or moved.
 *
 * Notice: the user's bill for that biller (see matchTier) gets the notice's due date and amount; its name, repeat
 * and reminder state stay. A notice for an earlier date than the bill's current next due date is ignored (the user
 * already paid or moved past it). With no bill, one is created (source 'email', the biller's logo, monthly or yearly)
 * unless the notice is older than STALE_NOTICE_DAYS; if a payment to that biller is already captured around its
 * due date, the new bill starts on the next cycle.
 *
 * Payment: the bill for that vendor whose due date is within PAID_WINDOW_DAYS of the payment date moves to its next
 * due date, exactly like "Mark as paid". No bill, no readable repeat, or a date too far away: nothing happens.
 */
export async function planBillChanges(db: DrizzleD1Database, userId: number, events: BillEvent[], today = karachiToday()): Promise<BillPlan> {
  const plan: BillPlan = { statements: [], created: 0, updated: 0, markedPaid: 0 };
  if (events.length === 0) return plan;

  const rows = await db.select().from(bills).where(eq(bills.userId, userId));
  const sims: Sim[] = rows.map((r) => ({ id: r.id, vendor: r.vendor, amount: r.expectedAmount, interval: r.expectedInterval, due: r.nextDueDate, source: r.source, logo: r.logoFileId, dirty: false }));
  const created = new Set<Sim>();
  const paid = new Set<Sim>();

  for (const event of ordered(events)) {
    if (event.type === "notice") {
      const { notice } = event;
      const bill = pickBill(sims, notice.biller, notice.dueDate);
      if (bill) {
        if (notice.dueDate < bill.due) continue;
        if (bill.due !== notice.dueDate || bill.amount !== notice.amountCents) { bill.due = notice.dueDate; bill.amount = notice.amountCents; bill.dirty = true; }
        if (!bill.logo && notice.logoFileId) { bill.logo = notice.logoFileId; bill.dirty = true; }
        continue;
      }
      if (notice.dueDate < addDays(today, -STALE_NOTICE_DAYS)) continue;
      const interval = intervalForBiller(notice.biller);
      let due = notice.dueDate;
      const alreadyPaidOn = await paymentForNewBill(db, userId, notice.biller, due, event.receivedMs);
      if (alreadyPaidOn) due = nextAfterPay(interval, due, alreadyPaidOn) ?? due;
      const sim: Sim = { id: null, vendor: notice.biller, amount: notice.amountCents, interval, due, source: "email", logo: notice.logoFileId, dirty: true };
      sims.push(sim);
      created.add(sim);
      continue;
    }

    const bill = pickBill(sims, event.vendor, event.date, (b) => Math.abs(diffDays(event.date, b.due)) <= PAID_WINDOW_DAYS && intervalStep(b.interval) !== null);
    const next = bill ? nextAfterPay(bill.interval, bill.due, event.date) : null;
    if (bill && next) { bill.due = next; bill.dirty = true; paid.add(bill); }
  }

  for (const sim of sims) {
    if (!sim.dirty) continue;
    if (sim.id === null) {
      plan.statements.push(db.insert(bills).values({ userId, vendor: sim.vendor, expectedAmount: sim.amount, expectedInterval: sim.interval, nextDueDate: sim.due, source: "email", logoFileId: sim.logo }) as unknown as BatchItem<"sqlite">);
      plan.created++;
    } else {
      plan.statements.push(db.update(bills).set({ expectedAmount: sim.amount, nextDueDate: sim.due, logoFileId: sim.logo }).where(and(eq(bills.id, sim.id), eq(bills.userId, userId))) as unknown as BatchItem<"sqlite">);
      plan.updated++;
    }
  }
  plan.markedPaid = [...paid].filter((b) => !created.has(b)).length;
  return plan;
}

/** Plans and runs the statements in one batch. Returns what happened; throws on a database error (callers decide). */
export async function applyBillEvents(db: DrizzleD1Database, userId: number, events: BillEvent[], today = karachiToday()): Promise<BillPlan> {
  const plan = await planBillChanges(db, userId, events, today);
  if (plan.statements.length > 0) await db.batch(plan.statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  return plan;
}

/**
 * Drops events that were already applied: a payment whose transaction row already exists (a re-read or a repeated
 * backfill chunk), a notice whose message already has an applied/unparsed skip record. Call BEFORE the capture batch
 * inserts the rows, so "already there" can be told from "inserted just now".
 */
export async function freshBillEvents(db: DrizzleD1Database, userId: number, events: BillEvent[]): Promise<BillEvent[]> {
  const paidIds = events.filter((e) => e.type === "paid").map((e) => e.messageId);
  const noticeIds = events.filter((e) => e.type === "notice").map((e) => e.messageId);
  const seenTransactions = new Set<string>();
  const handledNotices = new Set<string>();
  if (paidIds.length > 0) {
    const rows = await db.select({ id: transactions.gmailMessageId }).from(transactions).where(and(eq(transactions.userId, userId), inArray(transactions.gmailMessageId, paidIds)));
    for (const row of rows) if (row.id) seenTransactions.add(row.id);
  }
  if (noticeIds.length > 0) {
    const rows = await db.select({ id: captureSkippedMessages.gmailMessageId, reason: captureSkippedMessages.reason }).from(captureSkippedMessages)
      .where(and(eq(captureSkippedMessages.userId, userId), inArray(captureSkippedMessages.gmailMessageId, noticeIds)));
    for (const row of rows) if (row.reason !== BILL_NOTICE_PENDING) handledNotices.add(row.id);
  }
  return events.filter((e) => (e.type === "paid" ? !seenTransactions.has(e.messageId) : !handledNotices.has(e.messageId)));
}
