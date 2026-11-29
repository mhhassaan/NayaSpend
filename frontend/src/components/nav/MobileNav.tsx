import { Fragment, useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { initialOf, useSessionUser } from "../../lib/session";
import { CloseIcon, MoreIcon, SignOutIcon } from "../icons";
import { BillCard, CaptureCard, itemInfo, NavRow, NavTile } from "./NavParts";
import { billSoon, formatCount, MOBILE_TABS, NAV_GROUPS, navItem } from "./model";
import { useNavStatus } from "./useNavStatus";

const CLOSE_MS = 180;

// Phone navigation: four tiles and More on the bottom bar; More opens a bottom sheet with every page,
// the next bill, the capture status, the account and sign out.
export function MobileNav({ onSignOut }: { onSignOut: () => void }) {
  const s = useNavStatus();
  const user = useSessionUser();
  const location = useLocation();
  const [mounted, setMounted] = useState(false);
  const [closing, setClosing] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const timer = useRef<number>();
  const billDot = billSoon(s.bill);
  const open = mounted && !closing;
  const moreBad = !!s.capture?.attention;
  const moreDot = s.pairs > 0 || moreBad;
  const onTab = MOBILE_TABS.some((id) => navItem(id).to === "/" ? location.pathname === "/" : location.pathname.startsWith(navItem(id).to));

  const close = useCallback((restore = true) => {
    setClosing(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setMounted(false); setClosing(false); }, CLOSE_MS);
    if (restore) moreRef.current?.focus();
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => { if (mounted) close(false); }, [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = prev; document.removeEventListener("keydown", onKey); };
  }, [open, close]);

  function trap(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab") return;
    const els = Array.from(sheetRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? []);
    if (!els.length) return;
    const first = els[0], last = els[els.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  return (
    <>
      <nav aria-label="Mobile navigation" className="mbar md:hidden">
        {MOBILE_TABS.map((id) => {
          const item = navItem(id);
          const { count, dot, sr } = itemInfo(item, s, billDot);
          return (
            <Fragment key={id}>
            <NavLink to={item.to} end={item.to === "/"} className="mt" aria-describedby={sr ? `mt-d-${id}` : undefined}>
              <span className="mt-ic">
                <NavTile art={item.tile} />
                {count > 0 && <span className="nav-bdg" aria-hidden="true">{formatCount(count)}</span>}
                {dot && <span className="nav-bdg dot" aria-hidden="true" />}
              </span>
              <span className="mt-l">{item.label}</span>
            </NavLink>
            {sr && <span id={`mt-d-${id}`} className="sr-only">{sr}</span>}
            </Fragment>
          );
        })}
        <button ref={moreRef} type="button" className="mt" aria-haspopup="dialog" aria-expanded={open} data-cur={!onTab && !open ? "1" : undefined} onClick={() => { window.clearTimeout(timer.current); setClosing(false); setMounted(true); }}>
          <span className="mt-ic"><MoreIcon width={24} height={24} />{moreDot && <span className={`nav-bdg dot${moreBad ? " bad" : ""}`} aria-hidden="true" />}</span>
          <span className="mt-l">More</span>
        </button>
      </nav>
      {mounted && (
        <>
          <div className="mscrim" data-state={closing ? "closing" : "open"} onClick={() => close()} />
          <div ref={sheetRef} className="msheet" role="dialog" aria-modal="true" aria-label="More" data-state={closing ? "closing" : "open"} onKeyDown={trap}>
            <div className="ms-grab" aria-hidden="true" />
            <div className="ms-head"><b>More</b><button ref={closeRef} type="button" className="ms-x" aria-label="Close" onClick={() => close()}><CloseIcon width={22} height={22} /></button></div>
            <div className="ms-body">
              {NAV_GROUPS.map((g) => (
                <div key={g.id} role="group" aria-label={g.heading}>
                  <p className="ms-h" aria-hidden="true">{g.heading}</p>
                  {g.items.map((item) => <NavRow key={item.id} item={item} s={s} billDot={billDot} variant="sheet" />)}
                </div>
              ))}
              {(s.bill || s.capture) && <p className="ms-h">Status</p>}
              {s.bill && <BillCard bill={s.bill} slim />}
              {s.capture && <CaptureCard row={s.capture} slim={false} />}
              <hr />
              <Link to="/account" className="ms-row ms-acct">
                <span className="avatar" aria-hidden="true">{initialOf(user?.displayName)}</span>
                <span className="ms-t"><b title={user?.displayName}>{user?.displayName ?? "Your account"}</b><small title={user?.email}>{user?.email ?? "Signed in"}</small></span>
              </Link>
              <button type="button" className="ms-btn" onClick={() => { close(false); onSignOut(); }}><SignOutIcon />Sign out</button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
