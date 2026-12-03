-- Bill notices (additive, no data change): bills found in a NayaPay "new bill" email.
--   bills.source        'manual' (typed in the app, the default for every existing row) or 'email' (created from a bill notice).
--   bills.logo_file_id  NayaPay's merchant/biller logo fileId from the notice, served through /logos. NULL = none known.
ALTER TABLE `bills` ADD `source` text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE `bills` ADD `logo_file_id` text;
