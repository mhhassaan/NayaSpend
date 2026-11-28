import { Link } from "react-router-dom";
import { Art } from "../draft";

// No purchases at all yet. Neither pane is left blank: the left says what to do first,
// the right says how purchases get here.
export function FirstRun() {
  return (
    <section className="tx-card tx-split tx-first" aria-label="Transactions">
      <div className="tx-lp">
        <div className="tx-empty tx-welcome">
          <Art name="share-month" className="tx-eart" />
          <p>Your first purchase has a home here.</p>
          <span className="tx-why">Connect Gmail, upload a statement or type a purchase you want to remember.</span>
          <div className="tx-eacts">
            <Link className="tx-btn sm primary" to="/log-transaction">+ Add transaction</Link>
            <Link className="tx-btn sm" to="/statement-upload">Upload statement</Link>
            <Link className="tx-btn sm" to="/capture-health">Connect Gmail</Link>
          </div>
        </div>
      </div>
      <aside className="tx-detail" aria-label="How purchases arrive">
        <div className="tx-din">
          <h2 className="tx-dm">Three ways purchases arrive</h2>
          <p className="tx-dd">Each one ends up in this list, grouped by day.</p>
          <ol className="tx-ways">
            <li>
              <Art name="nayapay-receipt" />
              <span><b>NayaPay emails</b><small>Connect Gmail and every NayaPay receipt is picked up by itself.</small></span>
            </li>
            <li>
              <Art name="statement-upload" />
              <span><b>Statements</b><small>Upload a bank statement and its rows are added in one go.</small></span>
            </li>
            <li>
              <Art name="kept-savings" />
              <span><b>Typed in</b><small>Missed one? Add it yourself in a few seconds.</small></span>
            </li>
          </ol>
        </div>
      </aside>
    </section>
  );
}
