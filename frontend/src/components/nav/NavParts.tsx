import { Link, NavLink } from "react-router-dom";
import { API_BASE } from "../../api/base";
import { formatCents } from "../../utils/money";
import { GmailLogo } from "../GmailLogo";
import { PipeLink } from "../PipeLink";
import { landingArt } from "../landing/art";
import { dueChip, formatCount, type CaptureRow, type NavItem, type NextBill } from "./model";
import type { NavStatus } from "./useNavStatus";

export function NavTile({ art }: { art: string }) {
  return <span className="nav-tile" aria-hidden="true"><img src={landingArt(art)} alt="" width={64} height={64} /></span>;
}

/** What a nav item says about itself: a count, a dot, and the sentence for assistive tech and tooltips. */
export function itemInfo(item: NavItem, s: NavStatus, billDot: boolean): { count: number; dot: "bad" | "due" | null; sr: string } {
  if (item.id === "transactions" && s.pending > 0) return { count: s.pending, dot: null, sr: `${s.pending} waiting for review` };
  if (item.id === "dedup" && s.pairs > 0) return { count: s.pairs, dot: null, sr: `${s.pairs} possible ${s.pairs === 1 ? "duplicate" : "duplicates"}` };
  if (item.id === "capture" && s.capture?.attention) return { count: 0, dot: "bad", sr: s.capture.title };
  if (item.id === "bills" && billDot && s.bill) return { count: 0, dot: "due", sr: `next bill ${s.bill.when}` };
  return { count: 0, dot: null, sr: "" };
}

/** One row of the sidebar or the More sheet. */
export function NavRow({ item, s, billDot, variant }: { item: NavItem; s: NavStatus; billDot: boolean; variant: "side" | "sheet" }) {
  const { count, dot, sr } = itemInfo(item, s, billDot);
  const descId = `nav-d-${variant}-${item.id}`;
  const hasCount = count > 0;
  const text = sr;
  return (
    <>
    <NavLink to={item.to} end={item.to === "/"} className={variant === "side" ? "nav-link" : "ms-row"} title={text ? `${item.label} · ${text}` : item.label} aria-describedby={text ? descId : undefined}>
      <NavTile art={item.tile} />
      {variant === "side" ? <span className="nav-label">{item.label}</span> : <span className="ms-t"><b>{item.label}</b></span>}
      {hasCount && <span className="nav-count" aria-hidden="true">{formatCount(count)}</span>}
      {dot === "bad" && <span className="nav-sd" aria-hidden="true" />}
      {variant === "side" && hasCount && <span className="nav-corner" aria-hidden="true">{formatCount(count)}</span>}
      {variant === "side" && dot && <span className={`nav-corner dot${dot === "bad" ? " bad" : ""}`} aria-hidden="true" />}
    </NavLink>
    {text && <span id={descId} className="sr-only">{text}</span>}
    </>
  );
}

export function BillCard({ bill, slim = true }: { bill: NextBill; slim?: boolean }) {
  return (
    <div className="gc gc-bill" data-slim={slim} data-tone="quiet">
      <div className="gc-pop">
        <Link className="gc-link" to="/bills" title={`${bill.vendor} · ${bill.when} · ${formatCents(bill.amountCents)}`}>
          <span className="gc-row">
            <span className="gc-art"><img src={landingArt("bills-due")} alt="" width={48} height={48} /></span>
            <span className="gc-tx"><span className="gc-k">Next bill</span><b className="gc-nm">{bill.vendor}</b><span className="gc-wh"><span className="dt">{bill.when}</span><span className="am">{formatCents(bill.amountCents)}</span></span></span>
          </span>
          <span className="gc-more"><span className="gc-in"><span className="gc-inn"><span className="gc-s">Next bill · <b>{formatCents(bill.amountCents)}</b></span><span className="gc-chip">{dueChip(bill.days)}</span></span></span></span>
        </Link>
      </div>
    </div>
  );
}

function Flow({ pipe }: { pipe: CaptureRow["pipe"] }) {
  return <span className="gc-flow"><img src={landingArt("np-icon")} alt="" width={30} height={30} /><PipeLink state={pipe.state} run={pipe.run} /><span className="gm"><GmailLogo /></span></span>;
}

export function CaptureCard({ row, slim }: { row: CaptureRow; slim: boolean }) {
  const warn = row.tone === "warn";
  const isSlim = !warn || slim;
  return (
    <div className="gc gc-cap" data-slim={isSlim} data-tone={row.tone}>
      <div className="gc-pop">
        <Link className="gc-link" to="/capture-health">
          <span className="gc-row">
            <span className="gc-art"><img src={landingArt("ic-inbox")} alt="" width={48} height={48} /></span>
            <Flow pipe={row.pipe} />
            <span className="gc-tx"><span className="gc-tt"><i className={`sd ${row.tone === "ok" ? "ok" : warn ? "bad" : "mid"}`} /><b className="gc-nm">{row.title}</b></span>{row.line && <span className="gc-wh"><span className="dt">{row.line}</span></span>}</span>
          </span>
          {warn ? <span className="gc-d">{row.detail}</span> : <span className="gc-more"><span className="gc-in"><span className="gc-inn"><Flow pipe={row.pipe} /><span className="gc-s">{row.detail}</span></span></span></span>}
        </Link>
        {row.reconnect && <a className="gc-go" href={`${API_BASE}/auth/gmail/reconnect`}>Sign in to Gmail</a>}
      </div>
    </div>
  );
}
