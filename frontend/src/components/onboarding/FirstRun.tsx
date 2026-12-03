import { Link } from "react-router-dom";
import { artSrc } from "../dashboard/model";
import "./onboarding.css";

/**
 * The empty dashboard. Gmail comes first, because reading the NayaPay emails is the main thing NayaSpend does:
 * the button goes to the setup's trust step (what Google will ask, and why), not straight to Google.
 * A statement and typing one in are the two other ways in.
 */
export function DashboardFirstRun({ gmailConnected }: { gmailConnected: boolean }) {
  return (
    <section className="ns-card ns-empty ob-first">
      <img src={artSrc("empty-month")} alt="A wallet beside an empty calendar" />
      <div>
        {gmailConnected ? (
          <>
            <h2>Welcome. Gmail is connected, so your month will build itself.</h2>
            <p>No NayaPay email has landed yet. The moment one does, it shows up here.</p>
            <Link className="ns-primary" to="/capture-health">See how Gmail is doing</Link>
            <p>Can't wait? Two other ways in.</p>
          </>
        ) : (
          <>
            <h2>Welcome. Let Gmail do the typing.</h2>
            <p>Connect Gmail and NayaSpend fills in your month from your NayaPay emails. Read-only, and yours to end any time.</p>
            <Link className="ns-primary" to="/setup?step=trust">Connect Gmail</Link>
            <p>No Gmail, or would rather not? Two other ways in.</p>
          </>
        )}
        <p className="ob-first-alt">
          <Link to="/statement-upload">Upload a statement</Link>
          <Link to="/log-transaction">Add a purchase by hand</Link>
        </p>
      </div>
    </section>
  );
}

/** The dashboard before the first purchase arrives while Gmail is being read: the shapes of the real thing, quietly shimmering. */
export function LiveSkeleton() {
  return (
    <div className="ob-skel" data-testid="live-skeleton" aria-hidden="true">
      <div className="ob-card">
        <span className="ob-sk" style={{ width: "34%" }} />
        <span className="ob-sk is-big" style={{ width: "60%" }} />
        <span className="ob-sk" style={{ width: "42%" }} />
      </div>
      <div className="ob-skel-stats">
        {[0, 1, 2].map((i) => <div key={i} className="ob-card"><span className="ob-sk" style={{ width: "50%" }} /><span className="ob-sk" style={{ width: "80%" }} /></div>)}
      </div>
      <div className="ob-card">
        {[0, 1, 2].map((i) => <span key={i} className="ob-sk is-row" />)}
      </div>
    </div>
  );
}
