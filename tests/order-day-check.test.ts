import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, harvestSeasons, orders, packages, products, seasons, shops, userPermissions } from "@/db/schema";
import { updateAdminSettings } from "@/domain/admin-settings-actions";
import { findWebShopPause } from "@/domain/order-day-check";
import { intakeOrderCore } from "@/domain/order-intake";
import { resetEnvForTests } from "@/lib/env";
import { PATCH } from "@/app/api/admin/orders/[id]/route";
import { GET } from "@/app/api/admin/orders/external/check/route";
import { GET as GET_DAYS } from "@/app/api/admin/orders/external/days/route";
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
    row("blue", "2099-07-01"), row("blue", "2099-07-02", { reservedMl: 40_000 }), row("blue", "2099-07-03", { acceptsOrders: false }), row("blue", "2099-07-04", { manualSoldOut: true, acceptsOrders: false, manualSoldOutReason: "Unsafe weather" }),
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
  ["closed by hand", day("blue", "2099-07-04"), { remainingMl: 0 }, "DATE_CLOSED", "DATE_CLOSED"],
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

it("tells staff why a day is closed and what helps, with and without the override, and never a customer (#934)", async () => {
  const closed = day("blue", "2099-07-04");
  const told = { code: "DATE_CLOSED", message: "This day is closed: Unsafe weather. Reopen it in Availability to take orders." };
  expect((await check(closed)).body.data).toMatchObject({ refusal: told, overrideRefusal: told });
  const order = await placeOrder();
  expect((await check({ ...closed, orderId: order.id })).body.data).toMatchObject({ refusal: told, overrideRefusal: told });

  const customer = { ...closed, channel: "PUBLIC" as const, shopId: SHOP, locale: "en" as const, fulfillmentMethod: "PICKUP" as const, customerName: "Test Person", mobile: "0401234567", idempotencyKey: "public-order-0123456789" };
  await expect(intakeOrderCore(database, customer)).rejects.toMatchObject({ code: "DATE_CLOSED", message: "Date is closed" });
  // An old row can be closed without refusing orders by itself.
  await database.update(availability).set({ acceptsOrders: true }).where(eq(availability.id, "blue-2099-07-04"));
  await expect(intakeOrderCore(database, customer)).rejects.toMatchObject({ code: "SOLD_OUT", message: "Product is sold out" });
  expect(await database.select().from(orders)).toHaveLength(1);
});

it("takes a staff order while the web shop is paused, with every other limit, and refuses a customer's (#928)", async () => {
  await database.update(shops).set({ active: false }).where(eq(shops.id, SHOP));
  const open = day("blue", "2099-07-01");
  const customer = { ...open, channel: "PUBLIC" as const, shopId: SHOP, locale: "en" as const, fulfillmentMethod: "PICKUP" as const, customerName: "Test Person", mobile: "0401234567", idempotencyKey: "public-order-0123456789" };
  await expect(intakeOrderCore(database, customer)).rejects.toMatchObject({ code: "NOT_AVAILABLE" });
  expect(await database.select().from(orders)).toHaveLength(0);

  expect((await check(open)).body.data.refusal).toBeNull();
  expect((await listDays({ from: "2099-07-01", days: "1" })).body.data).toContainEqual({ productId: "blue", date: "2099-07-01", remainingMl: 25_000, refusal: null });
  expect(await save(open, false)).toBeNull();

  for (const [limited, code] of [[day("blue", "2099-07-01", 3), "CAPACITY_CHANGED"], [day("blue", "2099-07-02"), "SOLD_OUT"], [day("blue", "2099-07-03"), "DATE_CLOSED"], [day("rasp", "2099-07-01"), "DATE_CLOSED"], [day("cloud", "2099-07-01"), "DATE_CLOSED"]] as const) expect(await save(limited, false)).toBe(code);
  expect(await database.select().from(orders)).toHaveLength(1);
});

it("tells one pause of the web shop from the next (#928)", async () => {
  const change = (input: Parameters<typeof updateAdminSettings>[2]) => updateAdminSettings(database, { actor: { id: "admin", role: "ADMIN", shopId: SHOP, email: "admin@example.com" }, shop: { id: SHOP } }, input);
  expect(await findWebShopPause(database, SHOP)).toBeNull();
  await change({ active: false });
  const first = await findWebShopPause(database, SHOP);
  expect(first).toEqual({ id: expect.any(String) });
  await change({ contactHours: "9-17" });
  expect(await findWebShopPause(database, SHOP)).toEqual(first);
  await change({ active: true });
  expect(await findWebShopPause(database, SHOP)).toBeNull();
  await new Promise((done) => setTimeout(done, 5));
  await change({ active: false });
  const second = await findWebShopPause(database, SHOP);
  expect(second).toEqual({ id: expect.any(String) });
  expect(second).not.toEqual(first);

  // Paused without an audit entry, such as straight in the database.
  await database.update(shops).set({ active: false }).where(eq(shops.id, "shop-other"));
  expect(await findWebShopPause(database, "shop-other")).toEqual({ id: "unknown" });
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

/** A saved order for blueberries on 1 July. */
async function placeOrder(quantity = 1) {
  expect(await save(day("blue", "2099-07-01", quantity), false)).toBeNull();
  return (await database.select().from(orders))[0];
}
const saveEdit = async (order: typeof orders.$inferSelect, input: ReturnType<typeof day>) => {
  const response = await PATCH(new Request(`http://localhost/api/admin/orders/${order.id}`, { method: "PATCH", headers: { cookie: admin, "content-type": "application/json" }, body: JSON.stringify({ ...input, expectedVersion: order.version }) }), { params: Promise.resolve({ id: order.id }) });
  return response.status === 200 ? null : (await response.json()).code as string;
};
const listDays = async (query: Record<string, string>, cookie = admin) => {
  const response = await GET_DAYS(new Request(`${base}/days?${new URLSearchParams(query)}`, { headers: { cookie } }));
  return { status: response.status, body: await response.json() };
};

/** The order holds 10 of the 25 litres reserved on 1 July, so 15 are free for others and 25 for the order itself. */
describe.each(["true", "false"])("the check of a change to an order (#920) with the season switch %s", (enforced) => {
  it.each([
    ["nothing changes", 1, day("blue", "2099-07-01"), null, 25_000],
    ["its own litres make the difference", 1, day("blue", "2099-07-01", 2), null, 25_000],
    ["more litres than are left with its own", 1, day("blue", "2099-07-01", 3), "CAPACITY_CHANGED", 25_000],
    ["the new day is full", 1, day("blue", "2099-07-02"), "CAPACITY_CHANGED", 0],
    ["the new day is closed", 1, day("blue", "2099-07-03"), "DATE_CLOSED", 25_000],
    ["the new day is closed by hand", 1, day("blue", "2099-07-04"), "DATE_CLOSED", 0],
    ["the new day has no capacity", 1, day("blue", "2099-07-05"), "NO_AVAILABILITY", null],
    ["the new day is outside its harvest", 1, day("blue", "2099-08-15"), enforced === "true" ? "DATE_CLOSED" : "SEASON_MISMATCH", null],
    ["the berries are from another harvest", 1, day("lingon", "2099-07-01"), "SEASON_MISMATCH", 25_000],
  ] as const)("says what saving then does when %s", async (_label, quantity, change, refusal, remainingMl) => {
    process.env.SHARED_SEASONS_ENFORCED = enforced;
    resetEnvForTests();
    const order = await placeOrder(quantity);
    const { status, body } = await check({ ...change, orderId: order.id });
    expect(status).toBe(200);
    expect([body.data.refusal?.code ?? null, body.data.overrideRefusal?.code ?? null, body.data.remainingMl]).toEqual([refusal, refusal, remainingMl]);
    expect(await saveEdit(order, change)).toBe(refusal);
  });

  it("lets an order on a day that closed later get smaller, never larger (#787)", async () => {
    process.env.SHARED_SEASONS_ENFORCED = enforced;
    resetEnvForTests();
    const order = await placeOrder(2);
    await database.update(availability).set({ acceptsOrders: false, capacityMl: 90_000 }).where(eq(availability.id, "blue-2099-07-01"));
    for (const [quantity, refusal] of [[3, "DATE_CLOSED"], [1, null]] as const) {
      const change = day("blue", "2099-07-01", quantity);
      expect((await check({ ...change, orderId: order.id })).body.data.refusal?.code ?? null).toBe(refusal);
      expect(await saveEdit(order, change)).toBe(refusal);
    }
  });

  it("refuses every change to an order that is over", async () => {
    process.env.SHARED_SEASONS_ENFORCED = enforced;
    resetEnvForTests();
    const order = await placeOrder();
    await database.update(orders).set({ status: "PICKED_UP" });
    const change = day("blue", "2099-07-01", 2);
    expect((await check({ ...change, orderId: order.id })).body.data.refusal.code).toBe("ORDER_LOCKED");
    expect(await saveEdit(order, change)).toBe("ORDER_LOCKED");
  });
});

describe("the days of the order form (#947)", () => {
  const answers = (body: { data: Array<{ productId: string; date: string; remainingMl: number | null; refusal: { code: string } | null }> }, productId: string) =>
    body.data.filter((item) => item.productId === productId).map(({ date, remainingMl, refusal }) => [date.slice(8), remainingMl, refusal?.code ?? null]);

  it("lists the litres left or the reason, for every product on sale, over a month's end", async () => {
    process.env.SHARED_SEASONS_ENFORCED = "true";
    resetEnvForTests();
    const { status, body } = await listDays({ from: "2099-06-30" });
    expect(status).toBe(200);
    expect(body.data).toHaveLength(4 * 7);
    expect(answers(body, "blue")).toEqual([
      ["30", null, "DATE_CLOSED"], ["01", 25_000, null], ["02", 0, "SOLD_OUT"], ["03", 25_000, "DATE_CLOSED"], ["04", 0, "DATE_CLOSED"], ["05", null, "DATE_CLOSED"], ["06", null, "DATE_CLOSED"],
    ]);
    expect(answers(body, "rasp")[1]).toEqual(["01", 25_000, "DATE_CLOSED"]);
    expect(answers(body, "foreign")).toEqual([]);
  });

  it("answers for the smallest package, so a day that still fits one is open", async () => {
    await database.insert(packages).values({ id: "small", shopId: SHOP, productId: "blue", labelFi: "5 l", labelEn: "5 l", volumeMl: 5_000, priceCents: 600 });
    await database.update(availability).set({ reservedMl: 35_000 }).where(eq(availability.id, "blue-2099-07-01"));
    expect(answers((await listDays({ from: "2099-07-01", days: "1" })).body, "blue")).toEqual([["01", 5_000, null]]);
    await database.update(availability).set({ reservedMl: 36_000 }).where(eq(availability.id, "blue-2099-07-01"));
    expect(answers((await listDays({ from: "2099-07-01", days: "1" })).body, "blue")).toEqual([["01", 4_000, "CAPACITY_CHANGED"]]);
  });

  it("counts an order's own litres as free, and keeps berries that are no longer sold", async () => {
    const order = await placeOrder();
    await database.update(availability).set({ reservedMl: 40_000 }).where(eq(availability.id, "blue-2099-07-01"));
    expect(answers((await listDays({ from: "2099-07-01", days: "1" })).body, "blue")).toEqual([["01", 0, "SOLD_OUT"]]);
    expect(answers((await listDays({ from: "2099-07-01", days: "2", orderId: order.id })).body, "blue")).toEqual([["01", 10_000, null], ["02", 0, "CAPACITY_CHANGED"]]);
    await database.update(products).set({ active: false }).where(eq(products.id, "blue"));
    expect(answers((await listDays({ from: "2099-07-01", days: "1" })).body, "blue")).toEqual([]);
    expect(answers((await listDays({ from: "2099-07-01", days: "1", orderId: order.id })).body, "blue")).toEqual([["01", 10_000, null]]);
  });

  it("needs a session, the right for the form that asks, valid input and an order of this shop", async () => {
    const order = await placeOrder();
    const query = { from: "2099-07-01" };
    expect((await listDays(query, "")).status).toBe(401);
    expect(await listDays(query, blocked)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    // Somebody who may change orders but not create them.
    expect((await listDays({ ...query, orderId: order.id }, blocked)).status).toBe(200);
    expect((await check({ ...day("blue", "2099-07-01"), orderId: order.id }, blocked)).status).toBe(200);
    await database.insert(userPermissions).values({ id: "deny-update", shopId: SHOP, userId: "staff", permission: "orders.update", granted: false, updatedAt: "2099-01-01T00:00:00.000Z" });
    expect((await listDays({ ...query, orderId: order.id }, blocked)).status).toBe(403);
    expect((await check({ ...day("blue", "2099-07-01"), orderId: order.id }, blocked)).status).toBe(403);
    for (const wrong of [{ from: "2099-02-30" }, { days: "0" }, { days: "15" }, { orderId: "" }] as Array<Record<string, string>>) expect(await listDays({ ...query, ...wrong })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    await database.update(orders).set({ shopId: "shop-other", productId: "foreign", packageId: "package-foreign", seasonId: null, customerId: null });
    expect(await listDays({ ...query, orderId: order.id })).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
  });
});
