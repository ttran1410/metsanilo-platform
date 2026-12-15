import { afterEach, describe, expect, it, vi } from "vitest";
import { validateDatabaseEnvironment, validateRuntimeEnvironment } from "@/lib/env";

afterEach(() => vi.unstubAllEnvs());

describe("database operator environment", () => {
  function configure() {
    vi.stubEnv("TURSO_DATABASE_URL", "libsql://example.turso.io");
    vi.stubEnv("TURSO_AUTH_TOKEN", "synthetic-test-token");
    vi.stubEnv("SHOP_ID", "shop-test");
    vi.stubEnv("BETTER_AUTH_SECRET", "[REDACTED]");
    vi.stubEnv("BETTER_AUTH_URL", "[REDACTED]");
  }

  it("accepts database credentials without downloadable web secrets", () => {
    configure();
    expect(validateDatabaseEnvironment({ production: true }).ok).toBe(true);
    expect(validateRuntimeEnvironment({ production: true }).ok).toBe(false);
  });

  it.each(["file:local.db", "http://example.turso.io", "invalid", "https://user:password@example.turso.io"])("rejects unsafe production URL %s", (url) => {
    configure();
    vi.stubEnv("TURSO_DATABASE_URL", url);
    expect(validateDatabaseEnvironment({ production: true }).ok).toBe(false);
  });

  it.each(["TURSO_AUTH_TOKEN", "SHOP_ID"])("requires production %s", (key) => {
    configure();
    vi.stubEnv(key, "");
    expect(validateDatabaseEnvironment({ production: true }).ok).toBe(false);
  });

  it("keeps disposable local migration defaults", () => {
    vi.stubEnv("TURSO_DATABASE_URL", "file:disposable.db");
    expect(validateDatabaseEnvironment({ production: false }).ok).toBe(true);
  });

  it("rejects remote operations outside production mode", () => {
    configure();
    expect(validateDatabaseEnvironment({ production: false }).ok).toBe(false);
  });

  it.each(["[REDACTED]", " redacted ", "[SENSITIVE]", "********", "<redacted>"])("rejects placeholder token %s", (token) => {
    configure();
    vi.stubEnv("TURSO_AUTH_TOKEN", token);
    expect(validateDatabaseEnvironment({ production: true }).ok).toBe(false);
  });
});
