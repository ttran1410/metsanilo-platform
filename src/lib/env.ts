import { z } from "zod";
import { PRODUCTION_ORIGIN } from "./auth-config";
import { isTestDatabaseUrl, TEST_SITE_ORIGIN, WRONG_TEST_DATABASE } from "./test-site";

const envSchema = z.object({
  TURSO_DATABASE_URL: z.string().min(1).default("file:local.db"),
  TURSO_AUTH_TOKEN: z.string().optional(),
  SHOP_ID: z.string().min(2).max(80).default("shop-main"),
  SHOP_SLUG: z.string().min(2).max(80).default("metsanilo"),
  SHOP_NAME_FI: z.string().min(1).optional(),
  SHOP_NAME_EN: z.string().min(1).optional(),
  BOOTSTRAP_ADMIN_EMAIL: z.string().email().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().optional(),
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  BETTER_AUTH_URL: z.string().url().optional(),
  /** Shared-seasons rollout (#476): when true, harvest windows stop overwriting the product's legacy window. */
  SHARED_SEASONS_ENFORCED: z.stringbool().default(false),
});

export type AppEnv = z.infer<typeof envSchema>;

const databaseEnvSchema = envSchema.pick({ TURSO_DATABASE_URL: true, TURSO_AUTH_TOKEN: true, SHOP_ID: true });

/** Database operator commands do not start Better Auth or require its signing secret. */
export function validateDatabaseEnvironment(options?: { production?: boolean }) {
  const production = options?.production ?? process.env.NODE_ENV === "production";
  const parsed = databaseEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    return { ok: false as const, errors: parsed.error.issues.map((issue) => issue.path.join(".") || "environment") };
  }
  const config = parsed.data;
  const errors: string[] = [];
  if (!production && !config.TURSO_DATABASE_URL.startsWith("file:")) {
    errors.push("Remote database operations require production mode (RELEASE_PREFLIGHT=true or NODE_ENV=production)");
  }
  const token = config.TURSO_AUTH_TOKEN?.trim();
  if (token && /^(?:\[?redacted\]?|\[?sensitive\]?|\*+|<redacted>)$/i.test(token)) {
    errors.push("TURSO_AUTH_TOKEN must not be a redacted placeholder");
  }
  if (production) {
    let remote = false;
    try {
      const url = new URL(config.TURSO_DATABASE_URL);
      remote = ["libsql:", "https:"].includes(url.protocol) && Boolean(url.hostname) && !url.username && !url.password;
    } catch { /* Invalid URLs fail closed. */ }
    if (!remote) errors.push("TURSO_DATABASE_URL must be a remote Turso URL");
    if (!config.TURSO_AUTH_TOKEN?.trim()) errors.push("TURSO_AUTH_TOKEN is required");
    if (!process.env.SHOP_ID?.trim()) errors.push("SHOP_ID must be explicit in production");
  }
  return errors.length ? { ok: false as const, errors } : { ok: true as const, config };
}

let cached: AppEnv | undefined;

export function env(): AppEnv {
  cached ??= envSchema.parse(process.env);
  return cached;
}

export function validateRuntimeEnvironment(options?: { production?: boolean }) {
  const production = options?.production ?? process.env.NODE_ENV === "production";
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    return { ok: false as const, errors: parsed.error.issues.map((issue) => issue.path.join(".") || "environment") };
  }

  const config = parsed.data;
  const errors: string[] = [];
  if (production) {
    if (config.TURSO_DATABASE_URL.startsWith("file:")) errors.push("TURSO_DATABASE_URL must be a remote Turso URL");
    if (!config.TURSO_AUTH_TOKEN) errors.push("TURSO_AUTH_TOKEN is required");
    if (!config.BETTER_AUTH_SECRET || config.BETTER_AUTH_SECRET.length < 32) errors.push("BETTER_AUTH_SECRET must be at least 32 characters");
    let betterAuthOrigin = "";
    try { betterAuthOrigin = new URL(config.BETTER_AUTH_URL ?? "").origin; } catch { /* handled below */ }
    if (betterAuthOrigin === TEST_SITE_ORIGIN) {
      if (!isTestDatabaseUrl(config.TURSO_DATABASE_URL)) errors.push(WRONG_TEST_DATABASE);
    } else if (betterAuthOrigin !== PRODUCTION_ORIGIN) errors.push(`BETTER_AUTH_URL must use ${PRODUCTION_ORIGIN} in production`);
  }
  if (!config.SHOP_ID || !config.SHOP_SLUG) errors.push("SHOP_ID and SHOP_SLUG are required");
  return errors.length ? { ok: false as const, errors } : { ok: true as const, config };
}

export function resetEnvForTests() {
  cached = undefined;
}
