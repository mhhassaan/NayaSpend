import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { errorText } from "../api/errors";
import { showError } from "../components";
import { fetchTransactions } from "../components/nav/queries";
import { PairRow } from "../components/dedup/PairRow";
import { PlanBar } from "../components/dedup/PlanBar";
import { SettledGroup } from "../components/dedup/SettledGroup";
import { AllClear, DedupSkeleton, HowWeFind, LoadError } from "../components/dedup/States";
import { useDedupDecisions } from "../components/dedup/useDedupDecisions";
import {
  GROUPS, PREFILL, analyse, buildPairs, byNewest, impact, plural, rs, settledRows, toDecision,
  type Analysis, type Out, type Pair, type Settled,
} from "../components/dedup/model";
import "../components/dashboard/month-dashboard.css";
import "../components/dedup/dedup.css";

// The Dedup Review page, built from draft R2A "Plan bar": pairs in three confidence groups, sure and probable pairs already
// set to keep the NayaPay email, an Email / Statement / Both control and an in-place compare on every row, a sticky bar with
// the live "no longer double-counted" figures and one Apply button, and the settled pairs folded away at the end.
// Decisions are saved after a short Undo window (see useDedupDecisions).

const reduced = () => typeof matchMedia !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches;
const LEAVE_MS = 210;

/** A value that follows `value` after `ms`, so a screen reader hears the plan settle instead of every digit. */
function useSettled<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function DedupReview() {
  const query = useQuery({ queryKey: ["transactions"], queryFn: fetchTransactions });
  const decisions = useDedupDecisions();
  const [choice, setChoice] = useState<Record<string, Out | null>>({});
  const [openGid, setOpenGid] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<string[]>([]);
  const pageRef = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  useEffect(() => { if (query.isError) showError(errorText(query.error)); }, [query.isError, query.error]);

  const ledger = query.data;
  const allPairs = useMemo(() => buildPairs(ledger ?? []), [ledger]);
  // A pair is read once, when first seen, and keeps that reading: settling one of two twins must not turn the other one into
  // a "sure" pair with a decision filled in behind your back.
  const readings = useRef(new Map<string, Analysis>());
  for (const p of allPairs) if (!readings.current.has(p.gid)) readings.current.set(p.gid, analyse(p, allPairs, ledger ?? []));
  const reading = (p: Pair) => readings.current.get(p.gid)!;

  const heldGids = useMemo(() => new Set(decisions.held.map((h) => h.decision.gid)), [decisions.held]);
  const pairs = useMemo(() => allPairs.filter((p) => !heldGids.has(p.gid)), [allPairs, heldGids]);
  const pickOf = (p: Pair): Out | null => (p.gid in choice ? choice[p.gid] : PREFILL.includes(reading(p).verdict) ? "email" : null);
  const groups = GROUPS.map((g) => ({ ...g, list: pairs.filter((p) => reading(p).verdict === g.k).sort(byNewest) })).filter((g) => g.list.length > 0);

  const items = pairs.flatMap((p) => { const out = pickOf(p); return out ? [{ p, out }] : []; });
  const fx = impact(items.map((i) => ({ out: i.out, amount: i.p.email.amount })));
  const decided = items.length, left = pairs.length - decided;
  const showGot = pairs.some((p) => p.email.amount > 0);

  const settled: Settled[] = useMemo(() => {
    const saving: Settled[] = decisions.held.map(({ decision: d, sending }) => ({ key: d.gid, gid: d.gid, logoFileId: d.logoFileId, vendor: d.vendor, amount: d.amount, category: d.category, date: d.date, out: d.out, source: "gmail_email", saving: true, sending }));
    return [...saving, ...settledRows(ledger ?? []).filter((s) => !heldGids.has(s.gid))];
  }, [decisions.held, heldGids, ledger]);

  const visit = [...decisions.done, ...decisions.held.map((h) => h.decision)];
  const visitFx = impact(visit);

  const choose = (p: Pair, out: Out, toggle: boolean) => setChoice((c) => {
    const cur = p.gid in c ? c[p.gid] : PREFILL.includes(reading(p).verdict) ? "email" : null;
    return { ...c, [p.gid]: toggle && cur === out ? null : out };
  });

  const apply = () => {
    if (!items.length || leaving.length) return;
    const ds = items.map((i) => toDecision(i.p, i.out));
    const go = () => {
      refocus.current = true;
      if (openGid && ds.some((d) => d.gid === openGid)) setOpenGid(null);
      setLeaving([]);
      decisions.apply(ds);
    };
    if (reduced()) { go(); return; }
    setLeaving(ds.map((d) => d.gid));
    setTimeout(go, LEAVE_MS);
  };

  // The rows you just settled are gone, so focus would fall to the page: put it on the next row, or on the all-clear heading.
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    const el = pageRef.current?.querySelector<HTMLElement>(".dd-rw-b") ?? pageRef.current?.querySelector<HTMLElement>("#dd-ac-h");
    el?.focus({ preventScroll: true });
  }, [pairs.length]);

  // The toasts sit above the sticky bar while it is on screen.
  const barOn = pairs.length > 0;
  useEffect(() => {
    document.documentElement.classList.toggle("dd-bar-on", barOn);
    return () => document.documentElement.classList.remove("dd-bar-on");
  }, [barOn]);

  const live = useSettled(`${plural(decided, "decision", "decisions")} ready, ${left} left.${fx.spent ? ` ${rs(fx.spent)} no longer double-counted in spending.` : ""}${fx.got ? ` ${rs(fx.got)} of money in no longer double-counted.` : ""}`, 450);

  const head = (title: React.ReactNode, tone = "amber") => (
    <header className="dd-head">
      <h1 className="dd-title" data-tone={tone}>{title}</h1>
    </header>
  );

  if (query.isPending) return <div className="nd dd"><DedupSkeleton /></div>;
  if (query.isError) {
    return <div className="nd dd">{head("Duplicate review", "muted")}<LoadError message={errorText(query.error)} onRetry={() => void query.refetch()} /></div>;
  }

  if (!pairs.length) {
    return (
      <div className="nd dd" ref={pageRef}>
        {head(<>Duplicate review <span className="dd-say">· <mark>all clear</mark></span></>, "good")}
        <AllClear settled={visit.length} spent={visitFx.spent} got={visitFx.got} />
        <SettledGroup rows={settled} onUndo={(gid) => decisions.undoGroup(gid)} />
        <HowWeFind />
      </div>
    );
  }

  return (
    <div className="nd dd" ref={pageRef}>
      {head(<>{plural(pairs.length, "pair", "pairs")} to settle <span className="dd-say">· <mark>{left ? `${left} ${left === 1 ? "needs" : "need"} your call` : "everything is decided"}</mark></span></>, left ? "amber" : "good")}
      {groups.map((g) => {
        const d = g.list.filter((p) => pickOf(p)).length, n = g.list.length;
        return (
          <section key={g.k} className="dd-card dd-grp" data-k={g.k} data-done={d === n} aria-labelledby={`dd-h-${g.k}`} style={{ ["--p" as string]: d / n }}>
            <header className="dd-gh">
              <div>
                <h2 id={`dd-h-${g.k}`}>{g.title} <span className="dd-cnt">{n}</span></h2>
                <p>{g.blurb} {g.pre}</p>
              </div>
              <span className="dd-gst"><span className="dd-gm" aria-hidden="true"><i /></span><span>{d === n ? `All ${n} decided` : `${d} of ${n} decided`}</span></span>
            </header>
            <div className="dd-lg">
              {g.list.map((p) => (
                <div key={p.gid} className={leaving.includes(p.gid) ? "dd-leaving" : undefined} style={{ ["--n" as string]: Math.min(leaving.indexOf(p.gid), 10) }}>
                  <PairRow pair={p} group={g.k} an={reading(p)} pick={pickOf(p)} open={openGid === p.gid} onToggle={() => setOpenGid((cur) => (cur === p.gid ? null : p.gid))} onPick={(out, toggle) => choose(p, out, toggle)} />
                </div>
              ))}
            </div>
          </section>
        );
      })}
      <SettledGroup rows={settled} onUndo={(gid) => decisions.undoGroup(gid)} />
      <HowWeFind />
      <PlanBar spent={fx.spent} got={fx.got} showGot={showGot} decided={decided} left={left} onApply={apply} />
      <p className="dd-sr" role="status">{live}</p>
    </div>
  );
}
