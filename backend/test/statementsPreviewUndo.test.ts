import { seedUserAndSession } from "./helpers/authedRequest";
import { sha256Hex } from "./helpers/sha";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { and, eq, isNull } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { statementsRoutes } from "../src/routes/statements";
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
const dryUpload = (csv: string, c = cookie) => statementsRoutes.request("/?dryRun=1", { method: "POST", headers: { Cookie: c }, body: formOf(csv) }, env);
const realUpload = (csv: string, c = cookie) => statementsRoutes.request("/", { method: "POST", headers: { Cookie: c }, body: formOf(csv) }, env);
const undo = (ref: string, c = cookie) => statementsRoutes.request(`/${ref}`, { method: "DELETE", headers: { Cookie: c } }, env);
const seedEmail = (owner: number, o: { amount: number; date: string; vendor: string }) =>
  drizzle(env.DB).insert(transactions).values({
    userId: owner, amount: o.amount, date: o.date, vendorRaw: o.vendor, vendorNormalized: o.vendor.toLowerCase(), category: "Food & Dining",
    source: "gmail_email", provenance: "{}", reviewStatus: "committed", gmailMessageId: crypto.randomUUID(),
  }).returning().then((r) => r[0]);

const MIXED = "Date,Description,Amount\n2026-11-27,Foodpanda Pakistan,-1250.00\n2026-11-26,Kolachi,-1850.00\n2026-11-25,Broken,garbage\n";

describe("POST /statements?dryRun=1", () => {
  test("writes nothing and reports each row as new, matched with an email, or unreadable", async () => {
    await seedEmail(userId, { amount: -125000, date: "2026-11-28", vendor: "Foodpanda" });
    const res = await dryUpload(MIXED);
    expect(res.status).toBe(200);
    const json = await res.json() as { dryRun: boolean; fileRef: string; counts: Record<string, number>; rows: { outcome: string; reason?: string; email?: { vendor: string } }[]; from: string; to: string; spentCents: number; gotCents: number };
    expect(json.dryRun).toBe(true);
    expect(json.fileRef).toBe(await sha256Hex(MIXED));
    expect(json.counts).toEqual({ total: 3, added: 2, matched: 1, alreadyThere: 0, needsReview: 1 });
    expect(json.rows.map((r) => r.outcome)).toEqual(["matched", "new", "unreadable"]);
    expect(json.rows[0].email?.vendor).toBe("Foodpanda");
    expect(json.rows[2].reason).toContain("isn't a number we can read");
    expect(json.from).toBe("2026-11-26");
    expect(json.to).toBe("2026-11-27");
    expect(json.spentCents).toBe(310000);
    expect(json.gotCents).toBe(0);
    const stored = await drizzle(env.DB).select().from(transactions);
    expect(stored).toHaveLength(1); // only the seeded email
    expect(stored[0].dedupGroupId).toBeNull();
  });

  test("reports the same counts the real upload then returns", async () => {
    await seedEmail(userId, { amount: -125000, date: "2026-11-28", vendor: "Foodpanda" });
    const dry = await (await dryUpload(MIXED)).json() as { counts: Record<string, number> };
    const real = await (await realUpload(MIXED)).json() as Record<string, unknown>;
    expect(real).toMatchObject({ ...dry.counts, imported: 3, inserted: 3 });
  });

  test("says rows are already in NayaSpend after the file was added", async () => {
    await realUpload(MIXED);
    const json = await (await dryUpload(MIXED)).json() as { counts: Record<string, number>; rows: { outcome: string }[]; outcome: string };
    expect(json.counts).toEqual({ total: 3, added: 0, matched: 0, alreadyThere: 3, needsReview: 0 });
    expect(json.rows.every((r) => r.outcome === "already")).toBe(true);
    expect(json.outcome).toBe("statement_all_duplicates");
  });

  test("only looks at the signed-in user's emails", async () => {
    const other = await seedUserAndSession(drizzle(env.DB));
    await seedEmail(other.userId, { amount: -125000, date: "2026-11-28", vendor: "Foodpanda" });
    const json = await (await dryUpload(MIXED)).json() as { counts: Record<string, number> };
    expect(json.counts.matched).toBe(0);
  });

  test("an email is used for one row only, as in the real import", async () => {
    await seedEmail(userId, { amount: -45000, date: "2026-11-24", vendor: "Careem" });
    const csv = "Date,Description,Amount\n2026-11-24,Careem Ride,-450.00\n2026-11-24,Careem Ride,-450.00\n";
    const json = await (await dryUpload(csv)).json() as { rows: { outcome: string }[] };
    expect(json.rows.map((r) => r.outcome)).toEqual(["matched", "new"]);
    const real = await (await realUpload(csv)).json() as { matched: number };
    expect(real.matched).toBe(1);
  });

  test("keeps the same rejections as the real upload and needs a session", async () => {
    expect((await dryUpload("")).status).toBe(422);
    const noSession = await statementsRoutes.request("/?dryRun=1", { method: "POST", body: new FormData() }, env);
    expect(noSession.status).toBe(401);
  });
});

describe("POST /statements response", () => {
  test("carries the file reference and honest counts, including rows skipped as already there", async () => {
    const first = await (await realUpload(MIXED)).json() as Record<string, unknown>;
    expect(first).toMatchObject({ fileRef: await sha256Hex(MIXED), total: 3, added: 2, matched: 0, alreadyThere: 0, needsReview: 1 });
    const again = await (await realUpload(MIXED)).json() as Record<string, unknown>;
    expect(again).toMatchObject({ added: 0, alreadyThere: 3, needsReview: 0, inserted: 0 });
  });
});

describe("DELETE /statements/:fileRef", () => {
  test("removes the rows the upload added, resets the pairing it made and lets the file be added again", async () => {
    const email = await seedEmail(userId, { amount: -125000, date: "2026-11-28", vendor: "Foodpanda" });
    const added = await (await realUpload(MIXED)).json() as { fileRef: string };
    const db = drizzle(env.DB);
    expect((await db.select().from(transactions).where(eq(transactions.id, email.id)))[0].dedupGroupId).not.toBeNull();

    const res = await undo(added.fileRef);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fileRef: added.fileRef, removed: 3, kept: 0, pairsReset: 1 });

    const live = await db.select().from(transactions).where(and(eq(transactions.source, "statement_import"), isNull(transactions.deletedAt)));
    expect(live).toHaveLength(0);
    const [emailAfter] = await db.select().from(transactions).where(eq(transactions.id, email.id));
    expect(emailAfter).toMatchObject({ dedupGroupId: null, dedupResolution: null, deletedAt: null });

    const again = await (await realUpload(MIXED)).json() as { added: number; alreadyThere: number; matched: number };
    expect(again).toMatchObject({ added: 2, alreadyThere: 0, matched: 1 });
  });

  test("keeps a row that was recategorised or resolved in Dedup Review since the upload", async () => {
    await seedEmail(userId, { amount: -125000, date: "2026-11-28", vendor: "Foodpanda" });
    const added = await (await realUpload(MIXED)).json() as { fileRef: string };
    const db = drizzle(env.DB);
    await db.update(transactions).set({ category: "Groceries" }).where(and(eq(transactions.source, "statement_import"), eq(transactions.vendorRaw, "Kolachi")));
    await db.update(transactions).set({ dedupResolution: "kept" }).where(and(eq(transactions.source, "statement_import"), eq(transactions.vendorRaw, "Foodpanda Pakistan")));

    const json = await (await undo(added.fileRef)).json() as { removed: number; kept: number; pairsReset: number };
    expect(json).toMatchObject({ removed: 1, kept: 2, pairsReset: 0 }); // only the unreadable row was untouched
    const live = await db.select().from(transactions).where(and(eq(transactions.source, "statement_import"), isNull(transactions.deletedAt)));
    expect(live.map((r) => r.vendorRaw).sort()).toEqual(["Foodpanda Pakistan", "Kolachi"]);
  });

  test("keeps an unreadable row the user has already fixed", async () => {
    const added = await (await realUpload("Date,Description,Amount\n2026-11-25,Broken,garbage\n")).json() as { fileRef: string };
    await drizzle(env.DB).update(transactions).set({ vendorRaw: "Shell", amount: -400000, reviewStatus: "committed" }).where(eq(transactions.source, "statement_import"));
    expect(await (await undo(added.fileRef)).json()).toMatchObject({ removed: 0, kept: 1 });
  });

  test("never touches another user's rows, and a reference that is not yours is 404", async () => {
    const other = await seedUserAndSession(drizzle(env.DB));
    const theirs = await (await realUpload(MIXED, other.cookie)).json() as { fileRef: string };
    const res = await undo(theirs.fileRef);
    expect(res.status).toBe(404);
    expect(res.headers.get("X-Error-Code")).toBe("statement_not_found");
    const live = await drizzle(env.DB).select().from(transactions).where(and(eq(transactions.userId, other.userId), isNull(transactions.deletedAt)));
    expect(live).toHaveLength(3);
  });

  test("rejects a malformed reference and needs a session", async () => {
    expect((await undo("not-a-hash")).status).toBe(400);
    const noSession = await statementsRoutes.request(`/${"a".repeat(64)}`, { method: "DELETE" }, env);
    expect(noSession.status).toBe(401);
  });

  test("a second undo finds nothing more (the row keys were cleared)", async () => {
    const added = await (await realUpload(MIXED)).json() as { fileRef: string };
    await undo(added.fileRef);
    expect((await undo(added.fileRef)).status).toBe(404);
  });
});
