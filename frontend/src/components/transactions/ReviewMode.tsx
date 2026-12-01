import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Fragment } from "react";
import { Link } from "react-router-dom";
import { Art } from "../draft";
import { MerchantLogo } from "../MerchantLogo";
import { amountPattern, datePattern, highlight, merchantPattern } from "../capture/model";
import { maskAccountNumbers } from "../../utils/mask";
import { categoryArt, monthName } from "../dashboard/model";
import type { Transaction } from "../../types/transaction";
import type { TransactionActions } from "./useTransactionActions";
import { CategoryList } from "./CategoryList";
import { dirOf, dshort, MINUS, monthOf, nameOf, parseProvenance, plural, signed, SOURCE_LABEL, sourceNoun, type ReviewItem } from "./model";
import { cleanEmailText, guessDirection, guessWho, isSenderLike } from "./reviewText";

// Review: a full-screen focus mode over the whole page. One wide card at a time: the email as evidence on the left,
// the one question and its buttons on the right. "2 of 4" and a slim progress bar sit in the top bar, and Previous /
// Next arrows flank the card. Everything works with the mouse; keys are a shortcut (Enter yes, N not mine, left
// arrow later, Esc leaves).
// It grows out of the strip that opened it and shrinks back into it (one animation, so it can turn around mid-flight).

const EASE = "cubic-bezier(.32,.72,0,1)";
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const CARD_MS = 200;
// The importer's quarantine reasons, in plain words. Anything unrecognised is not shown (it would be jargon).
const REASON_TEXT: Record<string, string> = {
  "unparseable amount": "We couldn't read the amount on that statement row.",
  "unparseable date": "We couldn't read the date on that statement row.",
  "unrecognized columns": "We couldn't match that statement's columns.",
};

type Props = {
  open: boolean;
  items: ReviewItem[];
  rows: Transaction[];
  categories: string[];
  actions: TransactionActions;
  startKey?: string;
  origin: DOMRect | null;
  onClose: () => void;
  onExited: () => void;
};

function parseAmount(v: string): number | null {
  const s = v.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(parseFloat(s) * 100);
  return cents > 0 ? cents : null;
}

export function ReviewMode({ open, items, rows, categories, actions, startKey, origin, onClose, onExited }: Props) {
  const ref = useRef<HTMLElement>(null);
  const anim = useRef<Animation | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const exitedRef = useRef(onExited);
  exitedRef.current = onExited;

  /* ---------- the queue ---------- */
  const all = useRef<string[] | null>(null);
  if (!all.current) {
    const keys = items.map((i) => i.key);
    all.current = startKey && keys.includes(startKey) ? [startKey, ...keys.filter((k) => k !== startKey)] : keys;
  }
  const [q, setQ] = useState<string[]>(() => all.current ?? []);
  const [pos, setPos] = useState(0);
  const [later, setLater] = useState<string[]>([]);
  const [leaving, setLeaving] = useState<{ item: ReviewItem; dir: "r" | "l" } | null>(null);
  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items]);
  let at = pos;
  while (at < q.length && !byKey.has(q[at])) at++;
  const live = at < q.length ? byKey.get(q[at]) ?? null : null;
  const shown = leaving ? leaving.item : live;
  const upcoming = q.slice(at + 1).filter((k) => byKey.has(k)).length;
  const keys = all.current ?? [];
  const laterLive = later.filter((k) => byKey.has(k));

  let prevAt = -1;
  for (let i = at - 1; i >= 0; i--) if (byKey.has(q[i])) { prevAt = i; break; }
  let nextAt = -1;
  for (let i = at + 1; i < q.length; i++) if (byKey.has(q[i])) { nextAt = i; break; }

  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  function leave(item: ReviewItem, dir: "r" | "l") {
    if (leaving) return;
    const to = at + 1;
    setLeaving({ item, dir });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setLeaving(null); setPos(to); }, reduced() ? 0 : CARD_MS);
  }
  const busy = !!leaving || (!!live && actions.busy === live.t.id);
  function go(i: number) {
    if (busy || i < 0 || i >= q.length || !byKey.has(q[i])) return;
    const k = q[i];
    setLater((l) => l.filter((x) => x !== k));
    setPos(i);
  }
  const decided = keys.filter((k) => !byKey.has(k)).length;
  const afterDecision = (item: ReviewItem) => (ok: boolean) => { if (ok) leave(item, "r"); };
  const doLater = () => { if (!live || busy) return; setLater((l) => [...l, live.key]); leave(live, "l"); };

  /* ---------- grow out of the strip, shrink back into it ---------- */
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open) {
      // Re-open while closing: turn the running animation around. If it is already playing forwards (React
      // runs this effect twice on mount in development), leave it alone; reversing it would end invisible.
      if (anim.current) { if (anim.current.playbackRate < 0) anim.current.reverse(); return; }
      if (typeof el.animate !== "function") return;
      let frames: Keyframe[];
      if (reduced()) frames = [{ opacity: 0 }, { opacity: 1 }];
      else {
        if (origin) el.style.transformOrigin = `${((origin.left + origin.width / 2) / innerWidth) * 100}% ${((origin.top + origin.height / 2) / innerHeight) * 100}%`;
        frames = [{ transform: "scale(.94)", opacity: 0 }, { opacity: 1, offset: 0.5 }, { transform: "none", opacity: 1 }];
      }
      const a = el.animate(frames, { duration: reduced() ? 160 : 300, easing: EASE, fill: "both" });
      a.onfinish = () => { if (!openRef.current) exitedRef.current(); };
      anim.current = a;
    } else if (anim.current) { if (anim.current.playbackRate > 0) anim.current.reverse(); }
    else exitedRef.current();
    // Where it grows from only matters when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => { ref.current?.toggleAttribute("inert", !open); }, [open]);

  // Focus the one thing to do on each card.
  const focusKey = shown ? `${shown.key}:${shown.type}` : "done";
  useEffect(() => {
    if (!open || leaving) return;
    const id = window.setTimeout(() => {
      const el = ref.current?.querySelector<HTMLElement>("[data-autofocus]") ?? ref.current?.querySelector<HTMLElement>("[data-primary]");
      el?.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(id);
  }, [open, focusKey, leaving]);

  /* ---------- keys: Enter yes, N not mine, left arrow later, Esc leave ---------- */
  const keyRef = useRef<(e: KeyboardEvent) => void>();
  keyRef.current = (e) => {
    if (!open || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") { if (!e.defaultPrevented) { e.preventDefault(); onClose(); } return; }
    const tg = e.target as HTMLElement;
    if (tg.matches?.("input,textarea,select")) return;
    const card = ref.current?.querySelector<HTMLElement>(".tx-rv");
    if (!card || busy) return;
    const k = e.key.toLowerCase();
    if (k === "enter" && !tg.closest?.("button,a")) {
      const primary = card.querySelector<HTMLElement>("[data-primary]:not(:disabled)");
      if (primary && card.dataset.type !== "amount") { e.preventDefault(); primary.click(); }
    } else if (k === "n" && card.dataset.type !== "dup") card.querySelector<HTMLElement>("[data-notmine]")?.click();
    else if (k === "arrowleft") { e.preventDefault(); doLater(); }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyRef.current?.(e);
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);

  const mn = shown ? monthName(monthOf(shown.t)) : "";
  const place = shown ? Math.max(1, keys.indexOf(shown.key) + 1) : 0;
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width || !keys.length) return;
    const want = Math.min(keys.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * keys.length)));
    for (let d = 0; d < keys.length; d++) {
      for (const idx of [want - d, want + d]) {
        const qi = idx >= 0 && idx < keys.length ? q.indexOf(keys[idx]) : -1;
        if (qi >= 0 && byKey.has(q[qi])) { go(qi); return; }
      }
    }
  };
  return (
    <section ref={ref} className="tx-review" role="dialog" aria-modal="true" aria-label="Review" tabIndex={-1}>
      <div className="tx-rtop">
        <button type="button" className="tx-btn" onClick={onClose}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          Done for now
        </button>
        <div className="tx-rhead">
          <span className="tx-label">Review</span>
          {shown && (
            <>
              <b className="tx-rcount">{place} of {keys.length}</b>
              {keys.length <= 8 ? (
                <span className="tx-pips">
                  {keys.map((k, i) => {
                    const qi = q.indexOf(k);
                    const can = qi >= 0 && byKey.has(k) && k !== shown.key;
                    return (
                      <button key={k} type="button" className={k === shown.key ? "on" : !byKey.has(k) && !later.includes(k) ? "done" : ""} disabled={!can || busy} aria-label={`Go to purchase ${i + 1}`} aria-current={k === shown.key ? "step" : undefined} onClick={() => go(qi)}>
                        <i />
                      </button>
                    );
                  })}
                </span>
              ) : (
                <div className="tx-pbar" onClick={seek}>
                  <div className="tx-ptrack" role="progressbar" aria-label="Review progress" aria-valuemin={0} aria-valuemax={keys.length} aria-valuenow={decided}>
                    <i style={{ width: `${(decided / keys.length) * 100}%` }} />
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        <span className="tx-help">
          <button type="button" className="tx-btn tx-help-b" aria-label="Keyboard shortcuts" aria-describedby="tx-help-tip">?</button>
          <span id="tx-help-tip" role="tooltip" className="tx-help-tip"><kbd>Enter</kbd> yes · <kbd>N</kbd> not mine · <kbd>←</kbd> later · <kbd>Esc</kbd> done for now</span>
        </span>
      </div>
      <div className="tx-rhost" aria-live="polite">
        {shown ? (
          <div className="tx-rstage">
            <button type="button" className="tx-rnav prev" aria-label="Previous purchase" disabled={prevAt < 0 || busy} onClick={() => go(prevAt)}>
              <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
              <span>Previous</span>
            </button>
            <div className="tx-stk">
              <div className="tx-back1" aria-hidden="true" />
              {upcoming > 1 && <div className="tx-back2" aria-hidden="true" />}
              <Card
                key={`${shown.key}:${shown.type}`}
                item={shown}
                rows={rows}
                categories={categories}
                actions={actions}
                busy={busy}
                dir={leaving?.dir ?? null}
                month={mn}
                onDecided={afterDecision(shown)}
                onLater={doLater}
              />
            </div>
            <button type="button" className="tx-rnav next" aria-label="Next purchase" disabled={nextAt < 0 || busy} onClick={() => go(nextAt)}>
              <span>Next</span>
              <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
        ) : (
          <div className="tx-done">
            <Art name={laterLive.length ? "share-month" : "kept-savings"} className="tx-eart" />
            <p>{laterLive.length ? `${plural(laterLive.length, "purchase", "purchases")} left for later` : "All caught up"}</p>
            <span className="tx-why">{laterLive.length ? "Nothing is lost. They wait here until you decide." : "Everything you reviewed now counts in your totals."}</span>
            <div className="tx-eacts">
              {laterLive.length > 0 && (
                <button type="button" className="tx-btn" onClick={() => { setQ(laterLive); setPos(0); setLater([]); }}>Look at them now</button>
              )}
              <button type="button" className="tx-btn primary" data-autofocus onClick={onClose}>{laterLive.length ? "Done for now" : "Done"}</button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/* ======================================================================== one card, one decision */

type CardProps = {
  item: ReviewItem;
  rows: Transaction[];
  categories: string[];
  actions: TransactionActions;
  busy: boolean;
  dir: "r" | "l" | null;
  month: string;
  onDecided: (ok: boolean) => void;
  onLater: () => void;
};

function Card({ item, rows, categories, actions, busy, dir, month, onDecided, onLater }: CardProps) {
  const { t, type, pair } = item;
  const isForm = type === "amount" || type === "confirm";
  const [sure, setSure] = useState(false);
  const [pick, setPick] = useState(false);
  const sugCat = t.suggestion?.category;
  const error = actions.error?.id === t.id && actions.error.scope === "review" ? actions.error.message : null;
  const rawReason = type === "amount" || type === "confirm" ? parseProvenance(t.provenance)?.quarantineReason : undefined;
  const reason = rawReason ? REASON_TEXT[rawReason] : undefined;

  // The email, in full (display copy tidied, nothing cut). Amount, merchant and date are marked where they appear.
  const prov = parseProvenance(t.provenance);
  const isMail = t.source === "gmail_email";
  const subject = prov?.subject ? cleanEmailText(maskAccountNumbers(prov.subject)) : "";
  const excerpt = prov?.bodyExcerpt ? cleanEmailText(maskAccountNumbers(prov.bodyExcerpt)) : "";

  /* ---------- the form: direction, amount, who, category ---------- */
  const sugAmount = t.suggestion?.amount && t.suggestion.amount > 0 && t.suggestionStatus === "pending" ? t.suggestion.amount : null;
  const guess = useMemo<{ dir: "in" | "out"; note: string }>(() => {
    if (t.amount !== 0) return { dir: t.amount > 0 ? "in" : "out", note: "" };
    if (t.suggestion?.direction) return { dir: t.suggestion.direction, note: "" };
    const g = guessDirection(subject, excerpt);
    return g ? { dir: g.dir, note: `We guessed money ${g.dir} from “${g.quote}…”` } : { dir: "out", note: "" };
  }, [t.amount, t.suggestion?.direction, subject, excerpt]);
  const [flow, setFlow] = useState<"out" | "in">(guess.dir);
  const [val, setVal] = useState(() => (t.amount !== 0 ? String(Math.abs(t.amount) / 100) : sugAmount ? String(sugAmount / 100) : ""));
  const [who, setWho] = useState(() => {
    const v = t.suggestion?.vendor?.trim();
    if (v) return v;
    if (!isSenderLike(t.vendorRaw)) return nameOf(t);
    return guessWho(subject, excerpt);
  });
  const [chosen, setChosen] = useState<string | null>(null);
  const category = chosen ?? (sugCat || (t.category && t.category !== "Uncategorized" ? t.category : flow === "in" && categories.includes("Transfers") ? "Transfers" : t.category));
  const cents = parseAmount(val);
  const signedCents = cents ? (flow === "out" ? -cents : cents) : null;
  const edits: { amount?: number; category?: string; vendorRaw?: string } = {};
  if (signedCents !== null && signedCents !== t.amount) edits.amount = signedCents;
  if (category && category !== t.category) edits.category = category;
  const name = who.trim();
  if (name && name !== t.vendorRaw) edits.vendorRaw = name;
  const dirty = Object.keys(edits).length > 0;

  const run = async (p: Promise<boolean>) => onDecided(await p);
  const save = () => { if (signedCents !== null && !busy) void run(actions.saveReview(t, edits)); };

  const d = isForm ? (signedCents === null ? "nil" : flow) : dirOf(t.amount);
  const preview = isForm ? (signedCents === null ? "No amount" : signed(signedCents)) : type === "dup" ? "" : signed(t.amount);
  const title = isSenderLike(t.vendorRaw) ? (isMail ? "NayaPay" : t.source === "statement_import" ? "Your statement" : "Typed by you") : nameOf(t);

  const question = type === "dup" ? "These look the same. Keep one?" : type === "amount" ? "How much was it?" : type === "suggest" ? `Put it in ${sugCat}?` : "Is this one yours?";
  const why = type === "dup"
    ? pair.length > 1 ? `One came from ${sourceNoun(pair[0].source)}, one from ${sourceNoun(pair[1].source)}.` : "This may be a purchase we already have."
    : type === "amount" ? "This one came without an amount. It stays out of your totals until you add it."
      : type === "suggest" ? "It stays out of your totals until you decide."
        : `We found it in ${sourceNoun(t.source)}. It counts in ${month} once you say yes.`;

  const notMine = (
    <button type="button" className="tx-btn tx-rv-no" data-notmine disabled={busy} onClick={() => setSure(true)}>Not mine<kbd aria-hidden="true">N</kbd></button>
  );
  const later = <button type="button" className="tx-btn tx-rv-later" disabled={busy} onClick={onLater}>Later<kbd aria-hidden="true">←</kbd></button>;
  const hint = <kbd aria-hidden="true">Enter</kbd>;

  const marks = [
    { kind: "a" as const, pattern: amountPattern(t.amount) },
    { kind: "m" as const, pattern: merchantPattern(nameOf(t)) },
    { kind: "d" as const, pattern: datePattern(t.date) },
  ];
  const lit = (text: string) => highlight(text, marks).segs.map((s, i) => (s.kind ? <mark key={i} className={`tx-hit ${s.kind}`}>{s.text}</mark> : <Fragment key={i}>{s.text}</Fragment>));

  // A soft fade at the bottom of the email while there is more to scroll to.
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const sync = () => el.toggleAttribute("data-more", el.scrollHeight - el.scrollTop - el.clientHeight > 4);
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    return () => { el.removeEventListener("scroll", sync); ro?.disconnect(); };
  }, []);

  return (
    <article className={`tx-rv${dir ? ` out-${dir}` : ""}`} data-type={type} aria-label={type === "dup" ? "Possible duplicate" : "Needs you"}>
      <div className="tx-rv-l">
        <div className="tx-rv-top">
          <span className="tx-rv-art"><MerchantLogo fileId={t.logoFileId}><Art name={categoryArt(isForm ? category : t.category)} /></MerchantLogo></span>
          <div className="tx-rv-id"><b>{title}</b><small>{dshort(t.date)} · {SOURCE_LABEL[t.source]}</small></div>
          <span className={`tx-rv-amt ${d}`}>{preview}</span>
        </div>

        <div className="tx-rv-scroll" ref={scroller}>
          {type === "dup" ? (
            <div className="tx-pair">
              {pair.map((r) => (
                <div key={r.id} className="tx-pr">
                  <b>{r.source === "statement_import" ? "From your statement" : r.source === "gmail_email" ? "From a NayaPay email" : "Typed by you"}</b>
                  <span className={`tx-pamt ${dirOf(r.amount)}`}>{signed(r.amount)}</span>
                  <small>{dshort(r.date)}</small>
                </div>
              ))}
            </div>
          ) : isMail ? (
            <section className="tx-rev" aria-label="The email">
              <span className="tx-rev-k">From NayaPay</span>
              {subject && <h3 className="tx-rev-s">{lit(subject)}</h3>}
              <p className="tx-rev-q">{excerpt ? lit(excerpt) : "We didn't keep the text of this email."}</p>
            </section>
          ) : t.source === "statement_import" ? (
            <section className="tx-rev" aria-label="The statement row">
              <span className="tx-rev-k">From your statement</span>
              {/* provenance.fileRef is the statement file's content hash, not a name: never show it. */}
              <h3 className="tx-rev-s">{`Your ${month} statement`}</h3>
              <p className="tx-rev-q">{typeof prov?.rowIndex === "number" ? `Row ${prov.rowIndex}: ` : ""}{lit(nameOf(t))}</p>
            </section>
          ) : (
            <section className="tx-rev" aria-label="Where it came from">
              <span className="tx-rev-k">Typed by you</span>
              <p className="tx-rev-q">You added this one yourself.</p>
            </section>
          )}
        </div>
      </div>

      <div className="tx-rv-r">
        <p className="tx-rv-q">{question}</p>
        <p className="tx-rv-why">{why}{reason ? <span className="tx-rvsub">{reason}</span> : null}</p>

        {isForm && !sure && (
          <div className="tx-rvform">
            <div className="tx-seg" role="radiogroup" aria-label="Money direction">
              {(["out", "in"] as const).map((f) => (
                <button key={f} type="button" role="radio" aria-checked={flow === f} className={`${f}${flow === f ? " on" : ""}`} disabled={busy} onClick={() => setFlow(f)}>
                  {f === "out" ? "Money out" : "Money in"}
                </button>
              ))}
            </div>
            {guess.note && <p className="tx-rvsub tx-rvnote">{guess.note}</p>}

            <label className={`tx-amtin ${flow}`}>
              <span className="tx-sign">{flow === "in" ? "+" : MINUS}Rs.</span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="0"
                aria-label="Amount in rupees"
                autoComplete="off"
                data-autofocus={type === "amount" ? "" : undefined}
                value={val}
                disabled={busy}
                onChange={(e) => setVal(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }}
              />
            </label>
            {sugAmount && (
              <p className="tx-rvsub tx-rvsug">
                Suggested: {signed(flow === "in" ? sugAmount : -sugAmount)}{" "}
                {parseAmount(val) !== sugAmount && <button type="button" className="tx-lnk" disabled={busy} onClick={() => setVal(String(sugAmount / 100))}>Use it</button>}
              </p>
            )}

            <label className="tx-fld">
              <span>Who or where</span>
              <input type="text" placeholder="Name or shop" aria-label="Who or where" autoComplete="off" value={who} disabled={busy} onChange={(e) => setWho(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} />
            </label>

            <div className="tx-fld">
              <span>Category: <b>{category}</b></span>
              <CategoryList current={category} rows={rows} exceptId={t.id} categories={categories} disabled={busy} lead={sugCat} expandAs="popover" onPick={setChosen} />
            </div>
          </div>
        )}

        {sure ? (
          <div className="tx-rv-sure" role="group" aria-label="Remove this purchase">
            <p>Remove this purchase? It won’t count anywhere, and it can’t be brought back from here.</p>
            <div className="tx-rv-acts">
              <button type="button" className="tx-btn primary" data-autofocus autoFocus disabled={busy} onClick={() => void run(actions.reject(t))}>Yes, remove it</button>
              <button type="button" className="tx-btn" disabled={busy} onClick={() => setSure(false)}>Keep it</button>
            </div>
          </div>
        ) : (
          <div className="tx-rv-acts">
            {isForm && (
              <>
                <button type="button" className="tx-btn primary" data-primary data-autofocus={type === "confirm" ? "" : undefined} disabled={busy || signedCents === null} onClick={save}>
                  {type === "amount" || dirty ? "Save and next" : "Yes, count it"}{hint}
                </button>
                {notMine}{later}
              </>
            )}
            {type === "suggest" && sugCat && (
              <>
                <button type="button" className="tx-btn primary" data-primary data-autofocus disabled={busy} onClick={() => void run(actions.confirmIn(t, sugCat))}>Use {sugCat}{hint}</button>
                <button type="button" className="tx-btn" aria-expanded={pick} disabled={busy} onClick={() => setPick((o) => !o)}>Pick another</button>
                {notMine}{later}
              </>
            )}
            {type === "dup" && (
              <>
                <Link className="tx-btn primary" to="/dedup-review" data-primary data-autofocus>Open Dedup Review</Link>
                {later}
              </>
            )}
          </div>
        )}

        {pick && !sure && type === "suggest" && (
          <div className="tx-pick" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setPick(false); } }}>
            <CategoryList current={t.category} rows={rows} exceptId={t.id} categories={categories} disabled={busy} autoFocus expandAs="popover" onPick={(c) => void run(actions.confirmIn(t, c))} />
          </div>
        )}
        {error && <p className="tx-err" role="alert">{error}</p>}
      </div>
    </article>
  );
}
