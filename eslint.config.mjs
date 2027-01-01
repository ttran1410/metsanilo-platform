import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * The layers of AGENTS.md: src/app -> src/domain + src/lib -> src/db. Each pattern also matches a relative path.
 * `import type` is allowed everywhere: it leaves no code behind. Checked by tests/layer-rules.test.ts.
 */
const layerRule = (...patterns) => ({
  "@typescript-eslint/no-restricted-imports": ["error", { patterns: patterns.map((pattern) => ({ ...pattern, allowTypeImports: true })) }],
});

const noAppImports = (layer) => ({
  regex: "^(@|(\\.\\.?/)*\\.\\.)/app(/|$)",
  message: `${layer} must not import from src/app: dependencies point from src/app down, never up. Move the shared code to src/domain (business rules) or src/lib (helpers), and import it from there in both places.`,
});

const layerRules = [
  {
    files: ["src/domain/**/*.{ts,tsx}"],
    rules: layerRule(noAppImports("src/domain"), {
      regex: "^(react|react-dom|next)(/|$)",
      message: "src/domain must not use React or Next.js: it holds business rules that run without a page or a request. Put components and hooks in src/app, and read the request, cookies or cache in the page or route in src/app, then pass plain values to the domain function.",
    }),
  },
  { files: ["src/lib/**/*.{ts,tsx}"], rules: layerRule(noAppImports("src/lib")) },
  { files: ["src/db/**/*.{ts,tsx}"], rules: layerRule(noAppImports("src/db")) },
  {
    files: ["src/app/**/*.{ts,tsx}"],
    // The only exceptions, each with its reason.
    ignores: [
      // The health check asks the database for "select 1" to see that it answers. It reads no table, so there is no business rule to move.
      "src/app/api/health/route.ts",
    ],
    rules: layerRule({
      regex: "^(drizzle-orm|@libsql)(/|$)|^(@|(\\.\\.?/)*\\.\\.)/db/(?!client$)",
      message: "src/app must not use database tables or build queries. Move the query to a function in src/domain that takes the database and the shop, and call it from here with db() from @/db/client. For a type only, write `import type`. For the allowed values of a column, export a constant from src/domain.",
    }),
  },
];

/** One way to make a private link (ADR-0028, #1415). Checked by tests/private-link.test.ts. */
const privateLinkRule = {
  files: ["src/**/*.{ts,tsx}"],
  // Everything else that needs random values, each with its reason. None of them opens a page.
  ignores: [
    // The one place that makes the secret of a private link.
    "src/lib/private-link.ts",
    // Order numbers, which are no secret.
    "src/domain/order-intake.ts",
    "src/domain/operations.ts",
    // First passwords of staff, and the salt of sign-in attempts.
    "src/domain/passwords.ts",
    // The key of a day that hides visitors' addresses in the request limits.
    "src/domain/request-limits.ts",
    // The chat's key, which goes into a cookie and never into an address.
    "src/app/[[]locale[]]/_shop/use-conversation.ts",
  ],
  rules: {
    "no-restricted-syntax": ["error", {
      selector: "Identifier[name=/^(randomBytes|randomFill|randomFillSync|getRandomValues)$/]",
      message: "For a private link use PrivateLinkToken from @/lib/private-link: make() for the secret, inQuery() to save or find it, path() for the address (ADR-0028). For an id use randomUUID(). For anything else, add the file with its reason to privateLinkRule in eslint.config.mjs.",
    }],
  },
};

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  ...layerRules,
  privateLinkRule,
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
