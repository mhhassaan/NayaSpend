import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { captureRoutes } from "../src/routes/capture";
import { captureRuns, gmailCredentials, transactions } from "../src/db/schema";
import { GmailApiError, type GmailClient, type GmailMessage } from "../src/adapters/gmailClient";
import { PARSER_VERSION } from "../src/adapters/gmailAdapter";
import { runCaptureScheduler } from "../src/services/captureScheduler";
import { normalize } from "../src/services/categorizationEngine";
import { runPostSweepCatchUp } from "../src/services/postSweepCatchUp";
import { REREAD_LIMIT, runPendingReread } from "../src/services/rereadPending";
import { encryptToken } from "../src/security";
import { RAW_EMAILS } from "./fixtures/rawEmails";
import { emailKindFixtures } from "./fixtures/nayapayEmails";
import { seedUserAndSession } from "./helpers/authedRequest";

const db = () => drizzle(env.DB);
const OLD_FROM = "NayaPay <service@nayapay.com>";
const LOGO = (n: string) => `UPLOAD_DIRECTORY/THIRDPARTY/ROUND/${n}.png`;
let userId: number;
let cookie: string;
beforeEach(async () => { ({ userId, cookie } = await seedUserAndSession(db())); });

const fixtureMail = (fixtureId: string, id: string): GmailMessage => ({ ...emailKindFixtures.find((f) => f.email.id === fixtureId)!.email, id, logoFileId: LOGO(id) });
const gotMail = (id: string) => fixtureMail("got-wallet", id);            // "You got Rs. 1,969.99 from Ayesha Noor": parses now
const topupReversal = (id: string) => fixtureMail("reversal-topup", id);  // "Mobile Top-Up reversed": parses now
const unparsable = (id: string): GmailMessage => ({ id, threadId: "t", internalDate: String(Date.parse("2026-11-10T20:30:00Z")), subject: "You got Rs. 1,000 from Someone", from: OLD_FROM, bodyText: "Something unexpected Rs. 1,000", logoFileId: null });
const other = (id: string): GmailMessage => ({ id, threadId: "t", internalDate: "1", subject: "Newsletter", from: "x@example.com", bodyText: "", logoFileId: null });

// A row exactly as the previous parser version stored a quarantined email.
async function addPending(id: string, over: Partial<typeof transactions.$inferInsert> = {}, prov: Record<string, unknown> = {}, owner = userId) {
  const [row] = await db().insert(transactions).values({
    userId: owner, amount: 0, date: "2026-11-11", vendorRaw: OLD_FROM, vendorNormalized: normalize(OLD_FROM), category: "Uncategorized",
    source: "gmail_email", reviewStatus: "pending_review", gmailMessageId: id, logoFileId: "",
    provenance: JSON.stringify({ gmailMessageId: id, threadId: "t", receivedAt: "2026-11-10T20:30:00.000Z", parserVersion: 2, quarantineReason: "No amount found in the email.", subject: "You got Rs. 1,000", bodyExcerpt: "x", ...prov }),
    ...over,
  }).returning({ id: transactions.id });
  return row.id;
}
async function addCommitted(id: string, date: string, over: Partial<typeof transactions.$inferInsert> = {}) {
  const [row] = await db().insert(transactions).values({ userId, amount: -100, date, vendorRaw: "V", vendorNormalized: "v", category: "Uncategorized",
    source: "gmail_email", provenance: "{}", reviewStatus: "committed", gmailMessageId: id, ...over }).returning({ id: transactions.id });
  return row.id;
}
const get = async (id: number) => (await db().select().from(transactions).where(eq(transactions.id, id)))[0];
const provOf = async (id: number) => JSON.parse((await get(id)).provenance) as Record<string, unknown>;

type Spied = GmailClient & { getMessage: ReturnType<typeof vi.fn> };
function clientWith(handler: (id: string) => Promise<GmailMessage> | GmailMessage, listed: string[] = []): Spied {
  return { listMessages: vi.fn(async () => ({ messages: listed.map((id) => ({ id })) })), getMessage: vi.fn(async (id: string) => handler(id)) };
}
const gone = () => new GmailApiError(404, "unknown", "gone");
const calls = (c: Spied) => c.getMessage.mock.calls.map((x) => String(x[0]));

describe("pending rows are completed in place when today's parser reads them", () => {
  test("an untouched 'You got' row with no amount becomes a committed money-in row, like a fresh capture", async () => {
    const id = await addPending("g1");
    const res = await runPendingReread(db(), clientWith((i) => gotMail(i)), userId, 20);
    expect(res).toMatchObject({ checked: 1, committed: 1, fetches: 1, stopped: false });
    expect(await get(id)).toMatchObject({
      amount: 196999, vendorRaw: "Ayesha Noor", vendorNormalized: "ayesha noor", date: "2026-11-10", category: "Transfers",
      reviewStatus: "committed", logoFileId: LOGO("g1"), suggestion: null, suggestionStatus: null, deletedAt: null, source: "gmail_email", gmailMessageId: "g1",
    });
    const prov = await provOf(id);
    expect(prov).toMatchObject({ parserVersion: PARSER_VERSION, kind: "got", rereadParserVersion: PARSER_VERSION, rereadOutcome: "committed", rereadFrom: "No amount found in the email.", gmailMessageId: "g1", threadId: expect.any(String) });
    expect(typeof prov.rereadAt).toBe("string");
    expect(prov).not.toHaveProperty("quarantineReason");
    expect(prov).not.toHaveProperty("capturedVendor");
  });

  test("a 'Mobile Top-Up reversed' row with no amount becomes a money-in reversal", async () => {
    const id = await addPending("t1");
    await runPendingReread(db(), clientWith((i) => topupReversal(i)), userId, 20);
    expect(await get(id)).toMatchObject({ amount: 50000, vendorRaw: "Reversal: Jazz mobile top-up", category: "Transfers", reviewStatus: "committed" });
  });

  test("a row from before capturedVendor/capturedDate existed is untouched while it still has the sender and receive date", async () => {
    const id = await addPending("legacy");
    expect(Object.keys(await provOf(id))).not.toContain("capturedVendor");
    await runPendingReread(db(), clientWith((i) => gotMail(i)), userId, 20);
    expect((await get(id)).reviewStatus).toBe("committed");
  });

  test("a pending (never acted on) suggestion does not make a row touched, and the committed row drops it", async () => {
    const id = await addPending("s1", { suggestionStatus: "pending", suggestion: { vendor: "Maybe", amount: 100, direction: "in", suggestedAt: "2026-11-11T00:00:00Z", model: "m" } });
    await runPendingReread(db(), clientWith((i) => gotMail(i)), userId, 20);
    expect(await get(id)).toMatchObject({ reviewStatus: "committed", suggestion: null, suggestionStatus: null, amount: 196999 });
  });

  test("it pairs with an existing statement row exactly like a fresh capture would", async () => {
    const [statement] = await db().insert(transactions).values({ userId, amount: 196999, date: "2026-11-10", vendorRaw: "Ayesha Noor", vendorNormalized: "ayesha noor",
      category: "Transfers", source: "statement_import", provenance: "{}", reviewStatus: "committed", statementRowKey: "k1" }).returning({ id: transactions.id });
    const id = await addPending("pair");
    await runPendingReread(db(), clientWith((i) => gotMail(i)), userId, 20);
    const [email, bank] = [await get(id), await get(statement.id)];
    expect(email.dedupGroupId).not.toBeNull();
    expect(email.dedupGroupId).toBe(bank.dedupGroupId);
    expect([email.dedupResolution, bank.dedupResolution]).toEqual(["pending", "pending"]);
  });

  test("newest first, at most REREAD_LIMIT per run", async () => {
    for (let i = 0; i < 12; i++) await addPending(`r${i}`, { date: `2026-10-${String(10 + i).padStart(2, "0")}` }, { receivedAt: `2026-10-${String(10 + i).padStart(2, "0")}T06:00:00.000Z` });
    const client = clientWith((i) => gotMail(i));
    const res = await runPendingReread(db(), client, userId, 20);
    expect(res).toMatchObject({ committed: REREAD_LIMIT, fetches: REREAD_LIMIT });
    expect(calls(client)).toEqual(["r11", "r10", "r9", "r8", "r7", "r6", "r5", "r4", "r3", "r2"]);
  });
});

describe("rows the user touched are never changed", () => {
  const cases: [string, Partial<typeof transactions.$inferInsert>, Record<string, unknown>?][] = [
    ["a typed vendor", { vendorRaw: "Sara", vendorNormalized: "sara" }],
    ["a typed vendor, normalised the same way as the sender (legacy rows)", { vendorRaw: "Sara", vendorNormalized: normalize("Sara") }],
    ["a vendor edited away from what capture stored", { vendorRaw: "Edited Refund", vendorNormalized: "edited refund" }, { capturedVendor: OLD_FROM }],
    ["a chosen category", { category: "Food & Dining" }],
    ["a typed amount", { amount: -5000 }],
    ["an edited date", { date: "2026-11-03" }],
    ["a dismissed suggestion (every edit, category change and resolve sets this)", { suggestionStatus: "dismissed" }],
    ["a resolved (committed) row", { reviewStatus: "committed" }],
    ["a deleted row", { deletedAt: "2026-11-12T00:00:00.000Z" }],
    ["a row that was not quarantined by capture (no quarantineReason)", {}, { quarantineReason: undefined }],
    ["a statement row", { source: "statement_import", gmailMessageId: null, statementRowKey: "x" }],
  ];

  test.each(cases)("%s", async (_name, over, prov) => {
    const id = await addPending("touched", over, prov);
    const before = await get(id);
    const client = clientWith((i) => gotMail(i));
    const res = await runPendingReread(db(), client, userId, 20);
    expect(client.getMessage).not.toHaveBeenCalled();
    expect(res).toMatchObject({ fetches: 0, committed: 0 });
    expect(await get(id)).toEqual(before);
  });

  test("another user's pending rows are not read", async () => {
    const stranger = await seedUserAndSession(db());
    const id = await addPending("theirs", {}, {}, stranger.userId);
    const client = clientWith((i) => gotMail(i));
    await runPendingReread(db(), client, userId, 20);
    expect(client.getMessage).not.toHaveBeenCalled();
    expect((await get(id)).reviewStatus).toBe("pending_review");
  });

  test("edited rows do not use up the candidate slots of older untouched rows", async () => {
    for (let i = 0; i < 12; i++) await addPending(`edited${i}`, { date: "2026-11-11", category: "Health" });
    const id = await addPending("old", { date: "2026-09-11" }, { receivedAt: "2026-09-10T20:30:00.000Z" });
    await runPendingReread(db(), clientWith((i) => gotMail(i)), userId, 20);
    expect((await get(id)).reviewStatus).toBe("committed");
  });

  test("an edit that lands between the read and the write wins", async () => {
    const id = await addPending("race");
    const client = clientWith(async (i) => {
      await db().update(transactions).set({ category: "Health", suggestionStatus: "dismissed" }).where(eq(transactions.id, id)); // the user saves an edit mid-run
      return gotMail(i);
    });
    const res = await runPendingReread(db(), client, userId, 20);
    expect(res).toMatchObject({ committed: 0, edited: 1 });
    expect(await get(id)).toMatchObject({ amount: 0, category: "Health", reviewStatus: "pending_review", vendorRaw: OLD_FROM });
  });
});

describe("rows that still do not parse", () => {
  test("are marked with the parser version and not fetched again", async () => {
    const id = await addPending("u1");
    const client = clientWith((i) => unparsable(i));
    expect(await runPendingReread(db(), client, userId, 20)).toMatchObject({ checked: 1, unparsed: 1, committed: 0 });
    const row = await get(id);
    expect(row).toMatchObject({ amount: 0, reviewStatus: "pending_review", vendorRaw: OLD_FROM, category: "Uncategorized" });
    expect(await provOf(id)).toMatchObject({ rereadParserVersion: PARSER_VERSION, rereadOutcome: "unparsed", quarantineReason: expect.stringContaining("No amount found") });
    client.getMessage.mockClear();
    expect(await runPendingReread(db(), client, userId, 20)).toMatchObject({ fetches: 0 });
    expect(client.getMessage).not.toHaveBeenCalled();
  });

  test("are tried again once the parser version has moved on", async () => {
    const id = await addPending("u2", {}, { rereadParserVersion: PARSER_VERSION - 1 });
    const client = clientWith((i) => gotMail(i));
    await runPendingReread(db(), client, userId, 20);
    expect(client.getMessage).toHaveBeenCalledTimes(1);
    expect((await get(id)).reviewStatus).toBe("committed");
  });

  test("a row captured by the current parser version is not re-read at all", async () => {
    await addPending("u3", {}, { parserVersion: PARSER_VERSION });
    const client = clientWith((i) => gotMail(i));
    await runPendingReread(db(), client, userId, 20);
    expect(client.getMessage).not.toHaveBeenCalled();
  });

  test("an email today's rules call out of scope or a skip is marked and left pending, not deleted", async () => {
    const a = await addPending("o1");
    const b = await addPending("o2");
    const skipped = { ...unparsable("o2"), subject: "You got 20% cashback", bodyText: "No amounts here" };
    const client = clientWith((i) => (i === "o1" ? other(i) : skipped));
    expect(await runPendingReread(db(), client, userId, 20)).toMatchObject({ checked: 2, ruledOut: 2, committed: 0 });
    expect(await provOf(a)).toMatchObject({ rereadOutcome: "out_of_scope:sender_not_nayapay", rereadParserVersion: PARSER_VERSION });
    expect(await provOf(b)).toMatchObject({ rereadOutcome: "skip:no_money_token" });
    expect((await get(a)).reviewStatus).toBe("pending_review");
    expect((await get(b)).deletedAt).toBeNull();
  });

  test("Gmail 404 marks the row, leaves it pending, and does not retry", async () => {
    const id = await addPending("gone", { logoFileId: null });
    const client = clientWith(() => { throw gone(); });
    expect(await runPendingReread(db(), client, userId, 20)).toMatchObject({ notFound: 1, checked: 0, fetches: 1, stopped: false });
    expect(await get(id)).toMatchObject({ reviewStatus: "pending_review", amount: 0, logoFileId: "" });
    expect(await provOf(id)).toMatchObject({ rereadOutcome: "message_not_found", rereadParserVersion: PARSER_VERSION });
    client.getMessage.mockClear();
    await runPendingReread(db(), client, userId, 20);
    expect(client.getMessage).not.toHaveBeenCalled();
  });

  test("any other Gmail error stops the run without marking that row; earlier rows are kept; it is retried next time", async () => {
    const a = await addPending("a", { date: "2026-11-11" });
    const b = await addPending("b", { date: "2026-11-10" }, { receivedAt: "2026-11-09T20:30:00.000Z" });
    const c = await addPending("c", { date: "2026-11-09" }, { receivedAt: "2026-11-08T20:30:00.000Z" });
    const client = clientWith((i) => { if (i === "b") throw new GmailApiError(429, "rate_limit", "slow down"); return gotMail(i); });
    expect(await runPendingReread(db(), client, userId, 20)).toMatchObject({ committed: 1, stopped: true, fetches: 2 });
    expect(calls(client)).toEqual(["a", "b"]);
    expect((await get(a)).reviewStatus).toBe("committed");
    expect(await provOf(b)).not.toHaveProperty("rereadParserVersion");
    expect((await get(c)).reviewStatus).toBe("pending_review");
    await runPendingReread(db(), clientWith((i) => gotMail(i)), userId, 20);
    expect((await get(b)).reviewStatus).toBe("committed");
  });
});

describe("the fetch budget is shared with the logo catch-up", () => {
  const seed = async (pending: number, noLogo: number) => {
    for (let i = 0; i < pending; i++) {
      const day = `2026-10-${String(10 + i).padStart(2, "0")}`;
      await addPending(`p${i}`, { date: day }, { receivedAt: `${day}T06:00:00.000Z` });
    }
    for (let i = 0; i < noLogo; i++) await addCommitted(`c${i}`, `2026-09-${String(1 + i).padStart(2, "0")}`, { logoFileId: null });
  };
  const handler = (id: string) => (id.startsWith("p") ? gotMail(id) : { ...other(id), logoFileId: LOGO(id) });

  test("re-read goes first with up to 10, the logo pass gets the rest; never more than the budget", async () => {
    await seed(12, 15);
    const client = clientWith(handler);
    const { reread } = await runPostSweepCatchUp(db(), client, userId, 20);
    expect(reread).toMatchObject({ committed: 10, fetches: 10 });
    expect(calls(client).filter((i) => i.startsWith("p"))).toHaveLength(10);
    expect(calls(client).filter((i) => i.startsWith("c"))).toHaveLength(10);
    expect(client.getMessage).toHaveBeenCalledTimes(20);
  });

  test("a small remaining budget goes to the re-read first, the logo pass gets what is left of it", async () => {
    await seed(12, 15);
    const client = clientWith(handler);
    await runPostSweepCatchUp(db(), client, userId, 13);
    expect(calls(client).filter((i) => i.startsWith("p"))).toHaveLength(10);
    expect(calls(client).filter((i) => i.startsWith("c"))).toHaveLength(3);
  });

  test("a budget below the re-read limit is spent on the re-read alone", async () => {
    await seed(12, 15);
    const client = clientWith(handler);
    await runPostSweepCatchUp(db(), client, userId, 4);
    expect(client.getMessage).toHaveBeenCalledTimes(4);
    expect(calls(client).every((i) => i.startsWith("p"))).toBe(true);
  });

  test("a spent budget fetches nothing", async () => {
    await seed(12, 15);
    const client = clientWith(handler);
    await runPostSweepCatchUp(db(), client, userId, 0);
    expect(client.getMessage).not.toHaveBeenCalled();
  });

  test("404s and the failing call count against the budget too", async () => {
    await seed(3, 15);
    const client = clientWith((id) => { if (id === "p2" || id === "p1") throw gone(); return handler(id); });
    await runPostSweepCatchUp(db(), client, userId, 8);
    expect(client.getMessage).toHaveBeenCalledTimes(8);
  });

  test("a Gmail error in the re-read skips the logo pass", async () => {
    await seed(2, 5);
    const client = clientWith((id) => { if (id.startsWith("p")) throw new GmailApiError(500, "google_unavailable", "down"); return handler(id); });
    const { reread } = await runPostSweepCatchUp(db(), client, userId, 20);
    expect(reread.stopped).toBe(true);
    expect(calls(client).some((i) => i.startsWith("c"))).toBe(false);
  });
});

describe("inside the capture run", () => {
  const leaseUntil = async () => (await db().select().from(captureRuns).where(eq(captureRuns.userId, userId)))[0]?.leaseUntil ?? null;
  const queue = { async send() {} };
  const prep = (extra: Partial<typeof captureRuns.$inferInsert> = {}) =>
    db().insert(captureRuns).values({ userId, runStatus: "success", backfillCompletedAt: new Date().toISOString(), ...extra });

  test("the scheduler re-reads after a clean sweep, inside the lease, and releases it", async () => {
    await prep();
    const id = await addPending("p1");
    let leaseDuringReread: string | null = null;
    const client = clientWith(async (i) => { leaseDuringReread = await leaseUntil(); return gotMail(i); });
    await runCaptureScheduler(db(), client, queue, userId);
    expect(leaseDuringReread).not.toBeNull();
    expect(await leaseUntil()).toBeNull();
    expect((await get(id)).reviewStatus).toBe("committed");
  });

  test("a run never makes more than 20 getMessage calls: sweep first, then re-read, then logos", async () => {
    await prep();
    for (let i = 0; i < 15; i++) await addPending(`p${i}`, { date: `2026-10-${String(10 + i).padStart(2, "0")}` }, { receivedAt: `2026-10-${String(10 + i).padStart(2, "0")}T06:00:00.000Z` });
    for (let i = 0; i < 15; i++) await addCommitted(`c${i}`, `2026-09-${String(10 + i).padStart(2, "0")}`, { logoFileId: null });
    const busy = clientWith((id) => (id.startsWith("p") ? gotMail(id) : { ...other(id), logoFileId: LOGO(id) }), Array.from({ length: 15 }, (_, i) => `n${i}`));
    await runCaptureScheduler(db(), busy, queue, userId);
    expect(calls(busy).filter((i) => i.startsWith("n"))).toHaveLength(15);
    expect(calls(busy).filter((i) => i.startsWith("p"))).toHaveLength(5);
    expect(busy.getMessage).toHaveBeenCalledTimes(20);

    const quiet = clientWith((id) => (id.startsWith("p") ? gotMail(id) : { ...other(id), logoFileId: LOGO(id) }), ["m1", "m2"]);
    await db().update(captureRuns).set({ lastAttemptedRun: null, sweepAfter: null }).where(eq(captureRuns.userId, userId));
    await runCaptureScheduler(db(), quiet, queue, userId);
    expect(calls(quiet).filter((i) => i.startsWith("p"))).toHaveLength(10);
    expect(calls(quiet).filter((i) => i.startsWith("c"))).toHaveLength(8);
    expect(quiet.getMessage).toHaveBeenCalledTimes(20);
  });

  test("it does not run after a failed or partial sweep", async () => {
    await prep();
    const id = await addPending("p1");
    const failing = clientWith((i) => gotMail(i));
    failing.listMessages = vi.fn(async () => { throw new GmailApiError(500, "google_unavailable", "boom"); });
    await runCaptureScheduler(db(), failing, queue, userId);
    expect(failing.getMessage).not.toHaveBeenCalled();
    const partial = clientWith((i) => { if (i === "bad") throw new GmailApiError(500, "google_unavailable", "boom"); return gotMail(i); }, ["bad"]);
    await runCaptureScheduler(db(), partial, queue, userId);
    expect(calls(partial)).not.toContain("p1");
    expect((await get(id)).reviewStatus).toBe("pending_review");
  });

  test("it does not run when the lease is held", async () => {
    await prep({ leaseUntil: new Date(Date.now() + 60_000).toISOString() });
    const id = await addPending("p1");
    const client = clientWith((i) => gotMail(i));
    await runCaptureScheduler(db(), client, queue, userId);
    expect(client.getMessage).not.toHaveBeenCalled();
    expect((await get(id)).reviewStatus).toBe("pending_review");
  });

  test("it does not run on a run that also backfilled", async () => {
    await db().insert(captureRuns).values({ userId, runStatus: "success" });
    const id = await addPending("p1");
    const client = clientWith((i) => gotMail(i));
    await runCaptureScheduler(db(), client, queue, userId);
    expect(calls(client)).not.toContain("p1");
    expect((await get(id)).reviewStatus).toBe("pending_review");
  });

  test("POST /capture/check runs it too (the real Gmail path: the message JSON goes through the production client)", async () => {
    const testEnv = { ...env, GMAIL_CLIENT_ID: "a", GMAIL_CLIENT_SECRET: "b", GMAIL_REDIRECT_URI: "https://example.com/cb",
      RESEND_API_KEY: "k", TOKEN_ENCRYPTION_KEY: btoa("test-key-32-bytes-long-exactly!!"), NOTIFICATION_EMAIL: "u@example.com", FRONTEND_BASE_URL: "https://frontend.example.com" };
    await db().insert(gmailCredentials).values({ userId,
      encryptedAccessToken: await encryptToken("real-token", testEnv.TOKEN_ENCRYPTION_KEY), encryptedRefreshToken: await encryptToken("real-refresh", testEnv.TOKEN_ENCRYPTION_KEY),
      expiresAt: new Date(Date.now() + 3600_000).toISOString(), gmailAddress: "sara.k@gmail.com" });
    const raw = RAW_EMAILS["received-money"];
    const id = await addPending(raw.id);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("/messages/")
      ? new Response(JSON.stringify(raw), { status: 200 })
      : new Response(JSON.stringify({ messages: [] }), { status: 200 })));
    const res = await captureRoutes.request("/check", { method: "POST", headers: { Cookie: cookie } }, testEnv);
    vi.unstubAllGlobals();
    expect(res.status).toBe(200);
    expect(await get(id)).toMatchObject({ amount: 250000, vendorRaw: "Sara Malik", reviewStatus: "committed" });
    expect(await leaseUntil()).toBeNull();
  });
});
