CREATE TABLE `notification_preferences` (
  `user_id` integer PRIMARY KEY NOT NULL REFERENCES `users`(`id`),
  `budget_alerts` integer DEFAULT 1 NOT NULL CONSTRAINT `notif_budget_flag` CHECK (`budget_alerts` IN (0,1)),
  `bill_reminders` integer DEFAULT 1 NOT NULL CONSTRAINT `notif_bills_flag` CHECK (`bill_reminders` IN (0,1)),
  `capture_problems` integer DEFAULT 1 NOT NULL CONSTRAINT `notif_capture_flag` CHECK (`capture_problems` IN (0,1)),
  `trial_checkins` integer DEFAULT 0 NOT NULL CONSTRAINT `notif_trials_flag` CHECK (`trial_checkins` IN (0,1)),
  `updated_at` text NOT NULL
);
