import { landingArt } from "../landing/art";
import { categoryTile, type Seg } from "./model";

/** A sentence with its figures highlighted. */
export function Say({ s }: { s: Seg[] }) {
  return <>{s.map((x, i) => (typeof x === "string" ? x : <b key={i} className={`hl${x.bad ? " bad" : ""}`}>{x.hl}</b>))}</>;
}

/** The illustrated tile for a category. */
export function Tile({ category, className = "" }: { category: string; className?: string }) {
  const src = landingArt(categoryTile(category));
  return <span className={`bd-art ${className}`.trim()}>{src && <img src={src} alt="" draggable={false} />}</span>;
}

/** Loose illustration (shelf art, empty states). */
export function Spot({ name, className }: { name: string; className?: string }) {
  const src = landingArt(name);
  return src ? <img className={className} src={src} alt="" draggable={false} /> : null;
}

export const Chevron = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
);
export const BackIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
);
export const CloseIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
);
export const SwapIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 7h11l-3-3M17 17H6l3 3" /></svg>
);
export const DotsIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
);
export const MailIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M4 7l8 6 8-6" /></svg>
);
