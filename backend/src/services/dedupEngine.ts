import { and, eq, gte, isNull, lte, ne, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { transactions } from "../db/schema";
import { diceCoefficient } from "../utils/stringSimilarity";

const DATE_TOLERANCE_DAYS = 3;
const VENDOR_SIMILARITY_THRESHOLD = 0.5;
const CANDIDATE_LIMIT = 200; // bounds the comparison for backfill-scale data

const OTHER_SOURCE: Record<string, string | undefined> = {
  gmail_email: "statement_import",
  statement_import: "gmail_email",
};

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + deltaDays);
  return date.toISOString().slice(0, 10);
}

export async function runDedupCheck(
  db: DrizzleD1Database,
  transactionId: number
): Promise<{ matched: boolean; dedupGroupId: string | null }> {
  const [subject] = await db.select().from(transactions).where(eq(transactions.id, transactionId));

  const otherSource = subject ? OTHER_SOURCE[subject.source] : undefined;
  if (
    !subject ||
    subject.reviewStatus !== "committed" ||
    !otherSource ||
    subject.deletedAt !== null ||
    // Already matched (or already resolved by the user) -- never
    // re-grouped. Re-grouping an already-matched row would silently
    // orphan its original partner and could overwrite a user's
    // dedup_resolution decision.
    subject.dedupGroupId !== null
  ) {
    return { matched: false, dedupGroupId: null };
  }

  const earliestDate = shiftIsoDate(subject.date, -DATE_TOLERANCE_DAYS);
  const latestDate = shiftIsoDate(subject.date, DATE_TOLERANCE_DAYS);

  const candidates = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, subject.userId),
        eq(transactions.source, otherSource),
        eq(transactions.reviewStatus, "committed"),
        eq(transactions.amount, subject.amount),
        gte(transactions.date, earliestDate),
        lte(transactions.date, latestDate),
        ne(transactions.id, subject.id),
        isNull(transactions.dedupGroupId),
        isNull(transactions.deletedAt)
      )
    )
    // Closest date first, so the most plausible match wins when several
    // candidates fall inside the tolerance window.
    .orderBy(sql`ABS(julianday(${transactions.date}) - julianday(${subject.date}))`, transactions.id)
    .limit(CANDIDATE_LIMIT);

  const match = candidates.find(
    (candidate) =>
      diceCoefficient(subject.vendorNormalized, candidate.vendorNormalized) >= VENDOR_SIMILARITY_THRESHOLD
  );

  if (!match) {
    return { matched: false, dedupGroupId: null };
  }

  const dedupGroupId = crypto.randomUUID();
  await db.batch([
    db
      .update(transactions)
      .set({ dedupGroupId, dedupResolution: "pending" })
      .where(eq(transactions.id, subject.id)),
    db
      .update(transactions)
      .set({ dedupGroupId, dedupResolution: "pending" })
      .where(eq(transactions.id, match.id)),
  ]);

  return { matched: true, dedupGroupId };
}

export type PreviewSubject = { key: number; date: string; vendorNormalized: string; amount: number };
export type PreviewMatch = { emailId: number; vendor: string; date: string; logoFileId: string | null };

/**
 * What runDedupCheck would pair, without writing anything. Used by the statement upload dry run, so the preview and the real
 * import follow the same rule: another source (gmail_email), committed, not deleted, not already grouped, the same signed amount,
 * dates within 3 days, vendor similarity at least 0.5, the closest date first. Subjects are taken in order and an email is used
 * at most once, which is what happens for real (the first pairing gives the email a group, so the next row cannot take it).
 * Scoped to one user. Returns a map from the subject's key to the email it would be paired with.
 */
export async function previewEmailMatches(
  db: DrizzleD1Database,
  userId: number,
  subjects: PreviewSubject[]
): Promise<Map<number, PreviewMatch>> {
  const result = new Map<number, PreviewMatch>();
  if (subjects.length === 0) return result;
  const dates = subjects.map((s) => s.date).sort();
  const candidates = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.source, "gmail_email"),
        eq(transactions.reviewStatus, "committed"),
        gte(transactions.date, shiftIsoDate(dates[0], -DATE_TOLERANCE_DAYS)),
        lte(transactions.date, shiftIsoDate(dates[dates.length - 1], DATE_TOLERANCE_DAYS)),
        isNull(transactions.dedupGroupId),
        isNull(transactions.deletedAt)
      )
    )
    .orderBy(transactions.id);

  const used = new Set<number>();
  const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
  for (const subject of subjects) {
    const near = candidates
      .filter(
        (c) =>
          !used.has(c.id) &&
          c.amount === subject.amount &&
          Math.abs(dayNumber(c.date) - dayNumber(subject.date)) <= DATE_TOLERANCE_DAYS
      )
      .sort(
        (a, b) =>
          Math.abs(dayNumber(a.date) - dayNumber(subject.date)) - Math.abs(dayNumber(b.date) - dayNumber(subject.date)) || a.id - b.id
      )
      .slice(0, CANDIDATE_LIMIT);
    const match = near.find((c) => diceCoefficient(subject.vendorNormalized, c.vendorNormalized) >= VENDOR_SIMILARITY_THRESHOLD);
    if (match) {
      used.add(match.id);
      result.set(subject.key, { emailId: match.id, vendor: match.vendorRaw, date: match.date, logoFileId: match.logoFileId ?? null });
    }
  }
  return result;
}
