import { defineConfig } from "@playwright/test";

const isCi = Boolean(process.env["CI"]);

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  forbidOnly: isCi,
  fullyParallel: true,
  workers: isCi ? 2 : 3,
  reporter: "list",
  use: {
    // The installed browser, so Playwright's own are never downloaded.
    channel: "msedge",
    trace: "off",
    screenshot: "only-on-failure",
  },
});
