import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { notificationPreferences } from "../db/schema";

export const NOTIFICATION_KEYS = ["budgetAlerts", "billReminders", "captureProblems", "trialCheckins"] as const;
export type NotificationKey = (typeof NOTIFICATION_KEYS)[number];
export type NotificationPrefs = Record<NotificationKey, boolean>;

/** Defaults apply when a user has never saved a preference: everything on except trial check-ins. */
export const DEFAULT_PREFERENCES: NotificationPrefs = { budgetAlerts: true, billReminders: true, captureProblems: true, trialCheckins: false };

export async function getPreferences(db: DrizzleD1Database, userId: number): Promise<NotificationPrefs> {
  const [row] = await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, userId));
  if (!row) return { ...DEFAULT_PREFERENCES };
  return {
    budgetAlerts: row.budgetAlerts === 1,
    billReminders: row.billReminders === 1,
    captureProblems: row.captureProblems === 1,
    trialCheckins: row.trialCheckins === 1,
  };
}

export async function isNotificationEnabled(db: DrizzleD1Database, userId: number, key: NotificationKey): Promise<boolean> {
  return (await getPreferences(db, userId))[key];
}

export async function savePreferences(db: DrizzleD1Database, userId: number, updates: Partial<NotificationPrefs>): Promise<NotificationPrefs> {
  const next = { ...(await getPreferences(db, userId)), ...updates };
  const values = {
    userId,
    budgetAlerts: next.budgetAlerts ? 1 : 0,
    billReminders: next.billReminders ? 1 : 0,
    captureProblems: next.captureProblems ? 1 : 0,
    trialCheckins: next.trialCheckins ? 1 : 0,
    updatedAt: new Date().toISOString(),
  };
  await db.insert(notificationPreferences).values(values).onConflictDoUpdate({ target: notificationPreferences.userId, set: values });
  return next;
}
