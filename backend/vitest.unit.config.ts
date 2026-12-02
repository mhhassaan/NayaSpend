import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/llmSuggestionService.test.ts", "test/parseNayaPayEmail.test.ts", "test/seedLogos.test.ts"],
    environment: "node",
  },
});
