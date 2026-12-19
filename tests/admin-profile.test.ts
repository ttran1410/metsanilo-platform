import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq } from "drizzle-orm";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { shops, users } from "@/db/schema";
import { hasUserPermission } from "@/domain/access";
import { resetEnvForTests } from "@/lib/env";
import { GET, PATCH } from "@/app/api/admin/profile/route";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-profile-test-"));
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;

beforeEach(async () => {
  testNumber += 1;
  const url = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({
    id: "shop-main", slug: "main", nameFi: "Testikauppa", nameEn: "Test shop", timezone: "Europe/Helsinki", active: true,
    pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00",
  });
});
afterEach(() => closeDatabase());
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("own profile (#604 A1)", () => {
  it.each(["STAFF", "CONTENT_CREATOR"] as const)("lets %s read and rename themselves without shop_users.read", async (role) => {
    const signedIn = await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: `${role.toLowerCase()}@example.com`, password: "Staff!pass123", role, id: "profile-user" });
    const cookie = signedIn.headers.get("cookie")!;
    const actor = (await database.query.users.findFirst({ where: eq(users.id, "profile-user") }))!;
    expect(await hasUserPermission(database, actor, "shop_users.read")).toBe(false);

    const read = await GET(new Request("http://localhost/api/admin/profile", { headers: { cookie } }));
    expect(read.status).toBe(200);
    expect((await read.json()).data).toMatchObject({ id: "profile-user", role });

    const saved = await PATCH(new Request("http://localhost/api/admin/profile", { method: "PATCH", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ displayName: "Aino Field" }) }));
    expect(saved.status).toBe(200);
    expect((await database.query.users.findFirst({ where: eq(users.id, "profile-user") }))?.displayName).toBe("Aino Field");
  });

  it("still needs a session, and an active account", async () => {
    expect((await PATCH(new Request("http://localhost/api/admin/profile", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Nobody" }) }))).status).toBe(401);

    const signedIn = await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "suspended@example.com", password: "Staff!pass123", role: "STAFF", id: "suspended-user" });
    await database.update(users).set({ active: false }).where(eq(users.id, "suspended-user"));
    const response = await PATCH(new Request("http://localhost/api/admin/profile", { method: "PATCH", headers: { cookie: signedIn.headers.get("cookie")!, "content-type": "application/json" }, body: JSON.stringify({ displayName: "Still Here" }) }));
    expect([401, 403]).toContain(response.status);
    expect((await database.query.users.findFirst({ where: eq(users.id, "suspended-user") }))?.displayName).toBe("suspended@example.com");
  });
});
