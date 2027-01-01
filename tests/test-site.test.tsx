import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../next.config";
import RootLayout from "@/app/layout";
import { createDatabaseConnection } from "@/db/client";
import { PRODUCTION_ORIGIN } from "@/lib/auth-config";
import { validateRuntimeEnvironment } from "@/lib/env";
import { TEST_SITE_HOST, TEST_SITE_ORIGIN } from "@/lib/test-site";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const TEST_DATABASE = "libsql://metsanilo-test-someone.aws-eu-west-1.turso.io";
const REAL_DATABASE = "libsql://metsanilo-production-someone.turso.io";

afterEach(() => vi.unstubAllEnvs());

function deployment(origin: string, database: string) {
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("TURSO_DATABASE_URL", database);
  vi.stubEnv("TURSO_AUTH_TOKEN", "synthetic-test-token");
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-signing-secret-of-at-least-32-characters");
  vi.stubEnv("SHOP_ID", "shop-main");
}
const healthErrors = () => {
  const result = validateRuntimeEnvironment({ production: true });
  return result.ok ? [] : result.errors;
};

describe("the test site's address", () => {
  it("passes the health check with its own database", () => {
    deployment(TEST_SITE_ORIGIN, TEST_DATABASE);
    expect(healthErrors()).toEqual([]);
  });

  it.each([REAL_DATABASE, "libsql://metsanilo-testing-someone.turso.io", "libsql://other-metsanilo-test-someone.turso.io"])("fails the health check with the database %s", (database) => {
    deployment(TEST_SITE_ORIGIN, database);
    expect(healthErrors()).toEqual(["The test site must use its own metsanilo-test database"]);
  });

  it("leaves the real shop's rule as it was", () => {
    deployment(PRODUCTION_ORIGIN, REAL_DATABASE);
    expect(healthErrors()).toEqual([]);
    deployment("https://metsanilo-test.example.com", TEST_DATABASE);
    expect(healthErrors()).toEqual([`BETTER_AUTH_URL must use ${PRODUCTION_ORIGIN} in production`]);
  });
});

describe("the database the test site may open", () => {
  it.each([REAL_DATABASE, "https://metsanilo-production-someone.turso.io", "not an address"])("never opens %s", (url) => {
    vi.stubEnv("BETTER_AUTH_URL", TEST_SITE_ORIGIN);
    expect(() => createDatabaseConnection(url, "synthetic-test-token")).toThrow("The test site must use its own metsanilo-test database");
  });

  it.each([TEST_DATABASE, "file::memory:"])("opens %s", (url) => {
    vi.stubEnv("BETTER_AUTH_URL", TEST_SITE_ORIGIN);
    createDatabaseConnection(url, "synthetic-test-token").close();
  });

  it("does not limit the real shop", () => {
    vi.stubEnv("BETTER_AUTH_URL", PRODUCTION_ORIGIN);
    createDatabaseConnection(REAL_DATABASE, "synthetic-test-token").close();
  });
});

describe("search engines", () => {
  it("are told not to list any page of the test site, and only of the test site", async () => {
    const rules = await nextConfig.headers!();
    const everyPage = rules.filter((rule) => rule.source === "/:path*");
    expect(everyPage).toEqual([{ source: "/:path*", has: [{ type: "host", value: TEST_SITE_HOST }], headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }]);
    // Nothing else may hide a page of the real shop: the other rules are the private links'.
    expect(rules.filter((rule) => !rule.has).map((rule) => rule.source)).toEqual(["/:locale(fi|en)/picker/:token*", "/:locale(fi|en)/order/:path*", "/api/public/picker/:path*"]);
  });
});

describe("the test shop line", () => {
  const page = async () => renderToStaticMarkup(await RootLayout({ children: <main>Page</main> }));

  it("says on every page of the test site that orders are not real", async () => {
    vi.stubEnv("BETTER_AUTH_URL", TEST_SITE_ORIGIN);
    const html = await page();
    expect(html).toContain("Testikauppa. Tilaukset eivät ole oikeita.");
    expect(html).toContain("Test shop. Orders are not real.");
    expect(html.indexOf("Test shop.")).toBeLessThan(html.indexOf("<main>"));
  });

  it.each([PRODUCTION_ORIGIN, "http://localhost:3000", ""])("is not on the shop at '%s'", async (origin) => {
    vi.stubEnv("BETTER_AUTH_URL", origin);
    expect(await page()).not.toMatch(/Testikauppa|Test shop/);
  });
});
