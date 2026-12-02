import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { logosRoutes } from "../src/routes/logos";
import { extractLogoFileId, isValidLogoFileId, logoFileIdFromUrl } from "../src/adapters/nayapayLogo";
import { RAW_EMAILS } from "./fixtures/rawEmails";
import { loadRawEmail, getMessageFromJson, syntheticGmailJson } from "./helpers/gmailRaw";
import { seedUserAndSession } from "./helpers/authedRequest";

// No R2 binding by default (the real miniflare R2 locks sqlite files on Windows); the "R2 logo store" tests inject a fake.
const routeEnv = { ...env, LOGOS: undefined } as unknown as Parameters<typeof logosRoutes.request>[2];
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

describe("logo fileId extraction", () => {
  test.each([
    ["https://attachment.nayapay.com/fileUploader/get-view?fileId=UPLOAD_DIRECTORY/THIRDPARTY/ROUND/65f3.png", "UPLOAD_DIRECTORY/THIRDPARTY/ROUND/65f3.png"],
    ["https://attachment.nayapay.com:8443/fileUploader/get-view?fileId=UPLOAD_DIRECTORY/BANKICONS/ALFH.png", "UPLOAD_DIRECTORY/BANKICONS/ALFH.png"],
    ["https://attachment.nayapay.com:8443/fileUploader/download/UPLOAD_DIRECTORY/MERCHANT/ROUND/abc123.png", "UPLOAD_DIRECTORY/MERCHANT/ROUND/abc123.png"],
    ["https://attachment.nayapay.com/fileUploader/get-view?fileId=UPLOAD_DIRECTORY/DASHBOARDICONS/JAZZ.png&amp;v2", "UPLOAD_DIRECTORY/DASHBOARDICONS/JAZZ.png"],
  ])("normalises %s", (url, expected) => {
    expect(logoFileIdFromUrl(url)).toBe(expected);
  });

  test.each([
    "https://attachment.nayapay.com:8443/fileUploader/download/UPLOAD_DIRECTORY/EMAILASSETS/rebranding/np-logo.png",
    "https://evil.example.com/fileUploader/get-view?fileId=UPLOAD_DIRECTORY/BANKICONS/ALFH.png",
    "https://attachment.nayapay.com.evil.io/fileUploader/get-view?fileId=UPLOAD_DIRECTORY/BANKICONS/ALFH.png",
    "http://attachment.nayapay.com/fileUploader/get-view?fileId=UPLOAD_DIRECTORY/BANKICONS/ALFH.png",
    "https://attachment.nayapay.com/fileUploader/get-view?fileId=UPLOAD_DIRECTORY/BANKICONS/../../secret.png",
    "https://attachment.nayapay.com/other/path?fileId=UPLOAD_DIRECTORY/BANKICONS/ALFH.png",
    "not a url",
  ])("rejects %s", (url) => {
    expect(logoFileIdFromUrl(url)).toBeNull();
  });

  test("validation allowlist", () => {
    expect(isValidLogoFileId("UPLOAD_DIRECTORY/THIRDPARTY/ROUND/65f311f9ceddd17aaecc558e.png")).toBe(true);
    for (const bad of ["", "UPLOAD_DIRECTORY/../x.png", "UPLOAD_DIRECTORY/BANKICONS/a.jpg", "upload_directory/BANKICONS/a.png", "UPLOAD_DIRECTORY/bankicons/a.png",
      "UPLOAD_DIRECTORY/BANKICONS/a b.png", "UPLOAD_DIRECTORY/BANKICONS//a.png", "http://x/UPLOAD_DIRECTORY/BANKICONS/a.png", "UPLOAD_DIRECTORY/BANKICONS/a.png?x=1", "UPLOAD_DIRECTORY/BANKICONS/a.png\n", undefined, 5]) {
      expect(isValidLogoFileId(bad)).toBe(false);
    }
    expect(isValidLogoFileId(`UPLOAD_DIRECTORY/A/${"b".repeat(300)}.png`)).toBe(false);
  });

  test("category art means no specific logo; chrome images are ignored; the first merchant image wins", () => {
    const chrome = '<img src="https://attachment.nayapay.com:8443/fileUploader/download/UPLOAD_DIRECTORY/EMAILASSETS/rebranding/np-logo.png">';
    expect(extractLogoFileId(`${chrome}<img src="https://attachment.nayapay.com/fileUploader/get-view?fileId=UPLOAD_DIRECTORY/THIRDPARTY/CATEGORYIMAGES/FOOD.png">`)).toBeNull();
    expect(extractLogoFileId(`${chrome}<IMG alt="x" SRC='https://attachment.nayapay.com/fileUploader/get-view?fileId=UPLOAD_DIRECTORY/BANKICONS/UNIL.png'>`)).toBe("UPLOAD_DIRECTORY/BANKICONS/UNIL.png");
    expect(extractLogoFileId(chrome)).toBeNull();
    expect(extractLogoFileId("<p>no images</p>")).toBeNull();
  });

  test("from the redacted real emails: every transaction email yields its own logo, GO LAHORE (category art) and the failed notice yield none", async () => {
    expect((await loadRawEmail("spend-foodpanda")).logoFileId).toBe("UPLOAD_DIRECTORY/THIRDPARTY/ROUND/65dc46e6b0ec43633e964144.png");
    expect((await loadRawEmail("spend-openai-fx-1")).logoFileId).toBe("UPLOAD_DIRECTORY/THIRDPARTY/ROUND/65f311f9ceddd17aaecc558e.png");
    expect((await loadRawEmail("mtag-recharge")).logoFileId).toBe("UPLOAD_DIRECTORY/MERCHANT/ROUND/65604e0cadc06705cc46e27a.png");
    expect((await loadRawEmail("received-money")).logoFileId).toBe("UPLOAD_DIRECTORY/BANKICONS/UNIL.png");
    expect((await loadRawEmail("spend-pos-golahore")).logoFileId ?? null).toBeNull();
    expect((await loadRawEmail("failed-transaction")).logoFileId ?? null).toBeNull();
    expect((await loadRawEmail("bill-paid")).logoFileId).toBe("UPLOAD_DIRECTORY/MERCHANT/ROUND/5ecf8447a1bc536926c9d86c.png");
    expect((await loadRawEmail("traffic-challan")).logoFileId).toBe("UPLOAD_DIRECTORY/MERCHANT/ROUND/65a7abe5ebe50a24409df2f2.png");
    expect((await loadRawEmail("refund")).logoFileId ?? null).toBeNull(); // its only image is NayaPay chrome (EMAILASSETS)
    expect(Object.keys(RAW_EMAILS)).toHaveLength(15);
  });

  test("a plain-text-only message has no logo", async () => {
    const message = await getMessageFromJson(syntheticGmailJson({ subject: "You spent Rs. 5 at X", parts: [{ mime: "text/plain", text: "Amount Paid Rs. 5" }] }));
    expect(message.logoFileId).toBeNull();
  });
});

describe("GET /logos proxy", () => {
  let cookie: string;
  beforeEach(async () => {
    ({ cookie } = await seedUserAndSession(drizzle(env.DB)));
    vi.unstubAllGlobals();
    // The Workers cache is stubbed: real cache writes lock miniflare's sqlite files on Windows and break storage isolation.
    vi.stubGlobal("caches", { default: { match: async () => undefined, put: async () => undefined } });
  });
  const get = (query: string, auth: string | null = cookie) => logosRoutes.request(`/${query}`, { headers: auth ? { Cookie: auth } : {} }, routeEnv);
  const png = (headers: Record<string, string> = {}, status = 200, body: BodyInit = PNG) => new Response(body, { status, headers: { "Content-Type": "image/png", ...headers } });

  test("requires a session", async () => {
    expect((await get("?f=UPLOAD_DIRECTORY/BANKICONS/AUTH1.png", null)).status).toBe(401);
  });

  test("serves a valid logo from the fixed NayaPay host with long cache headers", async () => {
    const fetchSpy = vi.fn(async () => png());
    vi.stubGlobal("fetch", fetchSpy);
    const res = await get("?f=UPLOAD_DIRECTORY/THIRDPARTY/ROUND/ok1.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toContain("max-age=31536000");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect((fetchSpy.mock.calls[0] as unknown[])[0]).toBe("https://attachment.nayapay.com/fileUploader/get-view?fileId=UPLOAD_DIRECTORY/THIRDPARTY/ROUND/ok1.png");
  });

  test.each([
    "?f=UPLOAD_DIRECTORY/BANKICONS/../../etc.png", "?f=https://evil.example.com/a.png", "?f=UPLOAD_DIRECTORY/BANKICONS/a.jpg", "?f=", "",
    "?f=UPLOAD_DIRECTORY/BANKICONS/a.png%0d%0aHost:evil", "?f=UPLOAD_DIRECTORY/BANKICONS/a.png?x=1", "?f=EMAIL/ASSETS/a.png",
  ])("rejects %s with 400 and never calls upstream", async (query) => {
    const fetchSpy = vi.fn(async () => png());
    vi.stubGlobal("fetch", fetchSpy);
    expect((await get(query)).status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("404s when upstream is missing, not an image, too large, empty, or unreachable", async () => {
    const cases: [string, () => Promise<Response>][] = [
      ["miss", async () => png({}, 404)],
      ["html", async () => new Response("<html>", { headers: { "Content-Type": "text/html" } })],
      ["bigdecl", async () => png({ "Content-Length": String(500 * 1024) })],
      ["bigbody", async () => png({}, 200, new Uint8Array(300 * 1024))],
      ["empty", async () => png({}, 200, new Uint8Array(0))],
      ["down", async () => { throw new Error("network"); }],
    ];
    for (const [name, upstream] of cases) {
      vi.stubGlobal("fetch", vi.fn(upstream));
      const res = await get(`?f=UPLOAD_DIRECTORY/BANKICONS/FAIL_${name.toUpperCase()}.png`);
      expect(res.status, name).toBe(404);
    }
  });

  describe("R2 logo store", () => {
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => { pending.push(p); }, passThroughOnException() {} } as unknown as ExecutionContext;
    const getWith = (query: string, bindings: Record<string, unknown>) =>
      logosRoutes.request(`/${query}`, { headers: { Cookie: cookie } }, { ...(routeEnv as object), LOGOS: fakeR2, ...bindings } as typeof routeEnv, ctx);
    // In-memory R2 stand-in (miniflare's R2 sqlite files lock on Windows and break storage isolation).
    const store = new Map<string, { body: ArrayBuffer; contentType?: string }>();
    const fakeR2 = {
      get: async (k: string) => { const o = store.get(k); return o ? { arrayBuffer: async () => o.body, httpMetadata: { contentType: o.contentType } } : null; },
      head: async (k: string) => (store.has(k) ? {} : null),
      put: async (k: string, v: ArrayBuffer | Uint8Array | string, o?: { httpMetadata?: { contentType?: string } }) => {
        store.set(k, { body: typeof v === "string" ? new TextEncoder().encode(v).buffer as ArrayBuffer : (v instanceof Uint8Array ? v.slice().buffer : v), contentType: o?.httpMetadata?.contentType });
      },
    };
    beforeEach(() => { store.clear(); });
    const settle = async () => { await Promise.all(pending.splice(0)); };

    test("an R2 hit is served without calling upstream", async () => {
      const id = "UPLOAD_DIRECTORY/THIRDPARTY/ROUND/r2hit.png";
      await fakeR2.put(id, PNG);
      const fetchSpy = vi.fn(async () => png());
      vi.stubGlobal("fetch", fetchSpy);
      const res = await getWith(`?f=${id}`, {});
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("image/png");
      expect(res.headers.get("Cache-Control")).toContain("max-age=31536000");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    test("an R2 miss with upstream ok stores the logo and serves it", async () => {
      const id = "UPLOAD_DIRECTORY/THIRDPARTY/ROUND/r2store.png";
      vi.stubGlobal("fetch", vi.fn(async () => png()));
      const res = await getWith(`?f=${id}`, {});
      expect(res.status).toBe(200);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
      await settle();
      const stored = await fakeR2.get(id);
      expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(PNG);
      expect(stored!.httpMetadata.contentType).toBe("image/png");
    });

    test("an upstream failure records a missing/ marker and returns 404", async () => {
      const id = "UPLOAD_DIRECTORY/THIRDPARTY/ROUND/r2gone.png";
      vi.stubGlobal("fetch", vi.fn(async () => png({}, 403)));
      const res = await getWith(`?f=${id}`, {});
      expect(res.status).toBe(404);
      await settle();
      expect(await fakeR2.head(`missing/${id}`)).not.toBeNull();
      expect(await fakeR2.head(id)).toBeNull();
    });

    test("a failing R2 never breaks the request", async () => {
      const broken = { get: async () => { throw new Error("r2 down"); }, put: async () => { throw new Error("r2 down"); } };
      vi.stubGlobal("fetch", vi.fn(async () => png()));
      expect((await getWith("?f=UPLOAD_DIRECTORY/THIRDPARTY/ROUND/r2broken.png", { LOGOS: broken })).status).toBe(200);
      vi.stubGlobal("fetch", vi.fn(async () => png({}, 404)));
      expect((await getWith("?f=UPLOAD_DIRECTORY/THIRDPARTY/ROUND/r2broken2.png", { LOGOS: broken })).status).toBe(404);
      await settle();
    });

    test("without the LOGOS binding it behaves as before", async () => {
      const fetchSpy = vi.fn(async () => png());
      vi.stubGlobal("fetch", fetchSpy);
      const res = await getWith("?f=UPLOAD_DIRECTORY/THIRDPARTY/ROUND/nobinding.png", { LOGOS: undefined });
      expect(res.status).toBe(200);
      expect(fetchSpy).toHaveBeenCalledOnce();
    });

    test("an invalid id never touches R2", async () => {
      const bucket = { get: vi.fn(), put: vi.fn() };
      expect((await getWith("?f=UPLOAD_DIRECTORY/BANKICONS/../../etc.png", { LOGOS: bucket })).status).toBe(400);
      expect(bucket.get).not.toHaveBeenCalled(); expect(bucket.put).not.toHaveBeenCalled();
    });
  });

  test("does not follow redirects off the fixed host", async () => {
    const fetchSpy = vi.fn(async () => png());
    vi.stubGlobal("fetch", fetchSpy);
    await get("?f=UPLOAD_DIRECTORY/BANKICONS/REDIR.png");
    expect((fetchSpy.mock.calls[0] as unknown[])[1]).toMatchObject({ redirect: "error" });
  });
});

test("the transactions API returns logoFileId", async () => {
  const { transactionsRoutes } = await import("../src/routes/transactions");
  const { transactions } = await import("../src/db/schema");
  const db = drizzle(env.DB);
  const { userId, cookie } = await seedUserAndSession(db);
  await db.insert(transactions).values({ userId, amount: -100, date: "2026-11-27", vendorRaw: "X", vendorNormalized: "x", category: "Uncategorized", source: "gmail_email", provenance: "{}", reviewStatus: "committed", logoFileId: "UPLOAD_DIRECTORY/BANKICONS/ALFH.png" });
  const res = await transactionsRoutes.request("/", { headers: { Cookie: cookie } }, env as unknown as Parameters<typeof transactionsRoutes.request>[2]);
  expect(((await res.json()) as { logoFileId: string }[])[0].logoFileId).toBe("UPLOAD_DIRECTORY/BANKICONS/ALFH.png");
});
