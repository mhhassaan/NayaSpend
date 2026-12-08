-- Custom categories (additive, no data change): a user's own named categories with an icon and a colour.
--   user_categories.name   1-24 characters, unique per user ignoring case (the index below).
--   user_categories.icon   one of shared/categories.ts CATEGORY_ICONS.
--   user_categories.color  a palette id from shared/categories.ts CATEGORY_COLORS (c1..c7).
-- transactions.category, budgets.category and category_rules.category stay free text and hold the name, so a
-- rename or delete rewrites those columns for that user (see routes/categories.ts).
CREATE TABLE `user_categories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`icon` text NOT NULL,
	`color` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_categories_user_name_unique` ON `user_categories` (`user_id`, lower(`name`));
