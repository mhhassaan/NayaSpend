import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { bills, budgets, transactions, users } from "../src/db/schema";
import { evaluateBills } from "../src/services/billReminderTrigger";
import { evaluateBudgets } from "../src/services/budgetAlertTrigger";
import { daysLeftInMonth, dueText, maskEmail, rupees } from "../src/emails/format";
import { seedUserAndSession } from "./helpers/authedRequest";

const testEnv = { RESEND_API_KEY: "test-resend-key", NOTIFICATION_EMAIL: "owner@example.com", APP_URL: "https://app.example.com" };

type Sent = { to: string; subject: string; template: string; vars: Record<string, string | number> };
function mockResend(): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    sent.push({ to: body.to[0], subject: body.subject, template: body.template?.id, vars: body.template?.variables ?? {} });
    return new Response("{}", { status: 200 });
  }));
  return sent;
}

function monthDay(day: number): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
function daysFromNow(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

let userId: number;
let userEmail: string;
beforeEach(async () => {
  const db = drizzle(env.DB);
  ({ userId } = await seedUserAndSession(db));
  [{ email: userEmail }] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
});

async function spend(cents: number, category: string) {
  await drizzle(env.DB).insert(transactions).values({
    userId, amount: -cents, date: monthDay(2), vendorRaw: "x", vendorNormalized: "x", category,
    source: "manual_missed", provenance: "{}", reviewStatus: "committed",
  });
}

describe("budget alert email", () => {
  test("goes to the user's own address with rupee amounts, not raw cents or the owner's address", async () => {
    const db = drizzle(env.DB);
    await db.insert(budgets).values({ userId, category: "Groceries", limitAmount: 3_000_000, periodType: "monthly" });
    await spend(2_420_000, "Groceries");
    const sent = mockResend();

    await evaluateBudgets(db, testEnv, userId);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: userEmail, template: "budget-alert", subject: "Budget alert: Groceries at 80% of limit" });
    expect(sent[0].vars).toMatchObject({
      DISPLAY_NAME: "Test", CATEGORY: "Groceries", THRESHOLD: 80, SUMMARY: "Rs. 24,200 of Rs. 30,000",
      REMAINING_TEXT: "Rs. 5,800 left.", APP_URL: "https://app.example.com",
    });
    expect(sent[0].vars.DAYS_LEFT).toBe(daysLeftInMonth(Date.now()));
    expect(JSON.stringify(sent[0])).not.toContain("cents");
  });

  test("at 100% it says how far over the limit the user is", async () => {
    const db = drizzle(env.DB);
    await db.insert(budgets).values({ userId, category: "Coffee", limitAmount: 1_000_000, periodType: "monthly" });
    await spend(1_120_000, "Coffee");
    const sent = mockResend();

    await evaluateBudgets(db, testEnv, userId);

    expect(sent[0].vars).toMatchObject({ THRESHOLD: 100, SUMMARY: "Rs. 11,200 of Rs. 10,000", REMAINING_TEXT: "That is Rs. 1,200 over your limit." });
  });
});

describe("bill reminder email", () => {
  test("goes to the user's own address with a rupee amount and a friendly due date", async () => {
    const db = drizzle(env.DB);
    await db.insert(bills).values({ userId, vendor: "K-Electric", expectedAmount: 1_250_000, expectedInterval: "monthly", nextDueDate: daysFromNow(2) });
    const sent = mockResend();

    await evaluateBills(db, testEnv, userId);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: userEmail, template: "bill-reminder" });
    expect(sent[0].vars).toMatchObject({ VENDOR: "K-Electric", AMOUNT: "Rs. 12,500", DISPLAY_NAME: "Test", APP_URL: "https://app.example.com" });
    expect(String(sent[0].vars.DUE_TEXT)).toMatch(/^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}, in 2 days$/);
    expect(sent[0].subject).toBe(`Bill reminder: K-Electric due ${sent[0].vars.DUE_TEXT}`);
  });
});

describe("email formatting helpers", () => {
  test("rupees groups whole rupees from cents", () => {
    expect(rupees(2_420_000)).toBe("Rs. 24,200");
    expect(rupees(150)).toBe("Rs. 2");
    expect(rupees(0)).toBe("Rs. 0");
    expect(rupees(123_456_700)).toBe("Rs. 1,234,567");
  });
  test("maskEmail keeps two letters and the domain", () => {
    expect(maskEmail("hassaan@gmail.com")).toBe("ha***@gmail.com");
    expect(maskEmail("a@b.co")).toBe("a***@b.co");
    expect(maskEmail("nonsense")).toBe("***");
  });
  test("dueText says today, tomorrow or in N days", () => {
    const now = Date.UTC(2026, 11, 1, 10);
    expect(dueText("2026-12-01", now)).toBe("Tue 1 Dec, today");
    expect(dueText("2026-12-02", now)).toBe("Wed 2 Dec, tomorrow");
    expect(dueText("2026-12-03", now)).toBe("Thu 3 Dec, in 2 days");
  });
});
