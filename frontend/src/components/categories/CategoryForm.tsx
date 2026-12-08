import { useId, useRef, useState, type CSSProperties } from "react";
import { CATEGORY_COLORS, CATEGORY_ICONS, CATEGORY_NAME_MAX } from "../../../../shared/categories";
import { CatIcon } from "./icons";

// The name, icon and colour form: inline under the chips in a purchase's panel, and inside a dialog on the Categories page.

const COLOR_NAMES: Record<string, string> = { c1: "Orange", c2: "Violet", c3: "Pink", c4: "Amber", c6: "Green", c7: "Plum" };
export const colorName = (id: string) => COLOR_NAMES[id] ?? id;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export type CategoryDraftValue = { name: string; icon: string; color: string };

/** The first thing wrong with a name, in plain words, or "". `taken` are the names already in use (any case). */
export function nameProblem(name: string, taken: string[]): string {
  const n = name.trim();
  if (!n) return "Give it a name.";
  if (n.length > CATEGORY_NAME_MAX) return `Keep it under ${CATEGORY_NAME_MAX} characters.`;
  if (taken.some((t) => t.toLowerCase() === n.toLowerCase())) return "You already have one called that.";
  return "";
}

type Props = {
  initial?: Partial<CategoryDraftValue>;
  saveLabel: string;
  /** Names in use that this one may not repeat (leave out the category being edited). */
  taken: string[];
  /** Resolves to a message when the server said no, so it can sit under the name. */
  onSave: (value: CategoryDraftValue) => Promise<string | void>;
  onCancel: () => void;
  autoFocus?: boolean;
};

export function CategoryForm({ initial, saveLabel, taken, onSave, onCancel, autoFocus = true }: Props) {
  const uid = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [icon, setIcon] = useState(initial?.icon ?? "car");
  const [color, setColor] = useState(initial?.color ?? "c6");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function save() {
    if (busy) return;
    const problem = nameProblem(name, taken);
    if (problem) { setError(problem); inputRef.current?.focus(); return; }
    setBusy(true);
    const said = await onSave({ name: name.trim(), icon, color });
    setBusy(false);
    if (said) { setError(said); inputRef.current?.focus(); }
  }

  return (
    <form className="cg-form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="cg-field">
        <label htmlFor={`${uid}-n`}>Name</label>
        <input
          id={`${uid}-n`}
          ref={inputRef}
          className="cg-input"
          maxLength={CATEGORY_NAME_MAX}
          autoComplete="off"
          autoCapitalize="sentences"
          enterKeyHint="done"
          placeholder="Ride sharing"
          autoFocus={autoFocus}
          value={name}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${uid}-e`}
          onChange={(e) => { setName(e.target.value); setError(""); }}
        />
        <p id={`${uid}-e`} className="cg-err" role="alert">{error}</p>
      </div>
      <div className="cg-field">
        <span className="cg-lbl" id={`${uid}-i`}>Icon</span>
        <div className="cg-icons" role="group" aria-labelledby={`${uid}-i`}>
          {CATEGORY_ICONS.map((n) => (
            <button key={n} type="button" aria-label={cap(n)} aria-pressed={n === icon} onClick={() => setIcon(n)}><CatIcon name={n} size={20} /></button>
          ))}
        </div>
      </div>
      <div className="cg-field">
        <span className="cg-lbl" id={`${uid}-c`}>Colour</span>
        <div className="cg-swatches" role="group" aria-labelledby={`${uid}-c`}>
          {CATEGORY_COLORS.map((id) => (
            <button key={id} type="button" aria-label={colorName(id)} aria-pressed={id === color} style={{ "--cc": `var(--nd-${id})` } as CSSProperties} onClick={() => setColor(id)}><i /></button>
          ))}
        </div>
      </div>
      <div className="cg-formrow">
        <div className="cg-prev" aria-live="polite">
          <span className="cg-ico" style={{ "--cc": `var(--nd-${color})`, "--s": "36px" } as CSSProperties}><CatIcon name={icon} size={19} /></span>
          <b>{name.trim() || "Your category"}</b>
        </div>
        <div className="cg-formrow">
          <button type="button" className="cg-btn quiet" onClick={onCancel}>Cancel</button>
          <button type="submit" className="cg-btn primary" disabled={busy}>{saveLabel}</button>
        </div>
      </div>
    </form>
  );
}
