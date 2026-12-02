import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { captureRuns, transactions } from "../src/db/schema";
import { GmailApiError, type GmailClient, type GmailMessage } from "../src/adapters/gmailClient";
import { runCaptureSweep } from "../src/adapters/gmailAdapter";
import { runCaptureScheduler } from "../src/services/captureScheduler";
import { LOGO_CATCH_UP_LIMIT, runLogoCatchUp } from "../src/services/logoCatchUp";
import { cleanTransactionEmail } from "./fixtures/nayapayEmails";
import { seedUserAndSession } from "./helpers/authedRequest";

const db = () => drizzle(env.DB);
const LOGO = (n: string) => `UPLOAD_DIRECTORY/THIRDPARTY/ROUND/${n}.png`;
let userId: number;
beforeEach(async () => { ({ userId } = await seedUserAndSession(db())); });

async function addRow(gmailMessageId: string | null, date: string, extra: Partial<typeof transactions.$inferInsert> = {}, owner = userId) {
  const [row] = await db().insert(transactions).values({ userId: owner, amount: -100, date, vendorRaw: "V", vendorNormalized: "v", category: "Uncategorized",
    source: "gmail_email", provenance: "{}", reviewStatus: "committed", gmailMessageId, ...extra }).returning({ id: transactions.id });
  return row.id;
}
const logoOf = async (id: number) => (await db().select().from(transactions).where(eq(transactions.id, id)))[0].logoFileId;
const msg = (id: string, logoFileId: string | null): GmailMessage => ({ id, threadId: "t", internalDate: "1", subject: "s", from: "f", bodyText: "", logoFileId });
type Spied = GmailClient & { getMessage: ReturnType<typeof vi.fn> };
function clientWith(get: (id: string) => Promise<GmailMessage>, listed: string[] = []): Spied {
  return { listMessages: vi.fn(async () => ({ messages: listed.map((id) => ({ id })) })), getMessage: vi.fn(get) };
}
const gone = () => new GmailApiError(404, "unknown", "gone");
const day = (n: number) => `2026-10-${String(n).padStart(2, "0")}`;

describe("runLogoCatchUp", () => {
  test("fills logos newest first, at most the limit", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 12; i++) ids.push(await addRow(`m${i}`, day(10 + i)));
    const client = clientWith(async (id) => msg(id, LOGO(id)));
    const res = await runLogoCatchUp(db(), client, userId, 20);
    expect(res).toMatchObject({ filled: LOGO_CATCH_UP_LIMIT, checkedNone: 0, fetches: LOGO_CATCH_UP_LIMIT, stopped: false });
    expect(client.getMessage.mock.calls.map((c) => c[0])).toEqual(["m11", "m10", "m9", "m8", "m7", "m6", "m5", "m4", "m3", "m2"]);
    expect(await logoOf(ids[11])).toBe(LOGO("m11"));
    expect(await logoOf(ids[0])).toBeNull();
    expect(await logoOf(ids[1])).toBeNull();
  });

  test("no-logo and 404 emails are marked checked, and never fetched again", async () => {
    const none = await addRow("none", "2026-11-03");
    const missing = await addRow("missing", "2026-11-02");
    const has = await addRow("has", "2026-11-01");
    const client = clientWith(async (id) => { if (id === "missing") throw gone(); return msg(id, id === "has" ? LOGO("a") : null); });
    expect(await runLogoCatchUp(db(), client, userId, 10)).toMatchObject({ filled: 1, checkedNone: 2, stopped: false });
    expect(await logoOf(none)).toBe("");
    expect(await logoOf(missing)).toBe("");
    expect(await logoOf(has)).toBe(LOGO("a"));
    client.getMessage.mockClear();
    expect(await runLogoCatchUp(db(), client, userId, 10)).toMatchObject({ fetches: 0 });
    expect(client.getMessage).not.toHaveBeenCalled();
  });

  test("any other error stops the run without marking that row; earlier rows are kept", async () => {
    const a = await addRow("a", "2026-11-03");
    const b = await addRow("b", "2026-11-02");
    const c = await addRow("c", "2026-11-01");
    const client = clientWith(async (id) => { if (id === "b") throw new GmailApiError(429, "unknown", "slow down"); return msg(id, LOGO(id)); });
    expect(await runLogoCatchUp(db(), client, userId, 10)).toMatchObject({ filled: 1, stopped: true, fetches: 2 });
    expect(client.getMessage).toHaveBeenCalledTimes(2);
    expect(await logoOf(a)).toBe(LOGO("a"));
    expect(await logoOf(b)).toBeNull();
    expect(await logoOf(c)).toBeNull();
    const ok = clientWith(async (id) => msg(id, LOGO(id)));
    await runLogoCatchUp(db(), ok, userId, 10);
    expect(await logoOf(b)).toBe(LOGO("b"));
  });

  test("only unchecked, live, email, gmail-id rows of this user are considered", async () => {
    const other = await seedUserAndSession(db());
    const mine = await addRow("mine", "2026-11-01");
    const theirs = await addRow("theirs", "2026-11-09", {}, other.userId);
    await addRow("deleted", "2026-11-08", { deletedAt: new Date().toISOString() });
    await addRow("checked", "2026-11-07", { logoFileId: "" });
    await addRow("hasLogo", "2026-11-06", { logoFileId: LOGO("x") });
    await addRow("manual", "2026-11-05", { source: "manual" });
    await addRow(null, "2026-11-04");
    const client = clientWith(async (id) => msg(id, LOGO(id)));
    await runLogoCatchUp(db(), client, userId, 10);
    expect(client.getMessage.mock.calls.map((c) => c[0])).toEqual(["mine"]);
    expect(await logoOf(mine)).toBe(LOGO("mine"));
    expect(await logoOf(theirs)).toBeNull();
  });

  test("stays within the budget it is given (and does nothing at zero)", async () => {
    for (let i = 0; i < 8; i++) await addRow(`m${i}`, day(i + 1));
    const client = clientWith(async (id) => msg(id, LOGO(id)));
    expect((await runLogoCatchUp(db(), client, userId, 3)).fetches).toBe(3);
    expect(client.getMessage).toHaveBeenCalledTimes(3);
    await runLogoCatchUp(db(), client, userId, 0);
    expect(client.getMessage).toHaveBeenCalledTimes(3);
  });
});

describe("catch-up in the capture run", () => {
  const leaseUntil = () => db().select().from(captureRuns).where(eq(captureRuns.userId, userId)).then((r) => r[0]?.leaseUntil ?? null);
  const queue = { async send() {} };
  const prep = async (extra: Partial<typeof captureRuns.$inferInsert> = {}) =>
    db().insert(captureRuns).values({ userId, runStatus: "success", backfillCompletedAt: new Date().toISOString(), ...extra });

  test("the sweep reports what is left of its fetch budget", async () => {
    const client = clientWith(async (id) => msg(id, null), ["n1", "n2"]);
    expect((await runCaptureSweep(db(), client, userId)).fetchBudgetLeft).toBe(18);
  });

  test("a freshly captured email with no logo is stored as checked, so it is not refetched", async () => {
    const client = clientWith(async (id) => ({ ...cleanTransactionEmail, id, logoFileId: null }), ["n1"]);
    await runCaptureSweep(db(), client, userId);
    const rows = await db().select().from(transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].logoFileId).toBe("");
  });

  test("the scheduler runs it after a clean sweep, inside the lease", async () => {
    await prep();
    for (let i = 0; i < 15; i++) await addRow(`m${i}`, day(10 + i));
    const client = clientWith(async (id) => msg(id, LOGO(id)));
    await runCaptureScheduler(db(), client, queue, userId);
    expect(client.getMessage).toHaveBeenCalledTimes(LOGO_CATCH_UP_LIMIT);
    expect(await leaseUntil()).toBeNull();
  });

  test("catch-up only gets what the sweep left of the 20-fetch budget", async () => {
    await prep();
    for (let i = 0; i < 15; i++) await addRow(`old${i}`, `2026-09-${10 + i}`);
    const client = clientWith(async (id) => msg(id, LOGO(id)), Array.from({ length: 15 }, (_, i) => `new${i}`));
    await runCaptureScheduler(db(), client, queue, userId);
    expect(client.getMessage.mock.calls.filter((c) => String(c[0]).startsWith("old"))).toHaveLength(5);
    expect(client.getMessage).toHaveBeenCalledTimes(20);
  });

  test("it does not run after a failed or partial sweep", async () => {
    await prep();
    const row = await addRow("m1", day(1));
    const failing = clientWith(async (id) => msg(id, LOGO(id)));
    failing.listMessages = vi.fn(async () => { throw new GmailApiError(500, "unknown", "boom"); });
    await runCaptureScheduler(db(), failing, queue, userId);
    expect(failing.getMessage).not.toHaveBeenCalled();
    const partial = clientWith(async (id) => { if (id === "b") throw new GmailApiError(500, "unknown", "boom"); return msg(id, null); }, ["a", "b"]);
    await runCaptureScheduler(db(), partial, queue, userId);
    expect(partial.getMessage.mock.calls.map((c) => c[0])).not.toContain("m1");
    expect(await logoOf(row)).toBeNull();
  });

  test("it does not run when the lease is held", async () => {
    await prep({ leaseUntil: new Date(Date.now() + 60_000).toISOString() });
    const row = await addRow("m1", day(1));
    const client = clientWith(async (id) => msg(id, LOGO(id)));
    await runCaptureScheduler(db(), client, queue, userId);
    expect(client.getMessage).not.toHaveBeenCalled();
    expect(await logoOf(row)).toBeNull();
  });
});
