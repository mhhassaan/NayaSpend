import { useRef, useState } from "react";
import { CategorySelect } from "../CategorySelect";
import { showSuccess } from "../index";
import { Modal } from "./Modal";
import { fmtInput, parseAmount, type Plan } from "./model";
import { saveError, type BudgetActions } from "./useBudgetActions";

// One sheet to make a plan or change one (limit and category together).
export type FormTarget =
  | { kind: "create"; category?: string; amount?: string }
  | { kind: "edit"; plan: Plan; focus: "limit" | "category" };

export function PlanForm({ target, categories, actions, onClose, onSaved }: { target: FormTarget; categories: string[]; actions: BudgetActions; onClose: () => void; onSaved?: (category: string) => void }) {
  const edit = target.kind === "edit" ? target.plan : null;
  const [category, setCategory] = useState(edit?.category ?? (target.kind === "create" ? target.category : undefined) ?? "Uncategorized");
  const [limit, setLimit] = useState(edit ? fmtInput(edit.limit) : target.kind === "create" ? target.amount ?? "" : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  async function save() {
    if (submitting.current) return;
    const parsed = parseAmount(limit);
    if ("error" in parsed) { setError(parsed.error); return; }
    setError(null);
    if (edit) {
      const json: { limitAmount?: number; category?: string } = {};
      if (parsed.cents !== edit.limit) json.limitAmount = parsed.cents;
      if (category !== edit.category) json.category = category;
      if (!Object.keys(json).length) { onClose(); return; }
      submitting.current = true; setBusy(true);
      try {
        await actions.change(edit.id, json);
        showSuccess("Plan updated");
        onSaved?.(category);
        onClose();
      } catch (err) { setError(saveError(err, category)); }
      finally { submitting.current = false; setBusy(false); }
      return;
    }
    submitting.current = true; setBusy(true);
    try {
      await actions.create(category, parsed.cents);
      showSuccess("Plan added");
      onSaved?.(category);
      onClose();
    } catch (err) { setError(saveError(err, category)); }
    finally { submitting.current = false; setBusy(false); }
  }

  const title = edit ? `Change the ${edit.category} plan` : "Add a plan";
  return (
    <Modal
      label={title}
      onClose={onClose}
      initialFocus={target.kind === "edit" && target.focus === "category" ? "#bd-cat" : "input"}
      foot={
        <>
          <button type="button" className="bd-btn" onClick={onClose}>Cancel</button>
          <button type="submit" form="bd-plan-form" className="bd-btn primary" disabled={busy}>Save plan</button>
        </>
      }
    >
      <form id="bd-plan-form" className="bd-form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="bd-fl">
          <span>Category</span>
          <CategorySelect id="bd-cat" aria-label="Category" value={category} onChange={setCategory} extraCategories={[...categories, category]} />
        </label>
        <label className="bd-fl">
          <span>Monthly plan (Rs.)</span>
          <span className="bd-amt">
            <span className="pre" aria-hidden="true">Rs.</span>
            <input
              aria-label="Monthly plan"
              inputMode="decimal"
              enterKeyHint="done"
              autoComplete="off"
              placeholder="e.g. 10,000"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
            />
          </span>
        </label>
        <p className="bd-err" role="alert">{error}</p>
        <p className="bd-hintp">A plan repeats every month until you change it. We’ll email you at 80% and again at 100%. Nothing is ever blocked.</p>
      </form>
    </Modal>
  );
}
