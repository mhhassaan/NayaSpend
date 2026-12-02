-- Phase 2 of the capture plan: per-user uniqueness (audit finding B5).
--
-- WHAT THIS DOES
--   transactions.gmail_message_id, transactions.statement_row_key and
--   card_authorizations.gmail_message_id were unique across ALL users. Two accounts
--   that connect the same mailbox, or upload the same CSV, silently lost the second
--   account's rows. They become unique per user instead:
--     transactions          UNIQUE (user_id, gmail_message_id)
--     transactions          UNIQUE (user_id, statement_row_key)
--     card_authorizations   UNIQUE (user_id, gmail_message_id)
--
-- WHY A TABLE REBUILD
--   transactions: the two old unique indexes are plain CREATE UNIQUE INDEX, so they
--   could simply be dropped. The table is rebuilt anyway for consistency with
--   card_authorizations and so the result is identical on every database.
--   card_authorizations: its UNIQUE is declared inline on the column and SQLite cannot
--   drop an inline UNIQUE, so the table has to be rebuilt (create new, copy, drop old,
--   rename), the procedure SQLite and Cloudflare document for D1.
--
-- WHY IT IS SAFE
--   * No data is transformed. Every row is copied with an explicit column list,
--     including the primary key, so row ids are preserved exactly and row counts are
--     unchanged. The autoincrement counter (sqlite_sequence) is carried over too, so
--     ids of deleted rows are never reused.
--   * Nothing references these tables. No table has a foreign key to transactions or
--     card_authorizations (dedup_group_id and suggestion are plain columns), so dropping
--     the old table cannot cascade. D1 always enforces foreign keys, so
--     defer_foreign_keys is set as documented for table rebuilds. The only foreign key
--     involved is card_authorizations.user_id -> users.id, which is kept and holds for
--     every existing row.
--   * The new constraints are weaker than the old ones (a per-user pair instead of a
--     global value), so every existing row satisfies them. The copy cannot fail on a
--     uniqueness violation.
--   * transactions.user_id keeps DEFAULT 1 and has no foreign key, exactly as the
--     applied migrations left it (0004 could not add a REFERENCES column with a default).
--   * Every index of both tables is recreated. The old indexes disappear with the old
--     tables.
--   * Rollback is a D1 Time Travel restore, because the old tables are dropped. See
--     docs/BACKEND-PHASE2.md.

PRAGMA defer_foreign_keys = true;--> statement-breakpoint

-- transactions ------------------------------------------------------------------

CREATE TABLE `__new_transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`amount` integer NOT NULL,
	`date` text NOT NULL,
	`vendor_raw` text NOT NULL,
	`vendor_normalized` text NOT NULL,
	`category` text DEFAULT 'Uncategorized' NOT NULL,
	`source` text NOT NULL,
	`provenance` text NOT NULL,
	`review_status` text NOT NULL,
	`dedup_group_id` text,
	`dedup_resolution` text,
	`deleted_at` text,
	`gmail_message_id` text,
	`statement_row_key` text,
	`user_id` integer DEFAULT 1 NOT NULL,
	`suggestion` text,
	`suggestion_status` text,
	`logo_file_id` text,
	CONSTRAINT "amount_is_integer" CHECK(`amount` = CAST(`amount` AS INTEGER))
);--> statement-breakpoint

INSERT INTO `__new_transactions` (
	`id`, `amount`, `date`, `vendor_raw`, `vendor_normalized`, `category`, `source`, `provenance`,
	`review_status`, `dedup_group_id`, `dedup_resolution`, `deleted_at`, `gmail_message_id`,
	`statement_row_key`, `user_id`, `suggestion`, `suggestion_status`, `logo_file_id`
) SELECT
	`id`, `amount`, `date`, `vendor_raw`, `vendor_normalized`, `category`, `source`, `provenance`,
	`review_status`, `dedup_group_id`, `dedup_resolution`, `deleted_at`, `gmail_message_id`,
	`statement_row_key`, `user_id`, `suggestion`, `suggestion_status`, `logo_file_id`
FROM `transactions`;--> statement-breakpoint

-- Keep the autoincrement counter where it was, even if the newest rows were deleted.
DELETE FROM `sqlite_sequence` WHERE `name` = '__new_transactions';--> statement-breakpoint
INSERT INTO `sqlite_sequence` (`name`, `seq`) SELECT '__new_transactions', `seq` FROM `sqlite_sequence` WHERE `name` = 'transactions';--> statement-breakpoint

DROP TABLE `transactions`;--> statement-breakpoint
ALTER TABLE `__new_transactions` RENAME TO `transactions`;--> statement-breakpoint

CREATE UNIQUE INDEX `transactions_user_gmail_message_id_unique` ON `transactions` (`user_id`, `gmail_message_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_user_statement_row_key_unique` ON `transactions` (`user_id`, `statement_row_key`);--> statement-breakpoint

-- card_authorizations -----------------------------------------------------------

CREATE TABLE `__new_card_authorizations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL REFERENCES `users`(`id`),
	`gmail_message_id` text NOT NULL,
	`merchant_raw` text NOT NULL,
	`original_raw` text NOT NULL,
	`merchant_normalized` text NOT NULL,
	`phone` text,
	`country` text,
	`card_label` text NOT NULL,
	`authorized_on` text NOT NULL,
	`is_hold` integer DEFAULT 0 NOT NULL CONSTRAINT `authorization_hold_flag` CHECK (`is_hold` IN (0,1)),
	`created_at` text NOT NULL
);--> statement-breakpoint

INSERT INTO `__new_card_authorizations` (
	`id`, `user_id`, `gmail_message_id`, `merchant_raw`, `original_raw`, `merchant_normalized`,
	`phone`, `country`, `card_label`, `authorized_on`, `is_hold`, `created_at`
) SELECT
	`id`, `user_id`, `gmail_message_id`, `merchant_raw`, `original_raw`, `merchant_normalized`,
	`phone`, `country`, `card_label`, `authorized_on`, `is_hold`, `created_at`
FROM `card_authorizations`;--> statement-breakpoint

DELETE FROM `sqlite_sequence` WHERE `name` = '__new_card_authorizations';--> statement-breakpoint
INSERT INTO `sqlite_sequence` (`name`, `seq`) SELECT '__new_card_authorizations', `seq` FROM `sqlite_sequence` WHERE `name` = 'card_authorizations';--> statement-breakpoint

DROP TABLE `card_authorizations`;--> statement-breakpoint
ALTER TABLE `__new_card_authorizations` RENAME TO `card_authorizations`;--> statement-breakpoint

CREATE UNIQUE INDEX `card_authorizations_user_gmail_message_id_unique` ON `card_authorizations` (`user_id`, `gmail_message_id`);--> statement-breakpoint
CREATE INDEX `authorizations_user_merchant` ON `card_authorizations` (`user_id`, `merchant_normalized`);
