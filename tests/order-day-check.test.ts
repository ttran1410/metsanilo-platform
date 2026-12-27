import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, harvestSeasons, packages, products, seasons, shops, userPermissions } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { GET } from "@/app/api/admin/orders/external/check/route";
import { POST } from "@/app/api/admin/orders/external/route";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #825: New order shows the season, the litres left and any refusal of a day before the order is saved.
const SHOP = "shop-main";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-order-day-check-test-"));
const base = "http://localhost/api/admin/orders/external";
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;
let admin: string;
let blocked: string;

const day = (productId: string, fulfillmentDate: string, quantity = 1) => ({ productId, packageId: `package-${productId}`, quantity, fulfillmentDate });
const check = async (input: Record<string, string | number>, cookie = admin) => {
  const response = await GET(new Request(`${base}/check?${new URLSearchParams(Object.entries(input).map(([key, value]) => [key, String(value)]))}`, { headers: { cookie } }));
  return { status: response.status, body: await response.json() };
};
const save = async (input: ReturnType<typeof day>, allowDateOverride: boolean) => {
  const response = await POST(new Request(base, { method: "POST", headers: { cookie: admin, "content-type": "application/json" }, body: JSON.stringify({ ...input, allowDateOverride, fulfillmentMethod: "PICKUP", customerName: "Test Person", mobile: "0401234567", status: "NEW", source: "PHONE", idempotencyKey: crypto.randomUUID() }) }));
  return response.status === 201 ? null : (await response.json()).code as string;
};

beforeEach(async () => {
  testNumber += 1;
  const url = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  const now = new Date().toISOString();
  for (const id of [SHOP, "shop-other"]) await database.insert(shops).values({ id, slug: id, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instructions" });
  await database.insert(seasons).values((["summer", "break"] as const).map((id) => ({ id, shopId: SHOP, nameFi: id === "summer" ? "Kesä" : "Tauko", nameEn: id === "summer" ? "Summer" : "Break", startDate: "2099-06-01", endDate: "2099-08-31", status: id === "summer" ? "ACTIVE" as const : "PAUSED" as const, createdAt: now, updatedAt: now })));
  for (const [id, season, status] of [["blue", "summer", "ACTIVE"], ["rasp", "summer", "PAUSED"], ["cloud", "break", "ACTIVE"], ["lingon", "summer", "UPCOMING"], ["foreign", null, "ACTIVE"]] as const) {
    const shopId = id === "foreign" ? "shop-other" : SHOP;
    await database.insert(products).values({ id, shopId, code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2099-01-01", availableThrough: "2099-12-31" });
    await database.insert(packages).values({ id: `package-${id}`, shopId, productId: id, labelFi: "10 l", labelEn: "10 l", volumeMl: 10_000, priceCents: 1000 });
    if (season) await database.insert(harvestSeasons).values({ id: `${id}-july`, shopId, productId: id, sharedSeasonId: season, nameFi: id, nameEn: id, startDate: "2099-07-01", endDate: "2099-07-31", status, createdAt: now, updatedAt: now });
  }
  const row = (productId: string, businessDate: string, values: Partial<typeof availability.$inferInsert> = {}) => ({ id: `${productId}-${businessDate}`, shopId: SHOP, productId, businessDate, seasonId: `${productId}-july`, capacityMl: 40_000, reservedMl: 15_000, updatedAt: now, ...values });
  await database.insert(availability).values([
    row("blue", "2099-07-01"), row("blue", "2099-07-02", { reservedMl: 40_000 }), row("blue", "2099-07-03", { acceptsOrders: false }), row("blue", "2099-07-04", { manualSoldOut: true }),
    row("rasp", "2099-07-01"), row("cloud", "2099-07-01"), row("lingon", "2099-07-01"),
  ]);
  admin = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "admin@example.com", password: "Valid!pass123", role: "ADMIN", id: "admin" })).headers.get("cookie")!;
  blocked = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "staff@example.com", password: "Valid!pass123", role: "STAFF", id: "staff" })).headers.get("cookie")!;
  await database.insert(userPermissions).values({ id: "deny", shopId: SHOP, userId: "staff", permission: "orders.create", granted: false, updatedAt: now });
});
afterEach(() => closeDatabase());
afterAll(() => {
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

const summer = { nameFi: "Kesä", nameEn: "Summer" };
const pause = { season: { nameFi: "Tauko", nameEn: "Break" }, status: "PAUSED", remainingMl: 25_000 };
/** [day, what it shows, refusal, refusal with the override]; `off` where the switch changes the refusal. */
const cases = [
  ["on sale", day("blue", "2099-07-01", 2), { season: summer, status: "ACTIVE", remainingMl: 25_000 }, null, null],
  ["fewer litres left than ordered", day("blue", "2099-07-01", 3), { remainingMl: 25_000 }, "CAPACITY_CHANGED", "CAPACITY_CHANGED"],
  ["full", day("blue", "2099-07-02"), { remainingMl: 0 }, "SOLD_OUT", "CAPACITY_CHANGED"],
  ["closed", day("blue", "2099-07-03"), { remainingMl: 25_000 }, "DATE_CLOSED", null],
  ["sold out by hand", day("blue", "2099-07-04"), { remainingMl: 0 }, "SOLD_OUT", "SOLD_OUT"],
  ["without capacity", day("blue", "2099-07-05"), { season: summer, status: "ACTIVE", remainingMl: null }, "DATE_CLOSED", null],
  ["outside every harvest", day("blue", "2099-08-15"), { season: null, status: null, remainingMl: null }, "DATE_CLOSED", "DATE_CLOSED", { off: null }],
  ["in a paused harvest", day("rasp", "2099-07-01"), { season: summer, status: "PAUSED", remainingMl: 25_000 }, "DATE_CLOSED", "DATE_CLOSED"],
  ["in a paused season", day("cloud", "2099-07-01"), pause, "DATE_CLOSED", "DATE_CLOSED"],
  ["in a harvest that has not started", day("lingon", "2099-07-01"), { season: summer, status: "UPCOMING", remainingMl: 25_000 }, "DATE_CLOSED", null, { offRefusal: null }],
  ["of another shop's product", day("foreign", "2099-07-01"), { season: null, status: null, remainingMl: null }, "NOT_AVAILABLE", "NOT_AVAILABLE"],
] as const;

describe.each(["true", "false"])("day check with the season switch %s", (enforced) => {
  it.each(cases)("says what saving then does for a day %s", async (_label, input, shown, refusal, overrideRefusal, legacy?: { off?: null; offRefusal?: null }) => {
    process.env.SHARED_SEASONS_ENFORCED = enforced;
    resetEnvForTests();
    const off = enforced === "false" ? legacy : undefined;
    const expected = [off?.offRefusal === null ? null : refusal, off?.off === null ? null : overrideRefusal];

    const { status, body } = await check(input);
    expect(status).toBe(200);
    expect(body.data).toMatchObject(shown);
    expect([body.data.refusal?.code ?? null, body.data.overrideRefusal?.code ?? null]).toEqual(expected);

    // The override is saved last: it may add the day's row.
    const normal = await save(input, false);
    expect(normal).toBe(expected[0]);
    if (normal !== null) expect(await save(input, true)).toBe(expected[1]);
  });
});

it("reserves nothing and shows no customer", async () => {
  const before = await database.select().from(availability);
  const { body } = await check(day("blue", "2099-07-05"));
  expect(await database.select().from(availability)).toEqual(before);
  expect(Object.keys(body.data).sort()).toEqual(["overrideRefusal", "refusal", "remainingMl", "season", "status"]);
});

it("needs a session, the permission to create orders and valid input", async () => {
  const input = day("blue", "2099-07-01");
  expect((await check(input, "")).status).toBe(401);
  expect(await check(input, blocked)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
  for (const wrong of [{ fulfillmentDate: "2099-02-30" }, { quantity: 0 }, { quantity: 101 }, { productId: "" }]) expect(await check({ ...input, ...wrong })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
});
