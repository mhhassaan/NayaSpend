-- When a transaction happened, for ordering within a day (additive). Before this only the day was stored, so two
-- purchases on the same day showed in save order, which is newest-email-first within one capture run.
--   transactions.occurred_at  UTC ISO instant. New Gmail rows: the receipt's printed Karachi time, else Gmail's
--                             receive time. Statement and hand-logged rows stay NULL (sorted after timed rows).
ALTER TABLE `transactions` ADD `occurred_at` text;
--> statement-breakpoint
-- Existing Gmail rows: the receive time already kept in provenance (NayaPay emails arrive within seconds).
UPDATE `transactions` SET `occurred_at` = json_extract(`provenance`, '$.receivedAt')
WHERE `source` = 'gmail_email' AND `occurred_at` IS NULL AND json_valid(`provenance`)
  AND json_extract(`provenance`, '$.receivedAt') IS NOT NULL;
