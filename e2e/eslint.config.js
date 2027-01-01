import { defineConfig, globalIgnores } from "eslint/config";
import playwright from "eslint-plugin-playwright";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores([".shop", ".run", "playwright-report", "test-results"]),
  tseslint.configs.recommendedTypeChecked,
  { languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } } },
  { files: ["**/*.js"], extends: [tseslint.configs.disableTypeChecked] },
  {
    files: ["tests/**/*.ts"],
    extends: [playwright.configs["flat/recommended"]],
    rules: {
      // These helpers contain the expectations of a test.
      "playwright/expect-expect": [
        "error",
        { assertFunctionNames: ["expectApiError", "expectMoneyUnchanged", "expectToFit"] },
      ],
      "@typescript-eslint/no-floating-promises": "error",
    },
  },
);
