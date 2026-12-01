import { landingArt } from "./art";
import { Reveal } from "./Reveal";
import "./Trust.css";

/** The Gmail worry, answered in three single-accent cards (round 3, draft P2). */
const CARDS = [
  { tone: "a", title: "Read-only Gmail.", text: "NayaSpend can read your NayaPay emails. It cannot send, edit or delete anything.", art: "how-1", w: 535, h: 420 },
  { tone: "b", title: "NayaPay emails only.", text: "Everything else in your inbox is ignored. NayaSpend is independent and not affiliated with NayaPay.", art: "how-2", w: 469, h: 420 },
  { tone: "c", title: "Yours to take.", text: "Export everything as CSV or JSON, disconnect Gmail, or delete your data any time.", art: "tour-6", w: 664, h: 560 },
] as const;

export function Trust() {
  return <div className="wrap"><section className="trust" id="security" aria-labelledby="trust-title">
    <Reveal as="h2" className="sh" id="trust-title">Your inbox stays yours.</Reveal>
    <Reveal as="p" className="sl" delay={60}>The biggest worry about connecting Gmail, answered in three cards.</Reveal>
    <Reveal as="ul" className="tr3" delay={100}>
      {CARDS.map(c => <li key={c.title} className={c.tone}>
        <div><h3>{c.title}</h3><p>{c.text}</p></div>
        <img src={landingArt(c.art)} alt="" width={c.w} height={c.h} loading="lazy" decoding="async" />
      </li>)}
    </Reveal>
  </section></div>;
}
