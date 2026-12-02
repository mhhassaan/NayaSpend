-- Phase 2 (additive, no data change): which mailbox is connected, and a per-user capture lease.
--   gmail_credentials.gmail_address  the address from Gmail users/me/profile at connect time.
--                                    NULL on rows from before this column existed (filled in at the next capture).
--   capture_runs.lease_until         ISO time until which one capture run owns this user. NULL or past = free.
ALTER TABLE `gmail_credentials` ADD `gmail_address` text;--> statement-breakpoint
ALTER TABLE `capture_runs` ADD `lease_until` text;
