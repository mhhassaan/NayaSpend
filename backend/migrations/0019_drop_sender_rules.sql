-- Remove "remember" rules saved on an email sender instead of a payee (data fix, no schema change).
-- An email we could not read is filed under its sender, e.g. "NayaPay <service@nayapay.com>"; recategorising
-- one used to save a rule on that name, which then sent every later unreadable email to the same category.
-- New saves are refused in code (shared/categories.ts canRemember); this clears the ones already saved.
DELETE FROM `category_rules` WHERE `vendor_normalized` LIKE '%<%@%>%';
