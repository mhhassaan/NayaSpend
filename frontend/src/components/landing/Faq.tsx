import { useRef, useState } from "react";
import { landingArt } from "./art";
import { FAQS } from "./content";
import { Reveal } from "./Reveal";
import { Check, cx, Plus } from "./primitives";

/** A fixed list and one answer panel: choosing a question never changes the page's height. */
export function Faq() {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (from: number, step: number) => {
    const to = (from + step + FAQS.length) % FAQS.length;
    setActive(to);
    tabs.current[to]?.focus();
  };
  return <div className="wrap"><section className="faq" id="faq" aria-labelledby="faq-title">
    <Reveal as="h2" className="sh" id="faq-title">Your inbox stays yours.</Reveal>
    <Reveal as="p" className="fnote" delay={70}>Your inbox is read, never written to. NayaSpend is independent of NayaPay, and your data leaves with you.</Reveal>
    <Reveal className="qa">
      <div className="qa-list" role="tablist" aria-orientation="vertical" aria-label="Questions">
        {FAQS.map(({ q }, i) => <button key={q} ref={el => { tabs.current[i] = el; }} type="button" role="tab" id={`faq-tab-${i}`} aria-controls={`faq-panel-${i}`}
          aria-selected={active === i} tabIndex={active === i ? 0 : -1} onClick={() => setActive(i)}
          onKeyDown={e => { const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0; if (step) { e.preventDefault(); move(i, step); } }}>
          <b className="no">{String(i + 1).padStart(2, "0")}</b><span>{q}</span><i className="pm"><Plus /></i>
        </button>)}
      </div>
      <div className="qa-panel">
        {FAQS.map(({ q, a, points }, i) => <div key={q} className={cx("qa-a", active === i && "on")} role="tabpanel" id={`faq-panel-${i}`} aria-labelledby={`faq-tab-${i}`}>
          <h3>{q}</h3><p>{a}</p>
          <ul className="kp">{points.map(point => <li key={point}><Check />{point}</li>)}</ul>
        </div>)}
        <img className="art qa-art" src={landingArt("privacy-lock")} alt="" width={512} height={512} loading="lazy" decoding="async" />
      </div>
    </Reveal>
  </section></div>;
}
