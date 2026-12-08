import type { CSSProperties } from "react";
import { CatIcon } from "../categories/icons";
import { lookOf, useCategoryLooks } from "../categories/registry";
import { catVar } from "./model";
import "./catChip.css";

// One category chip: the category's icon in a tinted disc, then its name. Selected = filled tint (aria-pressed).
// Shared by the Transactions picker, the review stories and Log a transaction, so they always look the same.

type Props = { category: string; on?: boolean; disabled?: boolean; onClick: () => void };

export function CatChip({ category, on = false, disabled, onClick }: Props) {
  useCategoryLooks();
  return (
    <button type="button" className="tx-chip" style={{ "--cc": catVar(category) } as CSSProperties} aria-pressed={on} disabled={disabled} onClick={onClick}>
      <i aria-hidden="true"><CatIcon name={lookOf(category).icon} size={13} /></i>{category}
    </button>
  );
}
