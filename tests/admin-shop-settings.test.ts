import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getShopSettings, PUT as putShopSettings } from "@/app/api/admin/contact/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-shop-settings-test-"));
let database: Database;
let closeDatabase: () => void;
let cookie: string;
let testNumber = 0;

beforeEach(async () => {
  const databaseUrl = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([
    { id: "shop-main", slug: "main", nameFi: "Metsänilo", nameEn: "Metsanilo", timezone: "Europe/Helsinki", pickupNameFi: "Test", pickupNameEn: "Test", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test", pickupTime: "20:00", businessName: null },
    { id: "shop-other", slug: "other", nameFi: "Other", nameEn: "Other", timezone: "Europe/Helsinki", pickupNameFi: "Other", pickupNameEn: "Other", pickupAddress: "Other", pickupInstructionsFi: "Other", pickupInstructionsEn: "Other", pickupTime: "20:00" },
  ]);
  const session = await provisionAuthenticatedTestUser(database, { id: "admin", shopId: "shop-main", role: "ADMIN", email: "admin@example.test", password: "Disposable-test-password-435!" });
  cookie = session.headers.get("cookie")!;
});

afterEach(() => {
  closeDatabase();
  resetDatabaseForTests();
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function save(body: unknown) {
  return putShopSettings(new Request("http://localhost/api/admin/contact", { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }));
}

async function stored() {
  return (await database.query.shops.findFirst({ where: eq(shops.id, "shop-main") }))!;
}

describe("shop settings saves", () => {
  it("keeps another session's change to an unrelated section", async () => {
    // Both sessions loaded the defaults; A hides a page, then stale B saves a contact phone.
    expect((await save({ howItWorksVisible: false, expected: { howItWorksVisible: true } })).status).toBe(200);
    const response = await save({ phone: "040 123 4567", expected: { phone: "" } });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { phone: "040 123 4567", howItWorksVisible: false } });
    expect(await stored()).toMatchObject({ contactPhone: "040 123 4567", howItWorksVisible: false, active: true, sameDayCutoffTime: "15:00" });
  });

  it("refuses a save of a field another session changed since it was loaded", async () => {
    expect((await save({ sameDayCutoffEnabled: true, sameDayCutoffTime: "12:00", expected: { sameDayCutoffEnabled: false, sameDayCutoffTime: "15:00" } })).status).toBe(200);
    const response = await save({ sameDayCutoffTime: "13:00", expected: { sameDayCutoffTime: "15:00" } });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "STALE_VERSION" });
    expect(await stored()).toMatchObject({ sameDayCutoffEnabled: true, sameDayCutoffTime: "12:00" });
  });

  it("treats a missing business name as the empty value the client loaded", async () => {
    const loaded = await (await getShopSettings(new Request("http://localhost/api/admin/contact", { headers: { cookie } }))).json();
    expect(loaded.data.businessName).toBe("");

    const response = await save({ businessName: "Metsänilo Tmi", expected: { businessName: loaded.data.businessName } });

    expect(response.status).toBe(200);
    expect((await stored()).businessName).toBe("Metsänilo Tmi");
  });

  it("accepts an empty patch and the legacy body without expected values", async () => {
    const empty = await save({});
    expect(empty.status).toBe(200);
    expect(await empty.json()).toMatchObject({ data: { nameFi: "Metsänilo", active: true } });

    expect((await save({ active: false })).status).toBe(200);
    expect(await stored()).toMatchObject({ active: false, nameFi: "Metsänilo" });
    expect((await database.query.shops.findFirst({ where: eq(shops.id, "shop-other") }))!.active).toBe(true);
  });
});
