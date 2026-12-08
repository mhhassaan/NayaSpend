import { env } from "cloudflare:test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, test } from "vitest";
import { canRemember } from "../../shared/categories";
import { categoryRules, transactions } from "../src/db/schema";
import { categorize, correctCategory } from "../src/services/categorizationEngine";
import { earlierCount, recategorize } from "../src/services/categories";
import { seedUserAndSession } from "./helpers/authedRequest";

const SENDER = "nayapay <service@nayapay.com>";

async function row(db: ReturnType<typeof drizzle>, userId: number, vendor: string) {
  const [r] = await db.insert(transactions).values({
    userId, amount: 0, date: "2026-11-11", vendorRaw: vendor, vendorNormalized: vendor, category: "Uncategorized",
    source: "gmail_email", provenance: "{}", reviewStatus: "pending_review",
  }).returning();
  return r;
}

describe("an unreadable email's sender is never remembered as a payee", () => {
  let userId: number;
  beforeEach(async () => { ({ userId } = await seedUserAndSession(drizzle(env.DB))); });

  test.each([
    [SENDER, false], ["NayaPay <service@nayapay.com>", false], ["service@nayapay.com", false], ["", false],
    ["saif ullah", true], ["foodpanda karachi pk", true], ["jalal sons. (paysa) lahore pk", true],
  ])("canRemember(%j) is %s", (vendor, ok) => {
    expect(canRemember(vendor)).toBe(ok);
  });

  test("correcting a sender row saves no rule", async () => {
    const db = drizzle(env.DB);
    await correctCategory(db, SENDER, "Transfers", userId);
    expect(await db.select().from(categoryRules).where(eq(categoryRules.userId, userId))).toHaveLength(0);
  });

  test("an old sender rule no longer applies", async () => {
    const db = drizzle(env.DB);
    await db.insert(categoryRules).values({ userId, vendorNormalized: SENDER, category: "Transfers" });
    expect(await categorize(db, SENDER, userId)).toBe("Uncategorized");
  });

  test("Always on a sender row moves only that row and saves no rule", async () => {
    const db = drizzle(env.DB);
    const a = await row(db, userId, SENDER);
    const b = await row(db, userId, SENDER);
    expect(await earlierCount(db, userId, SENDER, "Transfers", a.id)).toBe(0);
    const res = await recategorize(db, userId, { vendorNormalized: SENDER, category: "Transfers", rowId: a.id, remember: true, applyToPast: true });
    expect(res.moved).toBe(0);
    expect(res.undo.rule).toBeNull();
    const [other] = await db.select().from(transactions).where(and(eq(transactions.id, b.id)));
    expect(other.category).toBe("Uncategorized");
    expect(await db.select().from(categoryRules).where(eq(categoryRules.userId, userId))).toHaveLength(0);
  });

  test("a real payee is still remembered", async () => {
    const db = drizzle(env.DB);
    const a = await row(db, userId, "saif ullah");
    await recategorize(db, userId, { vendorNormalized: "saif ullah", category: "Transport", rowId: a.id, remember: true, applyToPast: false });
    expect(await categorize(db, "saif ullah", userId)).toBe("Transport");
  });
});
