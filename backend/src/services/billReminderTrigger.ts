import { isNotificationEnabled } from "./notificationPreferences";
import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { bills, users } from "../db/schema";
import { sendTemplate } from "./notificationEngine";
import { dueText, rupees } from "../emails/format";
import { appUrl } from "../emails/context";
import type { ConfigEnv } from "../config";

const LOOKAHEAD_DAYS = 3;
const MS_PER_DAY = 86_400_000;

function startOfTodayUtcMs(): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

export async function evaluateBills(
  db: DrizzleD1Database,
  env: Partial<ConfigEnv>,
  userId: number
): Promise<{ reminded: string[] }> {
  if (!(await isNotificationEnabled(db, userId, "billReminders"))) return { reminded: [] };
  const todayUtcMs = startOfTodayUtcMs();
  const reminded: string[] = [];

  const allBills = await db.select().from(bills).where(eq(bills.userId, userId));
  if (allBills.length === 0) return { reminded };
  // Reminders go to the account's own address, not the owner's.
  const [person] = await db.select({ email: users.email, displayName: users.displayName }).from(users).where(eq(users.id, userId));
  if (!person) return { reminded };

  for (const bill of allBills) {
    const dueMs = Date.parse(bill.nextDueDate);
    const daysUntilDue = (dueMs - todayUtcMs) / MS_PER_DAY;

    if (daysUntilDue < 0 || daysUntilDue > LOOKAHEAD_DAYS) continue;
    if (bill.lastReminderSentForDueDate === bill.nextDueDate) continue;

    await sendTemplate(env, {
      to: person.email,
      template: "bill-reminder",
      subject: `Bill reminder: ${bill.vendor} due ${dueText(bill.nextDueDate, Date.now())}`,
      variables: {
        DISPLAY_NAME: person.displayName.trim().split(/\s+/)[0] || "there",
        VENDOR: bill.vendor,
        AMOUNT: rupees(bill.expectedAmount),
        DUE_TEXT: dueText(bill.nextDueDate, Date.now()),
        APP_URL: appUrl(env),
      },
    });

    await db
      .update(bills)
      .set({ lastReminderSentForDueDate: bill.nextDueDate })
      .where(eq(bills.id, bill.id));

    reminded.push(bill.vendor);
  }

  return { reminded };
}
