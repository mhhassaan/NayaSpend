import { useEffect, useRef, useState } from "react";
import { landingArt } from "./art";
import { COUNT_UP_WORRY, WORRIES } from "./content";
import { easeOut, stagger, useSeen } from "./hooks";
import { Reveal } from "./Reveal";
import { cx, vars } from "./primitives";

const REVEAL_VIEW: IntersectionObserverInit = { threshold: .7, rootMargin: "0px 0px -12% 0px" };
const LABEL_SWAP_MS = 220;

function Confusion() {
  const [ref, seen] = useSeen<HTMLDivElement>();
  return <div ref={ref} className={cx("conf rv", seen && "in")} aria-hidden="true">
    {[1, 2, 3, 4, 5].map(n => <i key={n} className={`q q${n}`}>?</i>)}
    {[1, 2, 3].map(n => <img key={n} className={`ppl p${n}`} src={landingArt(`ppl-${n}`)} alt="" width={n === 3 ? 319 : 200} height={400} loading="lazy" decoding="async" />)}
  </div>;
}

type WorryProps = { index: number; worry: (typeof WORRIES)[number]; open: boolean; onToggle: () => void; reduce: boolean };

/** One blurred answer. It reveals on tap, under the pointer, and on its own as the section scrolls into view. */
function Worry({ index, worry, open, onToggle, reduce }: WorryProps) {
  const [ref, seen] = useSeen<HTMLButtonElement>();
  const figure = useRef<HTMLSpanElement>(null);
  const [label, setLabel] = useState<string>(worry.before);
  const [swapping, setSwapping] = useState(false);
  const [shown, setShown] = useState<string>(worry.amount);
  const first = useRef(true);

  // the label under the figure changes with a short fade
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setSwapping(true);
    const id = window.setTimeout(() => { setLabel(open ? worry.after : worry.before); setSwapping(false); }, reduce ? 0 : LABEL_SWAP_MS);
    return () => window.clearTimeout(id);
  }, [open, reduce, worry]);

  // the subscriptions total adds up as it comes into focus
  useEffect(() => {
    if (index !== COUNT_UP_WORRY || reduce) return;
    if (!open) { setShown(worry.amount); return; }
    const target = parseInt(worry.amount.replace(/\D/g, ""), 10);
    const t0 = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / 900);
      setShown(`Rs ${Math.round(target * easeOut(p)).toLocaleString("en-US")}`);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [open, index, reduce, worry.amount]);

  const aim = (e: React.PointerEvent) => {
    const box = figure.current;
    if (!box) return;
    const r = box.getBoundingClientRect();
    box.style.setProperty("--mx", `${Math.round(e.clientX - r.left)}px`);
    box.style.setProperty("--my", `${Math.round(e.clientY - r.top)}px`);
  };
  const aimAway = () => { figure.current?.style.removeProperty("--mx"); figure.current?.style.removeProperty("--my"); };

  return <button ref={ref} type="button" className={cx("pain rv", seen && "in", swapping && "sw")} aria-pressed={open} onClick={onToggle}
    onPointerMove={e => { if (e.pointerType === "mouse") aim(e); }} onPointerLeave={aimAway} style={vars({ "--delay": stagger(index) })}>
    <span className="q">{worry.question}</span>
    <span className="amtw" ref={figure}><span className="amt">{shown}</span><span className="amt sharp" aria-hidden="true">{shown}</span></span>
    <span className="st">{label}</span>
  </button>;
}

function Worries({ reduce }: { reduce: boolean }) {
  const [ref, inView] = useSeen<HTMLDivElement>(REVEAL_VIEW);
  const [open, setOpen] = useState<boolean[]>(() => WORRIES.map(() => false));
  useEffect(() => {
    if (!inView) return;
    const ids = WORRIES.map((_, k) => window.setTimeout(() => setOpen(o => o.map((v, i) => (i === k ? true : v))), reduce ? 0 : 2300 + k * 480));
    return () => ids.forEach(clearTimeout);
  }, [inView, reduce]);
  return <div ref={ref} className="pains">
    {WORRIES.map((worry, i) => <Worry key={worry.question} index={i} worry={worry} reduce={reduce} open={open[i]} onToggle={() => setOpen(o => o.map((v, k) => (k === i ? !v : v)))} />)}
  </div>;
}

export function Problem({ reduce }: { reduce: boolean }) {
  return <div className="wrap"><section className="problem2" id="problem" aria-labelledby="problem-title">
    <div className="phead">
      <div>
        <Reveal as="h2" className="sh" id="problem-title">By the 25th, the money is gone. You just can’t say where.</Reveal>
        <Reveal as="p" className="sl" delay={70}>Five questions most of us cannot answer. Tap a card to see the answer.</Reveal>
      </div>
      <Confusion />
    </div>
    <Worries reduce={reduce} />
  </section></div>;
}
