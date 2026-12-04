-- First-run setup state (additive, no data change): one JSON document per user.
--   users.onboarding  {"step","dismissed","hintsSeen","tipsOff","completedAt"}; see backend/src/services/onboarding.ts.
--                     NULL on every row from before this column existed. The first GET /onboarding turns a NULL
--                     into "already complete" for a user who has Gmail connected or any data, and into the start
--                     of setup for a new one, so existing users are never shown the setup.
ALTER TABLE `users` ADD `onboarding` text;
