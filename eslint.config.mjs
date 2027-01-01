import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "drizzle/**",
    "storybook-static/**",
    // Local agent worktrees and scratch files; flat config does not read .gitignore.
    ".claude/worktrees/**",
    ".amp/**",
    // Its own project with its own rules.
    "e2e/**",
  ]),
]);
