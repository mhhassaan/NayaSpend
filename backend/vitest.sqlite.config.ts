import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Optional SQL integration harness, independent of the workerd test pool.
export default defineConfig({
  resolve: { alias: { "cloudflare:test": fileURLToPath(new URL("./sqliteHarness.ts", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["test/explicitErrors.test.ts", "test/parseNayaPayEmail.test.ts", "test/statementAdapter.test.ts", "test/manualAdapter.test.ts", "test/suggestions.test.ts", "test/errors.test.ts", "test/googleErrors.test.ts", "test/gmailTokenRefresh.test.ts", "test/capture.test.ts", "test/captureScheduler.test.ts", "test/watchdog.test.ts", "test/authMiddleware.test.ts", "test/authGmail.test.ts", "test/authGoogle.test.ts", "test/statements.test.ts", "test/budgets.test.ts", "test/bills.test.ts", "test/missedTransactions.test.ts", "test/notificationEngine.test.ts", "test/config.test.ts", "test/trends.test.ts", "test/trendsService.test.ts", "test/nayapayCapture.test.ts", "test/gmailAdapter.test.ts", "test/gmailClient.test.ts", "test/dedupEngine.test.ts", "test/categorizationEngine.test.ts", "test/parseCardAuthorization.test.ts", "test/subscriptionService.test.ts", "test/subscriptionCapture.test.ts", "test/subscriptions.test.ts", "test/account.test.ts"],
  },
});
