import { defineConfig, devices } from "@playwright/test";
import { baseURL, newPassword, newSecret, sessionFile, timeZone } from "./environment/settings.ts";

// Made once per run and handed to the shop and to the workers.
process.env.QA_ADMIN_PASSWORD ??= newPassword();
process.env.QA_AUTH_SECRET ??= newSecret();

const onGitHub = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./tests",
  outputDir: "./test-results",
  fullyParallel: true,
  workers: 4,
  forbidOnly: onGitHub,
  // A test that passes only on the second try hides a problem, so there is no second try.
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: onGitHub
    ? [["github"], ["list"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: { baseURL, timezoneId: timeZone, locale: "en-GB", trace: "retain-on-failure" },
  projects: [
    { name: "setup", testMatch: "setup/**/*.setup.ts" },
    { name: "api", testMatch: "api/**/*.spec.ts", dependencies: ["setup"] },
    {
      name: "ui",
      testMatch: "ui/**/*.spec.ts",
      dependencies: ["setup"],
      // The Chrome that is already installed, on GitHub's machines too: nothing to download.
      use: { ...devices["Desktop Chrome"], channel: "chrome", storageState: sessionFile("manager") },
    },
  ],
  webServer: {
    command: "node environment/start-shop.ts",
    url: `${baseURL}/en`,
    timeout: 60_000,
    // Never test against a shop somebody else started: it could use another database.
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
});
