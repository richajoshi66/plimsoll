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
      exclude: ["src/server.ts"], // the process itself: environment, port and signals
      reporter: ["text-summary", "text"],
      thresholds: { branches: 90, functions: 95, lines: 95, statements: 95 },
    },
  },
});
