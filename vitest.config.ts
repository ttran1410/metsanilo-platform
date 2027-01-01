import { availableParallelism, cpus } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));

/** How many processors had nothing to do for a moment. The load average of a Mac can be high while they are free. */
async function freeProcessors() {
  const count = () => cpus().reduce((sum, { times }) => ({ idle: sum.idle + times.idle, all: sum.all + Object.values(times).reduce((a, b) => a + b) }), { idle: 0, all: 0 });
  const before = count();
  await wait(300);
  const after = count();
  return Math.round(availableParallelism() * (after.idle - before.idle) / Math.max(1, after.all - before.all));
}

export default defineConfig({
  resolve: {
    alias: [
      { find: "@", replacement: path("./src") },
      { find: /^drizzle-orm\/libsql\/migrator$/, replacement: path("./tests/run/migrate.ts") },
    ],
  },
  test: {
    environment: "node",
    // e2e/ has its own packages and its own runner.
    exclude: [...configDefaults.exclude, "e2e/**"],
    // Every test file has its own database, so files can run at the same time. A GitHub machine has 4 processors. A quiet
    // computer with more runs more files at once; the last two stay free for other work.
    maxWorkers: Math.max(4, Math.min(await freeProcessors(), availableParallelism() - 2)),
    globalSetup: ["./tests/run/global-setup.ts"],
    setupFiles: ["./tests/shop-location-setup.ts"],
    // The app defaults to file:local.db. This path cannot be opened, so a test that forgets its own database fails.
    env: { TURSO_DATABASE_URL: "file:/nonexistent/choose-a-throwaway-test-database.db" },
  },
});
