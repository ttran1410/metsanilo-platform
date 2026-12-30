import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    // Every test file has its own database, so files can run at the same time. A GitHub machine has 4 processors.
    maxWorkers: 4,
    setupFiles: ["./tests/shop-location-setup.ts"],
    // The app defaults to file:local.db. This path cannot be opened, so a test that forgets its own database fails.
    env: { TURSO_DATABASE_URL: "file:/nonexistent/choose-a-throwaway-test-database.db" },
  },
});
