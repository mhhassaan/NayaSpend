import { describe, expect, test } from "vitest";
import { againstLastMonth, dueThisMonth, leftToSpend } from "./model";

const bill = (vendor: string, amount: number, due: string, interval = "monthly") => ({ vendor, expectedAmount: amount, expectedInterval: interval, nextDueDate: due });

describe("dueThisMonth", () => {
  const base = { today: "2026-11-20", month: "2026-11" };
  test("counts bills and active subscriptions due from today to month end, soonest first", () => {
    const r = dueThisMonth({
      ...base,
      bills: [bill("K-Electric", 1120000, "2026-11-28"), bill("Old", 5000, "2026-11-19"), bill("Next month", 9000, "2026-12-02"), bill("Today", 1000, "2026-11-20")],
      subscriptions: [
        { displayName: "Spotify", kind: "subscription", status: "active", amountCents: 55000, interval: "monthly", nextDueDate: "2026-11-25" },
        { displayName: "Trial", kind: "trial", status: "active", amountCents: 9900, interval: "monthly", nextDueDate: "2026-11-22" },
        { displayName: "Ended", kind: "subscription", status: "ended", amountCents: 9900, interval: "monthly", nextDueDate: "2026-11-22" },
        { displayName: "Unknown", kind: "subscription", status: "active", amountCents: null, interval: "monthly", nextDueDate: "2026-11-22" },
      ],
    });
    expect(r.items.map((i) => i.name)).toEqual(["Today", "Spotify", "K-Electric"]);
    expect(r.totalCents).toBe(1000 + 55000 + 1120000);
  });
  test("a weekly bill counts once per remaining week", () => {
    const r = dueThisMonth({ ...base, bills: [bill("Gym", 100000, "2026-11-21", "weekly")] });
    expect(r.items.map((i) => i.date)).toEqual(["2026-11-21", "2026-11-28"]);
  });
  test("nothing due is a calm zero", () => {
    expect(dueThisMonth({ ...base })).toEqual({ items: [], totalCents: 0 });
  });
});

describe("leftToSpend", () => {
  const base = { today: "2026-11-20", month: "2026-11", isCurrent: true };
  test("plan minus spent minus coming up, per day over the days left including today", () => {
    const r = leftToSpend({ ...base, budget: 5000000, budgetSpent: 2000000, comingCents: 1100000 })!;
    expect(r.leftCents).toBe(1900000);
    expect(r.daysLeft).toBe(11);
    expect(r.perDayCents).toBe(Math.round(1900000 / 11));
    expect(r.usedPct).toBe(62);
    expect(r.over).toBe(false);
  });
  test("negative reads as over, with no per-day figure and a full ring", () => {
    const r = leftToSpend({ ...base, budget: 5000000, budgetSpent: 4000000, comingCents: 1230000 })!;
    expect(r.leftCents).toBe(-230000);
    expect(r.over).toBe(true);
    expect(r.perDayCents).toBeNull();
    expect(r.fill).toBe(1);
    expect(r.usedPct).toBe(105);
  });
  test("a past month is its final state: bills no longer count and there is no per day", () => {
    const r = leftToSpend({ today: "2026-11-20", month: "2026-10", isCurrent: false, budget: 5000000, budgetSpent: 4200000, comingCents: 999 })!;
    expect(r.leftCents).toBe(800000);
    expect(r.perDayCents).toBeNull();
  });
  test("no plan gives nothing", () => {
    expect(leftToSpend({ ...base, budget: null, budgetSpent: 0, comingCents: 0 })).toBeNull();
  });
  test("on the last day the whole figure is for today", () => {
    expect(leftToSpend({ ...base, today: "2026-11-30", budget: 100000, budgetSpent: 0, comingCents: 0 })!.daysLeft).toBe(1);
  });
});

describe("againstLastMonth", () => {
  const days = [{ date: "2026-10-01", spentCents: 100000, receivedCents: 0, count: 1 }, { date: "2026-10-10", spentCents: 200000, receivedCents: 0, count: 1 }, { date: "2026-10-25", spentCents: 900000, receivedCents: 0, count: 1 }];
  test("compares with last month up to the same day only", () => {
    const r = againstLastMonth({ thisCents: 250000, day: 10, previousDays: days })!;
    expect(r.lastCents).toBe(300000);
    expect(r.diffCents).toBe(-50000);
    expect(r.same).toBe(false);
  });
  test("treats the same whole rupees as the same", () => {
    expect(againstLastMonth({ thisCents: 300040, day: 10, previousDays: days })!.same).toBe(true);
  });
  test("unknown when last month has not loaded", () => {
    expect(againstLastMonth({ thisCents: 1, day: 10 })).toBeNull();
  });
});
