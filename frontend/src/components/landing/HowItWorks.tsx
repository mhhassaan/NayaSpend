import { landingArt } from "./art";
import { useSeen } from "./hooks";
import { Reveal } from "./Reveal";
import { cx } from "./primitives";

const STEPS_VIEW: IntersectionObserverInit = { threshold: .5 };

/** Same three cards as before; the content is just the step: one icon, one title, one line (round 3, draft P1). */
const STEPS = [
  { icon: "ic-inbox", title: "Connect Gmail", text: "Read-only, and about a minute." },
  { icon: "ic-wallet", title: "We read the emails", text: "Captured and sorted as they arrive." },
  { icon: "ic-cal", title: "Open your month", text: "Your numbers, ready to read." },
] as const;

export function HowItWorks() {
  const [steps, go] = useSeen<HTMLDivElement>(STEPS_VIEW);
  return <div className="wrap"><section className="how" id="how" aria-labelledby="how-title">
    <Reveal as="h2" className="sh" id="how-title">Up and running in three steps.</Reveal>
    <div ref={steps} className={cx("steps", go && "go")}>
      <div className="ln"><b /></div><div className="ln"><b /></div>
      {STEPS.map((s, i) => <Reveal key={s.title} className="step" delay={i * 90}>
        <span className="n">{i + 1}</span>
        <img className="si" src={landingArt(s.icon)} alt="" width={56} height={56} loading="lazy" decoding="async" />
        <h3>{s.title}</h3><p>{s.text}</p>
      </Reveal>)}
    </div>
    <Reveal as="p" className="alt">No Gmail? <b>Upload a statement CSV</b> or <b>log a purchase by hand</b>. The rest works the same.</Reveal>
  </section></div>;
}
