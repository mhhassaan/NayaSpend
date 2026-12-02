import { Hono } from "hono";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { legacyError, requestErrorHandler } from "../errors";

/** Why a logo could not be served: upstream facts only (the file id is a public NayaPay asset path). */
function logUnavailable(fileId: string, reason: string) {
  console.warn(JSON.stringify({ scope: "logos.upstream", fileId, reason }));
}
import { isValidLogoFileId } from "../adapters/nayapayLogo";
import type { ConfigEnv, LogoBucket } from "../config";

const MAX_LOGO_BYTES = 200 * 1024;
const CACHE_CONTROL = "public, max-age=31536000, immutable";

// Fixed upstream: the only thing the caller controls is a validated fileId that
// is URL-encoded into the query string, so this can never reach another host.
function upstreamUrl(fileId: string): string {
  return `https://attachment.nayapay.com/fileUploader/get-view?fileId=${encodeURIComponent(fileId).replace(/%2F/g, "/")}`;
}

function pngResponse(body: ArrayBuffer): Response {
  return new Response(body, { headers: { "Content-Type": "image/png", "Cache-Control": CACHE_CONTROL, "X-Content-Type-Options": "nosniff" } });
}

type LogoContext = { readonly executionCtx: { waitUntil(p: Promise<unknown>): void } };

/** Runs a side effect after the response; never lets it fail the request. */
function background(c: LogoContext, work: Promise<unknown>) {
  const safe = work.catch(() => undefined);
  try { c.executionCtx.waitUntil(safe); } catch { /* no execution context in tests */ }
}

/** Leaves `missing/<fileId>` in R2 so the seed script / owner can see what upstream refused. */
function recordMiss(c: LogoContext, bucket: LogoBucket | undefined, fileId: string) {
  if (!bucket) return;
  try { background(c, bucket.put(`missing/${fileId}`, "", { customMetadata: { at: new Date().toISOString() } })); } catch { /* recording must never fail the request */ }
}

function remember(c: LogoContext, cache: Cache | undefined, cacheKey: Request, response: Response): Response {
  if (cache) background(c, cache.put(cacheKey, response.clone()));
  return response;
}

export const logosRoutes = new Hono<{ Bindings: ConfigEnv; Variables: { user: AuthUser } }>()
  .onError(requestErrorHandler)
  .use(requireAuth)
  .get("/", async (c) => {
    const fileId = c.req.query("f");
    if (!isValidLogoFileId(fileId)) return legacyError(c, "Invalid logo reference.", 400, "invalid_logo");

    // Workers cache API; the key is our own canonical URL, not the user's request.
    const cache = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
    const cacheKey = new Request(`https://logos.nayaspend.invalid/${fileId}`);
    try { const hit = await cache?.match(cacheKey); if (hit) return hit; } catch { /* cache is an optimisation only */ }

    // R2 logo store: the durable copy, filled by the seed script and by upstream successes below.
    const bucket = c.env?.LOGOS;
    if (bucket) {
      try {
        const stored = await bucket.get(fileId);
        if (stored) {
          const body = await stored.arrayBuffer();
          if (body.byteLength > 0) return remember(c, cache, cacheKey, pngResponse(body));
        }
      } catch { /* R2 is an optimisation here: fall through to upstream */ }
    }

    let upstream: Response;
    try { upstream = await fetch(upstreamUrl(fileId), { redirect: "error" }); }
    catch (err) {
      logUnavailable(fileId, `fetch failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300));
      recordMiss(c, bucket, fileId);
      return legacyError(c, "Logo not available.", 404, "logo_unavailable");
    }
    const type = upstream.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
    const declared = Number(upstream.headers.get("Content-Length") ?? 0);
    if (!upstream.ok || type !== "image/png" || declared > MAX_LOGO_BYTES) {
      logUnavailable(fileId, `upstream ${upstream.status} type=${type ?? "none"} length=${declared}`);
      recordMiss(c, bucket, fileId);
      return legacyError(c, "Logo not available.", 404, "logo_unavailable");
    }
    const body = await upstream.arrayBuffer();
    if (body.byteLength === 0 || body.byteLength > MAX_LOGO_BYTES) {
      logUnavailable(fileId, `body ${body.byteLength} bytes`);
      recordMiss(c, bucket, fileId);
      return legacyError(c, "Logo not available.", 404, "logo_unavailable");
    }

    if (bucket) background(c, bucket.put(fileId, body, { httpMetadata: { contentType: "image/png" } }));
    return remember(c, cache, cacheKey, pngResponse(body));
  });
