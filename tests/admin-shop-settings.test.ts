import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getShopSettings, PUT as putShopSettings } from "@/app/api/admin/shop-settings/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, shops, users } from "@/db/schema";
import { allTimeZones, countryTimeZones } from "@/domain/shop-location";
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
  it("saves the hours when staff answer as one setting, and refuses hours that say nothing (#1438)", async () => {
    const everyDay = { days: [1, 2, 3, 4, 5, 6, 7], from: "08:00", to: "20:00" };
    const weekdays = { days: [1, 2, 3, 4, 5], from: "09:00", to: "17:30" };
    expect(await (await save({ answerHours: weekdays, expected: { answerHours: everyDay } })).json()).toMatchObject({ data: { answerHours: weekdays } });
    expect(await stored()).toMatchObject({ chatAnswerDays: "12345", chatAnswerFrom: "09:00", chatAnswerTo: "17:30" });
    expect(JSON.parse((await audits())[0].detailsJson!)).toMatchObject({ before: { chatAnswerDays: "1234567" }, after: { chatAnswerDays: "12345", chatAnswerTo: "17:30" } });
    // A page opened before that.
    const stale = await save({ answerHours: { ...everyDay, to: "21:00" }, expected: { answerHours: everyDay } });
    expect([stale.status, (await stale.json()).detail.changedFields]).toEqual([409, ["answerHours"]]);
    for (const [wrong, field] of [[{ days: [] }, "days"], [{ days: [8] }, "days.0"], [{ from: "18:00" }, "to"], [{ to: "25:00" }, "to"], [{ from: "" }, "from"]] as const) {
      const response = await save({ answerHours: { ...weekdays, ...wrong }, expected: { answerHours: weekdays } });
      expect([response.status, Object.keys((await response.json()).fieldErrors)], JSON.stringify(wrong)).toEqual([422, [`answerHours.${field}`]]);
    }
    expect(await stored()).toMatchObject({ chatAnswerDays: "12345", chatAnswerFrom: "09:00", chatAnswerTo: "17:30" });
  });

  it("keeps another session's change to an unrelated section", async () => {
    // Both sessions loaded the defaults; A hides a page, then stale B saves a contact phone.
    expect((await save({ howItWorksVisible: false, expected: { howItWorksVisible: true } })).status).toBe(200);
    const response = await save({ phone: "040 123 4567", expected: { phone: "" } });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { phone: "+358401234567", howItWorksVisible: false } });
    expect(await stored()).toMatchObject({ contactPhone: "+358401234567", howItWorksVisible: false, active: true, sameDayCutoffTime: "15:00" });
  });

  it("keeps the website chat off until somebody turns it on, audited like the other fields (#1199)", async () => {
    expect(await stored()).toMatchObject({ chatEnabled: false });
    const response = await save({ chatEnabled: true, expected: { chatEnabled: false } });
    expect(await response.json()).toMatchObject({ data: { chatEnabled: true } });
    expect(await stored()).toMatchObject({ chatEnabled: true });
    expect(JSON.parse((await audits())[0].detailsJson!)).toMatchObject({ before: { chatEnabled: false }, after: { chatEnabled: true } });
    expect((await save({ chatEnabled: false, expected: { chatEnabled: false } })).status).toBe(409);
    // Messages to staff are a switch of their own (#1205).
    expect(await stored()).toMatchObject({ chatStaffEnabled: false });
    expect(await (await save({ chatStaffEnabled: true, expected: { chatStaffEnabled: false } })).json()).toMatchObject({ data: { chatEnabled: true, chatStaffEnabled: true } });
    // So are reservations in the chat (#1210).
    expect(await stored()).toMatchObject({ chatOrdersEnabled: false });
    expect(await (await save({ chatOrdersEnabled: true, expected: { chatOrdersEnabled: false } })).json()).toMatchObject({ data: { chatStaffEnabled: true, chatOrdersEnabled: true } });
    expect(await stored()).toMatchObject({ chatOrdersEnabled: true });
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

  it("counts visits only after somebody turns it on, audited (#1252)", async () => {
    const loaded = await (await getShopSettings(new Request("http://localhost/api/admin/shop-settings", { headers: { cookie } }))).json();
    expect(loaded.data.visitCountingEnabled).toBe(false);

    const response = await save({ visitCountingEnabled: true, expected: { visitCountingEnabled: false } });
    expect(await response.json()).toMatchObject({ data: { visitCountingEnabled: true } });
    expect(await stored()).toMatchObject({ visitCountingEnabled: true });
    expect((await database.query.shops.findFirst({ where: eq(shops.id, "shop-other") }))!.visitCountingEnabled).toBe(false);
    const [entry] = await audits();
    expect(entry.actor).toBe("admin");
    expect(JSON.parse(entry.detailsJson)).toMatchObject({ before: { visitCountingEnabled: false }, after: { visitCountingEnabled: true } });

    expect((await save({ visitCountingEnabled: false, expected: { visitCountingEnabled: false } })).status).toBe(409);
    expect((await save({ visitCountingEnabled: "yes" })).status).toBe(422);
    expect(await stored()).toMatchObject({ visitCountingEnabled: true });
  });
});

describe("the waiting list in the shop (#1196)", () => {
  it("is off until somebody turns it on, audited, and only `true` counts", async () => {
    const loaded = await (await getShopSettings(new Request("http://localhost/api/admin/shop-settings", { headers: { cookie } }))).json();
    expect(loaded.data.waitingListVisible).toBe(false);
    const response = await save({ waitingListVisible: true, expected: { waitingListVisible: false } });
    expect(await response.json()).toMatchObject({ data: { waitingListVisible: true } });
    expect(await stored()).toMatchObject({ waitingListVisible: true });
    const [entry] = await audits();
    expect(JSON.parse(entry.detailsJson)).toMatchObject({ before: { waitingListVisible: false }, after: { waitingListVisible: true } });
    expect((await save({ waitingListVisible: "yes" })).status).toBe(422);
  });
});

describe("the customer's order page (#1218)", () => {
  it("is off until somebody turns it on, audited, for this shop only", async () => {
    const loaded = await (await getShopSettings(new Request("http://localhost/api/admin/shop-settings", { headers: { cookie } }))).json();
    expect(loaded.data.orderPageVisible).toBe(false);
    expect(await (await save({ orderPageVisible: true, expected: { orderPageVisible: false } })).json()).toMatchObject({ data: { orderPageVisible: true } });
    expect(await stored()).toMatchObject({ orderPageVisible: true });
    expect((await database.query.shops.findFirst({ where: eq(shops.id, "shop-other") }))!.orderPageVisible).toBe(false);
    const [entry] = await audits();
    expect(entry.actor).toBe("admin");
    expect(JSON.parse(entry.detailsJson)).toMatchObject({ before: { orderPageVisible: false }, after: { orderPageVisible: true } });

    expect((await save({ orderPageVisible: false, expected: { orderPageVisible: false } })).status).toBe(409);
    expect((await save({ orderPageVisible: "yes" })).status).toBe(422);
    expect(await stored()).toMatchObject({ orderPageVisible: true });
  });
});

describe("where the shop is (#1157)", () => {
  const FINLAND = { country: "FI", usualCity: "Pori", timezone: "Europe/Helsinki" };
  const SWEDEN = { country: "SE", usualCity: "Umeå", timezone: "Europe/Stockholm" };

  it("is Finland, Pori and Helsinki until somebody changes it, and moves with one audited save", async () => {
    const loaded = await (await getShopSettings(new Request("http://localhost/api/admin/shop-settings", { headers: { cookie } }))).json();
    expect(loaded.data).toMatchObject(FINLAND);

    const response = await save({ ...SWEDEN, usualCity: " Umeå ", expected: FINLAND });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: SWEDEN });
    expect(await stored()).toMatchObject(SWEDEN);
    expect(await database.query.shops.findFirst({ where: eq(shops.id, "shop-other") })).toMatchObject(FINLAND);
    const [entry] = await audits();
    expect(entry.actor).toBe("admin");
    expect(JSON.parse(entry.detailsJson)).toMatchObject({ before: FINLAND, after: SWEDEN });

    expect((await save({ usualCity: "", expected: { usualCity: "Umeå" } })).status).toBe(200);
    expect(await stored()).toMatchObject({ ...SWEDEN, usualCity: "" });
  });

  it("refuses a country or a time zone that does not exist, on its field, and a city of one letter", async () => {
    for (const [field, values] of Object.entries({ country: ["XX", "fi", "", "constructor"], timezone: ["Europe/Pori", "", "+02:00"], usualCity: ["P"] })) for (const value of values) {
      const response = await save({ [field]: value });
      expect([field, value, response.status]).toEqual([field, value, 422]);
      expect(Object.keys((await response.json()).fieldErrors)).toEqual([field]);
    }
    expect(await stored()).toMatchObject(FINLAND);
  });

  it("refuses a time zone of another country, whichever of the two is sent, and saves nothing (#1172)", async () => {
    for (const values of [{ timezone: "Asia/Tokyo" }, { country: "SE" }, { country: "SE", timezone: "Europe/Oslo", usualCity: "Umeå" }]) {
      const response = await save(values);
      expect([values, response.status]).toEqual([values, 422]);
      expect(Object.keys((await response.json()).fieldErrors)).toEqual(["timezone"]);
    }
    expect(await stored()).toMatchObject(FINLAND);
    expect(await audits()).toEqual([]);
    // One that was there before does not stop another setting.
    await database.update(shops).set({ timezone: "Asia/Tokyo" }).where(eq(shops.id, "shop-main"));
    expect((await save({ usualCity: "Ulvila", timezone: "Asia/Tokyo" })).status).toBe(200);
  });

  it("needs settings.operational, and names the field that somebody else changed", async () => {
    const staff = await provisionAuthenticatedTestUser(database, { id: "staff", shopId: "shop-main", role: "STAFF", email: "staff@example.test", password: "Disposable-test-password-438!" });
    expect((await save({ usualCity: "Ulvila" }, { cookie: staff.headers.get("cookie")! })).status).toBe(403);
    expect((await save({ usualCity: "Rauma", expected: { usualCity: "Pori" } })).status).toBe(200);
    const stale = await save({ usualCity: "Ulvila", expected: { usualCity: "Pori" } });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ detail: { changedFields: ["usualCity"] } });
    expect((await stored()).usualCity).toBe("Rauma");
  });

  it("reads the shop's own number with the country it was typed beside, also in the save that moves the shop", async () => {
    expect((await save({ ...SWEDEN, phone: "040 123 4567" })).status).toBe(200);
    expect((await stored()).contactPhone).toBe("+358401234567");
    expect((await save({ phone: "070 123 45 67" })).status).toBe(200);
    expect((await stored()).contactPhone).toBe("+46701234567");
  });

  it("has a time zone for every country, all of which can be shown, and starts with the main one", () => {
    const zones = Object.entries(allTimeZones());
    expect(zones.filter(([, names]) => names.length === 0)).toEqual([]);
    // It throws for a zone in which no date can be shown.
    for (const [, names] of zones) for (const timeZone of names) new Intl.DateTimeFormat("en", { timeZone });
    expect((["FI", "SE", "ES", "PT", "US", "AU", "XK"] as const).map((country) => countryTimeZones(country)[0])).toEqual(["Europe/Helsinki", "Europe/Stockholm", "Europe/Madrid", "Europe/Lisbon", "America/New_York", "Australia/Sydney", "Europe/Belgrade"]);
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
