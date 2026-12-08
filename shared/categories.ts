export const CANONICAL_CATEGORIES = ["Transfers", "Health", "Food & Dining", "Groceries", "Transport", "Utilities", "Uncategorized"];

export type TransactionSuggestion = {
  category?: string;
  vendor?: string;
  // Positive magnitude in integer paisa, like transactions.amount.
  amount?: number;
  direction?: "in" | "out";
  suggestedAt: string;
  model: string;
};

/* ---------- category look: icons and colours (pure data, shared by backend and frontend) ---------- */

/** The built-in categories' fixed icon and colour. Colours are palette ids (c1..c7), mapped to CSS vars by the app. */
export const BUILTIN_CATEGORY_STYLE: Record<string, { icon: string; color: string }> = {
  Transfers: { icon: "transfer", color: "c2" },
  Health: { icon: "heart", color: "c3" },
  "Food & Dining": { icon: "fork", color: "c1" },
  Groceries: { icon: "cart", color: "c6" },
  Transport: { icon: "bus", color: "c4" },
  Utilities: { icon: "bolt", color: "c7" },
  Uncategorized: { icon: "tag", color: "c5" },
};

/** Icons a custom category may use. */
export const CATEGORY_ICONS = ["car", "bike", "plane", "bus", "heart", "bag", "gift", "home", "book", "paw", "coffee", "music", "dumbbell", "phone", "wallet", "fork", "cart", "bolt"] as const;
/** Colours a custom category may use (grey, c5, stays with Uncategorized). */
export const CATEGORY_COLORS = ["c1", "c2", "c3", "c4", "c6", "c7"] as const;

export const CATEGORY_NAME_MAX = 24;
export const CUSTOM_CATEGORY_LIMIT = 20;

/**
 * Whether a payee name can carry a "remember" rule. An email we could not read is filed under its
 * sender ("NayaPay <service@nayapay.com>"), which is not a payee: a rule on it would send every
 * future unreadable email to one category. Bare email addresses are refused for the same reason.
 */
export function canRemember(vendor: string): boolean {
  const v = vendor.trim();
  return v.length > 0 && !/<[^>]*@[^>]*>/.test(v) && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v);
}
