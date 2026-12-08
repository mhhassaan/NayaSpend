import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { and, asc, desc, eq, isNull, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { AppError, legacyError, requestErrorHandler, requireObject } from "../errors";
import {
  bills, budgets, captureRuns, cardAuthorizations, categoryRules, gmailCredentials,
  notificationPreferences, sessions, subscriptions, transactions, userCategories, users,
} from "../db/schema";
import { isStaleAuthError } from "../services/captureState";
import { resetCaptureStateStatement } from "../services/captureReset";
import {
  NOTIFICATION_KEYS, getPreferences, savePreferences, type NotificationKey,
} from "../services/notificationPreferences";

type Env = { DB: D1Database };

/** Session ids are secret cookie tokens; clients only ever see this one-way handle. */
export async function sessionHandle(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function describeAgent(ua: string | null): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /iPhone|iPad/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

function csvCell(value: unknown, isText = true): string {
  const text = value === null || value === undefined ? "" : String(value);
  // Neutralise spreadsheet formulas in merchant names (CSV injection).
  const safe = isText && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const accountRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .get("/", async (c) => {
    const db = drizzle(c.env.DB);
    const user = c.get("user");
    const currentToken = getCookie(c, "session") ?? "";
    const [profile] = await db.select().from(users).where(eq(users.id, user.id));
    const [credentials] = await db.select({ id: gmailCredentials.id, connectedAt: gmailCredentials.connectedAt, gmailAddress: gmailCredentials.gmailAddress }).from(gmailCredentials).where(eq(gmailCredentials.userId, user.id));
    const [run] = await db.select().from(captureRuns).where(eq(captureRuns.userId, user.id));

    // An auth error from before the latest (re)connect is history, not the state of the new login.
    const gmailStatus = !credentials ? "not_connected" : run && run.runStatus === "api_call_failed" && (run.errorType === "token_revoked" || run.errorType === "auth_failure" || run.errorType === "insufficient_permissions") && !isStaleAuthError(run, credentials.connectedAt) ? "needs_reconnect" : "connected";

    const sessionRows = await db.select().from(sessions).where(eq(sessions.userId, user.id)).orderBy(desc(sessions.createdAt));
    const now = Date.now();
    const sessionList = await Promise.all(sessionRows
      .filter((s) => Date.parse(s.expiresAt) > now)
      .map(async (s) => ({
        handle: await sessionHandle(s.id),
        device: describeAgent(s.userAgent),
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
        current: s.id === currentToken,
      })));

    const rules = await db.select().from(categoryRules).where(eq(categoryRules.userId, user.id)).orderBy(asc(categoryRules.vendorNormalized));

    return c.json({
      profile: { id: profile.id, email: profile.email, displayName: profile.displayName, avatarUrl: profile.avatarUrl, createdAt: profile.createdAt },
      gmail: {
        status: gmailStatus,
        // The mailbox behind the connection (null until known, or when not connected).
        address: credentials?.gmailAddress ?? null,
        lastSuccessfulRun: run?.lastSuccessfulRun ?? null,
        errorType: gmailStatus === "needs_reconnect" ? run?.errorType ?? null : null,
        errorDetail: gmailStatus === "needs_reconnect" ? run?.errorDetail ?? null : null,
      },
      notifications: await getPreferences(db, user.id),
      sessions: sessionList,
      rules: rules.map((r) => ({ id: r.id, vendor: r.vendorNormalized, category: r.category })),
    });
  })
  .patch("/notifications", async (c) => {
    let body: Record<string, unknown>;
    try {
      body = requireObject(await c.req.json());
    } catch {
      return legacyError(c, "Request body must be valid JSON", 400);
    }
    const updates: Partial<Record<NotificationKey, boolean>> = {};
    for (const [key, value] of Object.entries(body)) {
      if (!(NOTIFICATION_KEYS as readonly string[]).includes(key)) {
        return legacyError(c, `${key} is not a notification setting. Use ${NOTIFICATION_KEYS.join(", ")}`, 400);
      }
      if (typeof value !== "boolean") {
        return legacyError(c, `${key} must be true or false`, 400);
      }
      updates[key as NotificationKey] = value;
    }
    if (Object.keys(updates).length === 0) {
      return legacyError(c, "Send at least one notification setting to change", 400);
    }
    const db = drizzle(c.env.DB);
    return c.json(await savePreferences(db, c.get("user").id, updates));
  })
  .delete("/sessions/:handle", async (c) => {
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const currentToken = getCookie(c, "session") ?? "";
    const rows = await db.select().from(sessions).where(eq(sessions.userId, userId));
    for (const row of rows) {
      if ((await sessionHandle(row.id)) === c.req.param("handle")) {
        if (row.id === currentToken) {
          return legacyError(c, "This is the device you are using. Use Sign out to end this session.", 400, "validation_failed", "Sign out from the account menu.");
        }
        await db.delete(sessions).where(and(eq(sessions.id, row.id), eq(sessions.userId, userId)));
        return c.body(null, 204);
      }
    }
    return legacyError(c, "not found", 404);
  })
  .post("/sessions/revoke-others", async (c) => {
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const currentToken = getCookie(c, "session") ?? "";
    const others = await db.select({ id: sessions.id }).from(sessions).where(and(eq(sessions.userId, userId), ne(sessions.id, currentToken)));
    if (others.length) await db.delete(sessions).where(and(eq(sessions.userId, userId), ne(sessions.id, currentToken)));
    return c.json({ signedOut: others.length });
  })
  .delete("/rules/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const db = drizzle(c.env.DB);
    const [row] = await db.select().from(categoryRules).where(and(eq(categoryRules.id, id), eq(categoryRules.userId, c.get("user").id)));
    if (!Number.isInteger(id) || !row) return legacyError(c, "not found", 404);
    await db.delete(categoryRules).where(and(eq(categoryRules.id, id), eq(categoryRules.userId, c.get("user").id)));
    return c.body(null, 204);
  })
  .post("/gmail/disconnect", async (c) => {
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const [credentials] = await db.select({ id: gmailCredentials.id }).from(gmailCredentials).where(eq(gmailCredentials.userId, userId));
    if (!credentials) return legacyError(c, "Gmail is not connected, so there is nothing to disconnect.", 409, "conflict", "Connect Gmail first.");
    // The capture cursors belong to the mailbox being disconnected, and its address is forgotten with the
    // credentials, so a later connection could not tell whether it is the same mailbox. Clear the cursors
    // now: whichever mailbox is connected next is read from scratch (captured rows stay, duplicates are absorbed).
    await db.batch([db.delete(gmailCredentials).where(eq(gmailCredentials.userId, userId)), resetCaptureStateStatement(db, userId)]);
    return c.body(null, 204);
  })
  .get("/export", async (c) => {
    const format = c.req.query("format") ?? "csv";
    if (format !== "csv" && format !== "json") {
      return legacyError(c, "format must be csv or json", 400);
    }
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    const rows = await db.select().from(transactions).where(and(eq(transactions.userId, userId), isNull(transactions.deletedAt))).orderBy(desc(transactions.date), desc(transactions.id));
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === "csv") {
      const header = ["date", "merchant", "amount_pkr", "category", "source", "review_status"];
      const lines = rows.map((t) => [csvCell(t.date, false), csvCell(t.vendorRaw), csvCell((t.amount / 100).toFixed(2), false), csvCell(t.category), csvCell(t.source), csvCell(t.reviewStatus)].join(","));
      return new Response([header.join(","), ...lines].join("\r\n") + "\r\n", {
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="nayaspend-transactions-${stamp}.csv"` },
      });
    }
    const [budgetRows, billRows, subscriptionRows, ruleRows] = await Promise.all([
      db.select().from(budgets).where(eq(budgets.userId, userId)),
      db.select().from(bills).where(eq(bills.userId, userId)),
      db.select().from(subscriptions).where(eq(subscriptions.userId, userId)),
      db.select().from(categoryRules).where(eq(categoryRules.userId, userId)),
    ]);
    const payload = {
      exportedAt: new Date().toISOString(),
      note: "Amounts are in paisa (1/100 rupee); negative means money out.",
      transactions: rows.map((t) => ({ id: t.id, date: t.date, merchant: t.vendorRaw, amount: t.amount, category: t.category, source: t.source, reviewStatus: t.reviewStatus })),
      budgets: budgetRows, bills: billRows, subscriptions: subscriptionRows, categoryRules: ruleRows,
    };
    return new Response(JSON.stringify(payload, null, 2), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="nayaspend-export-${stamp}.json"` },
    });
  })
  .delete("/data", async (c) => {
    let body: Record<string, unknown>;
    try {
      body = requireObject(await c.req.json());
    } catch {
      return legacyError(c, "Request body must be valid JSON", 400);
    }
    if (body.confirm !== "DELETE") {
      return legacyError(c, 'Type DELETE in the confirm field to delete your data', 400, "validation_failed", "Send {\"confirm\":\"DELETE\"}.");
    }
    const db = drizzle(c.env.DB);
    const userId = c.get("user").id;
    try {
      await db.batch([
        db.delete(transactions).where(eq(transactions.userId, userId)),
        db.delete(budgets).where(eq(budgets.userId, userId)),
        db.delete(bills).where(eq(bills.userId, userId)),
        db.delete(subscriptions).where(eq(subscriptions.userId, userId)),
        db.delete(cardAuthorizations).where(eq(cardAuthorizations.userId, userId)),
        db.delete(categoryRules).where(eq(categoryRules.userId, userId)),
        db.delete(captureRuns).where(eq(captureRuns.userId, userId)),
        db.delete(gmailCredentials).where(eq(gmailCredentials.userId, userId)),
        db.delete(notificationPreferences).where(eq(notificationPreferences.userId, userId)),
        db.delete(userCategories).where(eq(userCategories.userId, userId)),
      ]);
    } catch (err) {
      throw new AppError("internal_error", 500, "We couldn't delete your data. Nothing was removed; try again in a minute.", undefined, err instanceof Error ? err.message : "delete failed");
    }
    return c.body(null, 204);
  });
