import type { CSSProperties } from "react";
import { plural, ringOf, type Row } from "./model";

// The days-left ring: fills as the trial runs down, turns red inside three days, "?" when the length is unknown.
export function Ring({ s, big = false }: { s: Row; big?: boolean }) {
  const { left, p, soon } = ringOf(s);
  const label = left == null ? "?" : Math.max(0, left);
  return (
    <span
      className={`sp-ring${big ? " sp-big" : ""}${soon ? " sp-soon" : ""}${left == null ? " sp-q" : ""}`}
      style={{ "--c": 97.4, "--p": p.toFixed(3) } as CSSProperties}
      role="img"
      aria-label={left == null ? "Trial length unknown" : `${plural(Math.max(0, left), "day", "days")} left`}
    >
      <svg viewBox="0 0 36 36" aria-hidden="true"><circle className="sp-tr" cx="18" cy="18" r="15.5" /><circle className="sp-pr" cx="18" cy="18" r="15.5" /></svg>
      {big ? <em>{label}</em> : label}
    </span>
  );
}
