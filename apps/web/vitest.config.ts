import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      // What can be tested without a server. Pages and the API client are covered in e2e/.
      include: ["src/lib/format.ts", "src/lib/address.ts", "src/lib/words.ts"],
      reporter: ["text-summary", "text"],
      thresholds: { branches: 90, functions: 95, lines: 95, statements: 95 },
    },
  },
});
