import { useEffect, useState } from "react";
import { showError } from "../ToastProvider";
import { parseProvenance, nameOf } from "../transactions/model";
import type { Transaction, CategoryChange } from "../../types/transaction";
import type { useCategoryChange } from "./useCategories";

// After a category is picked: "Put every transfer to Saif Ullah in Ride sharing?", with Always or Just this one.
// Shops default to Always, people (sent/got transfers) to Just this one: a friend can be rides one day and rent the next.
// Always can also move the earlier payments, and the count is shown live before confirming.

export type PayeeKind = "person" | "shop";
export const payeeKind = (t: Transaction): PayeeKind => {
  const kind = parseProvenance(t.provenance)?.kind;
  return kind === "sent" || kind === "got" ? "person" : "shop";
};
/** "transfer to", "transfer from", "payment from" or "payment to": the words that fit the payment. */
export function payeeNoun(t: Transaction): string {
  const kind = parseProvenance(t.provenance)?.kind;
  if (kind === "sent") return "transfer to";
  if (kind === "got") return "transfer from";
  return t.amount > 0 ? "payment from" : "payment to";
}
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

type Props = {
  t: Transaction;
  category: string;
  /** What the first step (moving this payment) returned, so Undo can reverse both steps. */
  first: CategoryChange | null;
  change: ReturnType<typeof useCategoryChange>;
  onClose: () => void;
};

export function CategoryAsk({ t, category, first, change, onClose }: Props) {
  const name = nameOf(t);
  const noun = payeeNoun(t);
  const [always, setAlways] = useState(payeeKind(t) === "shop");
  const [move, setMove] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  // The live count of earlier payments that would move.
  useEffect(() => {
    let live = true;
    setCount(null);
    change.earlier(t, category).then((n) => { if (live) setCount(n); }).catch(() => { if (live) setCount(0); });
    return () => { live = false; };
  }, [change, t.id, category]); // eslint-disable-line react-hooks/exhaustive-deps

  const n = count ?? 0;
  const willMove = always && move && n > 0;

  async function confirm() {
    if (busy) return;
    if (!always) {
      change.toastUndo(`Moved to ${category}.`, [first]);
      onClose();
      return;
    }
    setBusy(true);
    const saved = await change.always(t, category, willMove);
    setBusy(false);
    if (!saved) { showError("We couldn’t save the rule. This payment did move."); return; }
    change.toastUndo(`${name} now goes to ${category}${saved.moved ? `, ${saved.moved} earlier moved` : ""}.`, [first, saved]);
    onClose();
  }

  const label = always ? (willMove ? `Save rule, move ${n}` : "Save rule") : "Done";
  const future = noun.replace(" to", "").replace(" from", "");
  return (
    <div className="cg-ask" role="group" aria-label="Remember this">
      <h3>Put every {noun} {name} in {category}?</h3>
      <div className="cg-seg" role="group" aria-label="How often">
        <button type="button" aria-pressed={always} onClick={() => setAlways(true)}>Always</button>
        <button type="button" aria-pressed={!always} onClick={() => setAlways(false)}>Just this one</button>
      </div>
      {always ? (
        <>
          {count === null ? <p className="cg-why" aria-live="polite">Counting the earlier ones…</p> : n > 0 && (
            <label className="cg-check">
              <input type="checkbox" checked={move} onChange={(e) => setMove(e.target.checked)} />
              <span>Also move the {n} earlier {plural(n, "one", "ones")}</span>
            </label>
          )}
          <p className="cg-why">
            Future {future}s {noun.endsWith("from") ? "from" : "to"} {name} will land in {category} on their own.
            {count !== null && n > 0 ? (willMove ? ` ${n} will move now.` : " Earlier ones stay where they are.") : ""}
          </p>
        </>
      ) : (
        <p className="cg-why">Only this one moved. We’ll ask again next time.{payeeKind(t) === "person" ? " People get this one by default, since a friend can be rides one day and rent the next." : ""}</p>
      )}
      <div className="cg-formrow"><button type="button" className="cg-btn primary" disabled={busy} onClick={() => void confirm()}>{label}</button></div>
    </div>
  );
}
