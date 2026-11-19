import { useState } from "react";
import { landingArt } from "./art";
import { BENTO, type BentoArt, type BentoTile } from "./content";
import { stagger, useSeen } from "./hooks";
import { Reveal } from "./Reveal";
import { Check, Countdown, cx, Glyph, Plus, vars } from "./primitives";

const GRID_VIEW: IntersectionObserverInit = { rootMargin: "0px 0px -8% 0px" };

function TileArt({ art, title }: { art: BentoArt; title: string }) {
  if ("image" in art) return <div className="ta"><img src={landingArt(art.image)} alt="" width={art.image === "capture-tall" ? 720 : 512} height={art.image === "capture-tall" ? 960 : 512} loading="lazy" decoding="async" /></div>;
  if (art.kind === "subs") return <div className="ta"><div className="subrow"><div><Glyph name="stream" /><b>Streaming</b><span>4 Dec</span></div><div><Glyph name="phone" /><b>Phone plan</b><span>19 Dec</span></div><div><Glyph name="cloud" /><b>Storage</b><span>22 Dec</span></div></div></div>;
  if (art.kind === "trial") return <div className="ta"><div className="trialrow"><div className="tr1"><Glyph name="stream" /><div><b>Streaming trial</b><span>Ends 21 Nov</span></div><Countdown /></div><div className="cdbar"><i /></div><small>Day 5 of 7</small></div></div>;
  return <div className="live" aria-label={title}><svg className="ring" viewBox="0 0 40 40" aria-hidden="true"><circle className="t" cx="20" cy="20" r="15.9" pathLength="100" /><circle className="p" cx="20" cy="20" r="15.9" pathLength="100" /></svg><div><b>62%</b><small>of the food plan</small></div></div>;
}

function Tile({ tile, index, seen, open, onToggle }: { tile: BentoTile; index: number; seen: boolean; open: boolean; onToggle: () => void }) {
  const { title, desc, art, facts, more, size, bar } = tile;
  return <article className={cx("tile rv", size, seen && "in seen")} data-open={more ? String(open) : undefined} style={vars({ "--delay": stagger(index) })}>
    <TileArt art={art} title={title} />
    {size === "full" ? <div>{body()}</div> : body()}
  </article>;

  function body() {
    return <>
      <h3>{title}</h3>
      <p className="d">{desc}</p>
      {bar && <div className="bar"><i /></div>}
      <ul className="tf">{facts.map(f => <li key={f}><Check />{f}</li>)}</ul>
      {more && <>
        <button type="button" aria-expanded={open} onClick={onToggle}><span className="pm"><Plus /></span>Explore the details</button>
        <div className="more"><div><h4>{more.title}</h4><p>{more.text}</p><ul>{more.bullets.map(b => <li key={b}><Check />{b}</li>)}</ul></div></div>
      </>}
    </>;
  }
}

export function Bento() {
  const [grid, seen] = useSeen<HTMLDivElement>(GRID_VIEW);
  const [open, setOpen] = useState<number | null>(null);
  return <section className="bento-sec" id="toolkit"><div className="wrap">
    <Reveal as="h2" className="sh">Everything in one place.</Reveal>
    <Reveal as="p" className="sl" delay={70}>Tap a tile for the details.</Reveal>
    {/* the whole grid arrives together, so no tile shows up late */}
    <div ref={grid} className="bento">
      {BENTO.map((tile, i) => <Tile key={tile.title} tile={tile} index={i} seen={seen} open={open === i} onToggle={() => setOpen(o => (o === i ? null : i))} />)}
    </div>
  </div></section>;
}
