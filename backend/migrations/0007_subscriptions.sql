CREATE TABLE `card_authorizations` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `user_id` integer NOT NULL REFERENCES `users`(`id`),
  `gmail_message_id` text NOT NULL UNIQUE,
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
CREATE INDEX `authorizations_user_merchant` ON `card_authorizations` (`user_id`, `merchant_normalized`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `user_id` integer NOT NULL REFERENCES `users`(`id`),
  `merchant_normalized` text NOT NULL,
  `display_name` text NOT NULL,
  `kind` text NOT NULL CONSTRAINT `subscription_kind_valid` CHECK (`kind` IN ('subscription','trial')),
  `status` text NOT NULL CONSTRAINT `subscription_status_valid` CHECK (`status` IN ('active','watching','ended','dismissed')),
  `amount_cents` integer CONSTRAINT `subscription_amount_positive` CHECK (`amount_cents` IS NULL OR (typeof(`amount_cents`) = 'integer' AND `amount_cents` > 0)),
  `interval` text CONSTRAINT `subscription_interval_valid` CHECK (`interval` IS NULL OR `interval` IN ('weekly','monthly','quarterly','yearly')),
  `next_due_date` text,
  `last_charged_on` text,
  `first_seen_on` text NOT NULL,
  `trial_ends_on` text,
  `source` text NOT NULL CONSTRAINT `subscription_source_valid` CHECK (`source` IN ('known_vendor','recurring','authorization','manual')),
  `user_locked` integer DEFAULT 0 NOT NULL,
  `converted_from_trial` integer DEFAULT 0 NOT NULL,
  `dismissed_reason` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  UNIQUE (`user_id`, `merchant_normalized`)
);
