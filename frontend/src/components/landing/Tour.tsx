import { landingArt } from "./art";
import { CHAPTERS } from "./content";
import { useSeen } from "./hooks";
import { Reveal } from "./Reveal";
import { ChipLeadView, cx, vars } from "./primitives";

/** One story: a person in a framed scene with what NayaSpend captured, and the before and after in words. */
function Chapter({ index }: { index: number }) {
  const [ref, seen] = useSeen<HTMLElement>();
  const { title, text, before, now, chips } = CHAPTERS[index];
  return <article ref={ref} className={cx("row9 rv", seen && "in")}>
    <div className="plate9">
      <div className="ill"><img src={landingArt(`tour-${index + 1}`)} alt="" loading="lazy" decoding="async" /></div>
      <div className="chips dock" aria-hidden="true">
        {chips.map((chip, k) => <div key={k} className={cx("ch", !chip.title && "solo")} style={vars({ "--k": k })}>
          <ChipLeadView lead={chip.lead} />
          {chip.title && <div><b>{chip.title}</b><span>{chip.sub}</span></div>}
        </div>)}
      </div>
    </div>
    <div className="txt9">
      <span className="n">{index + 1}</span>
      <h3>{title}</h3>
      <p>{text}</p>
      <div className="cmp"><div className="cb"><small>Before</small><s>{before}</s></div><div className="cn"><small>Now</small><b>{now}</b></div></div>
    </div>
  </article>;
}

export function Tour() {
  return <div className="wrap"><section className="tour9 t1 cv1" id="experience" aria-label="How NayaSpend answers them">
    <Reveal as="h2" className="sh">NayaSpend closes the gap.</Reveal>
    <Reveal as="p" className="sl" delay={70}>One worry at a time.</Reveal>
    <div className="rows9">{CHAPTERS.map((chapter, i) => <Chapter key={chapter.title} index={i} />)}</div>
  </section></div>;
}
