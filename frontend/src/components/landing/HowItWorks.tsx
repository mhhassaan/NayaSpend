import type { ReactNode } from "react";
import { useSeen } from "./hooks";
import { Reveal } from "./Reveal";
import { Countdown, cx, Glyph } from "./primitives";

const STEPS_VIEW: IntersectionObserverInit = { threshold: .5 };

function Step({ n, delay, title, text, children }: { n: number; delay: number; title: string; text: string; children: ReactNode }) {
  return <Reveal className="step" delay={delay}><span className="n">{n}</span><h3>{title}</h3><p>{text}</p><div className="mini">{children}</div></Reveal>;
}

export function HowItWorks() {
  const [steps, go] = useSeen<HTMLDivElement>(STEPS_VIEW);
  return <div className="wrap"><section className="how" id="how" aria-labelledby="how-title">
    <Reveal as="h2" className="sh" id="how-title">Up and running in three steps.</Reveal>
    <div ref={steps} className={cx("steps", go && "go")}>
      <div className="ln"><b /></div><div className="ln"><b /></div>
      <Step n={1} delay={0} title="Connect Gmail" text="Read-only, and about a minute.">
        <div className="r"><Glyph name="wallet" /><b>NayaPay</b><span className="pill">Read-only</span></div>
        <div className="r"><Glyph name="inbox" /><b>Everything else</b><span className="pill">Ignored</span></div>
        <div className="lock"><Glyph name="lock" />Cannot send or delete</div>
      </Step>
      <Step n={2} delay={90} title="We read the emails" text="Captured and sorted as they arrive.">
        <div className="r"><Glyph name="cafe" /><b>Coffee and lunch</b><span>Rs 850</span></div>
        <div className="r"><Glyph name="ride" /><b>Ride</b><span>Rs 640</span></div>
        <div className="r"><Glyph name="phone" /><b>Phone plan</b><span className="pill o">Subscription</span></div>
      </Step>
      <Step n={3} delay={180} title="Open your month" text="Plan, bills, subscriptions and trials.">
        <div className="r fp"><Glyph name="cafe" /><div className="fpb"><div className="fpt"><b>Food plan</b><span>62%</span></div><div className="bar"><i /></div></div></div>
        <div className="r"><Glyph name="cal" /><b>Next bill</b><span>21 Nov</span></div>
        <div className="r"><Glyph name="stream" /><b>Free trial</b><Countdown /></div>
      </Step>
    </div>
    <Reveal as="p" className="alt">No Gmail? <b>Upload a statement CSV</b> or <b>log a purchase by hand</b>. The rest works the same.</Reveal>
  </section></div>;
}
