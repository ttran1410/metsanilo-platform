import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getMethods } from "@/app/api/admin/payment-methods/route";
import { PUT as putMethod } from "@/app/api/admin/payment-methods/[method]/route";
import { GET as getSources, POST as postSource } from "@/app/api/admin/order-sources/route";
import { PATCH as patchSource } from "@/app/api/admin/order-sources/[id]/route";
import { GET as getPlaces, POST as postPlace } from "@/app/api/admin/fulfillment-locations/route";
import { PATCH as patchPlace } from "@/app/api/admin/fulfillment-locations/[id]/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-settings-conflict-test-"));
let database: Database;
let closeDatabase = () => {};
let cookie = "";
let testNumber = 0;

beforeEach(async () => {
  const url = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Testikauppa", nameEn: "Test shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
  const session = await provisionAuthenticatedTestUser(database, { id: "admin", shopId: "shop-main", role: "ADMIN", email: "admin@example.test", password: "Disposable-test-password-435!" });
  cookie = session.headers.get("cookie")!;
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function request(method = "GET", body?: unknown) {
  return new Request("http://localhost/api/admin/settings-record", { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
}
async function dataOf(response: Response, status = 200) {
  expect(response.status).toBe(status);
  return (await response.json()).data;
}
const byId = (id: string) => ({ params: Promise.resolve({ id }) });
const saveMethod = (method: string, body: unknown) => putMethod(request("PUT", body), { params: Promise.resolve({ method }) });
const savePlace = (id: string, body: unknown) => patchPlace(request("PATCH", body), byId(id));
const saveSource = (id: string, body: unknown) => patchSource(request("PATCH", body), byId(id));
const place = { type: "PICKUP", nameFi: "Tori", nameEn: "Market", address: "Tori 1, Pori", instructionsFi: "Ovi A", instructionsEn: "Door A" };
// Two saves can share a millisecond in a test, never in the shop.
const nextMillisecond = () => new Promise((resolve) => setTimeout(resolve, 3));

async function method(name: string) {
  return (await dataOf(await getMethods(request()))).find((row: { method: string }) => row.method === name);
}

describe("saves from a stale settings page", () => {
  it("refuses a payment method that was saved since, also when it had no saved row yet", async () => {
    const loaded = await method("CARD");
    expect(loaded.updatedAt).toBe("default");
    const saved = await dataOf(await saveMethod("CARD", { enabled: true, instructionsFi: "Kortilla", expectedUpdatedAt: loaded.updatedAt }));

    const stale = await saveMethod("CARD", { enabled: false, expectedUpdatedAt: loaded.updatedAt });

    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "STALE_VERSION", detail: { changedFields: ["instructionsFi"], updatedBy: expect.any(String), updatedAt: saved.updatedAt } });
    expect(await method("CARD")).toMatchObject({ enabled: true, instructionsFi: "Kortilla" });
    await nextMillisecond();
    expect(await dataOf(await saveMethod("CARD", { enabled: false, expectedUpdatedAt: saved.updatedAt }))).toMatchObject({ enabled: false, instructionsFi: "Kortilla" });
  });

  it("refuses an order source that was saved since and names only the later change", async () => {
    const created = await dataOf(await postSource(request("POST", { key: "MARKET", labelFi: "Tori", labelEn: "Market" })), 201);
    await nextMillisecond();
    const saved = await dataOf(await saveSource(created.id, { labelEn: "Market hall", expectedUpdatedAt: created.updatedAt }));

    const stale = await saveSource(created.id, { labelEn: "Square", expectedUpdatedAt: created.updatedAt });

    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "STALE_VERSION", detail: { changedFields: ["labelEn"], updatedAt: saved.updatedAt } });
    // Sending the same values again changes nothing, so it does not make a colleague's page stale.
    expect((await dataOf(await saveSource(created.id, { labelEn: "Market hall" }))).updatedAt).toBe(saved.updatedAt);
  });

  it("refuses to take the default back from the place that replaced it (#796)", async () => {
    const first = await dataOf(await postPlace(request("POST", { ...place, isDefault: true })), 201);
    await nextMillisecond();
    const second = await dataOf(await postPlace(request("POST", { ...place, nameFi: "Asema", nameEn: "Station", isDefault: true })), 201);

    const stale = await savePlace(first.id, { nameEn: "Market hall", isDefault: true, expectedUpdatedAt: first.updatedAt });

    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "STALE_VERSION", detail: { changedFields: ["isDefault"], updatedAt: second.updatedAt } });
    const places = await dataOf(await getPlaces(request()));
    expect(places.filter((row: { isDefault: boolean }) => row.isDefault).map((row: { id: string }) => row.id)).toEqual([second.id]);
  });

  it("keeps one default per type when a default place changes its type", async () => {
    const pickup = await dataOf(await postPlace(request("POST", { ...place, isDefault: true })), 201);
    const farm = await dataOf(await postPlace(request("POST", { ...place, type: "DELIVERY_ORIGIN", nameEn: "Farm", isDefault: true })), 201);

    await dataOf(await savePlace(pickup.id, { type: "DELIVERY_ORIGIN" }));

    const places = await dataOf(await getPlaces(request()));
    expect(places.find((row: { id: string }) => row.id === farm.id).isDefault).toBe(false);
    expect(places.find((row: { id: string }) => row.id === pickup.id)).toMatchObject({ type: "DELIVERY_ORIGIN", isDefault: true });
  });
});

describe("a save of one field (#752)", () => {
  it("keeps the other fields of a place and a source", async () => {
    const kept = await dataOf(await postPlace(request("POST", { ...place, active: false, isDefault: true })), 201);
    expect(await dataOf(await savePlace(kept.id, { address: "Tori 2, Pori" }))).toMatchObject({ ...place, address: "Tori 2, Pori", active: false, isDefault: true });

    const source = await dataOf(await postSource(request("POST", { key: "MARKET", labelFi: "Tori", labelEn: "Market", active: false, sortOrder: 7 })), 201);
    expect(await dataOf(await saveSource(source.id, { labelEn: "Market hall" }))).toMatchObject({ key: "MARKET", labelFi: "Tori", labelEn: "Market hall", active: false, sortOrder: 7 });
    expect((await dataOf(await getSources(request()))).find((row: { id: string }) => row.id === source.id)).toMatchObject({ active: false, sortOrder: 7 });
  });

  it("names the wrong field", async () => {
    const saved = await dataOf(await postPlace(request("POST", place)), 201);
    const response = await savePlace(saved.id, { address: "", nameFi: "T" });
    expect(response.status).toBe(422);
    expect(Object.keys((await response.json()).fieldErrors).sort()).toEqual(["address", "nameFi"]);
    const source = await postSource(request("POST", { key: "my key", labelFi: "Tori", labelEn: "Market" }));
    expect(source.status).toBe(422);
    expect((await source.json()).fieldErrors).toEqual({ key: "Use capital letters, digits and _ only." });
  });
});

it("writes a payment method's change and its audit together, and nothing for a save that changes nothing", async () => {
  await dataOf(await saveMethod("CASH", { enabled: true }));
  expect(await database.select().from(auditEntries)).toHaveLength(0);

  await dataOf(await saveMethod("CASH", { enabled: false, instructionsEn: "Coins only" }));
  const [entry, ...rest] = await database.select().from(auditEntries);
  expect(rest).toHaveLength(0);
  expect(entry).toMatchObject({ actor: "admin@example.test", action: "payment_method.disabled", entityId: "CASH" });
  expect(JSON.parse(entry.detailsJson)).toMatchObject({ before: { enabled: true, instructionsEn: null }, after: { enabled: false, instructionsEn: "Coins only" } });

  await database.run("CREATE TRIGGER reject_audit BEFORE INSERT ON audit_entries BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
  expect((await saveMethod("CASH", { enabled: true })).status).toBe(500);
  expect((await method("CASH")).enabled).toBe(false);
});
