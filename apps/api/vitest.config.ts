import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: "../../packages/db/test/support/global-setup.ts",
    // Most of the time goes to password hashing, which is slow on purpose.
    sequence: { concurrent: true },
    testTimeout: 30_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // The processes themselves: environment, port and signals. The built function is tested whole.
      exclude: ["src/server.ts", "src/function.ts"],
      reporter: ["text-summary", "text"],
      thresholds: { branches: 90, functions: 95, lines: 95, statements: 95 },
    },
  },
});
