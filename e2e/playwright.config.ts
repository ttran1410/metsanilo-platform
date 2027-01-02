import { defineConfig, devices, type Project } from "@playwright/test";
import { baseURL, newPassword, newSecret, sessionFile, timeZone } from "./environment/settings.ts";
import { screens } from "./data/screens.ts";

// Made once per run and handed to the shop and to the workers.
process.env.QA_ADMIN_PASSWORD ??= newPassword();
process.env.QA_AUTH_SECRET ??= newSecret();

/** A browser test runs on both: many screens put a button somewhere else on a phone. */
const browser = (name: string, device: Project["use"]): Project => ({
  name,
  testMatch: "ui/**/*.spec.ts",
  dependencies: ["setup"],
  // The Chrome that is already installed, on GitHub's machines too: nothing to download.
  use: { channel: "chrome", ...device, storageState: sessionFile("manager") },
});
/** Safari's own engine. It must be downloaded first, so it runs only when asked for: `npm run test:iphone`. */
const iPhone = process.env.E2E_IPHONE === "true";
const phone = { ...devices["Pixel 7"], viewport: screens.phone };
/** A test tagged `@wide-screen` is about something a phone does not have, so the phones do not run it. */
const onAPhone = (project: Project): Project => ({ ...project, grepInvert: /@wide-screen/ });

const onGitHub = Boolean(process.env.CI);
const slow = iPhone && onGitHub;

export default defineConfig({
  testDir: "./tests",
  outputDir: "./test-results",
  fullyParallel: true,
  // Safari's engine draws without a graphics card there. With four browsers at once a page could take more than 10 s
  // to close; WebKit then crashes it, and the crash stalled the test shop for seconds (#1476).
  workers: slow ? 2 : 4,
  forbidOnly: onGitHub,
  // A test that passes only on the second try hides a problem, so there is no second try.
  retries: 0,
  // Safari's engine on GitHub's computer is about three times slower. Waiting longer hides nothing: what never comes still fails.
  timeout: slow ? 60_000 : 30_000,
  expect: { timeout: slow ? 15_000 : 5_000 },
  reporter: onGitHub
    ? [["github"], ["list"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  // A button that cannot be pressed fails the test at once, not when its whole time is over.
  use: { actionTimeout: 10_000, baseURL, timezoneId: timeZone, locale: "en-GB", trace: "retain-on-failure" },
  projects: [
    { name: "setup", testMatch: "setup/**/*.setup.ts" },
    ...(iPhone
      ? [
          onAPhone(
            browser("iphone", { ...devices["iPhone 15"], viewport: screens.phone, channel: undefined }),
          ),
        ]
      : [
          { name: "api", testMatch: "api/**/*.spec.ts", dependencies: ["setup"] },
          onAPhone(browser("phone", phone)),
          browser("laptop", { viewport: screens.laptop }),
        ]),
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
