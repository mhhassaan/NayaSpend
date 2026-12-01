// Merchant/service logos NayaPay embeds in its receipt HTML. They are shared
// static assets (not user-specific), identified by a "fileId" such as
// UPLOAD_DIRECTORY/THIRDPARTY/ROUND/<id>.png. We keep only the validated fileId;
// the browser never talks to NayaPay (see routes/logos.ts, a fixed-host proxy).

/** The single shape accepted anywhere a fileId is stored or fetched. */
const LOGO_FILE_ID = /^UPLOAD_DIRECTORY\/[A-Z0-9_/]+\/[A-Za-z0-9_.-]+\.png$/;

export function isValidLogoFileId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200 && LOGO_FILE_ID.test(value) && !value.includes("..") && !value.includes("//");
}

// Generic category art, not a merchant: the app shows its own placeholder.
const NO_SPECIFIC_LOGO = /^UPLOAD_DIRECTORY\/THIRDPARTY\/CATEGORYIMAGES\//;

/** Normalises one image URL to a fileId, or null if it is not a NayaPay merchant logo. */
export function logoFileIdFromUrl(rawUrl: string): string | null {
  let url: URL;
  try { url = new URL(rawUrl.replace(/&amp;/g, "&").trim()); } catch { return null; }
  if (url.protocol !== "https:" || url.hostname !== "attachment.nayapay.com") return null;
  let id: string | null = null;
  if (url.pathname === "/fileUploader/get-view") {
    id = url.searchParams.get("fileId");
  } else if (url.pathname.startsWith("/fileUploader/download/")) {
    id = decodeURIComponent(url.pathname.slice("/fileUploader/download/".length));
  }
  if (!id) return null;
  id = id.replace(/&.*$/, ""); // NayaPay appends cache markers such as "&v2"
  if (/^UPLOAD_DIRECTORY\/EMAILASSETS\//.test(id)) return null; // fixed NayaPay chrome
  return isValidLogoFileId(id) ? id : null;
}

/** The one merchant logo in a receipt's HTML, or null (none, only category art, or ambiguous-by-absence). */
export function extractLogoFileId(html: string): string | null {
  for (const match of html.matchAll(/<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    const id = logoFileIdFromUrl(match[1]);
    if (!id) continue;
    return NO_SPECIFIC_LOGO.test(id) ? null : id;
  }
  return null;
}
