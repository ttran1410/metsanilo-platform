import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getShopSettings, PUT as putShopSettings } from "@/app/api/admin/shop-settings/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, shops, users } from "@/db/schema";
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

function save(body: unknown, headers: Record<string, string> = {}) {
  return putShopSettings(new Request("http://localhost/api/admin/shop-settings", { method: "PUT", headers: { cookie, "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
}

async function audits() {
  return database.select().from(auditEntries).where(eq(auditEntries.action, "shop.settings_updated"));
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
    expect(await response.json()).toMatchObject({ data: { phone: "+358401234567", howItWorksVisible: false } });
    expect(await stored()).toMatchObject({ contactPhone: "+358401234567", howItWorksVisible: false, active: true, sameDayCutoffTime: "15:00" });
  });

  it("refuses a save of a field another session changed since it was loaded", async () => {
    expect((await save({ sameDayCutoffEnabled: true, sameDayCutoffTime: "12:00", expected: { sameDayCutoffEnabled: false, sameDayCutoffTime: "15:00" } })).status).toBe(200);
    const response = await save({ sameDayCutoffTime: "13:00", expected: { sameDayCutoffTime: "15:00" } });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "STALE_VERSION" });
    expect(await stored()).toMatchObject({ sameDayCutoffEnabled: true, sameDayCutoffTime: "12:00" });
  });

  it("names the changed fields, the person and the time in a conflict", async () => {
    const colleague = await provisionAuthenticatedTestUser(database, { id: "colleague", shopId: "shop-main", role: "MANAGER", email: "colleague@example.test", password: "Disposable-test-password-437!" });
    await database.update(users).set({ displayName: "Maija" }).where(eq(users.id, "colleague"));
    expect((await save({ phone: "040 111 1111", hours: "9–18", expected: { phone: "", hours: "" } }, { cookie: colleague.headers.get("cookie")! })).status).toBe(200);
    // A later save of another field must not be named as the one in the way.
    expect((await save({ nameEn: "Metsanilo Berries", expected: { nameEn: "Metsanilo" } })).status).toBe(200);
    const [phoneChange] = (await audits()).filter((entry) => entry.actor === "colleague");

    const response = await save({ phone: "040 222 2222", email: "shop@example.test", expected: { phone: "", email: "" } });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "STALE_VERSION", detail: { changedFields: ["phone"], updatedBy: "Maija", updatedAt: phoneChange.createdAt } });
    expect(await stored()).toMatchObject({ contactPhone: "+358401111111", contactEmail: "" });
  });

  it("names the wrong field and says how to write it", async () => {
    const wrong = async (body: unknown) => {
      const response = await save(body);
      expect(response.status).toBe(422);
      return (await response.json()).fieldErrors;
    };
    expect(await wrong({ phone: "040 12" })).toEqual({ phone: "The number is too short. Please check it." });
    expect(await wrong({ businessId: "12345-6" })).toEqual({ businessId: "Use seven digits, a dash and one digit: 1234567-1." });
    expect(await wrong({ businessId: "0112038-8" })).toEqual({ businessId: "The last digit does not match the others. Check the number." });
    expect(Object.keys(await wrong({ email: "shop", nameFi: " ", sameDayCutoffTime: "25:00" }))).toEqual(["email", "nameFi", "sameDayCutoffTime"]);
    expect((await stored()).businessId).toBeNull();

    // 0112038-9 is Nokia's public business ID.
    expect((await save({ businessId: "0112038-9" })).status).toBe(200);
    expect((await save({ businessId: "" })).status).toBe(200);
  });

  it("treats a missing business name as the empty value the client loaded", async () => {
    const loaded = await (await getShopSettings(new Request("http://localhost/api/admin/shop-settings", { headers: { cookie } }))).json();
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

  it("saves the refund window as Off, 1, 3 or 7 days with the per-field check, audited (#654)", async () => {
    const loaded = await (await getShopSettings(new Request("http://localhost/api/admin/shop-settings", { headers: { cookie } }))).json();
    expect(loaded.data.refundWindowDays).toBe(0);

    const response = await save({ refundWindowDays: 3, expected: { refundWindowDays: 0 } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { refundWindowDays: 3 } });
    expect(await stored()).toMatchObject({ refundWindowDays: 3 });
    expect((await database.query.shops.findFirst({ where: eq(shops.id, "shop-other") }))!.refundWindowDays).toBe(0);
    expect(JSON.parse((await audits())[0].detailsJson)).toMatchObject({ before: { refundWindowDays: 0 }, after: { refundWindowDays: 3 } });

    const stale = await save({ refundWindowDays: 7, expected: { refundWindowDays: 0 } });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "STALE_VERSION" });
    for (const refundWindowDays of [2, -1, 1.5, "3", null]) {
      const invalid = await save({ refundWindowDays, expected: { refundWindowDays: 3 } });
      expect(invalid.status).toBe(422);
      expect(await invalid.json()).toMatchObject({ code: "VALIDATION_ERROR" });
    }
    expect((await save({ refundWindowDays: 0, expected: { refundWindowDays: 3 } })).status).toBe(200);
    expect(await stored()).toMatchObject({ refundWindowDays: 0 });
  });
});

describe("shop settings audit", () => {
  it("records the actor and the changed fields' before and after values with the save", async () => {
    const correlationId = "6f1c2b9e-3d4a-4f5b-8c7d-1e2f3a4b5c6d";
    const response = await save({ active: false, sameDayCutoffEnabled: true, sameDayCutoffTime: "15:00", expected: { active: true } }, { "x-correlation-id": correlationId });

    expect(response.status).toBe(200);
    const [entry, ...rest] = await audits();
    expect(rest).toHaveLength(0);
    expect(entry).toMatchObject({ shopId: "shop-main", actor: "admin", entityType: "shop", entityId: "shop-main" });
    // sameDayCutoffTime was sent unchanged, so it is not part of the change set.
    expect(JSON.parse(entry.detailsJson)).toEqual({
      summary: "Shop settings updated: active, sameDayCutoffEnabled",
      before: { active: true, sameDayCutoffEnabled: false },
      after: { active: false, sameDayCutoffEnabled: true },
      correlationId,
    });
  });

  it("writes no audit entry when nothing changes, the save is stale, or the user lacks permission", async () => {
    expect((await save({ active: true })).status).toBe(200);
    expect((await save({})).status).toBe(200);
    expect((await save({ active: false, expected: { active: false } })).status).toBe(409);

    const staff = await provisionAuthenticatedTestUser(database, { id: "staff", shopId: "shop-main", role: "STAFF", email: "staff@example.test", password: "Disposable-test-password-436!" });
    const denied = await putShopSettings(new Request("http://localhost/api/admin/shop-settings", { method: "PUT", headers: { cookie: staff.headers.get("cookie")!, "content-type": "application/json" }, body: JSON.stringify({ active: false }) }));

    expect(denied.status).toBe(403);
    expect((await stored()).active).toBe(true);
    expect(await audits()).toHaveLength(0);
  });

  it("rolls the settings change back when the audit entry cannot be written", async () => {
    await database.run(sql.raw("CREATE TRIGGER reject_audit BEFORE INSERT ON audit_entries BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END"));

    const response = await save({ active: false, expected: { active: true } });

    expect(response.status).toBe(500);
    expect((await stored()).active).toBe(true);
  });
});
