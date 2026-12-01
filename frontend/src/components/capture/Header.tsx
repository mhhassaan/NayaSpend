import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { API_BASE } from "../../api/base";
import { Greeting } from "../dashboard/Greeting";
import type { Greeting as GreetingText } from "../dashboard/greetingText";
import { landingArt } from "../landing/art";
import type { Act, Display } from "./model";

export type ActHandlers = { onAct: (act: Act) => void; reviewTo: string };

/** The one place an action turns into a button or a link, so the header and the popover agree. */
export function ActButton({ act, label, className, busy, onAct, reviewTo }: { act: Act; label: string; className: string; busy?: boolean } & ActHandlers) {
  if (act === "reconnect") return <a className={className} href={`${API_BASE}/auth/gmail/reconnect`}>{label}</a>;
  if (act === "review") return <Link className={className} to={reviewTo}>{label}</Link>;
  return (
    <button type="button" className={`${className}${busy ? " busy" : ""}`} disabled={act === "none"} aria-busy={busy || undefined} onClick={() => onAct(act)}>
      {busy && <span className="cp-live" aria-hidden="true" />}
      {busy ? "Checking…" : label}
    </button>
  );
}

type Props = {
  greeting: GreetingText;
  gkey: string;
  display: Display | null;
  checking: boolean;
  onPast: () => void;
} & ActHandlers;

export function CaptureHeader({ greeting, gkey, display, checking, onAct, reviewTo, onPast }: Props) {
  const [pop, setPop] = useState(false);
  const [menu, setMenu] = useState(false);
  const popBox = useRef<HTMLDivElement>(null);
  const popBtn = useRef<HTMLButtonElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const menuBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!pop && !menu) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!popBox.current?.contains(t)) setPop(false);
      if (!menuBox.current?.contains(t)) setMenu(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [pop, menu]);
  useEffect(() => { if (pop) requestAnimationFrame(() => popBox.current?.querySelector<HTMLElement>(".cp-pop a, .cp-pop button")?.focus({ preventScroll: true })); }, [pop]);
  useEffect(() => { if (menu) requestAnimationFrame(() => menuBox.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true })); }, [menu]);

  function onPopKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape" && pop) { e.preventDefault(); e.stopPropagation(); setPop(false); popBtn.current?.focus(); }
  }
  function onMenuKey(e: KeyboardEvent<HTMLDivElement>) {
    if (!menu) return;
    const items = [...(menuBox.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setMenu(false); menuBtn.current?.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === "Tab") setMenu(false);
  }

  const pill = display?.pill;
  const live = checking || !!pill?.live;
  const handlers = { onAct: (a: Act) => { setPop(false); onAct(a); }, reviewTo };

  return (
    <header className="nd-head">
      <div className="nd-head-l"><Greeting key={gkey} g={greeting} /></div>
      <div className="nd-acts">
        <div className="cp-pillwrap" ref={popBox} onKeyDown={onPopKey}>
          <button
            ref={popBtn}
            type="button"
            className={`cp-pill${live ? " live" : ""}`}
            data-tone={pill?.tone ?? "muted"}
            aria-haspopup="dialog"
            aria-expanded={pop}
            disabled={!display}
            onClick={() => setPop((v) => !v)}
          >
            <i className="cp-pd" aria-hidden="true" />
            {checking ? <span>Refreshing…</span> : <><span>{pill?.text ?? "Loading…"}</span>{pill?.more ? <span className="cp-pm2">{pill.more}</span> : null}</>}
          </button>
          {pop && display && (
            <div className="cp-pop" role="dialog" aria-label="Connection status">
              <p className="cp-pk">
                {display.lead.icon && <img src={landingArt(display.lead.icon)} alt="" draggable={false} />}
                <span>Connection status</span>
              </p>
              <h3>{display.pop.title}</h3>
              <p>{display.pop.cause}</p>
              <p className="cp-pw"><b>What still works</b>{display.pop.works}</p>
              {display.primary.act !== "none" && (
                <div className="cp-pa">
                  <ActButton act={display.primary.act} label={display.primary.label} className="cp-btn sm" {...handlers} />
                </div>
              )}
            </div>
          )}
        </div>
        {display && (
          <ActButton act={display.primary.act} label={display.primary.label} className="nd-btn is-primary" busy={checking && display.primary.act === "refresh"} onAct={onAct} reviewTo={reviewTo} />
        )}
        <div className="nd-more" ref={menuBox} onKeyDown={onMenuKey}>
          <button ref={menuBtn} type="button" className="nd-btn is-icon" aria-label="More actions" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
          </button>
          <div className="nd-menu" role="menu" aria-label="More actions" hidden={!menu}>
            <button type="button" role="menuitem" onClick={() => { setMenu(false); onPast(); }}>Read past emails</button>
            <Link role="menuitem" to="/statement-upload" onClick={() => setMenu(false)}>Upload a statement instead</Link>
            <Link role="menuitem" to="/account" onClick={() => setMenu(false)}>Account &amp; privacy</Link>
          </div>
        </div>
      </div>
    </header>
  );
}
