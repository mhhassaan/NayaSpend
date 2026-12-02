import { useId, useState, type CSSProperties, type KeyboardEvent, type Ref } from "react";
import { Art } from "../draft";
import { categoryArt } from "../dashboard/model";
import { MerchantLogo } from "../MerchantLogo";
import { DateField } from "../DateField";
import { catVar } from "../transactions/model";
import { CatChip } from "../transactions/CatChip";
import { CANONICAL_CATEGORIES } from "../../../../shared/categories";
import { addDays, relDay } from "./dates";
import { shortDate } from "../dateMath";
import { rs, suggest, type Dir, type Look, type Place, lookText } from "./model";
import type { Entry } from "./useDeferredLog";

// The pieces of the Log a transaction page, one export each.

const svg = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
const InfoIcon = () => <svg {...svg} width="18" height="18" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>;
const RepeatIcon = () => <svg {...svg} width="16" height="16" strokeWidth="2.2"><path d="M17 3l3 3-3 3" /><path d="M4 11V9a3 3 0 013-3h13M7 21l-3-3 3-3" /><path d="M20 13v2a3 3 0 01-3 3H4" /></svg>;

/** The tile at the start of a row: the merchant's real logo from a NayaPay email when there is one, the category art otherwise. */
export function Tile({ category, logoFileId, small }: { category: string; logoFileId?: string | null; small?: boolean }) {
  return <span className={`lt-art${small ? " sm" : ""}`}><MerchantLogo fileId={logoFileId}><Art name={categoryArt(category)} /></MerchantLogo></span>;
}

/* ---------- money in / money out ---------- */
/** Two options with one highlight that slides between them (a transformed thumb; reduced motion just switches). */
export function DirSwitch({ dir, onChange }: { dir: Dir; onChange: (d: Dir) => void }) {
  return (
    <div className="lt-seg" role="group" aria-label="Money out or in" data-dir={dir}>
      <span className="lt-thumb" aria-hidden="true" />
      <button type="button" data-dir="out" aria-pressed={dir === "out"} onClick={() => onChange("out")}>Money out</button>
      <button type="button" data-dir="in" aria-pressed={dir === "in"} onClick={() => onChange("in")}>Money in</button>
    </div>
  );
}

/* ---------- how much ---------- */
type AmountProps = {
  value: string; dir: Dir; message: string; inputRef: Ref<HTMLInputElement>;
  onChange: (v: string) => void; onBlur: () => void; onEnter: () => void;
  usual: { cents: number; onUse: () => void } | null;
};
export function AmountField({ value, dir, message, inputRef, onChange, onBlur, onEnter, usual }: AmountProps) {
  const id = useId();
  return (
    <div className="lt-fld">
      <label htmlFor={`${id}-a`}>How much</label>
      <div className="lt-big" data-dir={dir} data-bad={!!message}>
        <span className="lt-cur" aria-hidden="true">Rs.</span>
        <input
          id={`${id}-a`} ref={inputRef} inputMode="decimal" autoComplete="off" enterKeyHint="next" placeholder="0" maxLength={14}
          value={value} aria-invalid={!!message} aria-describedby={`${id}-m`}
          onChange={(e) => onChange(e.target.value)} onBlur={onBlur}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } }}
        />
      </div>
      <p className="lt-msg" id={`${id}-m`} role="alert">{message}</p>
      {usual && <div className="lt-usual"><button type="button" className="lt-chip" onClick={usual.onUse}><RepeatIcon /> Same as last time, {rs(usual.cents)}</button></div>}
    </div>
  );
}

/* ---------- who or where ---------- */
type WhoProps = {
  value: string; places: Place[]; message: string; inputRef: Ref<HTMLInputElement>;
  onChange: (v: string) => void; onBlur: () => void; onPick: (p: Place) => void;
};
export function WhoField({ value, places, message, inputRef, onChange, onBlur, onPick }: WhoProps) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [active, setActive] = useState(-1);
  const items = focused && !hidden ? suggest(places, value) : [];
  const open = items.length > 0;
  const pick = (p: Place) => { setHidden(true); setActive(-1); onPick(p); };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!open) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % items.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + items.length) % items.length); }
    else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(items[active]); }
    else if (e.key === "Escape") { e.preventDefault(); setHidden(true); setActive(-1); }
  };
  return (
    <div className="lt-fld">
      <label htmlFor={`${id}-w`}>Who or where</label>
      <div className="lt-ac">
        <input
          id={`${id}-w`} ref={inputRef} className="lt-inp" autoComplete="off" enterKeyHint="done" placeholder="Kolachi, Foodpanda, Ali…" value={value}
          role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-l`}
          aria-activedescendant={open && active >= 0 ? `${id}-o${active}` : undefined}
          aria-invalid={!!message} aria-describedby={`${id}-m`}
          onChange={(e) => { setHidden(false); setActive(-1); onChange(e.target.value); }}
          onFocus={() => { setFocused(true); setHidden(false); }}
          onBlur={() => { setFocused(false); setActive(-1); onBlur(); }}
          onKeyDown={key}
        />
        <ul id={`${id}-l`} role="listbox" aria-label="Places you have paid before" hidden={!open}>
          {items.map((p, i) => (
            <li key={p.key} id={`${id}-o${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(p); }}>
              <Tile category={p.category} logoFileId={p.logoFileId} small />
              <span className="lt-ot"><b>{p.vendor}</b><small>{p.category || "Uncategorized"} · {p.manual ? "you logged this" : "from your emails"}</small></span>
              <span className="lt-oa">{rs(p.cents)}</span>
            </li>
          ))}
        </ul>
      </div>
      <p className="lt-msg" id={`${id}-m`} role="alert">{message}</p>
    </div>
  );
}

/* ---------- when ---------- */
export function DateRow({ date, today, message, onChange }: { date: string; today: string; message: string; onChange: (d: string) => void }) {
  const y = addDays(today, -1);
  const other = date !== today && date !== y;
  return (
    <div className="lt-fld">
      <span className="lt-lb" id="lt-when">When</span>
      <div className="lt-chips lt-when">
        <div className="lt-chips" role="radiogroup" aria-labelledby="lt-when">
          <button type="button" className="lt-chip" role="radio" aria-checked={date === today} onClick={() => onChange(today)}>Today</button>
          <button type="button" className="lt-chip" role="radio" aria-checked={date === y} onClick={() => onChange(y)}>Yesterday</button>
        </div>
        <DateField
          variant="chip" label="Date" value={date} max={today} on={other} invalid={!!message}
          chipText={(d) => (d === today || d === y ? "Other date" : shortDate(d))} onChange={onChange}
        />
      </div>
      <p className="lt-msg" role="alert">{message}</p>
    </div>
  );
}

/* ---------- category ---------- */
const cc = (category: string) => ({ "--cc": catVar(category) }) as CSSProperties;

export function CategoryRow({ cat, guess, open, onToggle, onPick }: { cat: string; guess: { category: string; why: string } | null; open: boolean; onToggle: () => void; onPick: (c: string) => void }) {
  const shown = cat || guess?.category || "";
  return (
    <div className="lt-fld">
      <span className="lt-lb" id="lt-cat">Category</span>
      <div className="lt-catline">
        {shown ? (
          <>
            <span className="lt-pill" data-chosen={!!cat} style={cc(shown)}><i aria-hidden="true" />{shown}</span>
            <span className="lt-why">{cat ? "You chose this" : guess?.why}</span>
          </>
        ) : (
          <>
            <span className="lt-pill" data-none="true"><i aria-hidden="true" />No category yet</span>
            <span className="lt-why">NayaSpend picks one when it saves. You can change it in Transactions.</span>
          </>
        )}
        <button type="button" className="lt-btn sm ghost" aria-expanded={open} onClick={onToggle}>{open ? "Done" : "Change"}</button>
      </div>
      {open && (
        <div className="lt-chips lt-cats" role="group" aria-labelledby="lt-cat">
          {CANONICAL_CATEGORIES.map((c) => <CatChip key={c} category={c} on={c === shown} onClick={() => onPick(c)} />)}
        </div>
      )}
    </div>
  );
}

/* ---------- the look-alike question ---------- */
export function LookNote({ look, onSame, onAnyway, anywayRef }: { look: Look; onSame: () => void; onAnyway: () => void; anywayRef: Ref<HTMLButtonElement> }) {
  return (
    <div className="lt-note" role="status">
      <InfoIcon />
      <div>
        <p>{lookText(look)} Log anyway?</p>
        <div className="lt-acts">
          <button type="button" className="lt-btn sm" onClick={onSame}>Don't log it</button>
          <button type="button" className="lt-btn sm" ref={anywayRef} onClick={onAnyway}>Log anyway</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- the right column ---------- */
type Meta = (vendor: string) => { category: string; logoFileId: string | null } | undefined;
export function VisitList({ entries, today, meta, onUndo, onAgain, onRetry }: { entries: Entry[]; today: string; meta: Meta; onUndo: (id: number) => void; onAgain: (e: Entry) => void; onRetry: (id: number) => void }) {
  return (
    <section className="lt-card" aria-label="Logged in this visit">
      <h2 className="lt-h2">Logged in this visit</h2>
      {entries.length === 0 ? (
        <p className="lt-none">Nothing logged yet. What you log appears here.</p>
      ) : (
        <ul className="lt-list">
          {entries.slice(0, 8).map((e) => {
            const m = meta(e.vendor);
            return (
              <li key={e.id} className="lt-row" data-new={e.status === "saving"}>
                <Tile category={e.category || m?.category || ""} logoFileId={m?.logoFileId} />
                <span className="lt-mid">
                  <span className="lt-t">{e.vendor}</span>
                  <span className="lt-s">{relDay(e.date, today)}{e.category ? ` · ${e.category}` : ""} · {e.status === "saving" ? "Saving…" : e.status === "failed" ? "Could not save" : "Saved"}</span>
                  {e.status === "failed" && e.error && <span className="lt-s lt-bad">{e.error}</span>}
                </span>
                <span className="lt-r">
                  <b className={`lt-amt ${e.dir}`}>{e.dir === "in" ? "+" : "−"}{rs(e.cents)}</b>
                  {e.status === "saving" && <button type="button" className="lt-lnk" aria-label={`Undo ${e.vendor}`} onClick={() => onUndo(e.id)}>Undo</button>}
                  {e.status === "saved" && <button type="button" className="lt-lnk" aria-label={`Log ${e.vendor} again`} onClick={() => onAgain(e)}>Log again</button>}
                  {e.status === "failed" && <button type="button" className="lt-lnk" aria-label={`Try ${e.vendor} again`} onClick={() => onRetry(e.id)}>Try again</button>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function UsualPlaces({ places, loaded, failed, onPick }: { places: Place[]; loaded: boolean; failed: boolean; onPick: (p: Place) => void }) {
  return (
    <section className="lt-card" aria-label="Your usual places">
      <h2 className="lt-h2">Your usual places</h2>
      {places.length ? (
        <div className="lt-spots">
          {places.map((p) => (
            <button key={p.key} type="button" className="lt-spot" onClick={() => onPick(p)}>
              <Tile category={p.category} logoFileId={p.logoFileId} small />
              <span className="lt-sp"><b>{p.vendor}</b><small>{rs(p.cents)} last time</small></span>
            </button>
          ))}
        </div>
      ) : (
        <p className="lt-none">{failed ? "Your history did not load, so suggestions and the duplicate check are off for now." : loaded ? "Places you log often will show up here for one-tap logging." : "Loading your places…"}</p>
      )}
    </section>
  );
}
