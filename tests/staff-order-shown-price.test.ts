import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { PATCH } from "@/app/api/admin/orders/[id]/route";
import { POST as createOrder } from "@/app/api/admin/orders/external/route";
import { POST as recordPastOrder } from "@/app/api/admin/orders/historical/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, customers, orders, packages, products, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #1367: no order of staff is saved at a price or with litres that the form did not show.
const SHOP = "shop-main";
const DAY = "2099-07-10";
const now = "2027-01-01T00:00:00.000Z";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-shown-price-test-"));
let database: Database;
let closeDatabase = () => {};
let cookie: string;
let testNumber = 0;

beforeEach(async () => {
  const url = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  await database.insert(products).values({ id: "blue", shopId: SHOP, code: "blue", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2020-01-01", availableThrough: "2099-12-31" });
  await database.insert(packages).values({ id: "ten", shopId: SHOP, productId: "blue", labelFi: "10 litraa", labelEn: "10 litres", volumeMl: 10_000, priceCents: 4500 });
  await database.insert(availability).values({ id: "day", shopId: SHOP, productId: "blue", businessDate: DAY, capacityMl: 100_000, updatedAt: now });
  const signedIn = await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "boss@example.test", password: "Valid!pass123", role: "ADMIN", id: "boss" });
  cookie = signedIn.headers.get("cookie")!;
});
afterEach(() => closeDatabase());
afterAll(() => {
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

async function send(route: (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>, body: unknown, id = "") {
  const response = await route(new Request("http://localhost/api/admin/orders", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  return { status: response.status, ...await response.json() };
}
const changePackage = (values: Partial<typeof packages.$inferInsert>) => database.update(packages).set(values).where(eq(packages.id, "ten"));
const held = async () => (await database.query.availability.findFirst())!.reservedMl;
const customer = { productId: "blue", packageId: "ten", customerName: "Aino Laine", mobile: "0401234567", fulfillmentMethod: "PICKUP" };
const seen = { shownSubtotalCents: 4500, shownVolumeMl: 10_000 };
const create = (more: object = {}) => send(createOrder as never, { ...customer, quantity: 1, idempotencyKey: "staff-order-shown-key-1", source: "PHONE", status: "NEW", locale: "fi", fulfillmentDate: DAY, ...seen, ...more });
const REFUSED = { status: 409, code: "PACKAGE_CHANGED" };

describe("a new order (#1367)", () => {
  it.each([
    ["the price", { priceCents: 5000 }], ["the litres", { volumeMl: 8000 }], ["both", { priceCents: 4000, volumeMl: 12_000 }],
  ])("is not made when %s changed, and one order is made when it is saved again", async (_name, values) => {
    await changePackage(values);
    expect(await create()).toMatchObject(REFUSED);
    for (const table of [orders, customers]) expect(await database.select().from(table)).toEqual([]);
    expect((await database.select().from(auditEntries)).filter((entry) => entry.entityType === "order")).toEqual([]);
    expect(await held()).toBe(0);
    const current = { priceCents: 4500, volumeMl: 10_000, ...values };
    const again = await create({ shownSubtotalCents: current.priceCents, shownVolumeMl: current.volumeMl });
    expect(again).toMatchObject({ status: 201, data: { itemSubtotalCents: current.priceCents, volumeMl: current.volumeMl } });
    // The same key after a lost answer gives the saved order, whatever has changed since.
    await changePackage({ priceCents: 9900, volumeMl: 9000 });
    expect(await create({ shownSubtotalCents: current.priceCents, shownVolumeMl: current.volumeMl })).toMatchObject({ status: 201, data: { id: again.data.id } });
    expect([await database.$count(orders), await held()]).toEqual([1, current.volumeMl]);
  });

  it("keeps an agreed price when the normal one changed, but not when the litres did", async () => {
    const agreed = { agreedItemSubtotalCents: 4000, adjustmentReason: "Promised", shownSubtotalCents: undefined };
    await changePackage({ priceCents: 5000, volumeMl: 8000 });
    expect(await create(agreed)).toMatchObject(REFUSED);
    expect(await create({ ...agreed, shownVolumeMl: 8000 })).toMatchObject({ status: 201, data: { itemSubtotalCents: 4000, volumeMl: 8000 } });
  });

  it("still takes an order from a page that was opened before this check", async () => {
    await changePackage({ priceCents: 5000 });
    expect(await create({ shownSubtotalCents: undefined, shownVolumeMl: undefined })).toMatchObject({ status: 201, data: { itemSubtotalCents: 5000 } });
  });

  it("refuses a malformed amount", async () => {
    for (const wrong of [{ shownSubtotalCents: -1 }, { shownSubtotalCents: "4500" }, { shownVolumeMl: 0 }, { shownVolumeMl: 1.5 }]) {
      expect(await create(wrong)).toMatchObject({ status: 422, code: "VALIDATION_ERROR" });
    }
    expect(await database.$count(orders)).toBe(0);
  });
});

describe("a changed order (#1367)", () => {
  const edit = async (change: object) => {
    const [saved] = await database.select().from(orders);
    return send(PATCH as never, { expectedVersion: saved.version, ...change }, saved.id);
  };
  const saved = async () => {
    const [{ quantity, itemSubtotalCents, volumeMl, version }] = await database.select().from(orders);
    return { quantity, itemSubtotalCents, volumeMl, version, held: await held() };
  };
  beforeEach(async () => { expect((await create()).status).toBe(201); });

  const five = { packageId: "five", shownSubtotalCents: 2500, shownVolumeMl: 5000 };
  const changeFive = async (values: Partial<typeof packages.$inferInsert>) => database.update(packages).set(values).where(eq(packages.id, "five"));
  beforeEach(async () => { await database.insert(packages).values({ id: "five", shopId: SHOP, productId: "blue", labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 2500 }); });

  it.each([["the price", { priceCents: 3000 }, { itemSubtotalCents: 3000, volumeMl: 5000 }], ["the litres", { volumeMl: 4000 }, { itemSubtotalCents: 2500, volumeMl: 4000 }]])("is not changed when %s of the new berries changed", async (_name, values, now) => {
    const before = await saved();
    await changeFive(values);
    expect(await edit(five)).toMatchObject(REFUSED);
    expect(await saved()).toEqual(before);
    expect((await edit({ ...five, shownSubtotalCents: now.itemSubtotalCents, shownVolumeMl: now.volumeMl })).status).toBe(200);
    expect(await saved()).toMatchObject({ ...now, held: now.volumeMl });
  });

  it("keeps an agreed price for new berries, and still compares their litres", async () => {
    const agreed = { packageId: "five", agreedItemSubtotalCents: 2000, adjustmentReason: "Promised" };
    await changeFive({ priceCents: 3000, volumeMl: 4000 });
    expect(await edit({ ...agreed, shownVolumeMl: 5000 })).toMatchObject(REFUSED);
    expect((await edit({ ...agreed, shownVolumeMl: 4000 })).status).toBe(200);
    expect(await saved()).toMatchObject({ itemSubtotalCents: 2000, volumeMl: 4000 });
  });

  it("does not compare berries that stay, which keep what they were sold for (#713)", async () => {
    await changePackage({ priceCents: 5000, volumeMl: 8000 });
    expect((await edit({ orderSource: "SMS" })).status).toBe(200);
    expect(await saved()).toMatchObject({ itemSubtotalCents: 4500, volumeMl: 10_000 });
  });
});

describe("a past order (#1367)", () => {
  const record = (shownVolumeMl: number) => send(recordPastOrder as never, { ...customer, quantity: 1, idempotencyKey: "past-order-shown-key-1", source: "PHONE", reason: "Written on paper", fulfillmentDate: "2026-07-01", completedStatus: "PICKED_UP", completedAt: "2026-07-01T10:00:00.000Z", itemSubtotalCents: 4500, shownVolumeMl });

  it("is not recorded with other litres than the form showed", async () => {
    await changePackage({ volumeMl: 8000 });
    expect(await record(10_000)).toMatchObject(REFUSED);
    expect(await database.$count(orders)).toBe(0);
    expect(await record(8000)).toMatchObject({ status: 201, data: { itemSubtotalCents: 4500, volumeMl: 8000 } });
  });
});
