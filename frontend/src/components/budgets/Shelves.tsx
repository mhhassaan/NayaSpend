import type { KeyboardEvent } from "react";
import { leftText, niceUp, rsx, shelfList, type Plan, type View } from "./model";
import { Spot, Tile } from "./parts";

// Level 1 of the page: three shelves side by side (Needs a look, On track, Not used yet), so one glance across tells
// the month. A card is a tile, a name and one number: what is left, or how much over. Only "over" gets a colour.

export function ShelfCard({ plan, onOpen }: { plan: Plan; onOpen: (plan: Plan) => void }) {
  const L = leftText(plan);
  return (
    <button type="button" className="bd-cr" data-plan-id={plan.id} data-status={plan.status} aria-label={`${plan.category}, ${L.n} ${L.t}`} onClick={() => onOpen(plan)}>
      <Tile category={plan.category} />
      <span className="bd-cm"><b>{plan.category}</b></span>
      <span className="bd-got"><b>{L.n}</b><small>{L.t}</small></span>
    </button>
  );
}

export function UnplannedChips({ view, onMake }: { view: View; onMake: (category: string, amount: string) => void }) {
  return (
    <div className="bd-lo">
      <p className="bd-sh">Not in a plan</p>
      <div className="bd-chips">
        {view.unplanned.map((u) => (
          <button key={u.category} type="button" className="bd-chip bd-lc" aria-label={`Make a plan for ${u.category}`} onClick={() => onMake(u.category, String(niceUp(u.total) / 100))}>
            <span className="cn">{u.category}</span>
            <small>{rsx(u.total)}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Shelves({ view, onOpen, onMake }: { view: View; onOpen: (plan: Plan) => void; onMake: (category: string, amount: string) => void }) {
  // Arrow keys step through the cards in reading order.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const k = ({ ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    if (!k) return;
    const cards = [...e.currentTarget.querySelectorAll<HTMLElement>(".bd-cr")];
    const i = cards.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    cards[Math.max(0, Math.min(cards.length - 1, i + k))].focus();
  };
  return (
    <div className="bd-shelves" onKeyDown={onKeyDown}>
      {shelfList(view).map((s) => (
        <section key={s.key} className={`bd-shelf ${s.key}`} aria-label={s.title}>
          <header className="bd-sh-head">
            <div className="bd-sh-t"><h2>{s.title}</h2><p>{s.summary}</p></div>
            <Spot name={s.art} className="bd-sh-art" />
          </header>
          <div className="bd-sh-body">
            {s.plans.length
              ? s.plans.map((p) => <ShelfCard key={p.id} plan={p} onOpen={onOpen} />)
              : <div className="bd-le0"><Spot name={s.emptyArt} /><p>{s.emptyText}</p></div>}
            {s.key === "unused" && view.unplanned.length > 0 && <UnplannedChips view={view} onMake={onMake} />}
          </div>
        </section>
      ))}
    </div>
  );
}
