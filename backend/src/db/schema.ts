import type { TransactionSuggestion } from "../../../shared/categories";
import { sql } from "drizzle-orm";
import {
  check,
  integer,
  index,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull(),
  avatarUrl: text("avatar_url"),
  createdAt: text("created_at").notNull(),
  // First-run setup state as JSON text (migration 0016), see services/onboarding.ts. NULL = never loaded:
  // the first GET /onboarding fills it in (new user: the start; existing user: already complete).
  onboarding: text("onboarding"),
});

export const authIdentities = sqliteTable("auth_identities", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  provider: text("provider").notNull(),
  providerAccountId: text("provider_account_id").notNull(),
  passwordHash: text("password_hash"),
  createdAt: text("created_at").notNull(),
}, (table) => ({
  providerAccountUnique: unique().on(table.provider, table.providerAccountId),
}));

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
  userAgent: text("user_agent"),
});

// Canonical transaction model (design doc: Technical Plan -> Canonical
// Transaction model). `amount` is an integer in minor units (cents) --
// the CHECK constraint rejects a non-integer value at the DB level, since
// SQLite's dynamic typing won't do it for us.
export const transactions = sqliteTable("transactions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  amount: integer("amount").notNull(),
  date: text("date").notNull(),
  vendorRaw: text("vendor_raw").notNull(),
  vendorNormalized: text("vendor_normalized").notNull(),
  category: text("category").notNull().default("Uncategorized"),
  // One of: gmail_email | statement_import | manual_missed
  source: text("source").notNull(),
  // JSON-as-text; shape varies by `source`.
  provenance: text("provenance").notNull(),
  // One of: pending_review | committed
  reviewStatus: text("review_status").notNull(),
  dedupGroupId: text("dedup_group_id"),
  // One of: pending | kept | discarded | confirmed_distinct
  dedupResolution: text("dedup_resolution"),
  deletedAt: text("deleted_at"),
  // Idempotency key for gmail_email rows only (SQLite permits multiple
  // NULLs under UNIQUE, so this is safe for other sources). Re-inserting
  // the same Gmail message (e.g. a retried/resumed backfill chunk) is a
  // no-op via onConflictDoNothing rather than a duplicate transaction.
  // Unique per user (migration 0013): two accounts may hold the same message id.
  gmailMessageId: text("gmail_message_id"),
  // Idempotency key for statement_import rows only, unique per user (migration 0013).
  // Built from the row's own content (see statementRowKeys in statementAdapter.ts),
  // so the same purchase in an overlapping statement uploaded as another file is the
  // same row. Rows imported before that change keep their old "<fileRef>:<rowIndex>" key.
  statementRowKey: text("statement_row_key"),
  suggestion: text("suggestion", { mode: "json" }).$type<TransactionSuggestion>(),
  suggestionStatus: text("suggestion_status", { enum: ["pending", "dismissed"] }),
  // NayaPay's merchant/service logo fileId for gmail_email rows (migration 0012), served via /logos.
  logoFileId: text("logo_file_id"),
  // When it happened (UTC ISO), for ordering within a day (migration 0017). Gmail rows: the receipt's own
  // time, else when Gmail received the email. Statement and hand-logged rows have none (NULL sorts last).
  occurredAt: text("occurred_at"),
}, (table) => ({
  amountIsInteger: check(
    "amount_is_integer",
    sql`${table.amount} = CAST(${table.amount} AS INTEGER)`
  ),
  userGmailMessageUnique: uniqueIndex("transactions_user_gmail_message_id_unique").on(table.userId, table.gmailMessageId),
  userStatementRowKeyUnique: uniqueIndex("transactions_user_statement_row_key_unique").on(table.userId, table.statementRowKey),
}));

export const captureRuns = sqliteTable("capture_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  lastAttemptedRun: text("last_attempted_run"),
  lastSuccessfulRun: text("last_successful_run"),
  // One of: success | job_did_not_run | api_call_failed | partial (stopped on an error after handling some mail)
  runStatus: text("run_status").notNull(),
  // GmailErrorType from adapters/gmailClient.ts; retained as text for existing rows.
  errorType: text("error_type"),
  errorDetail: text("error_detail"),
  backfillPageToken: text("backfill_page_token"),
  // Set once Gmail reports no further backfill pages. Distinguishes
  // "backfill finished" from "backfill never started" -- both would
  // otherwise leave backfillPageToken null, causing a finished backfill
  // to silently restart from page one on the next call.
  backfillCompletedAt: text("backfill_completed_at"),
  // No longer read or written: history polling was replaced by the sweep (migration 0012).
  // Kept because dropping a column needs a table rebuild that buys nothing.
  pollingHistoryId: text("polling_history_id"),
  // Watchdog alert memory (migration 0010): "runStatus:errorType" of the last problem
  // emailed and when, so a broken connection is not re-announced every hour.
  lastAlertKey: text("last_alert_key"),
  lastAlertedAt: text("last_alerted_at"),
  // Live sweep (migration 0012). Gmail `after:` lower bound for the next sweep; it only
  // moves forward once a sweep listed and handled everything in its window.
  sweepAfter: text("sweep_after"),
  // When the newest receipt-like NayaPay mail (row or card authorization) was received.
  lastReceiptAt: text("last_receipt_at"),
  // Counters of the most recent sweep, so "nothing found" and "all quarantined" are visible.
  lastRunScanned: integer("last_run_scanned"),
  lastRunCommitted: integer("last_run_committed"),
  lastRunQuarantined: integer("last_run_quarantined"),
  lastRunSkipped: integer("last_run_skipped"),
  lastRunFetchFailed: integer("last_run_fetch_failed"),
  // JSON {ruleKey: lastAlertedAtIso} for the owner-only drift rules (review ratio, silence).
  driftAlerts: text("drift_alerts"),
  // Per-user capture lease (migration 0014): ISO time until which one run (cron, queue,
  // manual check or backfill) owns this user. NULL or in the past means free.
  leaseUntil: text("lease_until"),
});

// Every Gmail message capture looked at and deliberately turned into no row:
// out-of-scope sender, unrecognised subject (the census of new templates),
// failed attempts, bill notices, promo-with-no-amount, unparsable authorizations
// and permanently missing (404) mail. One row per user and message, so a swept
// message is never fetched again, and nothing is dropped without a trace.
export const captureSkippedMessages = sqliteTable("capture_skipped_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  gmailMessageId: text("gmail_message_id").notNull(),
  reason: text("reason").notNull(),
  subject: text("subject").notNull(),
  subjectKey: text("subject_key").notNull(),
  seenAt: text("seen_at").notNull(),
  // Set once the owner was told about this unrecognised subject.
  ownerNotifiedAt: text("owner_notified_at"),
}, (table) => ({
  userMessageUnique: unique("capture_skipped_user_message").on(table.userId, table.gmailMessageId),
  userReasonSubject: index("capture_skipped_user_reason_subject").on(table.userId, table.reason, table.subjectKey),
}));

export const gmailCredentials = sqliteTable("gmail_credentials", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  encryptedAccessToken: text("encrypted_access_token").notNull(),
  encryptedRefreshToken: text("encrypted_refresh_token").notNull(),
  expiresAt: text("expires_at").notNull(),
  // When the user last (re)connected Gmail; null on rows from before this column existed.
  connectedAt: text("connected_at"),
  // The Gmail address behind these tokens (users/me/profile), read at connect time (migration 0014).
  // Null on rows from before the column existed, until the next capture fills it in.
  gmailAddress: text("gmail_address"),
}, (table) => ({
  userIdUnique: unique().on(table.userId),
}));

export const categoryRules = sqliteTable("category_rules", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  // Not globally unique -- two different users saving a correction for
  // the same vendor string (e.g. both shopping at "Starbucks") must not
  // collide. Uniqueness is per (userId, vendorNormalized) instead.
  vendorNormalized: text("vendor_normalized").notNull(),
  category: text("category").notNull(),
}, (table) => ({
  vendorPerUserUnique: unique().on(table.userId, table.vendorNormalized),
}));

export const budgets = sqliteTable("budgets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  category: text("category").notNull(),
  limitAmount: integer("limit_amount").notNull(),
  periodType: text("period_type").notNull(),
  lastAlertedThreshold: text("last_alerted_threshold"),
  lastAlertedPeriodStart: text("last_alerted_period_start"),
}, (table) => ({
  limitAmountIsPositiveInteger: check(
    "limit_amount_is_positive_integer",
    sql`${table.limitAmount} = CAST(${table.limitAmount} AS INTEGER) AND ${table.limitAmount} > 0`
  ),
}));

export const bills = sqliteTable("bills", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  vendor: text("vendor").notNull(),
  expectedAmount: integer("expected_amount").notNull(),
  expectedInterval: text("expected_interval").notNull(),
  nextDueDate: text("next_due_date").notNull(),
  lastReminderSentForDueDate: text("last_reminder_sent_for_due_date"),
  // 'manual' (typed in the app) or 'email' (created from a NayaPay bill notice, migration 0015).
  source: text("source", { enum: ["manual", "email"] }).notNull().default("manual"),
  // NayaPay's biller logo fileId from the notice (migration 0015), served via /logos. NULL = none known.
  logoFileId: text("logo_file_id"),
}, (table) => ({
  expectedAmountIsPositiveInteger: check(
    "expected_amount_is_positive_integer",
    sql`${table.expectedAmount} = CAST(${table.expectedAmount} AS INTEGER) AND ${table.expectedAmount} > 0`
  ),
}));

export const cardAuthorizations = sqliteTable("card_authorizations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  gmailMessageId: text("gmail_message_id").notNull(),
  merchantRaw: text("merchant_raw").notNull(),
  originalRaw: text("original_raw").notNull(),
  merchantNormalized: text("merchant_normalized").notNull(),
  phone: text("phone"), country: text("country"), cardLabel: text("card_label").notNull(),
  authorizedOn: text("authorized_on").notNull(),
  isHold: integer("is_hold").notNull().default(0),
  createdAt: text("created_at").notNull(),
}, table => ({ userMerchant: index("authorizations_user_merchant").on(table.userId, table.merchantNormalized),
  userGmailMessageUnique: uniqueIndex("card_authorizations_user_gmail_message_id_unique").on(table.userId, table.gmailMessageId),
  holdFlag: check("authorization_hold_flag", sql`${table.isHold} IN (0, 1)`),
}));

export const subscriptions = sqliteTable("subscriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  merchantNormalized: text("merchant_normalized").notNull(),
  displayName: text("display_name").notNull(),
  kind: text("kind", { enum: ["subscription", "trial"] }).notNull(),
  status: text("status", { enum: ["active", "watching", "ended", "dismissed"] }).notNull(),
  amountCents: integer("amount_cents"),
  interval: text("interval", { enum: ["weekly", "monthly", "quarterly", "yearly"] }),
  nextDueDate: text("next_due_date"), lastChargedOn: text("last_charged_on"),
  firstSeenOn: text("first_seen_on").notNull(), trialEndsOn: text("trial_ends_on"),
  source: text("source", { enum: ["known_vendor", "recurring", "authorization", "manual"] }).notNull(),
  userLocked: integer("user_locked").notNull().default(0),
  convertedFromTrial: integer("converted_from_trial").notNull().default(0),
  dismissedReason: text("dismissed_reason"),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => ({ merchantPerUser: unique().on(table.userId, table.merchantNormalized),
  amountPositive: check("subscription_amount_positive", sql`${table.amountCents} IS NULL OR (typeof(${table.amountCents}) = 'integer' AND ${table.amountCents} > 0)`),
  kindValid: check("subscription_kind_valid", sql`${table.kind} IN ('subscription', 'trial')`),
  statusValid: check("subscription_status_valid", sql`${table.status} IN ('active', 'watching', 'ended', 'dismissed')`),
  intervalValid: check("subscription_interval_valid", sql`${table.interval} IS NULL OR ${table.interval} IN ('weekly', 'monthly', 'quarterly', 'yearly')`),
  sourceValid: check("subscription_source_valid", sql`${table.source} IN ('known_vendor', 'recurring', 'authorization', 'manual')`),
}));

export const notificationPreferences = sqliteTable("notification_preferences", {
  userId: integer("user_id").primaryKey().references(() => users.id),
  budgetAlerts: integer("budget_alerts").notNull().default(1),
  billReminders: integer("bill_reminders").notNull().default(1),
  captureProblems: integer("capture_problems").notNull().default(1),
  trialCheckins: integer("trial_checkins").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
});

// A user's own categories (migration 0018). transactions/budgets/category_rules keep the category as text and hold
// this name, so renaming or deleting one rewrites those columns for the user (routes/categories.ts).
export const userCategories = sqliteTable("user_categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  // 1-24 characters, unique per user ignoring case.
  name: text("name").notNull(),
  // One of CATEGORY_ICONS and CATEGORY_COLORS in shared/categories.ts.
  icon: text("icon").notNull(),
  color: text("color").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => ({
  namePerUserUnique: uniqueIndex("user_categories_user_name_unique").on(table.userId, sql`lower(${table.name})`),
}));
