import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    fileParallelism: false,
    setupFiles: ["./tests/shop-location-setup.ts"],
    // The app defaults to file:local.db. This path cannot be opened, so a test that forgets its own database fails.
    env: { TURSO_DATABASE_URL: "file:/nonexistent/choose-a-throwaway-test-database.db" },
  },
});
