import { useEffect, useRef, useState } from "react";
import { compact, rs, type Plan, type View } from "./model";

// Cumulative spending by day against the even line, with a today marker and (this month only) a dotted estimate.
export function PaceChart({ plan, view, series }: { plan: Plan; view: View; series: (number | null)[] }) {
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(480);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => { if (el.clientWidth > 0) setWidth(Math.max(240, Math.round(el.clientWidth))); };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const W = width, H = W < 420 ? 188 : 224;
  const { limit: lim, spent } = plan;
  const { cur, day, dim } = view;
  const proj = cur && day < dim && spent > 0 ? plan.projected : null;
  const ymax = Math.max(lim, spent, proj ?? 0, 100) * 1.1;
  const lw = Math.max(26, compact(Math.max(lim, spent)).length * 7 + 12);
  const m = { l: lw, r: 14, t: 12, b: 28 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const x = (d: number) => m.l + (pw * d) / dim;
  const y = (c: number) => m.t + ph - (ph * Math.min(c, ymax)) / ymax;
  const pts: [number, number][] = [];
  series.forEach((c, d) => { if (c != null) pts.push([x(d), y(c)]); });
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("");
  const last = pts[pts.length - 1] ?? [x(0), y(0)];
  const area = `${line}L${last[0].toFixed(1)} ${y(0)}L${x(0)} ${y(0)}Z`;
  let ticks = [1, 8, 15, 22, dim].filter((d, i, a) => a.indexOf(d) === i);
  if (cur) ticks = ticks.filter((d) => Math.abs(x(d) - x(day)) > 40);
  const todayX = x(day), anchorEnd = todayX > W - 56;
  const ly = y(lim);
  const py = proj != null ? y(proj) : 0;
  const label = `Cumulative spending in ${plan.category} by day: ${rs(spent)} of ${rs(lim)}${cur ? ` by day ${day} of ${dim}` : ""}${proj != null ? `, about ${rs(proj)} by the end of the month (an estimate)` : ""}.`;
  return (
    <div className="bd-pcw" ref={host} data-over={plan.status === "over"}>
      <svg className="bd-pc" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={label}>
        <line className="grid" x1={m.l} x2={W - m.r} y1={y(0)} y2={y(0)} />
        <line className="lim" x1={m.l} x2={W - m.r} y1={ly.toFixed(1)} y2={ly.toFixed(1)} />
        {Math.abs(ly - y(0)) > 14 && <text className="ax" x={m.l - 6} y={y(0) + 4} textAnchor="end">0</text>}
        <text className="ax" x={m.l - 6} y={(ly + 4).toFixed(1)} textAnchor="end">{compact(lim)}</text>
        <path className="even" d={`M${x(0)} ${y(0)}L${x(dim)} ${ly.toFixed(1)}`} />
        <path className="area" d={area} />
        <path className="spent" d={line} />
        {cur && (
          <>
            <line className="today" x1={todayX.toFixed(1)} x2={todayX.toFixed(1)} y1={m.t} y2={y(0)} />
            <text className="ax now" x={todayX.toFixed(1)} y={H - 8} textAnchor={anchorEnd ? "end" : "middle"}>Today</text>
            <circle className="dot" cx={todayX.toFixed(1)} cy={y(spent).toFixed(1)} r="4.5" />
          </>
        )}
        {proj != null && (
          <>
            <path className="proj" d={`M${todayX.toFixed(1)} ${y(spent).toFixed(1)}L${x(dim).toFixed(1)} ${py.toFixed(1)}`} />
            <circle className="pdot" cx={x(dim).toFixed(1)} cy={py.toFixed(1)} r="3.5" />
            <text className="pl" x={x(dim).toFixed(1)} y={(py < m.t + 16 ? py + 17 : py - 8).toFixed(1)} textAnchor="end">about {rs(proj)}</text>
          </>
        )}
        {ticks.map((d) => (
          <text key={d} className="ax" x={x(d).toFixed(1)} y={H - 8} textAnchor={d === dim ? "end" : d === 1 ? "start" : "middle"}>{d}</text>
        ))}
      </svg>
    </div>
  );
}

export function PaceLegend({ show }: { show: boolean }) {
  return (
    <ul className="bd-legend">
      <li><i className="k spent" />Spent so far</li>
      <li><i className="k even" />Even pace to the limit</li>
      {show && <li><i className="k proj" />Estimate for month end</li>}
    </ul>
  );
}
