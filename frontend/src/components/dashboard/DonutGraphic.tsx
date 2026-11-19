import { colors, type Category } from "./model";
import { formatCents } from "../../utils/money";
type Props = {
  categories: Category[];
  total: number;
  active: string | null;
  hover: string | null;
  onHover: (category: string | null) => void;
  onSelect: (category: string) => void;
};
export function DonutGraphic({
  categories,
  total,
  active,
  hover,
  onHover,
  onSelect
}: Props) {
  let offset = 0;
  const slices = categories.map((category, index) => {
    const share = category.totalCents / total;
    const start = offset;
    offset += share;
    const angle = (start + share / 2) * Math.PI * 2 - Math.PI / 2;
    return {
      ...category,
      index,
      share,
      start,
      x: 250 + Math.cos(angle) * 111,
      y: 150 + Math.sin(angle) * 111,
      right: Math.cos(angle) >= 0
    };
  });
  // Direct callouts follow the true slice angles; the complete list stays below.
  const labels = slices.slice(0, 6).map(s => ({
    ...s,
    labelY: s.y
  }));
  for (const right of [true, false]) {
    const side = labels.filter(s => s.right === right).sort((a, b) => a.y - b.y);
    side.forEach((s, i) => {
      s.labelY = Math.min(275 - (side.length - i - 1) * 44, Math.max(28 + i * 44, s.y, i ? side[i - 1].labelY + 44 : 0));
    });
  }
  return <svg className="ns-donut" viewBox="0 0 500 300" role="group" aria-label={`Category spending: ${formatCents(total)} across ${categories.length} categories`}>
 <g transform="rotate(-90 250 150)">{slices.map(s => <circle key={s.category} cx="250" cy="150" r="93" fill="none" stroke={colors[s.index % colors.length]} strokeWidth="34" pathLength="100" strokeDasharray={`${s.share * 100} ${100 - s.share * 100}`} strokeDashoffset={-s.start * 100} opacity={hover && hover !== s.category ? .25 : 1} role="button" tabIndex={0} aria-label={`${s.category}: ${formatCents(s.totalCents)}, ${Math.round(s.share * 100)} percent`} aria-pressed={active === s.category} onMouseEnter={() => onHover(s.category)} onMouseLeave={() => onHover(null)} onClick={() => onSelect(s.category)} onKeyDown={e => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(s.category);
        }
      }}><title>{s.category}</title></circle>)}</g>
 <text x="250" y="145" textAnchor="middle" className="ns-donut-total">{formatCents(total)}</text><text x="250" y="168" textAnchor="middle">total spent</text>
 {labels.map(s => <g key={s.category} aria-hidden="true" opacity={hover && hover !== s.category ? .3 : 1}><path d={`M${s.x},${s.y} L${s.right ? 375 : 125},${s.labelY} H${s.right ? 490 : 10}`} fill="none" stroke={colors[s.index % colors.length]} strokeWidth="1" /><text x={s.right ? 490 : 10} y={s.labelY - 6} textAnchor={s.right ? "end" : "start"}>{s.category.length > 17 ? `${s.category.slice(0, 16)}…` : s.category}</text><text x={s.right ? 490 : 10} y={s.labelY + 15} textAnchor={s.right ? "end" : "start"}>{Math.round(s.share * 100)}%</text></g>)}
 </svg>;
}
