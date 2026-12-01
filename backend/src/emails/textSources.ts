import captureProblemUser from "./templates/capture-problem-user.txt";
import captureProblemOwner from "./templates/capture-problem-owner.txt";
import captureRecoveredUser from "./templates/capture-recovered-user.txt";
import captureRecoveredOwner from "./templates/capture-recovered-owner.txt";
import budgetAlert from "./templates/budget-alert.txt";
import billReminder from "./templates/bill-reminder.txt";

/**
 * Plain-text twins of the Resend templates, bundled into the Worker (wrangler's
 * default "Text" module rule). Used to build the last-resort plain email when
 * Resend rejects a template, so an alert is never lost.
 */
export const TEXT_SOURCES: Record<string, string> = {
  "capture-problem-user": captureProblemUser,
  "capture-problem-owner": captureProblemOwner,
  "capture-recovered-user": captureRecoveredUser,
  "capture-recovered-owner": captureRecoveredOwner,
  "budget-alert": budgetAlert,
  "bill-reminder": billReminder,
};
