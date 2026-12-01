import { Link } from "react-router-dom";
import { looksShort, type Ctx, type Item, looksPaid } from "./model";
import type { Bill } from "../../types/transaction";

// "Looks paid": a captured payment close to a bill's date. A suggestion, never automatic: one tap to say yes.
export function LooksPaidCard({ items, ctx, onPay }: { items: Item[]; ctx: Ctx; onPay: (b: Bill) => void }) {
  const hits = items.flatMap((i) => { const lp = looksPaid(i.bill, ctx); return lp ? [{ bill: i.bill, lp }] : []; });
  return (
    <section className="bl-calc bl-aside" aria-label="Looks paid">
      {hits.length ? (
        <>
          <p className="bl-sh">Looks paid <span className="mut">{hits.length}</span></p>
          <ul className="bl-lkl">
            {hits.slice(0, 4).map(({ bill, lp }) => (
              <li key={bill.id}>
                <div><b>{bill.vendor}</b><small title={`Matched: ${lp.tx.vendorRaw}`}>{looksShort(lp)}</small></div>
                <button type="button" className="bl-btn sm primary" aria-label={`Yes, mark ${bill.vendor} paid`} onClick={() => onPay(bill)}>Yes, mark paid</button>
              </li>
            ))}
          </ul>
          {hits.length > 4 && <p className="bl-none">+{hits.length - 4} more in the list</p>}
        </>
      ) : (
        <>
          <p className="bl-sh">Reminders</p>
          <p className="bl-none">We email you before each date, so nothing here needs watching.</p>
        </>
      )}
      <p className="bl-subnote">Netflix and Spotify live in <Link to="/subscriptions" className="bl-lnk-i">Subscriptions</Link>.</p>
    </section>
  );
}
