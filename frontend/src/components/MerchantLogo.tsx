import { useEffect, useState, type ReactNode } from "react";
import { API_BASE } from "../api/base";
import "./MerchantLogo.css";

// A transaction's real merchant logo, served by our own /logos proxy (never
// straight from nayapay.com). The session cookie is SameSite=None and the API
// is a separate origin in production, so a plain <img src> would lose the
// cookie wherever third-party cookies are blocked. We fetch the PNG with
// credentials instead and show it from an object URL, cached per fileId so each
// logo is downloaded once per session.
//
// `children` is the existing icon: it stays on screen while the logo loads, when
// there is no logo, and if the fetch fails -- so the row never shifts or breaks.

const ready = new Map<string, string>();          // fileId -> object URL
const inflight = new Map<string, Promise<string | null>>();

export function logoUrl(fileId: string): string {
  return `${API_BASE}/logos?f=${encodeURIComponent(fileId).replace(/%2F/g, "/")}`;
}

function load(fileId: string): Promise<string | null> {
  const hit = ready.get(fileId);
  if (hit) return Promise.resolve(hit);
  let p = inflight.get(fileId);
  if (!p) {
    p = fetch(logoUrl(fileId), { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) return null;
        const blob = await r.blob();
        if (!blob.size) return null;
        const url = URL.createObjectURL(blob);
        ready.set(fileId, url);
        return url;
      })
      .catch(() => null)
      .finally(() => { inflight.delete(fileId); });
    inflight.set(fileId, p);
  }
  return p;
}

/** Test hook: forget cached logos. */
export function resetLogoCache() {
  ready.forEach((u) => URL.revokeObjectURL(u));
  ready.clear();
  inflight.clear();
}

type Props = { fileId?: string | null; children: ReactNode; className?: string };

export function MerchantLogo({ fileId, children, className }: Props) {
  const [state, setState] = useState<{ id: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!fileId || ready.has(fileId)) return;
    let live = true;
    load(fileId).then((url) => { if (live) setState({ id: fileId, url }); });
    return () => { live = false; };
  }, [fileId]);

  if (!fileId) return <>{children}</>;
  const url = ready.get(fileId) ?? (state?.id === fileId ? state.url : null);
  if (!url) return <>{children}</>;
  return (
    <span className={`ml${className ? ` ${className}` : ""}`}>
      <img src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setState({ id: fileId, url: null })} />
    </span>
  );
}
