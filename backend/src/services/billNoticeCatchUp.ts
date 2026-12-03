import { and, desc, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { BatchItem } from "drizzle-orm/batch";
import { logError } from "../errors";
import { captureSkippedMessages } from "../db/schema";
import { GmailApiError, type GmailClient } from "../adapters/gmailClient";
import { decideScope } from "../adapters/nayapayScope";
import { parseBillNotice } from "../adapters/parseBillNotice";
import { BILL_NOTICE_APPLIED, BILL_NOTICE_PENDING, BILL_NOTICE_UNPARSED, planBillChanges, type BillEvent } from "./billNotices";
import { karachiToday } from "../utils/karachiDate";

// Catch-up for bill notices capture skipped before it could read them (skip reason `bill_notice`, i.e. "not
// looked at yet"). After a clean sweep, on what is left of the run's Gmail fetch budget, the user's newest such
// notices are fetched, read and applied to the Bills page, and each is re-labelled so it is never fetched again:
// `bill_notice_applied`, or `bill_notice_unparsed:<why>` when it cannot be read (or is not a NayaPay bill notice any more).
//
// "Newest first" means by Gmail message id: real ids are time-ordered (same length, larger = later). The fetched
// notices are then applied oldest to newest by their receive time, so for one biller the latest notice wins.
// A transient Gmail error stops the run with nothing marked for that row (it is retried next run); a 404 marks it.
export const BILL_NOTICE_CATCH_UP_LIMIT = 10;

export type BillNoticeCatchUpResult = { checked: number; applied: number; unparsed: number; notFound: number; fetches: number; stopped: boolean };

export async function runBillNoticeCatchUp(
  db: DrizzleD1Database, client: GmailClient, userId: number, fetchBudget: number, today = karachiToday()
): Promise<BillNoticeCatchUpResult> {
  const result: BillNoticeCatchUpResult = { checked: 0, applied: 0, unparsed: 0, notFound: 0, fetches: 0, stopped: false };
  const limit = Math.min(BILL_NOTICE_CATCH_UP_LIMIT, Math.floor(fetchBudget));
  if (limit <= 0) return result;
  try {
    const rows = await db.select({ id: captureSkippedMessages.id, messageId: captureSkippedMessages.gmailMessageId }).from(captureSkippedMessages)
      .where(and(eq(captureSkippedMessages.userId, userId), eq(captureSkippedMessages.reason, BILL_NOTICE_PENDING)))
      .orderBy(desc(sql`length(${captureSkippedMessages.gmailMessageId})`), desc(captureSkippedMessages.gmailMessageId)).limit(limit);

    const events: BillEvent[] = [];
    const marks: { id: number; reason: string }[] = [];
    for (const row of rows) {
      result.fetches++;
      let message;
      try {
        message = await client.getMessage(row.messageId);
      } catch (err) {
        if (err instanceof GmailApiError && err.status === 404) { marks.push({ id: row.id, reason: `${BILL_NOTICE_UNPARSED}:message_not_found` }); result.notFound++; continue; }
        logError("capture.bill_notice_catch_up", err, { userId });
        result.stopped = true;
        break;
      }
      result.checked++;
      const scope = decideScope(message);
      if (!scope.inScope || scope.kind !== "bill") { marks.push({ id: row.id, reason: `${BILL_NOTICE_UNPARSED}:not_a_bill_notice` }); result.unparsed++; continue; }
      const read = parseBillNotice(message);
      if (!read.ok) { marks.push({ id: row.id, reason: `${BILL_NOTICE_UNPARSED}:${read.code}` }); result.unparsed++; continue; }
      events.push({ type: "notice", messageId: row.messageId, receivedMs: read.notice.receivedMs, notice: read.notice });
      marks.push({ id: row.id, reason: BILL_NOTICE_APPLIED });
      result.applied++;
    }

    // Bill changes and the "done" labels go out together; if planning fails nothing is labelled and the next run retries.
    const plan = await planBillChanges(db, userId, events, today);
    const labels = marks.map((m) => db.update(captureSkippedMessages).set({ reason: m.reason })
      .where(and(eq(captureSkippedMessages.id, m.id), eq(captureSkippedMessages.userId, userId), eq(captureSkippedMessages.reason, BILL_NOTICE_PENDING))));
    const statements = [...plan.statements, ...labels] as unknown as BatchItem<"sqlite">[];
    if (statements.length > 0) await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  } catch (err) {
    logError("capture.bill_notice_catch_up", err, { userId });
    result.stopped = true;
  }
  console.log(JSON.stringify({ path: "bill_notice_catch_up", checked: result.checked, applied: result.applied, unparsed: result.unparsed, notFound: result.notFound, fetches: result.fetches, stopped: result.stopped }));
  return result;
}
