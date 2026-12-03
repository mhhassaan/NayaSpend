import { useMemo, type KeyboardEvent, type RefObject } from "react";
import { Link } from "react-router-dom";
import { landingArt } from "../landing/art";
import { dayLabel, dshort, nameOf, plural, rs, sumOut } from "../transactions/model";
import type { TransactionActions } from "../transactions/useTransactionActions";
import { RejectControl } from "./Reject";
import { txLink, WINDOW_DAYS, type Display, type Email } from "./model";
import type { Backfill } from "./useBackfill";

type Props = {
  stateKey: string;
  display: Display;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  shown: Email[]; // the window (or everything, once older emails were read), before the search
  rows: Email[]; // what the search leaves
  waiting: Email[];
  showAll: boolean;
  selectedId: number | null;
  q: string;
  searchRef: RefObject<HTMLInputElement>;
  listRef: RefObject<HTMLDivElement>;
  backfill: Backfill;
  actions: TransactionActions;
  onQuery: (q: string) => void;
  onSelect: (id: number) => void;
  onMove: (delta: number) => void;
  onOpenSheet: () => void;
  onPast: () => void;
  onResume: () => void;
};

const GAP = (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5.5M12 16.2v.1" /></svg>
);

function Progress({ backfill, onResume }: { backfill: Backfill; onResume: () => void }) {
  const { status, totals, error, pages } = backfill;
  if (status === "idle") return null;
  // The first page takes a while and its numbers only arrive with it: say so instead of showing "0 read · 0 added".
  if ((status === "running" || status === "pausing") && pages === 0 && totals.processed === 0) {
    return (
      <div className="cp-bfp run" role="status" aria-label="Past emails progress">
        <div className="cp-bfp-t">
          <b><i className="cp-live2" aria-hidden="true" />{status === "pausing" ? "Pausing after this page…" : "Reading your first emails…"}</b>
          {status === "running" && <button type="button" className="cp-btn sm" onClick={backfill.pause}>Pause</button>}
        </div>
        <div className="cp-bfp-bar" role="progressbar" aria-label="Reading your first emails" aria-busy="true"><i /></div>
        <p>The first few emails take a few seconds. The counts show up as soon as they're read.</p>
      </div>
    );
  }
  const cls = status === "done" ? "done" : status === "running" || status === "pausing" ? "run" : "pause";
  const head = status === "done" ? "Finished reading past emails" : status === "running" ? "Reading your past emails" : status === "pausing" ? "Pausing after this page…" : status === "paused" ? "Paused" : "Reading stopped";
  return (
    <div className={`cp-bfp ${cls}`} role="status" aria-label="Past emails progress">
      <div className="cp-bfp-t">
        <b><i className="cp-live2" aria-hidden="true" />{head}</b>
        {status === "running" && <button type="button" className="cp-btn sm" onClick={backfill.pause}>Pause</button>}
        {(status === "paused" || status === "error") && <button type="button" className="cp-btn sm" onClick={onResume}>Resume</button>}
      </div>
      <p>
        <b>{totals.processed.toLocaleString("en")}</b> read · <b>{totals.committed}</b> added
        {totals.quarantined > 0 && <> · <b>{totals.quarantined}</b> need a look</>}
        {totals.fetchFailed > 0 && <> · <b>{totals.fetchFailed}</b> failed to fetch</>}
        {status !== "done" && " · newest first, no total because Gmail doesn't give one"}
      </p>
      {status === "error" && error && <p className="cp-bfp-err" role="alert">{error}</p>}
    </div>
  );
}

export function ListPane(p: Props) {
  const { stateKey, display: d, rows, shown, waiting, backfill, q } = p;
  const searching = !!q.trim();
  const problem = d.problem;

  const groups = useMemo(() => {
    const out: { date: string; rows: Email[] }[] = [];
    for (const e of rows) {
      const g = out[out.length - 1];
      if (g && g.date === e.date) g.rows.push(e);
      else out.push({ date: e.date, rows: [e] });
    }
    return out;
  }, [rows]);

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); p.onMove(e.key === "ArrowDown" ? 1 : -1); }
    else if (e.key === "Escape") {
      e.preventDefault();
      if (q) p.onQuery("");
      else p.listRef.current?.focus({ preventScroll: true });
    } else if (e.key === "Enter" && p.selectedId != null) { e.preventDefault(); e.currentTarget.blur(); p.onOpenSheet(); }
  }

  const count = p.loading ? "Loading emails…"
    : stateKey === "never" ? "No emails yet"
    : searching ? `${rows.length} of ${shown.length} emails match`
    : `${plural(shown.length, "email", "emails")} ${p.showAll ? "so far" : `in the last ${WINDOW_DAYS} days`} · ${shown.filter((e) => !e.waiting).length} became purchases`;

  /* ---------- the list body ---------- */
  let body;
  if (p.loading) {
    body = Array.from({ length: 7 }, (_, i) => (
      <div className="cp-skrow" aria-hidden="true" key={i}>
        <span className="cp-sk" style={{ width: 34, height: 34, borderRadius: 10 }} />
        <span><span className="cp-sk" style={{ height: 14, width: "80%" }} /><span className="cp-sk" style={{ height: 12, width: "30%", marginTop: 6 }} /></span>
        <span className="cp-sk" style={{ height: 16, width: 60 }} />
      </div>
    ));
  } else if (p.failed) {
    body = (
      <div className="cp-empty" role="alert">
        <img className="cp-eart" src={landingArt("ppl-1")} alt="" draggable={false} />
        <p>We couldn't load your emails.</p>
        <span className="cp-why">Your purchases so far are safe. Only this list couldn't be loaded.</span>
        <div className="cp-eacts"><button type="button" className="cp-btn sm primary" onClick={p.onRetry}>Try again</button></div>
      </div>
    );
  } else if (stateKey === "never") {
    body = (
      <div className="cp-empty">
        <img className="cp-eart" src={landingArt("waiting-email")} alt="" draggable={false} />
        <p>No emails read yet.</p>
        <span className="cp-why">Once Gmail is connected, your NayaPay emails show up here one by one, with what we read from each.</span>
      </div>
    );
  } else {
    const gapAt = d.cutoff && !searching ? (() => { const i = groups.findIndex((g) => g.date <= d.cutoff!); return i < 0 ? groups.length : i; })() : -1;
    const gap = d.cutoff ? (
      <div className={`cp-gap${d.gapTone === "bad" ? " bad" : ""}`} role="separator" key="gap">{GAP}<span>Nothing came in after {dshort(d.cutoff)} — the connection stopped here</span></div>
    ) : null;
    const nodes = groups.map((g) => {
      const sum = sumOut(g.rows.map((e) => e.row));
      return (
        <div role="group" aria-label={dayLabel(g.date)} key={g.date}>
          <div className="cp-dayh" aria-hidden="true"><span>{dayLabel(g.date)}</span><span>{plural(g.rows.length, "email", "emails")}{sum ? ` · ${rs(sum)}` : ""}</span></div>
          {g.rows.map((e) => <Row key={e.id} e={e} selected={e.id === p.selectedId} onSelect={p.onSelect} />)}
        </div>
      );
    });
    if (gapAt >= 0 && gap) nodes.splice(gapAt, 0, gap);

    const holdsOlder = backfill.status === "running" || backfill.status === "pausing";
    let foot: { text: string; lead: string; btn: "past" | "blocked" | null };
    if (holdsOlder) foot = { lead: "Reading older emails…", text: ` ${backfill.totals.committed} added so far.`, btn: null };
    else if (backfill.status === "done") foot = { lead: "That's every NayaPay email Gmail has.", text: ` We read ${backfill.totals.processed.toLocaleString("en")} emails.`, btn: null };
    else if (backfill.status === "paused" || backfill.status === "error") foot = { lead: "Reading older emails is paused.", text: ` ${backfill.totals.committed} added so far.`, btn: null };
    else if (d.readBlocked && problem) foot = { lead: "That's every NayaPay email we read before the connection stopped.", text: " New ones can't be read until it's fixed.", btn: "blocked" };
    else foot = { lead: `That's every NayaPay email from the last ${WINDOW_DAYS} days.`, text: "", btn: "past" };

    body = (
      <>
        <Progress backfill={backfill} onResume={p.onResume} />
        {!searching && waiting.length > 0 && (
          <>
            <div className="cp-sech">Needs a look <span className="n">{waiting.length}</span></div>
            {waiting.map((e) => (
              <div className="cp-nlw" key={e.id}>
                <article className="cp-nl" aria-label={`Needs a look: ${e.subject}`} aria-current={p.selectedId === e.id ? true : undefined}>
                  <button type="button" className="cp-nl-top" onClick={() => p.onSelect(e.id)}>
                    <b><i className="cp-dot" /><span>{e.subject}</span></b>
                    <small>{e.reason}</small>
                  </button>
                  <div className="cp-nl-acts">
                    <Link className="cp-btn sm primary" to={txLink(e)}>Review in Transactions</Link>
                    <RejectControl email={e} actions={p.actions} />
                  </div>
                </article>
              </div>
            ))}
          </>
        )}
        {!searching && waiting.length === 0 && !problem && stateKey !== "connecting" && (
          <div className="cp-calm"><img src={landingArt("tour-6")} alt="" draggable={false} /><span><b>Nothing needs a look</b><small>Every email we read is counted.</small></span></div>
        )}
        <div className="cp-sech all">Every email we read</div>
        {nodes}
        {!rows.length && (
          <div className="cp-empty slim">
            <span className="cp-why">
              {searching ? `No email or merchant matches “${q.trim()}”.` : stateKey === "connecting" ? "Emails appear here as they're found." : `No NayaPay emails in the last ${WINDOW_DAYS} days.`}
            </span>
            {searching && <div className="cp-eacts"><button type="button" className="cp-btn sm" onClick={() => p.onQuery("")}>Clear search</button></div>}
          </div>
        )}
        {!searching && stateKey !== "connecting" && (
          <div className="cp-lfoot">
            <p><b>{foot.lead}</b>{foot.text}</p>
            {foot.btn === "past" && <button type="button" className="cp-btn sm" onClick={p.onPast}>Read older emails <span aria-hidden="true">›</span></button>}
            {foot.btn === "blocked" && <button type="button" className="cp-btn sm" disabled>{d.readBlocked}</button>}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="cp-lp">
      <div className="cp-lhead" id="cp-lhead">
        <div className="cp-sf">
          <svg className="cp-mag" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></svg>
          <input
            ref={p.searchRef}
            type="text"
            value={q}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect="off"
            placeholder="Search emails or merchants"
            aria-label="Search emails or merchants"
            onChange={(e) => p.onQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {q && (
            <button type="button" className="cp-qx" aria-label="Clear search" onClick={() => { p.onQuery(""); p.searchRef.current?.focus(); }}>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          )}
        </div>
        <p className="cp-count" aria-live="polite">{count}</p>
      </div>
      <div
        ref={p.listRef}
        className="cp-list"
        role="listbox"
        aria-label="Emails"
        tabIndex={0}
        aria-activedescendant={p.selectedId != null && rows.some((e) => e.id === p.selectedId) ? `cap-r${p.selectedId}` : undefined}
      >
        {body}
      </div>
    </div>
  );
}

function Row({ e, selected, onSelect }: { e: Email; selected: boolean; onSelect: (id: number) => void }) {
  const t = e.row, inn = t.amount > 0;
  let end;
  if (e.unreadable) end = <><i className="cp-dot" title="Needs a look" /><span className="cp-pillchip">Couldn't read</span></>;
  else end = (
    <>
      {e.waiting && <i className="cp-dot" title="Needs a look" />}
      <span className="cp-got"><span className={`cp-amt${inn ? " in" : ""}`}>{inn ? "+" : ""}{rs(t.amount)}</span><small>{nameOf(t)}</small></span>
    </>
  );
  return (
    <div className="cp-r" role="option" id={`cap-r${e.id}`} aria-selected={selected} onClick={() => onSelect(e.id)}>
      <span className="cp-art"><img src={landingArt("np-icon")} alt="" draggable={false} /></span>
      <span className="cp-m"><b>{e.subject}</b><small>{e.waiting ? "Held back for a look" : "From NayaPay"}</small></span>
      <span className="cp-end">{end}</span>
    </div>
  );
}
