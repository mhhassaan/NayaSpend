import type { CSSProperties } from "react";
import { landingArt } from "./art";
import type { ChipLead, IconName } from "./content";

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");
/** Typed helper for custom properties in inline styles. */
export const vars = (v: Record<string, string | number>) => v as CSSProperties;

/** A generated clay icon tile. */
export function Glyph({ name }: { name: IconName }) {
  return <span className="gl ic"><img src={landingArt(`ic-${name}`)} alt="" width={176} height={176} loading="lazy" decoding="async" /></span>;
}

export function Ring() {
  return <svg className="mring" viewBox="0 0 40 40" aria-hidden="true"><circle className="t" cx="20" cy="20" r="15.9" pathLength="100" /><circle className="p" cx="20" cy="20" r="15.9" pathLength="100" /></svg>;
}

export function Check() {
  return <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3.2 7.4l2.4 2.4 5-5.4" /></svg>;
}

export function Plus() {
  return <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1v12M1 7h12" /></svg>;
}

export function Countdown() {
  return <span className="cd"><svg viewBox="0 0 20 20" aria-hidden="true"><circle className="k" cx="10" cy="10" r="7.5" /><circle className="a" cx="10" cy="10" r="7.5" pathLength="100" /></svg><b>2 days</b> left</span>;
}

export function NayaPayIcon() {
  return <span className="npi"><img src={landingArt("np-icon")} alt="" width={128} height={128} /></span>;
}

export function LogoMark({ light = false, size }: { light?: boolean; size?: number }) {
  return <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true"><path fill={light ? "#FCF9FB" : "#381D2A"} d="M29 8V20A13 13 0 1 0 44 35H56A25 25 0 1 1 29 8Z" /><path fill="#FF5018" d="M35 7A25 25 0 0 1 57 29H35Z" /><path fill="#FF5018" d="M29 27H37V35H29Z" /></svg>;
}

/** The small lead graphic of a result chip. */
export function ChipLeadView({ lead }: { lead: ChipLead }) {
  if ("icon" in lead) return <Glyph name={lead.icon} />;
  if ("npi" in lead) return <NayaPayIcon />;
  if ("ring" in lead) return <span className="mring-sm"><Ring /></span>;
  if ("date" in lead) return <span className="date sm"><small>{lead.date.month}</small>{lead.date.day}</span>;
  return <Countdown />;
}
