import { fetchGmailAddress, googleFetch, googleResponseError } from "../adapters/gmailClient";
import { logError, logOAuthRedirect, requestErrorHandler } from "../errors";
import { Hono, type Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { loadConfig } from "../config";
import { gmailCredentials } from "../db/schema";
import { decryptToken, encryptToken } from "../security";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { validateSession } from "../services/sessionStore";
import { randomNonce, signState, verifyState } from "../oauthState";
import { resetCaptureStateStatement } from "../services/captureReset";

type Env = {
  DB: D1Database;
  GMAIL_CLIENT_ID: string;
  GMAIL_CLIENT_SECRET: string;
  GMAIL_REDIRECT_URI: string;
  RESEND_API_KEY: string;
  TOKEN_ENCRYPTION_KEY: string;
  FRONTEND_BASE_URL: string;
  // Optional so test environments without a queue binding still work.
  CAPTURE_RETRY_QUEUE?: Queue;
};

const STATE_MAX_AGE_MS = 10 * 60 * 1000;
const NONCE_COOKIE_NAME = "gmail_oauth_nonce";

function consentUrl(clientId: string, redirectUri: string, state: string): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "https://www.googleapis.com/auth/gmail.readonly");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  return url.toString();
}

async function redirectToConsent(c: Context<{ Bindings: Env; Variables: { user: AuthUser } }>) {
  const config = loadConfig(c.env, ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REDIRECT_URI", "TOKEN_ENCRYPTION_KEY", "FRONTEND_BASE_URL"]);
  const nonce = randomNonce();
  const state = await signState(Date.now(), nonce, config.tokenEncryptionKey);

  setCookie(c, NONCE_COOKIE_NAME, nonce, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    maxAge: STATE_MAX_AGE_MS / 1000,
    path: "/auth/gmail",
  });

  // setCookie writes its header onto c.res -- returning a brand-new
  // Response here (rather than c.body/c.redirect) would discard it, so
  // the redirect is built through the context too.
  c.header("Location", consentUrl(config.gmailClientId, config.gmailRedirectUri, state));
  return c.body(null, 302);
}

// Every outcome of /callback -- success or any failure -- redirects into
// the SPA (the dashboard or setup for a first connection, CaptureHealth for a
// reconnect or a failure) instead of returning a bare Worker response, so the
// round trip to Google always lands the user back inside the app.
function redirectToFrontend(c: Context<{ Bindings: Env; Variables: { user: AuthUser } }>, frontendBaseUrl: string, path: string) {
  logOAuthRedirect("oauth.gmail.callback", path, c.get("user")?.id);
  c.header("Location", `${frontendBaseUrl}${path}`);
  return c.body(null, 302);
}

// [Phase 8 Task 5] Chained so `typeof authGmailRoutes` carries every
// route's schema -- see the identical fix/explanation in index.ts.
export const authGmailRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .get("/connect", requireAuth, (c) => redirectToConsent(c))
  .get("/reconnect", requireAuth, (c) => redirectToConsent(c))
  .get("/callback", async (c) => {
  const config = loadConfig(c.env, ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REDIRECT_URI", "TOKEN_ENCRYPTION_KEY", "FRONTEND_BASE_URL"]);
  const toFrontend = (path: string) => redirectToFrontend(c, config.frontendBaseUrl, path);

  const state = c.req.query("state");
  const cookieNonce = getCookie(c, NONCE_COOKIE_NAME);
  if (!state || !(await verifyState(state, cookieNonce, config.tokenEncryptionKey))) {
    return toFrontend("/capture-health?error=invalid_state");
  }

  const sessionToken = getCookie(c, "session");
  const user = sessionToken ? await validateSession(drizzle(c.env.DB), sessionToken) : null;
  if (!user) {
    return toFrontend("/capture-health?error=not_authenticated");
  }
  c.set("user", user);
  const userId = user.id;

  if (c.req.query("error") === "access_denied") {
    // Declining on Google's screen is a normal answer, not a failure. Someone setting up Gmail for the first
    // time goes back to the setup, which says so kindly and offers the other ways in; someone who already had
    // a connection (a reconnect from Capture Health) goes back there.
    const [connected] = await drizzle(c.env.DB).select({ id: gmailCredentials.id }).from(gmailCredentials).where(eq(gmailCredentials.userId, userId));
    return toFrontend(connected ? "/capture-health?error=access_denied" : "/setup?gmail=declined");
  }
  const code = c.req.query("code");
  if (!code) {
    return toFrontend("/capture-health?error=missing_code");
  }

  let tokenResponse: Response;
  try {
  tokenResponse = await googleFetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.gmailClientId,
      client_secret: config.gmailClientSecret,
      grant_type: "authorization_code",
      redirect_uri: config.gmailRedirectUri,
    }).toString(),
  });

  } catch (err) {
    logError("oauth.gmail.exchange", err, { userId });
    return toFrontend("/capture-health?error=google_unavailable");
  }
  if (!tokenResponse.ok) {
    const err = await googleResponseError(tokenResponse, true, [code, config.gmailClientSecret]);
    logError("oauth.gmail.exchange", err, { userId });
    const reason = err.errorType === "unknown" ? "exchange_failed" : err.errorType;
    return toFrontend(`/capture-health?error=${reason}`);
  }

  const tokenJson = (await tokenResponse.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };

  // Google's token response isn't guaranteed to be well-formed from our
  // side's perspective -- validate before encrypting/storing anything, so
  // a malformed response can never overwrite a working credential with a
  // broken one (e.g. an empty access token, or a NaN expiry).
  if (!tokenJson.access_token) {
    return toFrontend("/capture-health?error=missing_access_token");
  }
  if (typeof tokenJson.expires_in !== "number" || !Number.isFinite(tokenJson.expires_in)) {
    return toFrontend("/capture-health?error=invalid_expiry");
  }

  const db = drizzle(c.env.DB);
  const [existing] = await db.select().from(gmailCredentials).where(eq(gmailCredentials.userId, userId));

  // Google omits refresh_token on some reconnects (it only issues a new
  // one when the user re-consents) -- keep the existing one rather than
  // overwriting it with an empty value.
  let refreshTokenToStore: string;
  if (tokenJson.refresh_token) {
    refreshTokenToStore = tokenJson.refresh_token;
  } else if (existing) {
    refreshTokenToStore = await decryptToken(existing.encryptedRefreshToken, config.tokenEncryptionKey);
  } else {
    return toFrontend("/capture-health?error=missing_refresh_token");
  }

  const encryptedAccessToken = await encryptToken(tokenJson.access_token, config.tokenEncryptionKey);
  const encryptedRefreshToken = await encryptToken(refreshTokenToStore, config.tokenEncryptionKey);
  const expiresAt = new Date(Date.now() + tokenJson.expires_in * 1000).toISOString();

  // Which mailbox this is (Gmail users/me/profile, allowed by gmail.readonly). Best effort: if Google
  // does not answer, the connection still works and the address is filled in at the next capture.
  let gmailAddress: string | null = null;
  try { gmailAddress = await fetchGmailAddress(tokenJson.access_token); }
  catch (err) { logError("oauth.gmail.profile", err, { userId }); }

  // Reconnecting a DIFFERENT mailbox: the capture cursors (sweep window, backfill page and completion,
  // last receipt, counters) describe the old mailbox, so they are reset and the new one is read from
  // scratch. Captured rows stay. An unknown address on either side is not a change.
  const previousAddress = existing?.gmailAddress ?? null;
  const mailboxChanged = !!gmailAddress && !!previousAddress && gmailAddress !== previousAddress;

  // Remembered so an auth error recorded before this moment is not mistaken
  // for a problem with the fresh login (see services/captureState.ts).
  const connectedAt = new Date().toISOString();
  if (existing) {
    const save = db
      .update(gmailCredentials)
      .set({ encryptedAccessToken, encryptedRefreshToken, expiresAt, connectedAt, ...(gmailAddress ? { gmailAddress } : {}) })
      .where(eq(gmailCredentials.id, existing.id));
    // Atomic: the new address is never stored without the reset it calls for.
    if (mailboxChanged) await db.batch([save, resetCaptureStateStatement(db, userId)]);
    else await save;
  } else {
    await db.insert(gmailCredentials).values({ userId, encryptedAccessToken, encryptedRefreshToken, expiresAt, connectedAt, gmailAddress });
  }

  // Check Gmail now rather than at the next hourly cron, so the page's "Checking your inbox now" is true
  // and the stale pre-reconnect error is replaced within seconds. Best effort: the hourly run still covers
  // it if the queue is unavailable.
  try {
    await c.env.CAPTURE_RETRY_QUEUE?.send({ attempt: 1, userId });
  } catch (err) {
    logError("auth.gmail.callback", err, { userId });
  }

  // First connection: land on the dashboard, which fills in as the first read runs. A reconnect (credentials
  // already existed) returns to Capture Health, where its status and the fix for a broken login are.
  return toFrontend(existing ? "/capture-health?connected=1" : "/?connected=1");
  });
