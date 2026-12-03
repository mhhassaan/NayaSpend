import { landingArt } from "../landing/art";
import { MerchantLogo } from "../MerchantLogo";
import { artFor } from "./model";

/** The tile for a bill: the biller's real logo when the bill came from a NayaPay notice, else the illustration picked from its vendor name. */
export function BillArt({ vendor, logoFileId, className = "" }: { vendor: string; logoFileId?: string | null; className?: string }) {
  const src = landingArt(artFor(vendor));
  return (
    <span className={`bl-art ${className}`.trim()}>
      <MerchantLogo fileId={logoFileId}>{src && <img src={src} alt="" draggable={false} />}</MerchantLogo>
    </span>
  );
}

/** The small note on a bill that was created from a NayaPay bill email. */
export function FoundInEmail({ className = "" }: { className?: string }) {
  return <span className={`bl-found ${className}`.trim()}><MailIcon /><span>Found in your email</span></span>;
}

/** Loose illustration (empty states). */
export function Spot({ name, className }: { name: string; className?: string }) {
  const src = landingArt(name);
  return src ? <img className={className} src={src} alt="" draggable={false} /> : null;
}

const svg = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
export const CheckIcon = () => <svg {...svg} width="22" height="22" strokeWidth="2.4"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
export const ChevronIcon = () => <svg {...svg} width="18" height="18" strokeWidth="2"><path d="M9 6l6 6-6 6" /></svg>;
export const BackIcon = () => <svg {...svg} width="18" height="18" strokeWidth="2"><path d="M15 6l-6 6 6 6" /></svg>;
export const CloseIcon = () => <svg {...svg} width="20" height="20" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" /></svg>;
export const PlusIcon = () => <svg {...svg} width="18" height="18" strokeWidth="2.4"><path d="M12 5v14M5 12h14" /></svg>;
export const MailIcon = () => <svg {...svg} width="16" height="16" strokeWidth="2"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M4 7l8 6 8-6" /></svg>;
