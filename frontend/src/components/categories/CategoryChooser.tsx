import { useMemo, useState } from "react";
import "./categories.css";
import type { CategoryChange, Transaction } from "../../types/transaction";
import { CategoryList } from "../transactions/CategoryList";
import { CategoryAsk } from "./CategoryAsk";
import { CategoryForm } from "./CategoryForm";
import { useCategories, useCategoryActions, useCategoryChange, useCategoryRules } from "./useCategories";
import { errorText } from "../../api/errors";
import { canRemember } from "../../../../shared/categories";

// The whole "give this payment a category" flow, shared by a purchase's panel and the Categories page's "Needs a home":
// the chips (with a dashed "+ New category"), the inline new-category form, then the Always / Just this one question.
// Picking moves this payment at once; the rule is only saved when "Always" is confirmed.

type Props = {
  t: Transaction;
  rows: Transaction[];
  categories: string[];
  onClose: () => void;
};

export function CategoryChooser({ t, rows, categories, onClose }: Props) {
  const change = useCategoryChange();
  const actions = useCategoryActions();
  const list = useCategories();
  const rules = useCategoryRules();
  const [phase, setPhase] = useState<{ category: string; first: CategoryChange | null } | null>(null);
  const [creating, setCreating] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const taken = useMemo(() => [...(list.data ?? []).map((c) => c.name), ...categories], [list.data, categories]);

  async function choose(category: string) {
    if (busy) return;
    if (category === t.category) { onClose(); return; }
    setBusy(true);
    const first = await change.pick(t, category);
    setBusy(false);
    if (!first) return;
    const key = t.vendorNormalized.trim().toLowerCase();
    if (!canRemember(key) || rules.data?.some((r) => r.vendor === key && r.category === category)) {
      // A rule already sends this payee here: nothing left to ask.
      change.toastUndo(`Moved to ${category}.`, [first]);
      onClose();
      return;
    }
    setCreating(null);
    setPhase({ category, first });
  }

  if (phase) {
    return <CategoryAsk t={t} category={phase.category} first={phase.first} change={change} onClose={onClose} />;
  }
  return (
    <>
      <CategoryList
        current={t.category}
        rows={rows}
        exceptId={t.id}
        categories={categories}
        disabled={busy}
        autoFocus={creating === null}
        onPick={(c) => void choose(c)}
        onNew={(suggest) => setCreating(suggest ?? "")}
      />
      {creating !== null && (
        <div className="cg-newform">
          <h3>New category</h3>
          <CategoryForm
            // Re-keyed so a new search term fills the name once.
            key={creating}
            initial={{ name: creating }}
            saveLabel="Create and use it"
            taken={taken}
            onCancel={() => setCreating(null)}
            onSave={async (draft) => {
              try {
                const made = await actions.create(draft);
                await choose(made.name);
              } catch (err) {
                return errorText(err);
              }
            }}
          />
        </div>
      )}
    </>
  );
}

