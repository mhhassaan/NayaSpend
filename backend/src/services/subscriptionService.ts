import { and, eq, isNull, lt, ne } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { cardAuthorizations, subscriptions, transactions } from "../db/schema";
import { knownSubscriptionVendor, subscriptionMerchantKey, type SubscriptionInterval } from "./subscriptionVendors";

export type Subscription = typeof subscriptions.$inferSelect;
type Charge = typeof transactions.$inferSelect;
type Authorization = typeof cardAuthorizations.$inferSelect;
const DAY = 86_400_000;
export const intervalDays = { weekly: 7, monthly: 30, quarterly: 90, yearly: 365 };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

export function addInterval(date: string, interval: SubscriptionInterval): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (interval === "weekly") d.setUTCDate(d.getUTCDate() + 7);
  else {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + ({ monthly: 1, quarterly: 3, yearly: 12 }[interval]));
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, end));
  }
  return d.toISOString().slice(0, 10);
}

export function inferInterval(charges: Pick<Charge, "date" | "amount">[]): SubscriptionInterval | null {
  if (charges.length < 2) return null;
  const sorted = [...charges].sort((a, b) => a.date.localeCompare(b.date));
  const amounts = sorted.map(c => Math.abs(c.amount));
  if (Math.max(...amounts) > Math.min(...amounts) * 1.15) return null;
  const gaps = sorted.slice(1).map((c, i) => daysBetween(sorted[i].date, c.date));
  const tolerances = { weekly: 3, monthly: 5, quarterly: 10, yearly: 15 };
  return (Object.keys(intervalDays) as SubscriptionInterval[]).find(interval =>
    gaps.every(gap => interval === "monthly"
      ? gap >= 28 - tolerances.monthly && gap <= 32 + tolerances.monthly
      : Math.abs(gap - intervalDays[interval]) <= tolerances[interval])) ?? null;
}

// Pure detection, independently testable with fixture rows and a fixed today.
export function detectSubscriptions(charges: Charge[], authorizations: Authorization[], existing: Subscription[], userId: number, today: string) {
  const groups = new Map<string, { charges: Charge[]; auths: Authorization[] }>();
  const group = (key: string) => {
    if (!groups.has(key)) groups.set(key, { charges: [], auths: [] });
    return groups.get(key)!;
  };
  for (const c of charges) if (c.amount < 0 && c.reviewStatus === "committed" && !c.deletedAt)
    group(subscriptionMerchantKey(c.vendorNormalized)).charges.push(c);
  for (const a of authorizations) if (!a.isHold) group(subscriptionMerchantKey(a.merchantNormalized)).auths.push(a);
  const results: (typeof subscriptions.$inferInsert)[] = [];
  const priorByMerchant = new Map(existing.map(s => [subscriptionMerchantKey(s.merchantNormalized), s]));
  for (const [merchantNormalized, g] of groups) {
    const prior = priorByMerchant.get(merchantNormalized);
    if (prior?.userLocked || prior?.status === "dismissed" || prior?.source === "manual") continue;
    g.charges.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    g.auths.sort((a, b) => a.authorizedOn.localeCompare(b.authorizedOn) || a.id - b.id);
    const last = g.charges.at(-1);
    const auth = g.auths.at(-1);
    const firstSeenOn = prior?.firstSeenOn ?? [g.charges[0]?.date, g.auths[0]?.authorizedOn].filter((s): s is string => !!s).sort()[0];
    const known = last && knownSubscriptionVendor(last.vendorNormalized);
    const interval = inferInterval(g.charges) ?? known?.interval;
    const base = { userId, merchantNormalized: prior?.merchantNormalized ?? merchantNormalized, firstSeenOn,
      displayName: prior?.displayName ?? known?.displayName ?? auth?.merchantRaw ?? last?.vendorRaw ?? merchantNormalized,
      createdAt: prior?.createdAt ?? `${today}T00:00:00Z`, updatedAt: `${today}T00:00:00Z`,
      trialEndsOn: prior?.trialEndsOn ?? null, convertedFromTrial: prior?.convertedFromTrial ?? 0 };
    if (last && interval && (!auth || last.date >= auth.authorizedOn)) {
      const nextDueDate = addInterval(last.date, interval);
      results.push({ ...base, kind: "subscription", source: known ? "known_vendor" : "recurring",
        status: daysBetween(nextDueDate, today) > intervalDays[interval] * 1.5 ? "ended" : "active",
        amountCents: -last.amount, interval, nextDueDate, lastChargedOn: last.date, dismissedReason: null,
        convertedFromTrial: base.convertedFromTrial || (g.auths.some(a => a.authorizedOn <= last.date) || prior?.kind === "trial" ? 1 : 0) });
    } else if (auth) {
      // Calendar-day granularity: a charge on the authorization day counts too.
      const charged = !!last && last.date >= auth.authorizedOn;
      results.push({ ...base, firstSeenOn: prior?.firstSeenOn ?? g.auths[0].authorizedOn, kind: "trial", source: "authorization", status: charged ? "ended" : "watching",
        amountCents: null, interval: null, nextDueDate: null,
        lastChargedOn: charged ? last!.date : null, dismissedReason: charged ? "charged_once" : null });
    }
  }
  return results;
}

export async function loadSubscriptionEvidence(db: DrizzleD1Database, userId: number) {
  const [charges, authorizations, existing] = await Promise.all([
    db.select().from(transactions).where(and(eq(transactions.userId, userId), lt(transactions.amount, 0), eq(transactions.reviewStatus, "committed"), isNull(transactions.deletedAt))),
    db.select().from(cardAuthorizations).where(eq(cardAuthorizations.userId, userId)),
    db.select().from(subscriptions).where(eq(subscriptions.userId, userId)),
  ]);
  return { charges, authorizations, existing };
}

export async function refreshSubscriptions(db: DrizzleD1Database, userId: number, today: string) {
  const { charges, authorizations, existing } = await loadSubscriptionEvidence(db, userId);
  const candidates = detectSubscriptions(charges, authorizations, existing, userId, today);
  const writes = candidates.map(row => {
    const { userId: _owner, merchantNormalized: _merchant, createdAt: _created, ...updates } = row;
    return db.insert(subscriptions).values(row).onConflictDoUpdate({
      target: [subscriptions.userId, subscriptions.merchantNormalized], set: updates,
      // Recheck protection at write time if an edit raced the detector.
      setWhere: and(eq(subscriptions.userLocked, 0), ne(subscriptions.status, "dismissed")),
    });
  });
  for (let i = 0; i < writes.length; i += 50) {
    const chunk = writes.slice(i, i + 50);
    await db.batch([chunk[0], ...chunk.slice(1)]);
  }
  return { detected: candidates.length };
}

export function subscriptionOverview(rows: Subscription[], today: string) {
  const computed = rows.map(row => ({ ...row,
    daysUntilDue: row.nextDueDate ? daysBetween(today, row.nextDueDate) : null,
    overdue: row.status === "active" && !!row.nextDueDate && row.nextDueDate < today,
    daysSinceAuthorized: daysBetween(row.firstSeenOn, today),
    daysLeft: row.trialEndsOn ? daysBetween(today, row.trialEndsOn) : null,
  }));
  const active = computed.filter(s => s.kind === "subscription" && s.status === "active")
    .sort((a, b) => (a.nextDueDate ?? "9999").localeCompare(b.nextDueDate ?? "9999"));
  const trials = computed.filter(s => s.kind === "trial" && ["watching", "active"].includes(s.status));
  const upcoming = active.filter(s => s.daysUntilDue !== null && s.daysUntilDue >= 0);
  const factors = { weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 };
  const next = upcoming[0];
  return { summary: { activeCount: active.length, trialCount: trials.length,
    trialsEndingSoonCount: trials.filter(t => t.daysLeft !== null && t.daysLeft >= 0 && t.daysLeft <= 7).length,
    monthlyEquivalentCents: Math.round(active.reduce((sum, s) => sum + (s.amountCents ?? 0) * (s.interval ? factors[s.interval] : 0), 0)),
    nextDue: next ? { name: next.displayName, date: next.nextDueDate!, amountCents: next.amountCents } : null,
    dueNext7DaysCents: upcoming.filter(s => s.daysUntilDue! <= 7).reduce((sum, s) => sum + (s.amountCents ?? 0), 0),
  }, subscriptions: active, trials, ended: computed.filter(s => s.status === "ended" || s.status === "dismissed") };
}

// TODO: subscription reminders need a per-due-date delivery marker and user
// notification preferences before joining billReminderTrigger's dispatch.
