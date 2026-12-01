import { seedUserAndSession } from "./helpers/authedRequest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, test } from "vitest";
import { trendsRoutes } from "../src/routes/trends";
import { transactions } from "../src/db/schema";

let userId: number;
let cookie: string;
beforeEach(async () => {
  ({ userId, cookie } = await seedUserAndSession(drizzle(env.DB)));
});

describe("trends routes", () => {
  test("GET /?month=2026-10 returns that month's aggregation", async () => {
    const db = drizzle(env.DB);
    await db.insert(transactions).values({ userId,
      amount: -5000, date: "2026-10-15", vendorRaw: "x", vendorNormalized: "x", category: "Coffee",
      source: "manual_missed", provenance: "{}", reviewStatus: "committed",
    });

    const res = await trendsRoutes.request("/?month=2026-10", { headers: { Cookie: cookie } }, env);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { spentCents: number; receivedCents: number; hasData: boolean; biggestPurchase: { vendorRaw: string; amountCents: number } | null };
    expect(body.spentCents).toBe(5000);
    expect(body.receivedCents).toBe(0);
    expect(body.hasData).toBe(true);
    expect(body.biggestPurchase).toEqual({ vendorRaw: "x", amountCents: -5000 });
  });

  test("GET / with no month param defaults to the current month", async () => {
    const res = await trendsRoutes.request("/", { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(200);
  });

  test("GET /?month=bad-format returns 400", async () => {
    const res = await trendsRoutes.request("/?month=bad-format", { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(400);
  });

  test("GET /history?months=3 returns 3 months", async () => {
    const res = await trendsRoutes.request("/history?months=3", { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { months: unknown[] };
    expect(body.months).toHaveLength(3);
  });

  test("GET /history with no months param defaults to 6", async () => {
    const res = await trendsRoutes.request("/history", { headers: { Cookie: cookie } }, env);
    const body = (await res.json()) as { months: unknown[] };
    expect(body.months).toHaveLength(6);
  });

  test("GET /history?months=99 returns 400 (exceeds the 24-month cap)", async () => {
    const res = await trendsRoutes.request("/history?months=99", { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(400);
  });

  test("GET /history?months=0 returns 400", async () => {
    const res = await trendsRoutes.request("/history?months=0", { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(400);
  });
});

test("[Review Focus] trends endpoints require authentication and exclude other users' spending", async () => {
  const db = drizzle(env.DB);
  const other = await seedUserAndSession(db);
  const month = new Date().toISOString().slice(0, 7);
  for (const [owner, amount] of [[userId, -1000], [other.userId, -9000]]) {
    await db.insert(transactions).values({ userId: owner, amount, date: `${month}-05`, vendorRaw: "x", vendorNormalized: "x", category: "Coffee", source: "manual_missed", provenance: "{}", reviewStatus: "committed" });
  }
  for (const path of [`/?month=${month}`, "/history?months=1"]) {
    expect((await trendsRoutes.request(path, {}, env)).status).toBe(401);
    const response = await trendsRoutes.request(path, { headers: { Cookie: cookie } }, env);
    expect(response.status).toBe(200);
    const body = await response.json() as { spentCents: number; months?: { spentCents: number }[] };
    expect(body.months ? body.months[0].spentCents : body.spentCents).toBe(1000);
  }
});


describe("dashboard daily and historical data", () => {
  test("daily totals include leap days, signed flows and exclude other users and pending rows", async () => {
    const db = drizzle(env.DB);
    const other = await seedUserAndSession(db);
    for (const row of [
      { userId, amount: -1000, reviewStatus: "committed" },
      { userId, amount: 2400, reviewStatus: "committed" },
      { userId: other.userId, amount: -9000, reviewStatus: "committed" },
      { userId, amount: -8000, reviewStatus: "pending_review" },
    ]) await db.insert(transactions).values({ ...row, date: "2024-02-29", vendorRaw: "x", vendorNormalized: "x", category: "Food", source: "manual_missed", provenance: "{}" });
    const response = await trendsRoutes.request("/daily?month=2024-02", { headers: { Cookie: cookie } }, env);
    const body = await response.json() as { days: { spentCents: number; receivedCents: number; count: number }[] };
    expect(body.days).toHaveLength(29);
    expect(body.days[28]).toMatchObject({ spentCents: 1000, receivedCents: 2400, count: 2 });
    expect(body.days[0]).toMatchObject({ spentCents: 0, count: 0 });
    const history = await trendsRoutes.request("/history?months=12&end=2024-12", { headers: { Cookie: cookie } }, env);
    const past = await history.json() as { months: {month:string;spentCents:number}[] };
    expect(past.months[0].month).toBe("2024-01");
    expect(past.months[1].spentCents).toBe(1000);
    const yearly = await trendsRoutes.request("/years", { headers: { Cookie: cookie } }, env);
    expect(await yearly.json()).toEqual({ years: [{ year: "2024", spentCents: 1000, receivedCents: 2400 }] });
  });
  test("validates calendar months and requires authentication", async () => {
    for (const path of ["/daily?month=2026-13", "/?month=2026-00", "/history?end=bad"]) {
      expect((await trendsRoutes.request(path, { headers: { Cookie: cookie } }, env)).status).toBe(400);
    }
    for (const path of ["/daily?month=2026-11", "/years"]) expect((await trendsRoutes.request(path, {}, env)).status).toBe(401);
  });
});
