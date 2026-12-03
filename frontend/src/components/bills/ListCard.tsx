import { BillArt, CheckIcon, FoundInEmail, Spot } from "./parts";
import { addDays, long, looksPaid, plural, rel, rs, short, subText, type Ctx, type Item } from "./model";
import type { Bill } from "../../types/transaction";

// The list beside the calendar. It starts as "the next 14 days", not "the selected day": hover previews a day, a click
// pins it, "Show next 14 days" lets go. Each row opens the bill; the circle marks it paid.

export type ListView = { kind: "day" | "win" | "month"; date?: string; items: Item[] };

function Row({ it, ctx, paying, onOpen, onPay }: { it: Item; ctx: Ctx; paying: number | null; onOpen: (b: Bill, el: HTMLElement) => void; onPay: (b: Bill) => void }) {
  const b = it.bill;
  const lp = it.kind === "paid" || it.projected ? null : looksPaid(b, ctx);
  return (
    <div className="bl-lr" data-row data-st={`${it.kind}${it.projected ? " proj" : ""}`} data-paying={paying === b.id}>
      <button type="button" className="bl-lc" data-bill-id={b.id} onClick={(e) => onOpen(b, e.currentTarget)}>
        <BillArt vendor={b.vendor} logoFileId={b.logoFileId} />
        <span className="bl-lm">
          <b>{b.vendor}</b>
          <small>{subText(it, ctx.today)}</small>
          {b.source === "email" && <FoundInEmail />}
          {lp && <span className="bl-lk">Looks paid · {rs(lp.amount)} on {short(lp.tx.date)}</span>}
        </span>
        <span className="bl-la">{rs(b.expectedAmount)}</span>
      </button>
      {it.kind === "paid" ? (
        <span className="bl-lt ok" role="img" aria-label="Paid"><CheckIcon /></span>
      ) : it.projected ? (
        <span className="bl-lt" />
      ) : (
        <span className="bl-lt">
          <button type="button" className={`bl-tick${paying === b.id ? " pop" : ""}`} aria-label={`Mark ${b.vendor} as paid`} onClick={() => onPay(b)}>
            <span className="bl-tk-ring" /><CheckIcon />
          </button>
        </span>
      )}
    </div>
  );
}

export function ListCard({ view, ctx, monthLabel, windowDays, isCur, pinned, paying, nextBeyond, onUnpick, onOpen, onPay }: {
  view: ListView;
  ctx: Ctx;
  monthLabel: string;
  windowDays: number;
  isCur: boolean;
  pinned: boolean;
  paying: number | null;
  nextBeyond: string | null;
  onUnpick: () => void;
  onOpen: (b: Bill, el: HTMLElement) => void;
  onPay: (b: Bill) => void;
}) {
  const winEnd = addDays(ctx.today, windowDays - 1);
  const groups = new Map<string, Item[]>();
  for (const i of view.items) {
    const k = i.kind === "overdue" && view.kind !== "day" ? "~late" : i.date;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const keys = [...groups.keys()].sort((a, b) => (a === "~late" ? -1 : b === "~late" ? 1 : a < b ? -1 : 1));
  const total = view.items.reduce((n, i) => n + i.bill.expectedAmount, 0);
  const title = view.kind === "day" ? long(view.date!) : view.kind === "win" ? `Next ${windowDays} days` : `All of ${monthLabel}`;
  const sub = view.kind === "day" ? rel(view.date!, ctx.today) : view.kind === "win" ? `${short(ctx.today)} to ${short(winEnd)}` : plural(view.items.length, "bill", "bills");
  return (
    <section className="bl-lst" aria-label="Bills">
      <div className="bl-lh2">
        <div>
          <h2>{title}</h2>
          <p>{sub}{view.items.length ? ` · ${rs(total)}` : ""}</p>
        </div>
        {pinned && <button type="button" className="bl-btn sm" onClick={onUnpick}>Show {isCur ? `next ${windowDays} days` : `all of ${monthLabel}`}</button>}
      </div>
      {keys.length ? keys.map((k) => (
        <section key={k} className="bl-dg" aria-label={k === "~late" ? "Past the date" : long(k)}>
          <h3 className={`bl-dh${k === "~late" ? " late" : ""}`}>
            <span>{k === "~late" ? "Past the date" : long(k)}{k === ctx.today && <em>today</em>}</span>
            {k !== "~late" && <small>{rel(k, ctx.today)}</small>}
          </h3>
          {groups.get(k)!.map((it) => <Row key={`${it.bill.id}-${it.date}-${it.kind}`} it={it} ctx={ctx} paying={paying} onOpen={onOpen} onPay={onPay} />)}
        </section>
      )) : (
        <div className="bl-le0">
          <Spot name="empty-month" />
          <p>{view.kind === "win" ? `Nothing due in the next ${windowDays} days.` : view.kind === "day" ? "Nothing due on this day." : `Nothing due in ${monthLabel}.`}</p>
          <small>{view.kind === "win" && nextBeyond ? `The next one is on ${long(nextBeyond)}.` : "Repeats are worked out up to 3 months ahead."}</small>
        </div>
      )}
    </section>
  );
}
