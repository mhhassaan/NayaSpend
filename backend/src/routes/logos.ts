import { Hono } from "hono";
import { requireAuth, type AuthUser } from "../middleware/auth";
import { legacyError, requestErrorHandler } from "../errors";
import { isValidLogoFileId } from "../adapters/nayapayLogo";
import type { ConfigEnv } from "../config";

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

    let upstream: Response;
    try { upstream = await fetch(upstreamUrl(fileId), { redirect: "error" }); }
    catch { return legacyError(c, "Logo not available.", 404, "logo_unavailable"); }
    const type = upstream.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
    const declared = Number(upstream.headers.get("Content-Length") ?? 0);
    if (!upstream.ok || type !== "image/png" || declared > MAX_LOGO_BYTES) return legacyError(c, "Logo not available.", 404, "logo_unavailable");
    const body = await upstream.arrayBuffer();
    if (body.byteLength === 0 || body.byteLength > MAX_LOGO_BYTES) return legacyError(c, "Logo not available.", 404, "logo_unavailable");

    const response = pngResponse(body);
    try { c.executionCtx.waitUntil(cache?.put(cacheKey, response.clone()) ?? Promise.resolve()); } catch { /* no execution context in tests */ }
    return response;
  });
