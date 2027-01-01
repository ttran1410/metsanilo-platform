import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDatabaseConnection, resetDatabaseForTests } from "@/db/client";
import { shops, userPermissions } from "@/db/schema";
import { listUserPermissions } from "@/domain/access";
import { resetBetterAuthForTests } from "@/lib/better-auth";
import { resetEnvForTests } from "@/lib/env";
import { defaultPermissionsForRole } from "@/lib/permissions";
import { callEveryAdminRoute, notRefusedWith, REFUSAL_ADVICE, routeCount, type AdminRouteAnswer } from "./admin-route-calls";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

/**
 * The only admin routes that a signed-in person may use without any permission, each with its reason.
 * A new route is checked without a change here. Add one only when it is about the person's own account.
 */
const OWN_ACCOUNT_ROUTES: Record<string, string> = {
  "GET /api/admin/profile": "Everybody may see their own name, email and role (#604).",
  "PATCH /api/admin/profile": "Everybody may change their own display name (#604).",
};

const SHOP_ID = "shop-main";
const directory = mkdtempSync(path.join(tmpdir(), "metsanilo-admin-permission-gate-"));
let closeDatabase: () => void;
let answers: AdminRouteAnswer[];

describe("every /api/admin/* handler refuses a signed-in person without permissions", () => {
  beforeAll(async () => {
    vi.stubEnv("TURSO_DATABASE_URL", `file:${path.join(directory, "gate.db")}`);
    vi.stubEnv("SHOP_ID", SHOP_ID);
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000/api/auth/better");
    vi.stubEnv("BETTER_AUTH_SECRET", "test-only-better-auth-secret-at-least-32-characters");
    resetEnvForTests();
    resetDatabaseForTests();
    resetBetterAuthForTests();
    const { database, close } = createDatabaseConnection(process.env.TURSO_DATABASE_URL!);
    closeDatabase = close;
    await migrate(database, { migrationsFolder: path.join(process.cwd(), "drizzle") });
    await database.insert(shops).values({ id: SHOP_ID, slug: "main", nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", pickupNameFi: "T", pickupNameEn: "T", pickupAddress: "T", pickupInstructionsFi: "T", pickupInstructionsEn: "T" });

    // An active person of this shop with a real session, and every permission of the role taken away.
    const person = { id: "no-rights", shopId: SHOP_ID, role: "STAFF" as const };
    const signedIn = await provisionAuthenticatedTestUser(database, { ...person, email: "no-rights@example.test", password: "Test-only-password-1" });
    await database.insert(userPermissions).values(defaultPermissionsForRole(person.role).map((permission) => (
      { id: `revoked-${permission}`, shopId: SHOP_ID, userId: person.id, permission, granted: false, updatedAt: new Date().toISOString() }
    )));
    expect(await listUserPermissions(database, person)).toEqual([]);

    answers = await callEveryAdminRoute({ cookie: signedIn.headers.get("cookie")! });
  }, 60_000);

  afterAll(() => {
    closeDatabase?.();
    vi.unstubAllEnvs();
    resetEnvForTests();
    resetDatabaseForTests();
    resetBetterAuthForTests();
    rmSync(directory, { recursive: true, force: true });
  });

  // Every method of every admin route, except for the person's own account.
  it("[LNK-31] A hidden button is not the only lock: without the right, the server refuses too", () => {
    const others = answers.filter((answer) => !(answer.route in OWN_ACCOUNT_ROUTES));
    expect(routeCount(others)).toBeGreaterThan(50); // discovery sanity check
    expect(notRefusedWith(others, 403, "FORBIDDEN"), `${REFUSAL_ADVICE} A route about the person's own account goes into OWN_ACCOUNT_ROUTES with a reason.`).toEqual([]);
  });

  it("lets the same person use the routes of their own account, so the list stays true and the session is real", () => {
    for (const route of Object.keys(OWN_ACCOUNT_ROUTES)) {
      const answer = answers.find((candidate) => candidate.route === route);
      // The empty body of the PATCH is refused as input, which is after the permission check.
      expect(answer, route).toMatchObject({ status: route.startsWith("GET") ? 200 : 422 });
    }
  });
});
