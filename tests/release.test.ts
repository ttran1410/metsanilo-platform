import { afterEach, describe, expect, it, vi } from "vitest";

const releaseMocks = vi.hoisted(() => ({
  spawnSync: vi.fn((...calls: [string, string[], { env?: NodeJS.ProcessEnv }]) => {
    void calls;
    return { status: 0 };
  }),
  close: vi.fn(),
}));

vi.mock("node:child_process", () => ({ spawnSync: releaseMocks.spawnSync }));
vi.mock("@libsql/client", () => ({ createClient: () => ({ close: releaseMocks.close }) }));
vi.mock("drizzle-orm/libsql", () => ({ drizzle: () => ({ select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ email: "admin@example.test", role: "ADMIN", active: true }] }) }) }) }) }));

describe("release metadata", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    releaseMocks.spawnSync.mockClear();
    releaseMocks.close.mockClear();
  });

  it("passes production preflight mode to migration and seed children", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("RELEASE_PREFLIGHT", "");
    vi.stubEnv("TURSO_DATABASE_URL", "libsql://example.turso.io");
    vi.stubEnv("TURSO_AUTH_TOKEN", "synthetic-test-token");
    vi.stubEnv("SHOP_ID", "shop-test");
    vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-signing-secret-of-at-least-32-characters");
    vi.stubEnv("BETTER_AUTH_URL", "https://metsanilo.vercel.app");
    vi.stubEnv("BOOTSTRAP_ADMIN_EMAIL", "admin@example.test");

    await import("../scripts/release");

    expect(releaseMocks.spawnSync).toHaveBeenCalledTimes(2);
    expect(releaseMocks.spawnSync.mock.calls.map((call) => call[1])).toEqual([["run", "db:migrate"], ["run", "db:seed"]]);
    for (const call of releaseMocks.spawnSync.mock.calls) {
      expect(call[2]?.env?.RELEASE_PREFLIGHT).toBe("true");
      expect(call[2]?.env?.TURSO_DATABASE_URL).toBe("libsql://example.turso.io");
    }
    expect(releaseMocks.close).toHaveBeenCalledOnce();
  });

  it("uses RELEASE_COMMIT_SHA when the Vercel commit variable is empty", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "");
    vi.stubEnv("GIT_COMMIT_SHA", "");
    vi.stubEnv("RELEASE_COMMIT_SHA", "e991be6df3776799ab3cb4c5a3a0187fe03f10ea");

    const { release } = await import("@/lib/release");

    expect(release.commit).toBe("e991be6df3776799ab3cb4c5a3a0187fe03f10ea");
  });

  it("prefers the explicit release SHA over build-time Git metadata", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "vercel-commit");
    vi.stubEnv("RELEASE_COMMIT_SHA", "explicit-release");

    const { release } = await import("@/lib/release");

    expect(release.commit).toBe("explicit-release");
  });
});
