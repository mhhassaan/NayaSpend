// Manifest of the Resend templates. The HTML/plain-text sources live next to this
// file in ./templates/<alias>.html|.txt. This file is plain data (no imports, only
// erasable types) so both the Worker and scripts/sync-email-templates.mjs load it.
// Run `npm run email:templates` to create/update/publish these in Resend.

export type TemplateVariable = { key: string; type: "string" | "number"; fallback_value?: string | number };
export type TemplateDef = { alias: string; name: string; subject: string; variables: TemplateVariable[] };

const str = (key: string, fallback_value: string): TemplateVariable => ({ key, type: "string", fallback_value });
const num = (key: string, fallback_value: number): TemplateVariable => ({ key, type: "number", fallback_value });
const APP_URL = str("APP_URL", "https://nayaspend.app");

export const TEMPLATES: TemplateDef[] = [
  {
    alias: "capture-problem-user",
    name: "Capture problem (user)",
    subject: "Gmail capture needs your attention",
    variables: [str("DISPLAY_NAME", "there"), str("WHAT_HAPPENED", "Gmail capture stopped."), str("FIX_TEXT", "Open Capture Health to see what to do."), str("BUTTON_LABEL", "Open Capture Health"), str("LAST_WORKED", "unknown"), APP_URL],
  },
  {
    alias: "capture-problem-owner",
    name: "Capture problem (owner)",
    subject: "[{{{ENV}}}] Gmail capture: {{{ERROR_TYPE}}} for user {{{USER_ID}}}",
    variables: [str("ENV", "live"), num("USER_ID", 0), str("USER_EMAIL_MASKED", "unknown"), str("ERROR_TYPE", "unknown"), str("RUN_STATUS", "unknown"), str("CAUSE", "Gmail capture failed."), str("ERROR_DETAIL", "none recorded"), str("LAST_ATTEMPTED", "never"), str("LAST_SUCCESSFUL", "never"), str("LAST_SUCCESSFUL_AGO", "never"), str("USER_NOTIFIED", "No"), str("FIX_STEPS", "Check the Worker logs with wrangler tail."), APP_URL],
  },
  {
    alias: "capture-recovered-user",
    name: "Capture recovered (user)",
    subject: "Gmail capture is working again",
    variables: [str("DISPLAY_NAME", "there"), APP_URL],
  },
  {
    alias: "capture-recovered-owner",
    name: "Capture recovered (owner)",
    subject: "[{{{ENV}}}] Gmail capture recovered for user {{{USER_ID}}}",
    variables: [str("ENV", "live"), num("USER_ID", 0), str("USER_EMAIL_MASKED", "unknown"), str("PREVIOUS_PROBLEM", "unknown"), str("LAST_ALERTED_AT", "unknown"), str("USER_NOTIFIED", "No"), APP_URL],
  },
  {
    alias: "budget-alert",
    name: "Budget alert",
    subject: "Budget alert: {{{CATEGORY}}} at {{{THRESHOLD}}}% of limit",
    variables: [str("DISPLAY_NAME", "there"), str("CATEGORY", "your budget"), num("THRESHOLD", 80), str("SUMMARY", "Rs. 0 of Rs. 0"), str("REMAINING_TEXT", "Keep an eye on it."), num("DAYS_LEFT", 0), APP_URL],
  },
  {
    alias: "bill-reminder",
    name: "Bill reminder",
    subject: "Bill reminder: {{{VENDOR}}} is due {{{DUE_TEXT}}}",
    variables: [str("DISPLAY_NAME", "there"), str("VENDOR", "Your bill"), str("AMOUNT", "Rs. 0"), str("DUE_TEXT", "soon"), APP_URL],
  },
];

export type TemplateAlias = "capture-problem-user" | "capture-problem-owner" | "capture-recovered-user" | "capture-recovered-owner" | "budget-alert" | "bill-reminder";
