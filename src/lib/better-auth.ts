import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { and, eq } from "drizzle-orm";
import { createDatabase, type Database } from "@/db/client";
import { authAccounts, authSessions, authUsers, authVerifications, users } from "@/db/schema";
import { hashSignInAttempt, verifyPassword } from "@/domain/passwords";
import { env } from "./env";
import { isCredentialStateValid, isTemporaryCredentialActive } from "./credential-policy";
import { recordTemporaryCredentialExpired } from "./credential-audit";
import { BETTER_AUTH_BASE_PATH, PRODUCTION_ORIGIN } from "./auth-config";

function configuredAuthUrl() {
  const value = process.env.BETTER_AUTH_URL?.trim();
  if (!value) return undefined;
  try { return new URL(value); } catch { return undefined; }
}

type AuthPolicyHooks = Readonly<{
  beforeSessionCreate?: (userId: string) => Promise<boolean>;
}>;

export type CreateBetterAuthOptions = {
  database?: Database;
  policyHooks?: AuthPolicyHooks;
  now?: () => Date;
};

/**
 * Parallel Better Auth instance. It is intentionally exposed under a separate
 * endpoint until shop-user synchronization and RBAC mapping are verified.
 */
export function createBetterAuthInstance(options?: CreateBetterAuthOptions) {
  const authUrl = configuredAuthUrl();
  const vercelEnvironment = process.env.VERCEL_ENV;
  const isProduction = vercelEnvironment === "production" || (!vercelEnvironment && process.env.NODE_ENV === "production");
  const trustedOrigins = [PRODUCTION_ORIGIN];
  if (!isProduction && vercelEnvironment !== "preview" && authUrl) trustedOrigins.push(authUrl.origin);

  const database = options?.database ?? createDatabase(process.env.TURSO_DATABASE_URL || "file:local.db", process.env.TURSO_AUTH_TOKEN);
  const nowProvider = options?.now ?? (() => new Date());

  return betterAuth({
    // Better Auth is the canonical runtime provider; its endpoint validates
    // its own secret and database settings independently of app preflight.
    database: drizzleAdapter(database, {
      provider: "sqlite",
      schema: {
        user: authUsers,
        session: authSessions,
        account: authAccounts,
        verification: authVerifications,
      },
    }),
    // Better Auth requires a syntactically valid base URL even while Next is
    // collecting dynamic routes. Runtime preflight still rejects an invalid
    // production BETTER_AUTH_URL; this fallback only keeps module evaluation
    // safe for local/build environments.
    baseURL: authUrl?.toString() ?? "http://localhost:3000",
    // The catch-all Next route is mounted below /api/auth/better. Keep
    // Better Auth's internal base path aligned with that route so requests
    // are handled instead of falling through with a 404.
    basePath: BETTER_AUTH_BASE_PATH,
    trustedOrigins,
    secret: process.env.BETTER_AUTH_SECRET || "local-development-better-auth-secret-change-me",
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      password: {
        // Only runs at sign-in for an unknown email, to take as long as a known one. With the password
        // rule it would throw and tell them apart (#1107). Our own code stores passwords, with the rule;
        // a Better Auth endpoint that stores one must not be allowed in the route without it.
        hash: async (password: string) => hashSignInAttempt(password),
        verify: async ({ hash, password }: { hash: string; password: string }) => verifyPassword(password, hash),
      },
    },
    session: {
      expiresIn: 60 * 60 * 8,
      // Do not roll the eight-hour absolute lifetime forward. Idle timeout is
      // enforced separately from deliberate activity in the application layer.
      updateAge: 0,
      disableSessionRefresh: true,
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session: { userId: string }) => {
            try {
              const currentShopId = env().SHOP_ID;
              const user = await database.query.users.findFirst({
                where: and(eq(users.id, session.userId), eq(users.shopId, currentShopId)),
              });
              if (!user) return false;
              // Runs only after the right password, so it tells a stranger nothing.
              if (!user.active) throw new APIError("UNAUTHORIZED", { code: "ACCOUNT_SUSPENDED", message: "Your account is suspended. Ask an admin to activate it." });
              if (!isCredentialStateValid(user)) return false;
              if (user.mustChangePassword && !isTemporaryCredentialActive(user, nowProvider())) {
                try {
                  await recordTemporaryCredentialExpired(database, user, nowProvider());
                } catch {
                  // Fail closed regardless of audit insert outcome
                }
                throw new APIError("UNAUTHORIZED", { code: "TEMPORARY_PASSWORD_EXPIRED", message: "Your first password is too old. Ask an admin for a new one." });
              }
            } catch (error) {
              if (error instanceof APIError) throw error;
              return false; // Fail closed on database error
            }

            if (options?.policyHooks?.beforeSessionCreate) {
              try {
                const customResult = await options.policyHooks.beforeSessionCreate(session.userId);
                if (!customResult) return false;
              } catch {
                return false;
              }
            }
            return true;
          },
          after: async (session: { id: string; userId: string; createdAt?: Date | number }) => {
            try {
              const createdDate =
                session.createdAt instanceof Date
                  ? session.createdAt
                  : typeof session.createdAt === "number"
                  ? new Date(session.createdAt)
                  : nowProvider();
              await database
                .update(authSessions)
                .set({ lastActivityAt: createdDate })
                .where(eq(authSessions.id, session.id))
                .run();
              // Signing in counts as being seen; the activity call keeps the time fresh (#958).
              await database.update(users).set({ lastSeenAt: createdDate.toISOString() }).where(and(eq(users.id, session.userId), eq(users.shopId, env().SHOP_ID))).run();
            } catch {
              // Best-effort post-create initialization
            }
          },
        },
      },
    },
  });
}

let cached: { configKey: string; instance: ReturnType<typeof createBetterAuthInstance> } | undefined;

export function getBetterAuthInstance() {
  const databaseUrl = process.env.TURSO_DATABASE_URL || "file:local.db";
  const configKey = JSON.stringify([databaseUrl, process.env.BETTER_AUTH_URL, process.env.BETTER_AUTH_SECRET]);
  if (!cached || cached.configKey !== configKey) cached = { configKey, instance: createBetterAuthInstance() };
  return cached.instance;
}

export function resetBetterAuthForTests() {
  cached = undefined;
}
