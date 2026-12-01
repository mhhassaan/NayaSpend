import { useState } from "react";
import { showSuccess } from "../index";
import type { TransactionActions } from "../transactions/useTransactionActions";
import type { Email } from "./model";

// "Not a purchase" on an email we held back. There is no undo once the server accepts it, so it asks first,
// the same way "Not my purchase" does on the Transactions page.
export function RejectControl({ email, actions, quiet }: { email: Email; actions: TransactionActions; quiet?: boolean }) {
  const [sure, setSure] = useState(false);
  const busy = actions.busy === email.id;
  const error = actions.error && actions.error.id === email.id ? actions.error.message : null;

  async function confirm() {
    const ok = await actions.reject(email.row);
    if (ok) showSuccess("Removed. That email won't count in your totals.");
  }

  if (!sure) {
    return <button type="button" className={quiet ? "cp-lnk" : "cp-btn sm"} disabled={busy} onClick={() => setSure(true)}>Not a purchase</button>;
  }
  return (
    <span className="cp-sure" role="group" aria-label="Confirm: not a purchase">
      <span>Remove this capture?</span>
      <button type="button" className="cp-lnk is-warn" disabled={busy} onClick={() => void confirm()}>Yes, remove it</button>
      <button type="button" className="cp-lnk" disabled={busy} onClick={() => setSure(false)}>Keep it</button>
      {error && <span className="cp-err" role="alert">{error}</span>}
    </span>
  );
}
