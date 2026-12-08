import { useSyncExternalStore } from "react";
import { BUILTIN_CATEGORY_STYLE, CANONICAL_CATEGORIES } from "../../../../shared/categories";
import type { Category } from "../../types/transaction";

// What every category looks like (icon and colour), in one place that plain functions can read.
// Built-ins are fixed. The user's own come from GET /categories (useCategories writes them here), so
// catVar() and the chips can draw them without every caller passing the list around. Anything else
// (older free-text categories) keeps the colour it always got from its name.

export type Look = { icon: string; color: string; custom: boolean; known: boolean };

let custom = new Map<string, Look & { name: string }>();
let version = 0;
const listeners = new Set<() => void>();

const key = (name: string) => name.trim().toLowerCase();

export function setCustomCategories(list: Category[]) {
  const next = new Map<string, Look & { name: string }>();
  for (const c of list) if (!c.builtin) next.set(key(c.name), { name: c.name, icon: c.icon, color: c.color, custom: true, known: true });
  const same = next.size === custom.size && [...next].every(([k, v]) => { const o = custom.get(k); return o && o.name === v.name && o.icon === v.icon && o.color === v.color; });
  if (same) return;
  custom = next;
  version += 1;
  listeners.forEach((l) => l());
}

export function resetCustomCategories() { setCustomCategories([]); }

export const customNames = () => [...custom.values()].map((c) => c.name);
export const isBuiltin = (name: string) => CANONICAL_CATEGORIES.includes(name);

function hashColor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 997;
  return `c${(h % 4) + 1}`; // free-text categories borrow the bright colours
}

export function lookOf(name: string): Look {
  const b = BUILTIN_CATEGORY_STYLE[name];
  if (b) return { ...b, custom: false, known: true };
  const c = custom.get(key(name));
  if (c) return c;
  return { icon: "tag", color: hashColor(name), custom: false, known: false };
}

/** Re-renders the caller when a custom category is added, restyled, renamed or removed. */
export function useCategoryLooks(): number {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => version, () => version);
}
