import { plural, rs, short } from "./model";

// Two totals on top: the month, and the next 14 days. Plain labels, no alarm.
export function Tiles({ month, isCur, paid, toPay, total, toPayN, winTotal, winN, from, to, windowDays }: {
  month: string;
  isCur: boolean;
  paid: number;
  toPay: number;
  total: number;
  toPayN: number;
  winTotal: number;
  winN: number;
  from: string;
  to: string;
  windowDays: number;
}) {
  return (
    <div className="bl-tiles">
      <div className="bl-tile">
        <span className="bl-label">{month} total{isCur ? "" : " (expected)"}</span>
        <span className="bl-tv">{rs(total)}</span>
        <span className="bl-ts">{isCur ? `${rs(paid)} paid · ${rs(toPay)} to go` : plural(toPayN, "bill", "bills")}</span>
      </div>
      <div className="bl-tile hot">
        <span className="bl-label">Next {windowDays} days</span>
        <span className="bl-tv">{rs(winTotal)}</span>
        <span className="bl-ts">{winN ? `${plural(winN, "bill", "bills")} · ${short(from)} to ${short(to)}` : "Nothing due until later"}</span>
      </div>
    </div>
  );
}
