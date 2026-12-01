import { seedUserAndSession } from "./helpers/authedRequest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { captureRuns } from "../src/db/schema";
import { runCaptureScheduler } from "../src/services/captureScheduler";
import { GmailApiError } from "../src/adapters/gmailClient";
import type { GmailClient } from "../src/adapters/gmailClient";
import { cleanTransactionEmail } from "./fixtures/nayapayEmails";

function fakeQueue() {
  const sent: { message: unknown; delaySeconds: number }[] = [];
  return {
    sent,
    async send(message: unknown, options: { delaySeconds: number }) {
      sent.push({ message, delaySeconds: options.delaySeconds });
    },
  };
}

function failingClient(): GmailClient {
  return {
    listMessages: async () => {
      throw new GmailApiError(500, "unknown", "boom");
    },
    getMessage: async () => {
      throw new Error("unused");
    },
    listHistory: async () => {
      throw new Error("unused");
    },
    getCurrentHistoryId: async () => "unused",
  };
}

let userId: number;
beforeEach(async () => {
  ({ userId } = await seedUserAndSession(drizzle(env.DB)));
});

describe("runCaptureScheduler", () => {
  test("chooses runBackfill while backfill is not yet complete, and succeeds with no messages", async () => {
    const db = drizzle(env.DB);
    const client: GmailClient = {
      listMessages: async () => ({ messages: [] }),
      getMessage: async () => {
        throw new Error("unused");
      },
      listHistory: async () => {
        throw new Error("unused");
      },
      getCurrentHistoryId: async () => "unused",
    };
    const queue = fakeQueue();

    await runCaptureScheduler(db, client, queue, userId);

    const [run] = await db.select().from(captureRuns);
    expect(run.runStatus).toBe("success");
    expect(queue.sent).toHaveLength(0);
  });

  test("the live sweep runs every tick, before and after backfill completes; backfill only while unfinished", async () => {
    const db = drizzle(env.DB);
    const queries: (string | undefined)[] = [];
    const client = (): GmailClient => ({ ...failingClient(), listMessages: async (_token, _max, query) => { queries.push(query); return { messages: [] }; } });

    await runCaptureScheduler(db, client(), fakeQueue(), userId); // backfill not done: sweep, then backfill chunk
    expect(queries).toHaveLength(2);
    expect(queries[0]).toMatch(/^from:nayapay\.com after:\d+$/);
    expect(queries[1]).toContain("subject:");

    queries.length = 0;
    await runCaptureScheduler(db, client(), fakeQueue(), userId); // backfill finished by the empty page above
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^from:nayapay\.com after:\d+$/);
  });

  test("a failed sweep stops the tick: backfill does not run and cannot overwrite the failure", async () => {
    const db = drizzle(env.DB);
    let calls = 0;
    const client: GmailClient = { ...failingClient(), listMessages: async () => { calls++; throw new GmailApiError(503, "google_unavailable", "down"); } };
    await runCaptureScheduler(db, client, fakeQueue(), userId);
    expect(calls).toBe(1);
    const [run] = await db.select().from(captureRuns);
    expect(run).toMatchObject({ runStatus: "api_call_failed", errorType: "google_unavailable" });
  });

  test("on an API-call failure, enqueues a retry at 1 minute for attempt 1", async () => {
    const db = drizzle(env.DB);
    const queue = fakeQueue();

    await runCaptureScheduler(db, failingClient(), queue, userId);

    expect(queue.sent).toHaveLength(1);
    expect(queue.sent[0].delaySeconds).toBe(60);
    expect(queue.sent[0].message).toEqual({ attempt: 2, userId });
  });

  test("retries at 5 minutes for attempt 2", async () => {
    const db = drizzle(env.DB);
    const queue = fakeQueue();

    await runCaptureScheduler(db, failingClient(), queue, userId, 2);

    expect(queue.sent).toHaveLength(1);
    expect(queue.sent[0].delaySeconds).toBe(300);
    expect(queue.sent[0].message).toEqual({ attempt: 3, userId });
  });

  test("retries at 15 minutes for the 3rd retry (attempt 4 = original + 3 retries), and does not enqueue a 5th attempt", async () => {
    const db = drizzle(env.DB);
    const queue3 = fakeQueue();
    await runCaptureScheduler(db, failingClient(), queue3, userId, 3);
    expect(queue3.sent).toHaveLength(1);
    expect(queue3.sent[0].delaySeconds).toBe(900);

    const queue4 = fakeQueue();
    await runCaptureScheduler(db, failingClient(), queue4, userId, 4);
    expect(queue4.sent).toHaveLength(0); // Watchdog takes over from here

    const [run] = await db.select().from(captureRuns);
    expect(run.runStatus).toBe("api_call_failed");
  });

  test("[C5] a bug that escapes runBackfill entirely (outside its own try/catch blocks) is still recorded as a failure", async () => {
    const db = drizzle(env.DB);
    const categorizationEngine = await import("../src/services/categorizationEngine");
    const spy = vi.spyOn(categorizationEngine, "categorize").mockRejectedValueOnce(new Error("unexpected bug"));
    const client: GmailClient = {
      listMessages: async () => ({ messages: [{ id: "m-clean" }] }),
      getMessage: async () => cleanTransactionEmail,
      listHistory: async () => {
        throw new Error("unused");
      },
      getCurrentHistoryId: async () => "unused",
    };
    const queue = fakeQueue();

    await runCaptureScheduler(db, client, queue, userId);

    const [run] = await db.select().from(captureRuns);
    expect(run.runStatus).toBe("api_call_failed");
    expect(run.errorType).toBe("unknown");
    expect(run.lastAttemptedRun).not.toBeNull();
    expect(queue.sent).toHaveLength(1); // an unknown error still gets retried

    spy.mockRestore();
  });

  test("[I6] an auth_failure is never retried via the queue -- straight to the Watchdog instead", async () => {
    const db = drizzle(env.DB);
    const client: GmailClient = {
      listMessages: async () => {
        throw new GmailApiError(401, "auth_failure", "token expired");
      },
      getMessage: async () => {
        throw new Error("unused");
      },
      listHistory: async () => {
        throw new Error("unused");
      },
      getCurrentHistoryId: async () => "unused",
    };
    const queue = fakeQueue();

    await runCaptureScheduler(db, client, queue, userId);

    expect(queue.sent).toHaveLength(0);
    const [run] = await db.select().from(captureRuns);
    expect(run.runStatus).toBe("api_call_failed");
    expect(run.errorType).toBe("auth_failure");
  });
});

test("[Review Focus] a retry queued by runCaptureScheduler carries the userId so the retry resumes for the correct user", async () => {
  const db = drizzle(env.DB);
  const other = await seedUserAndSession(db);
  await db.insert(captureRuns).values({ userId: other.userId, runStatus: "success", backfillCompletedAt: new Date().toISOString() });
  const queue = fakeQueue();
  await runCaptureScheduler(db, failingClient(), queue, userId);
  expect(queue.sent).toEqual([{ message: { attempt: 2, userId }, delaySeconds: 60 }]);
  const rows = await db.select().from(captureRuns);
  expect(rows.find(row => row.userId === other.userId)?.runStatus).toBe("success");
});

test.each(["token_revoked", "client_misconfigured", "insufficient_permissions", "api_not_enabled"] as const)("permanent %s failures persist detail without retrying", async errorType => {
  const client = failingClient();
  client.listMessages = async () => { throw new GmailApiError(400, errorType, "Permanent Gmail failure", "safe Google reason"); };
  const queue = fakeQueue();
  await runCaptureScheduler(drizzle(env.DB), client, queue, userId);
  const [run] = await drizzle(env.DB).select().from(captureRuns);
  expect(run).toMatchObject({ errorType, errorDetail: "safe Google reason" });
  expect(queue.sent).toHaveLength(0);
});
test("retry enqueue failure remains visible and does not erase the original error type", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await runCaptureScheduler(drizzle(env.DB), failingClient(), { send: async () => { throw new Error("queue down"); } }, userId);
  const [run] = await drizzle(env.DB).select().from(captureRuns);
  expect(run).toMatchObject({ runStatus: "api_call_failed", errorType: "unknown", errorDetail: "Retry enqueue failed; the next hourly capture will try again. HTTP 500" });
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ scope: "capture.retry", code: "retry_enqueue_failed", userId }));
  log.mockRestore();
});
