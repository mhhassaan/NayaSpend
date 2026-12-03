import { HeroFrame } from "./HeroFrame";
import { useArmed } from "./hooks";
import { Check, cx, vars } from "./primitives";
import { SpecularButton } from "./SpecularButton";

const TRUST = ["Read-only Gmail", "Free", "Not affiliated with NayaPay"];

/** Centred copy, then a dashboard the visitor can play with. */
export function Hero({ reduce }: { reduce: boolean }) {
  const armed = useArmed();
  const pre = (delay: number, dur: number, rise: number, extra: string) => ({
    className: cx("pre", extra, armed && "in"),
    style: vars({ "--delay": `${delay}ms`, "--dur": `${dur}ms`, "--rise": `${rise}px` }),
  });
  return <section className="hero" id="hero" aria-labelledby="hero-title">
    <div className="wrap">
      <div className="hx-head">
        <h1 id="hero-title" {...pre(0, 700, 20, "hx-h1")}>Your monthly NayaPay spending, <em>sorted for you.</em></h1>
        <p {...pre(70, 600, 12, "hx-lead")}>NayaSpend reads your NayaPay emails and shows what is left, what is due and what renews.</p>
        <div {...pre(130, 600, 10, "hx-actions")}>
          <SpecularButton href="/login">Sign in with Google</SpecularButton>
          <SpecularButton href="#problem" variant="quiet">See how it works</SpecularButton>
        </div>
        <ul {...pre(180, 500, 8, "hx-trust")}>{TRUST.map(item => <li key={item}><Check />{item}</li>)}</ul>
      </div>
      <HeroFrame reduce={reduce} armed={armed} />
    </div>
  </section>;
}
