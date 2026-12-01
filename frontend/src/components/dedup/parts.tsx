import { MerchantLogo } from "../MerchantLogo";
import { useEffect, useState } from "react";
import { Art } from "../draft";
import { categoryArt } from "../dashboard/model";

// Small pieces shared by the Dedup Review components.

/**
 * The tile at the start of a row. Today it is the same category art the Transactions page uses; swapping it for the
 * merchant logo component later means changing this one file. `vendor` is passed along for that.
 */
/** The merchant logo from the NayaPay email when there is one; the category art otherwise (and while it loads). */
export function RowIcon({ category, logoFileId, className = "" }: { vendor: string; category: string; logoFileId?: string | null; className?: string }) {
  return <span className={`dd-art ${className}`.trim()}><MerchantLogo fileId={logoFileId}><Art name={categoryArt(category)} /></MerchantLogo></span>;
}

const svg = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
export const CheckIcon = ({ size = 20, weight = 2.4 }: { size?: number; weight?: number }) => <svg {...svg} width={size} height={size} strokeWidth={weight}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
export const MailIcon = () => <svg {...svg} width="16" height="16" strokeWidth="2"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M4 8l8 6 8-6" /></svg>;
export const FileIcon = () => <svg {...svg} width="16" height="16" strokeWidth="2"><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5M10 13h6M10 17h6" /></svg>;
export const UndoIcon = () => <svg {...svg} width="18" height="18" strokeWidth="2"><path d="M9 8H5V4" /><path d="M5 8a8 8 0 1 1-1.5 6" /></svg>;
export const AlertIcon = () => <svg {...svg} width="30" height="30" strokeWidth="2.2"><path d="M12 7v6M12 17v.01" /><circle cx="12" cy="12" r="9" /></svg>;

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function Digit({ d }: { d: string }) {
  // First paint shows 0 and rolls to the digit on the next frame; after that every change is a transition.
  const [live, setLive] = useState(false);
  useEffect(() => {
    const r = requestAnimationFrame(() => setLive(true));
    return () => cancelAnimationFrame(r);
  }, []);
  return (
    <span className="dd-rd">
      <b className="dd-rz" aria-hidden="true">0</b>
      <span className="dd-strip" style={{ ["--d" as string]: live ? d : "0" }}>{DIGITS.map((n) => <i key={n}>{n}</i>)}</span>
    </span>
  );
}

/**
 * A number whose digits roll to their new value (transform only). Columns are keyed from the right, so a digit keeps its
 * column as the number grows. The accessible name is the plain text, so a screen reader hears "8,412", not ten digits.
 */
export function Roll({ value }: { value: string }) {
  const chars = [...value];
  return (
    <span className="dd-roll" role="img" aria-label={value}>
      {chars.map((c, i) => {
        const col = chars.length - 1 - i, digit = /\d/.test(c);
        return digit ? <Digit key={`${col}d`} d={c} /> : <span key={`${col}k`} className="dd-rk">{c}</span>;
      })}
    </span>
  );
}
