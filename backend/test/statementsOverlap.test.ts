import { seedUserAndSession } from "./helpers/authedRequest";
import { sha256Hex } from "./helpers/sha";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { and, eq, isNull } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { statementsRoutes } from "../src/routes/statements";
import { statementRowKeys, parseStatementCsv } from "../src/adapters/statementAdapter";
import { transactions } from "../src/db/schema";

let userId: number;
let cookie: string;
beforeEach(async () => {
  ({ userId, cookie } = await seedUserAndSession(drizzle(env.DB)));
});

const formOf = (csv: string) => {
  const body = new FormData();
  body.set("file", new File([csv], "statement.csv", { type: "text/csv" }));
  return body;
};
type Counts = { total: number; added: number; matched: number; alreadyThere: number; needsReview: number };
const dry = async (csv: string, c = cookie) => (await (await statementsRoutes.request("/?dryRun=1", { method: "POST", headers: { Cookie: c }, body: formOf(csv) }, env)).json()) as { counts: Counts; rows: { outcome: string }[] };
const real = async (csv: string, c = cookie) => (await (await statementsRoutes.request("/", { method: "POST", headers: { Cookie: c }, body: formOf(csv) }, env)).json()) as Counts & { fileRef: string; inserted: number };
const undo = (ref: string, c = cookie) => statementsRoutes.request(`/${ref}`, { method: "DELETE", headers: { Cookie: c } }, env);
const live = (owner = userId) => drizzle(env.DB).select().from(transactions).where(and(eq(transactions.userId, owner), eq(transactions.source, "statement_import"), isNull(transactions.deletedAt)));

const HEAD = "Date,Description,Amount\n";
const A = `${HEAD}2026-11-01,Foodpanda Pakistan,-1250.00\n2026-11-02,Kolachi,-1850.00\n2026-11-03,Careem Ride,-450.00\n`;
// Overlaps A on the last two rows, adds one, and (a different date range) hashes differently.
const B = `${HEAD}2026-11-02,Kolachi,-1850.00\n2026-11-03,Careem Ride,-450.00\n2026-11-04,Shell,-4000.00\n`;

describe("statement row keys are built from the row's content", () => {
  test("date, signed amount, normalised description and the occurrence index among identical rows", () => {
    const csv = `${HEAD}2026-11-02,  Kolachi   Lahore ,-1850.00\n2026-11-02,KOLACHI LAHORE,-1850.00\n2026-11-02,Kolachi Lahore,1850.00\n`;
    const keys = statementRowKeys(parseStatementCsv(csv, "f"), []);
    expect(keys).toEqual([
      "c1|2026-11-02|-185000|kolachi lahore|0",
      "c1|2026-11-02|-185000|kolachi lahore|1", // identical purchase on the same day: kept apart by the index
      "c1|2026-11-02|185000|kolachi lahore|0", // the opposite sign is a different row
    ]);
  });

  test("the key does not depend on the file or on the row's position in it", () => {
    const [first] = statementRowKeys(parseStatementCsv(A, "file-one"), []);
    const other = statementRowKeys(parseStatementCsv(`${HEAD}2026-11-09,Other,-1.00\n2026-11-01,Foodpanda Pakistan,-1250.00\n`, "file-two"), []);
    expect(other[1]).toBe(first);
  });
});

describe("an overlapping statement uploaded as a different file", () => {
  test("the dry run reports the shared rows as already there, and the real upload adds only the new one", async () => {
    await real(A);
    expect(await sha256Hex(A)).not.toBe(await sha256Hex(B));

    const preview = await dry(B);
    expect(preview.counts).toEqual({ total: 3, added: 1, matched: 0, alreadyThere: 2, needsReview: 0 });
    expect(preview.rows.map((r) => r.outcome)).toEqual(["already", "already", "new"]);

    const result = await real(B);
    expect(result).toMatchObject({ total: 3, added: 1, alreadyThere: 2, inserted: 1 });
    expect((await live()).map((r) => r.vendorRaw).sort()).toEqual(["Careem Ride", "Foodpanda Pakistan", "Kolachi", "Shell"]);
  });

  test("two genuinely identical purchases in one file stay two rows, and a later overlapping file does not add them again", async () => {
    const twice = `${HEAD}2026-11-05,Coffee Shop,-300.00\n2026-11-05,Coffee Shop,-300.00\n`;
    expect(await real(twice)).toMatchObject({ added: 2, alreadyThere: 0 });
    expect(await live()).toHaveLength(2);
    const wider = `${HEAD}2026-11-04,Shell,-4000.00\n2026-11-05,Coffee Shop,-300.00\n2026-11-05,Coffee Shop,-300.00\n`;
    expect((await dry(wider)).counts).toMatchObject({ added: 1, alreadyThere: 2 });
    expect(await real(wider)).toMatchObject({ added: 1, alreadyThere: 2 });
    expect(await live()).toHaveLength(3);
  });

  test("a later file with MORE identical rows than before adds only the extra ones", async () => {
    await real(`${HEAD}2026-11-05,Coffee Shop,-300.00\n`);
    const result = await real(`${HEAD}2026-11-05,Coffee Shop,-300.00\n2026-11-05,Coffee Shop,-300.00\n`);
    expect(result).toMatchObject({ added: 1, alreadyThere: 1 });
    expect(await live()).toHaveLength(2);
  });

  test("a row the user edited after the upload still counts as already there", async () => {
    await real(A);
    await drizzle(env.DB).update(transactions).set({ vendorRaw: "Dinner out", vendorNormalized: "dinner out", amount: -190000 }).where(eq(transactions.vendorRaw, "Kolachi"));
    expect((await dry(B)).counts).toMatchObject({ added: 1, alreadyThere: 2 });
  });
});

describe("two users and the same statement", () => {
  test("each user gets every row; one user's rows never make the other's 'already there'", async () => {
    const other = await seedUserAndSession(drizzle(env.DB));
    expect(await real(A)).toMatchObject({ added: 3, alreadyThere: 0 });
    expect((await dry(A, other.cookie)).counts).toEqual({ total: 3, added: 3, matched: 0, alreadyThere: 0, needsReview: 0 });
    expect(await real(A, other.cookie)).toMatchObject({ added: 3, alreadyThere: 0, inserted: 3 });
    expect(await live()).toHaveLength(3);
    expect(await live(other.userId)).toHaveLength(3);
    // and each is still recognised for its own owner
    expect((await dry(A)).counts.alreadyThere).toBe(3);
    expect((await dry(A, other.cookie)).counts.alreadyThere).toBe(3);
  });

  test("the database allows the same row key for two users but not twice for one", async () => {
    const db = drizzle(env.DB);
    const other = await seedUserAndSession(db);
    const row = (owner: number) => ({ userId: owner, amount: -1, date: "2026-11-01", vendorRaw: "x", vendorNormalized: "x", source: "statement_import", provenance: "{}", reviewStatus: "committed", statementRowKey: "c1|k|0" });
    await db.insert(transactions).values(row(userId));
    await db.insert(transactions).values(row(other.userId));
    await expect(db.insert(transactions).values(row(userId))).rejects.toThrow();
  });
});

describe("rows imported before content keys existed are still recognised", () => {
  // What an upload wrote before this change: key "<fileRef>:<rowIndex>", provenance with fileRef and original.
  const OLD_REF = "a".repeat(64);
  const legacy = (index: number, o: { date: string; vendor: string; amount: number }, owner = userId) =>
    drizzle(env.DB).insert(transactions).values({
      userId: owner, amount: o.amount, date: o.date, vendorRaw: o.vendor, vendorNormalized: o.vendor.toLowerCase(), category: "Uncategorized",
      source: "statement_import", reviewStatus: "committed", statementRowKey: `${OLD_REF}:${index}`,
      provenance: JSON.stringify({ fileRef: OLD_REF, rowIndex: index, original: { amount: o.amount, date: o.date, vendorRaw: o.vendor, category: "Uncategorized" } }),
    });

  test("a different-hash file with the same rows adds nothing, in the preview and the real upload", async () => {
    await legacy(0, { date: "2026-11-02", vendor: "Kolachi", amount: -185000 });
    await legacy(1, { date: "2026-11-03", vendor: "Careem Ride", amount: -45000 });
    const preview = await dry(B);
    expect(preview.counts).toEqual({ total: 3, added: 1, matched: 0, alreadyThere: 2, needsReview: 0 });
    expect(preview.rows.map((r) => r.outcome)).toEqual(["already", "already", "new"]);
    expect(await real(B)).toMatchObject({ added: 1, alreadyThere: 2, inserted: 1 });
    expect(await live()).toHaveLength(3);
  });

  test("old rows are matched as many times as they exist: one old row and two identical new ones adds one", async () => {
    await legacy(0, { date: "2026-11-05", vendor: "Coffee Shop", amount: -30000 });
    const csv = `${HEAD}2026-11-05,Coffee Shop,-300.00\n2026-11-05,coffee shop,-300.00\n`;
    expect((await dry(csv)).counts).toMatchObject({ added: 1, alreadyThere: 1 });
    expect(await real(csv)).toMatchObject({ added: 1, alreadyThere: 1 });
    expect(await live()).toHaveLength(2);
    // uploading it again is now fully recognised
    expect(await real(`${csv}2026-11-06,Other,-1.00\n`)).toMatchObject({ added: 1, alreadyThere: 2 });
  });

  test("an old row that was edited since still matches through provenance.original", async () => {
    await legacy(0, { date: "2026-11-02", vendor: "Kolachi", amount: -185000 });
    await drizzle(env.DB).update(transactions).set({ vendorRaw: "Dinner", amount: -1 }).where(eq(transactions.statementRowKey, `${OLD_REF}:0`));
    expect((await dry(B)).counts.alreadyThere).toBe(1);
  });

  test("old rows of another user, or undone ones (key cleared), do not count", async () => {
    const other = await seedUserAndSession(drizzle(env.DB));
    await legacy(0, { date: "2026-11-02", vendor: "Kolachi", amount: -185000 }, other.userId);
    await legacy(1, { date: "2026-11-03", vendor: "Careem Ride", amount: -45000 });
    await drizzle(env.DB).update(transactions).set({ statementRowKey: null, deletedAt: "2026-11-10T00:00:00.000Z" }).where(eq(transactions.userId, userId));
    expect((await dry(B)).counts).toMatchObject({ added: 3, alreadyThere: 0 });
  });

  test("re-uploading the identical file still recognises its old keys, including unreadable rows", async () => {
    const csv = `${HEAD}2026-11-25,Broken,garbage\n2026-11-02,Kolachi,-1850.00\n`;
    const ref = await sha256Hex(csv);
    const db = drizzle(env.DB);
    await db.insert(transactions).values({ userId, amount: 0, date: "2026-11-25", vendorRaw: "(unrecognized)", vendorNormalized: "(unrecognized)", source: "statement_import", reviewStatus: "pending_review", provenance: JSON.stringify({ fileRef: ref, rowIndex: 0 }), statementRowKey: `${ref}:0` });
    await db.insert(transactions).values({ userId, amount: -185000, date: "2026-11-02", vendorRaw: "Kolachi", vendorNormalized: "kolachi", source: "statement_import", reviewStatus: "committed", provenance: JSON.stringify({ fileRef: ref, rowIndex: 1 }), statementRowKey: `${ref}:1` });
    expect((await dry(csv)).counts).toEqual({ total: 2, added: 0, matched: 0, alreadyThere: 2, needsReview: 0 });
    expect(await real(csv)).toMatchObject({ added: 0, inserted: 0, alreadyThere: 2 });
  });
});

describe("undo still works with content keys", () => {
  test("finds an upload's rows through provenance.fileRef and removes only what that upload added", async () => {
    const first = await real(A);
    const second = await real(B);
    expect(second.inserted).toBe(1);

    const undoB = await undo(second.fileRef);
    expect(undoB.status).toBe(200);
    expect(await undoB.json()).toMatchObject({ fileRef: second.fileRef, removed: 1, kept: 0 });
    expect((await live()).map((r) => r.vendorRaw).sort()).toEqual(["Careem Ride", "Foodpanda Pakistan", "Kolachi"]);

    expect(await (await undo(first.fileRef)).json()).toMatchObject({ removed: 3, kept: 0 });
    expect(await live()).toHaveLength(0);
  });

  test("an upload that added nothing (all rows already there from another file) has nothing to undo", async () => {
    await real(A);
    const subset = `${HEAD}2026-11-02,Kolachi,-1850.00\n`;
    const result = await real(subset);
    expect(result.inserted).toBe(0);
    expect((await undo(result.fileRef)).status).toBe(404);
    expect(await live()).toHaveLength(3);
  });

  test("after an undo the same file can be uploaded again", async () => {
    const added = await real(A);
    await undo(added.fileRef);
    expect(await real(A)).toMatchObject({ added: 3, alreadyThere: 0 });
    expect(await live()).toHaveLength(3);
  });

  test("finds rows imported before this change (old key, provenance.fileRef) and never another user's rows with the same fileRef", async () => {
    const db = drizzle(env.DB);
    const other = await seedUserAndSession(db);
    const ref = "b".repeat(64);
    const row = (owner: number) => ({ userId: owner, amount: -185000, date: "2026-11-02", vendorRaw: "Kolachi", vendorNormalized: "kolachi", category: "Uncategorized", source: "statement_import", reviewStatus: "committed", statementRowKey: `${ref}:0`, provenance: JSON.stringify({ fileRef: ref, rowIndex: 0, original: { amount: -185000, date: "2026-11-02", vendorRaw: "Kolachi", category: "Uncategorized" } }) });
    await db.insert(transactions).values(row(userId));
    await db.insert(transactions).values(row(other.userId)); // same old key for another user is now allowed
    expect(await (await undo(ref)).json()).toMatchObject({ removed: 1, kept: 0 });
    expect(await live()).toHaveLength(0);
    expect(await live(other.userId)).toHaveLength(1);
  });
});
