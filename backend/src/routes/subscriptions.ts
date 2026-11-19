import { logError, normalizeError } from "../errors";
import { legacyError, requestErrorHandler } from "../errors";
import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { gmailCredentials, subscriptions } from "../db/schema";
import type { ConfigEnv } from "../config";
import { karachiToday } from "../adapters/parseCardAuthorization";
import { loadSubscriptionEvidence, refreshSubscriptions, subscriptionOverview, daysBetween } from "../services/subscriptionService";
import { subscriptionMerchantKey } from "../services/subscriptionVendors";
import { getGmailClient } from "../services/gmailCredentialStore";
import { rescanAuthorizations } from "../services/subscriptionRescan";

type Input = Record<string, unknown>;
type Updates = Partial<typeof subscriptions.$inferInsert>;
export function isSubscriptionDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}
function validate(body: Input, firstSeenOn: string): Updates {
  const result: Updates = {};
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 200) throw new Error("name must be 1–200 characters");
    result.displayName = body.name.trim();
  }
  if (body.amountCents !== undefined) {
    if (body.amountCents !== null && (typeof body.amountCents !== "number" || !Number.isSafeInteger(body.amountCents) || body.amountCents <= 0)) throw new Error("amountCents must be a whole number of paisa greater than 0 or null");
    result.amountCents = body.amountCents as number | null;
  }
  if (body.interval !== undefined) {
    if (body.interval !== null && (typeof body.interval !== "string" || !["weekly", "monthly", "quarterly", "yearly"].includes(body.interval))) throw new Error("interval must be weekly, monthly, quarterly, yearly or null");
    result.interval = body.interval as Updates["interval"];
  }
  for (const key of ["nextDueDate", "trialEndsOn"] as const) if (body[key] !== undefined) {
    if (body[key] !== null && !isSubscriptionDate(body[key])) throw new Error(`${key} must be a valid YYYY-MM-DD calendar date or null`);
    result[key] = body[key] as string | null;
  }
  if (body.trialDays !== undefined) {
    if (![7, 14, 30].includes(body.trialDays as number) || typeof body.trialDays !== "number" || body.trialEndsOn !== undefined) throw new Error("trialDays must be 7, 14 or 30; choose a date or a length");
    result.trialEndsOn = new Date(Date.parse(firstSeenOn) + body.trialDays * 86_400_000).toISOString().slice(0, 10);
  }
  if (body.kind !== undefined) {
    if (body.kind !== "subscription" && body.kind !== "trial") throw new Error("kind must be subscription or trial");
    result.kind = body.kind;
  }
  if (body.status !== undefined) {
    if (body.status !== "dismissed" && body.status !== "active") throw new Error("status must be dismissed or active");
    result.status = body.status;
  }
  if (["name", "kind", "amountCents", "interval", "nextDueDate", "trialEndsOn", "trialDays"].some(k => body[k] !== undefined)) result.userLocked = 1;
  if (!Object.keys(result).length) throw new Error("no supported fields supplied");
  return result;
}
async function input(req: { json: () => Promise<unknown> }): Promise<Input> {
  const body = await req.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Request body must be an object");
  return body as Input;
}

export const subscriptionsRoutes = new Hono<{ Bindings: ConfigEnv & { DB: D1Database }; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .get("/", async c => {
    const db = drizzle(c.env.DB), userId = c.get("user").id, today = karachiToday();
    const { existing, charges, authorizations } = await loadSubscriptionEvidence(db, userId);
    const [credentials] = await db.select({ id: gmailCredentials.id }).from(gmailCredentials).where(eq(gmailCredentials.userId, userId));
    const overview = subscriptionOverview(existing, today);
    const enrich = (row: (typeof overview.subscriptions)[number]) => {
      const key = subscriptionMerchantKey(row.merchantNormalized);
      const auth = authorizations.filter(a => !a.isHold && subscriptionMerchantKey(a.merchantNormalized) === key)
        .sort((a, b) => b.authorizedOn.localeCompare(a.authorizedOn))[0];
      return { ...row, cardLabel: auth?.cardLabel ?? null, authorizedOn: auth?.authorizedOn ?? null,
        daysSinceAuthorized: daysBetween(auth?.authorizedOn ?? row.firstSeenOn, today),
        chargeHistory: charges.filter(t => subscriptionMerchantKey(t.vendorNormalized) === key)
          .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 4)
          .map(t => ({ date: t.date, amountCents: -t.amount })),
      };
    };
    return c.json({ ...overview, connected: !!credentials, subscriptions: overview.subscriptions.map(enrich), trials: overview.trials.map(enrich), ended: overview.ended.map(enrich) });
  })
  .post("/refresh", async c => {
    return c.json(await refreshSubscriptions(drizzle(c.env.DB), c.get("user").id, karachiToday()));
  })
  .post("/rescan", async c => {
    let body: Input;
    try { body = await input(c.req); } catch { return legacyError(c, "Request body must be valid JSON", 400); }
    if (body.pageToken !== undefined && (typeof body.pageToken !== "string" || !body.pageToken || body.pageToken.length > 2048)) return legacyError(c, "pageToken must be a non-empty string of at most 2048 characters", 400);
    const db = drizzle(c.env.DB), userId = c.get("user").id;
    try {
      const client = await getGmailClient(db, c.env, userId);
      if (!client) return legacyError(c, "Connect Gmail to scan history", 409);
      return c.json(await rescanAuthorizations(db, client, userId, karachiToday(), body.pageToken as string | undefined));
    } catch (error) {
      logError("subscriptions.rescan", error, { userId: c.get("user").id });
      const failure = normalizeError(error);
      return c.json({ error: { code: failure.code, message: failure.userMessage, hint: failure.hint ?? "Retry the history scan to resume this page." } }, 502);
    }
  })
  .post("/", async c => {
    let updates: Updates;
    const today = karachiToday();
    try { updates = validate(await input(c.req), today); }
    catch (error) { return legacyError(c, error instanceof Error ? error.message : "Supply a JSON object with name, amountCents, interval or nextDueDate, then try again.", 400); }
    if (!updates.displayName) return legacyError(c, "name is required", 400);
    const db = drizzle(c.env.DB), userId = c.get("user").id;
    const merchantNormalized = subscriptionMerchantKey(updates.displayName);
    if (!merchantNormalized) return legacyError(c, "name must contain letters", 400);
    const [row] = await db.insert(subscriptions).values({ ...updates, userId, merchantNormalized,
      displayName: updates.displayName, kind: updates.kind ?? "subscription", status: updates.status ?? (updates.kind === "trial" ? "watching" : "active"),
      source: "manual", userLocked: 1, firstSeenOn: today, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }).onConflictDoNothing().returning();
    if (!row) return legacyError(c, "This merchant is already listed", 409);
    return c.json(row, 201);
  })
  .patch("/:id", async c => {
    const id = Number(c.req.param("id"));
    if (!Number.isSafeInteger(id) || id <= 0) return legacyError(c, "id must be a positive integer", 400);
    const db = drizzle(c.env.DB);
    const scope = and(eq(subscriptions.id, id), eq(subscriptions.userId, c.get("user").id));
    const [row] = await db.select().from(subscriptions).where(scope);
    if (!row) return legacyError(c, "not found", 404);
    let updates: Updates;
    try {
      const body = await input(c.req);
      let authorizedOn = row.firstSeenOn;
      if (body.trialDays !== undefined) {
        const { authorizations } = await loadSubscriptionEvidence(db, c.get("user").id);
        authorizedOn = authorizations.filter(a => !a.isHold && subscriptionMerchantKey(a.merchantNormalized) === subscriptionMerchantKey(row.merchantNormalized))
          .map(a => a.authorizedOn).sort().at(-1) ?? row.firstSeenOn;
      }
      updates = validate(body, authorizedOn);
    }
    catch (error) { return legacyError(c, error instanceof Error ? error.message : "Supply a JSON object with name, amountCents, interval or nextDueDate, then try again.", 400); }
    if (updates.kind && updates.status !== "dismissed") updates.status = updates.kind === "trial" ? "watching" : "active";
    if (row.kind === "trial" && updates.kind === "subscription") updates.convertedFromTrial = 1;
    const [updated] = await db.update(subscriptions).set({ ...updates, updatedAt: new Date().toISOString() }).where(scope).returning();
    return c.json(updated);
  })
  .delete("/:id", async c => {
    const id = Number(c.req.param("id"));
    if (!Number.isSafeInteger(id) || id <= 0) return legacyError(c, "id must be a positive integer", 400);
    const db = drizzle(c.env.DB);
    const scope = and(eq(subscriptions.id, id), eq(subscriptions.userId, c.get("user").id));
    const [row] = await db.select().from(subscriptions).where(scope);
    if (!row) return legacyError(c, "not found", 404);
    if (row.source === "manual") await db.delete(subscriptions).where(scope);
    else await db.update(subscriptions).set({ status: "dismissed", dismissedReason: "user_dismissed", updatedAt: new Date().toISOString() }).where(scope);
    return c.body(null, 204);
  });
