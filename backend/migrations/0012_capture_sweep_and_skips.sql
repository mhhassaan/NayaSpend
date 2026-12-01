CREATE TABLE `capture_skipped_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`gmail_message_id` text NOT NULL,
	`reason` text NOT NULL,
	`subject` text NOT NULL,
	`subject_key` text NOT NULL,
	`seen_at` text NOT NULL,
	`owner_notified_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `capture_skipped_user_message` ON `capture_skipped_messages` (`user_id`,`gmail_message_id`);--> statement-breakpoint
CREATE INDEX `capture_skipped_user_reason_subject` ON `capture_skipped_messages` (`user_id`,`reason`,`subject_key`);--> statement-breakpoint
ALTER TABLE `capture_runs` ADD `sweep_after` text;--> statement-breakpoint
ALTER TABLE `capture_runs` ADD `last_receipt_at` text;--> statement-breakpoint
ALTER TABLE `capture_runs` ADD `last_run_scanned` integer;--> statement-breakpoint
ALTER TABLE `capture_runs` ADD `last_run_committed` integer;--> statement-breakpoint
ALTER TABLE `capture_runs` ADD `last_run_quarantined` integer;--> statement-breakpoint
ALTER TABLE `capture_runs` ADD `last_run_skipped` integer;--> statement-breakpoint
ALTER TABLE `capture_runs` ADD `last_run_fetch_failed` integer;--> statement-breakpoint
ALTER TABLE `capture_runs` ADD `drift_alerts` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `logo_file_id` text;
