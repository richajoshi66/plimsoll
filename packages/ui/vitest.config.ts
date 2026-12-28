import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      // The components are covered in the browser, by apps/web/e2e.
      include: ["src/load-line-shape.ts"],
      reporter: ["text-summary", "text"],
      thresholds: { branches: 90, functions: 95, lines: 95, statements: 95 },
    },
  },
});
