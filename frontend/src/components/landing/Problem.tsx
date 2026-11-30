import { useEffect, useRef, useState } from "react";
import { landingArt } from "./art";
import { COUNT_UP_WORRY, WORRIES } from "./content";
import { easeOut, stagger, useSeen } from "./hooks";
import { Reveal } from "./Reveal";
import { cx, vars } from "./primitives";
import "./Problem.css";

const LABEL_SWAP_MS = 220;
const MARK_LIFE_MS = 820;
/** Where the question marks leave the card's top edge, and their colours: orange, violet, bubblegum, blackberry. */
const MARK_SLOTS = [
  { x: "14%", c: "#ff5018", qc: "#1e141e", s: 30, f: 16, dx: "-14px", r: "-12deg" },
  { x: "62%", c: "#9048c4", qc: "#fcf9fb", s: 34, f: 18, dx: "10px", r: "10deg" },
  { x: "36%", c: "#ffc6d4", qc: "#381d2a", s: 28, f: 15, dx: "-6px", r: "-6deg" },
  { x: "82%", c: "#381d2a", qc: "#fcf9fb", s: 30, f: 16, dx: "14px", r: "12deg" },
  { x: "50%", c: "#ff5018", qc: "#1e141e", s: 26, f: 14, dx: "4px", r: "5deg" },
] as const;
type Mark = { id: number; slot: (typeof MARK_SLOTS)[number]; delay: number };

function Confusion() {
  const [ref, seen] = useSeen<HTMLDivElement>();
  return <div ref={ref} className={cx("conf rv", seen && "in")} aria-hidden="true">
    {[1, 2, 3, 4, 5].map(n => <i key={n} className={`q q${n}`}>?</i>)}
    {[1, 2, 3].map(n => <img key={n} className={`ppl p${n}`} src={landingArt(`ppl-${n}`)} alt="" width={n === 3 ? 319 : 200} height={400} loading="lazy" decoding="async" />)}
  </div>;
}

type WorryProps = { index: number; worry: (typeof WORRIES)[number]; reduce: boolean };

/**
 * One blurred answer. It clears under the pointer (or a dragging finger) and the label says what NayaSpend gives.
 * A click, tap or key press does not reveal it: the card shakes and question marks pop off its top edge.
 */
function Worry({ index, worry, reduce }: WorryProps) {
  const [ref, seen] = useSeen<HTMLButtonElement>();
  const figure = useRef<HTMLSpanElement>(null);
  const [peek, setPeek] = useState(false);
  const [label, setLabel] = useState<string>(worry.before);
  const [swapping, setSwapping] = useState(false);
  const [shown, setShown] = useState<string>(worry.amount);
  const [resist, setResist] = useState(0);
  const [marks, setMarks] = useState<Mark[]>([]);
  const first = useRef(true);
  const clicks = useRef(0);
  const markTimer = useRef(0);

  // the label under the figure changes with a short fade
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setSwapping(true);
    const id = window.setTimeout(() => { setLabel(peek ? worry.after : worry.before); setSwapping(false); }, reduce ? 0 : LABEL_SWAP_MS);
    return () => window.clearTimeout(id);
  }, [peek, reduce, worry]);

  // the subscriptions total adds up as the pointer comes onto it
  useEffect(() => {
    if (index !== COUNT_UP_WORRY || reduce) return;
    if (!peek) { setShown(worry.amount); return; }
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
  }, [peek, index, reduce, worry.amount]);

  useEffect(() => () => window.clearTimeout(markTimer.current), []);

  const aim = (e: React.PointerEvent) => {
    const box = figure.current;
    if (!box) return;
    const r = box.getBoundingClientRect();
    box.style.setProperty("--mx", `${Math.round(e.clientX - r.left)}px`);
    box.style.setProperty("--my", `${Math.round(e.clientY - r.top)}px`);
  };
  const touch = (e: React.PointerEvent) => e.pointerType === "touch";

  const push = () => {
    const n = clicks.current++;
    const count = 3 + (n % 3);
    // a fresh set each time replaces the last, so never more than five are alive and a repeat click restarts cleanly
    setMarks(Array.from({ length: count }, (_, k) => ({ id: n * 10 + k, slot: MARK_SLOTS[(n + k) % MARK_SLOTS.length], delay: k * 70 })));
    setResist(r => r + 1);
    window.clearTimeout(markTimer.current);
    markTimer.current = window.setTimeout(() => setMarks([]), MARK_LIFE_MS + count * 70);
  };

  return <button ref={ref} type="button"
    className={cx("pain rv", seen && "in", swapping && "sw", peek && "peek", resist > 0 && `resist resist-${resist % 2 ? "a" : "b"}`)}
    aria-label={`${worry.question} Answer hidden — NayaSpend shows it`}
    onClick={push}
    onPointerEnter={e => { if (touch(e)) return; aim(e); setPeek(true); }}
    onPointerMove={e => { if (!touch(e) || peek) aim(e); }}
    onPointerLeave={e => { if (!touch(e)) setPeek(false); }}
    onPointerDown={e => { if (touch(e)) { aim(e); setPeek(true); } }}
    onPointerUp={e => { if (touch(e)) setPeek(false); }}
    onPointerCancel={() => setPeek(false)}
    style={vars({ "--delay": stagger(index) })}>
    <span className="q">{worry.question}</span>
    <span className="amtw" ref={figure}><span className="amt">{shown}</span><span className="amt sharp" aria-hidden="true">{shown}</span></span>
    <span className="st">{label}</span>
    {marks.map(m => <i key={m.id} className="qm" aria-hidden="true"
      style={vars({ "--x": m.slot.x, "--c": m.slot.c, "--qc": m.slot.qc, "--s": `${m.slot.s}px`, "--f": `${m.slot.f}px`, "--dx": m.slot.dx, "--r": m.slot.r, "--d": `${m.delay}ms` })}>?</i>)}
  </button>;
}

function Worries({ reduce }: { reduce: boolean }) {
  return <div className="pains">
    {WORRIES.map((worry, i) => <Worry key={worry.question} index={i} worry={worry} reduce={reduce} />)}
  </div>;
}

export function Problem({ reduce }: { reduce: boolean }) {
  return <div className="wrap"><section className="problem2" id="problem" aria-labelledby="problem-title">
    <div className="phead">
      <div>
        <Reveal as="h2" className="sh" id="problem-title">By the 25th, the money is gone. You just can’t say where.</Reveal>
        <Reveal as="p" className="sl" delay={70}>Five questions most of us cannot answer. <span className="hov">Hover to peek.</span><span className="tch">Drag a finger to peek.</span></Reveal>
      </div>
      <Confusion />
    </div>
    <Worries reduce={reduce} />
  </section></div>;
}
