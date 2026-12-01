import { useState } from "react";
import { CheckIcon, FileIcon, MailIcon, RowIcon, UndoIcon } from "./parts";
import { diagramLabel, effectText, impact, long, signed, whatHappened, type Out, type Settled } from "./model";

// Settled pairs: one collapsed group at the end of the page, dimmed rows with a kept / hidden mini diagram. It lists what the
// API really returns (the side you kept), so a row has a purchase date but no "decided on" date, and nothing here can be reopened.

const PAGE = 25;

function Tile({ side, kept }: { side: "email" | "statement"; kept: boolean }) {
  return (
    <span className="dd-dgt" data-kept={kept}>
      {side === "email" ? <MailIcon /> : <FileIcon />}
      {kept && <i className="dd-dgk"><CheckIcon size={10} weight={3.4} /></i>}
    </span>
  );
}

function Diagram({ out }: { out: Out }) {
  return (
    <span className="dd-dg" role="img" aria-label={diagramLabel(out)}>
      <Tile side="email" kept={out !== "statement"} />
      <Tile side="statement" kept={out !== "email"} />
    </span>
  );
}

function Row({ s, onUndo }: { s: Settled; onUndo: (gid: string) => void }) {
  return (
    <li className="dd-cr" data-saving={s.saving}>
      <RowIcon vendor={s.vendor} category={s.category} logoFileId={s.logoFileId} className="dd-aw40" />
      <span className="dd-cr-m">
        <b>{s.vendor}</b>
        <small>Purchase {long(s.date)} · {whatHappened(s.out)}{s.saving ? " · saving" : ""}</small>
      </span>
      <Diagram out={s.out} />
      <span className="dd-cr-a">
        {s.saving && s.sending ? <span className="dd-none">Saving…</span>
          : s.saving
          ? <button type="button" className="dd-btn sm" aria-label={`Undo ${s.vendor}`} onClick={() => onUndo(s.gid)}><UndoIcon /> Undo</button>
          : <span className={`dd-amt dim ${s.amount < 0 ? "out" : "in"}`}>{signed(s.amount)}</span>}
      </span>
    </li>
  );
}

export function SettledGroup({ rows, onUndo }: { rows: Settled[]; onUndo: (gid: string) => void }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const fx = impact(rows.filter((r) => r.out !== "both"));
  const sub = rows.length ? effectText(fx.spent, fx.got) : "Nothing settled yet";
  const visible = rows.slice(0, shown);
  return (
    <section className="dd-card dd-grp dd-rs" data-open={open} aria-labelledby="dd-rs-h">
      <h2 id="dd-rs-h" className="dd-rs-h">
        <button type="button" className="dd-rs-ch" aria-expanded={open} aria-controls="dd-rs-body" onClick={() => setOpen((v) => !v)}>
          <span className="dd-rs-cm">
            <span className="dd-rs-t">Settled <span className="dd-cnt">{rows.length}</span></span>
            <span className="dd-rs-s">{sub}</span>
          </span>
          <i className="dd-chv" aria-hidden="true" />
        </button>
      </h2>
      <div className="dd-rs-x" id="dd-rs-body">
        <div className="dd-rs-xi" ref={(el) => el?.toggleAttribute("inert", !open)}>
          {rows.length ? (
            <ul className="dd-cl">
              {visible.map((r) => <Row key={r.key} s={r} onUndo={onUndo} />)}
            </ul>
          ) : <p className="dd-none dd-pad">Nothing settled yet. Pairs you settle will be listed here.</p>}
          {rows.length > shown && <button type="button" className="dd-btn sm dd-more" onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more</button>}
          {rows.length > 0 && <p className="dd-rs-note">Newest purchase first. A hidden entry leaves your ledger, so only the one you kept is listed.</p>}
        </div>
      </div>
    </section>
  );
}
