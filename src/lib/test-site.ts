/**
 * The test site (#1454): a second Vercel site where customers try a new look, with its own database of made-up data
 * (docs/engineering/test-site.md). It is known by its address, which is the site's `BETTER_AUTH_URL`.
 */
export const TEST_SITE_ORIGIN = "https://metsanilo-test.vercel.app";
export const TEST_SITE_HOST = new URL(TEST_SITE_ORIGIN).host;
export const WRONG_TEST_DATABASE = "The test site must use its own metsanilo-test database";

export function isTestSite() {
  try { return new URL(process.env.BETTER_AUTH_URL?.trim() ?? "").origin === TEST_SITE_ORIGIN; } catch { return false; }
}

/** Turso serves the database `metsanilo-test` from `metsanilo-test-<organisation>…`. */
export function isTestDatabaseUrl(url: string) {
  try { return new URL(url).hostname.startsWith("metsanilo-test-"); } catch { return false; }
}
