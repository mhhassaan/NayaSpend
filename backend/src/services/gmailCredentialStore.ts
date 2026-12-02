import { configMissing } from "../errors";
import { and, eq, isNull } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { gmailCredentials } from "../db/schema";
import { createGmailClient, fetchGmailAddress, type GmailClient } from "../adapters/gmailClient";
import { logError } from "../errors";
import { refreshAccessToken } from "./gmailTokenRefresh";
import { loadConfig, type ConfigEnv } from "../config";
import { decryptToken, encryptToken } from "../security";

const TOKEN_EXPIRY_SKEW_MS = 5 * 60 * 1000; // refresh a few minutes before Google would reject it

/**
 * Connections made before gmail_address existed have no address stored. Learn it once, from the
 * token that is about to be used, so "Open in Gmail" can point at the right mailbox. Best effort:
 * a failure here never blocks capture, and the next call tries again. Filling in an unknown address
 * is not a mailbox change, so it never resets capture state.
 */
async function rememberAddress(db: DrizzleD1Database, credentialId: number, userId: number, accessToken: string) {
  try {
    const address = await fetchGmailAddress(accessToken);
    if (address) await db.update(gmailCredentials).set({ gmailAddress: address }).where(and(eq(gmailCredentials.id, credentialId), isNull(gmailCredentials.gmailAddress)));
  } catch (err) {
    logError("capture.gmail_address", err, { userId });
  }
}

/**
 * Shared by index.ts's cron/queue dispatch and capture.ts's manual-backfill
 * route (Phase 7) -- extracted from index.ts's original
 * buildGmailClientFromStoredCredentials so both consumers share Phase 5's
 * already-reviewed refresh logic instead of duplicating it.
 */
export async function getGmailClient(
  db: DrizzleD1Database,
  env: Partial<ConfigEnv>,
  userId: number
): Promise<GmailClient | null> {
  const [credentials] = await db.select().from(gmailCredentials).where(eq(gmailCredentials.userId, userId));
  if (!credentials) return null;

  const config = loadConfig(env, ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "TOKEN_ENCRYPTION_KEY"]);
  const expiresAt = new Date(credentials.expiresAt).getTime();

  async function decryptSaved(value: string): Promise<string> {
    try { return await decryptToken(value, config.tokenEncryptionKey); }
    catch { throw configMissing("TOKEN_ENCRYPTION_KEY", "Stored Gmail credentials could not be decrypted. Check TOKEN_ENCRYPTION_KEY for a rotated key or damaged credentials."); }
  }
  if (!Number.isFinite(expiresAt)) throw configMissing("TOKEN_ENCRYPTION_KEY", "Stored Gmail credential expiry is invalid; owner should check credential storage.");

  if (Date.now() >= expiresAt - TOKEN_EXPIRY_SKEW_MS) {
    const refreshToken = await decryptSaved(credentials.encryptedRefreshToken);
    const refreshed = await refreshAccessToken(
      { gmailClientId: config.gmailClientId, gmailClientSecret: config.gmailClientSecret },
      refreshToken
    );
    const encryptedAccessToken = await encryptToken(refreshed.accessToken, config.tokenEncryptionKey);
    await db
      .update(gmailCredentials)
      .set({ encryptedAccessToken, expiresAt: refreshed.expiresAt })
      .where(eq(gmailCredentials.id, credentials.id));
    if (!credentials.gmailAddress) await rememberAddress(db, credentials.id, userId, refreshed.accessToken);
    return createGmailClient(refreshed.accessToken);
  }

  const accessToken = await decryptSaved(credentials.encryptedAccessToken);
  if (!credentials.gmailAddress) await rememberAddress(db, credentials.id, userId, accessToken);
  return createGmailClient(accessToken);
}
