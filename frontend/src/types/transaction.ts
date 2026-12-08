import type { TransactionSuggestion } from "../../../shared/categories";
// Mirrors backend/src/db/schema.ts's row shapes field-for-field (camelCase
// property names, string | null for nullable columns). Hand-written, not
// generated -- kept in sync manually when the backend schema changes.

export type Transaction = {
  id: number;
  amount: number;
  date: string;
  vendorRaw: string;
  vendorNormalized: string;
  category: string;
  source: "gmail_email" | "statement_import" | "manual_missed";
  provenance: string;
  reviewStatus: "pending_review" | "committed";
  dedupGroupId: string | null;
  dedupResolution: "pending" | "kept" | "discarded" | "confirmed_distinct" | null;
  deletedAt: string | null;
  gmailMessageId: string | null;
  statementRowKey: string | null;
  logoFileId?: string | null;
  /** When it happened (UTC ISO), for ordering within a day; null for statement and hand-logged rows. */
  occurredAt?: string | null;
  suggestion?: TransactionSuggestion | null;
  suggestionStatus?: "pending" | "dismissed" | null;
};

export type Budget = {
  id: number;
  category: string;
  limitAmount: number;
  periodType: string;
  lastAlertedThreshold: string | null;
  lastAlertedPeriodStart: string | null;
};

export type Bill = {
  id: number;
  vendor: string;
  expectedAmount: number;
  expectedInterval: string;
  nextDueDate: string;
  lastReminderSentForDueDate: string | null;
  /** 'email' when the bill was created from a NayaPay bill notice; 'manual' (or absent) when the user typed it. */
  source?: "manual" | "email";
  /** NayaPay's biller logo fileId (from the notice), shown through MerchantLogo. */
  logoFileId?: string | null;
  /** When it happened (UTC ISO), for ordering within a day; null for statement and hand-logged rows. */
  occurredAt?: string | null;
};


/** GET /categories: the built-ins (id null, fixed look) and the user's own. `color` is a palette id, c1..c7. */
export type Category = {
  id: number | null;
  name: string;
  icon: string;
  color: string;
  builtin: boolean;
  /** How many "always" rules point here. */
  rules: number;
};

/** GET /categories/rules: one payee that always goes to one category. `vendor` is the normalised key, `name` what to show. */
export type CategoryRule = {
  id: number;
  vendor: string;
  name: string;
  category: string;
  /** Committed payments to this payee, in any category. */
  payments: number;
};

/** What a category change did, and what puts it back (POST /transactions/undo-category takes this as is). */
export type CategoryUndo = {
  category: string;
  changes: { id: number; category: string }[];
  rule: { vendor: string; previous: string | null } | null;
};
export type CategoryChange = { id?: number; category: string; moved: number; ids: number[]; undo: CategoryUndo | null };
