import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, test } from "vitest";
import { transactions } from "../src/db/schema";
import { runTimeCatchUp } from "../src/services/timeCatchUp";
import { seedUserAndSession } from "./helpers/authedRequest";

async function seed(db: ReturnType<typeof drizzle>, userId: number, overrides: Partial<typeof transactions.$inferInsert>) {
  const [row] = await db.insert(transactions).values({
    userId, amount: -201500, date: "2026-11-11", vendorRaw: "Traffic challan", vendorNormalized: "traffic challan",
    category: "Transport", source: "gmail_email", provenance: "{}", reviewStatus: "committed", ...overrides,
  }).returning();
  return row;
}
const timeOf = async (db: ReturnType<typeof drizzle>, id: number) =>
  (await db.select().from(transactions).where(eq(transactions.id, id)))[0].occurredAt;

describe("time catch-up for older Gmail rows", () => {
  let userId: number;
  beforeEach(async () => { ({ userId } = await seedUserAndSession(drizzle(env.DB))); });

  test("reads the printed time from the stored excerpt, else the receive time, else leaves it", async () => {
    const db = drizzle(env.DB);
    const printed = await seed(db, userId, { provenance: JSON.stringify({ bodyExcerpt: "Traffic Challan trafficchallan@nayapay 11 Nov 2026, 09:19 PM - Rs. 2,015" }) });
    const received = await seed(db, userId, { provenance: JSON.stringify({ receivedAt: "2026-11-11T10:00:05.000Z", bodyExcerpt: "no clock here" }) });
    const nothing = await seed(db, userId, { provenance: JSON.stringify({ bodyExcerpt: "no clock here" }) });
    const manual = await seed(db, userId, { source: "manual_missed", provenance: JSON.stringify({ bodyExcerpt: "11 Nov 2026, 09:19 PM" }) });
    const kept = await seed(db, userId, { occurredAt: "2026-11-11T01:00:00.000Z", provenance: JSON.stringify({ bodyExcerpt: "11 Nov 2026, 09:19 PM" }) });

    expect(await runTimeCatchUp(db, userId)).toEqual({ checked: 3, filled: 2 });
    expect(await timeOf(db, printed.id)).toBe("2026-11-11T16:19:00.000Z");
    expect(await timeOf(db, received.id)).toBe("2026-11-11T10:00:05.000Z");
    expect(await timeOf(db, nothing.id)).toBeNull();
    expect(await timeOf(db, manual.id)).toBeNull();
    expect(await timeOf(db, kept.id)).toBe("2026-11-11T01:00:00.000Z");
  });

  test("only touches the given user's rows", async () => {
    const db = drizzle(env.DB);
    const { userId: other } = await seedUserAndSession(db);
    const theirs = await seed(db, other, { provenance: JSON.stringify({ bodyExcerpt: "11 Nov 2026, 09:19 PM" }) });
    await runTimeCatchUp(db, userId);
    expect(await timeOf(db, theirs.id)).toBeNull();
  });
});
