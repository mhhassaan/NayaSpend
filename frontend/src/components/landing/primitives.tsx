import type { CSSProperties } from "react";

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");
/** Typed helper for custom properties in inline styles. */
export const vars = (v: Record<string, string | number>) => v as CSSProperties;

export function Check() {
  return <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3.2 7.4l2.4 2.4 5-5.4" /></svg>;
}

export function Plus() {
  return <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1v12M1 7h12" /></svg>;
}

export function LogoMark({ light = false, size }: { light?: boolean; size?: number }) {
  return <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true"><path fill={light ? "#FCF9FB" : "#381D2A"} d="M29 8V20A13 13 0 1 0 44 35H56A25 25 0 1 1 29 8Z" /><path fill="#FF5018" d="M35 7A25 25 0 0 1 57 29H35Z" /><path fill="#FF5018" d="M29 27H37V35H29Z" /></svg>;
}
