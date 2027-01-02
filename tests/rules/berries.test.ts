import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { GET as AUDIT } from "@/app/api/admin/audit/route";
import { POST as PHONE_ORDER } from "@/app/api/admin/orders/external/route";
import { POST as ORDER_STATUS } from "@/app/api/admin/orders/[id]/status/route";
import { PATCH as CHANGE_SIZE } from "@/app/api/admin/packages/[id]/route";
import { DELETE as DELETE_BERRY, GET as BERRY, PATCH as CHANGE_BERRY } from "@/app/api/admin/products/[id]/route";
import { POST as NEW_BERRY } from "@/app/api/admin/products/route";
import { POST as PLAN_HARVEST } from "@/app/api/admin/seasons/[id]/products/route";
import { GET as WAITING_PERSON } from "@/app/api/admin/waiting-list/[id]/route";
import { GET as SHOP } from "@/app/api/public/catalog/route";
import { POST as WEB_ORDER } from "@/app/api/public/orders/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, harvestSeasons, orders, packages, products, seasons, shops, waitingListEntries } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { dateKeyInTimezone } from "@/lib/format";
import type { Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

// Berries, sizes and prices, as the owner approved them (#1503). Older tests in `tests/` prove the others and carry their IDs.
const SHOP_ID = "shop-main";
const ZONE = "Europe/Helsinki";
const TODAY = dateKeyInTimezone(ZONE, new Date());
const directory = mkdtempSync(join(tmpdir(), "metsanilo-berry-rules-"));
const made = new Date().toISOString();
let database: Database;
let closeDatabase = () => {};
let count = 0;
let visitor = 0;
let manager = "";

beforeEach(async () => {
  const url = `file:${join(directory, `test-${++count}.db`)}`;
  Object.assign(process.env, { TURSO_DATABASE_URL: url, SHOP_ID, SHARED_SEASONS_ENFORCED: "true" });
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP_ID, slug: SHOP_ID, nameFi: "Kauppa", nameEn: "Shop", timezone: ZONE, active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info", pickupTime: "20:00" });
  await database.insert(seasons).values({ id: "season", shopId: SHOP_ID, nameFi: "Kausi", nameEn: "Season", startDate: TODAY, endDate: TODAY, status: "ACTIVE", createdAt: made, updatedAt: made });
  // Bilberry has a harvest and 90 L today, in two sizes. It has no photo and no texts.
  await database.insert(products).values({ id: "bilberry", shopId: SHOP_ID, code: "bilberry", slug: "bilberry", nameFi: "Mustikka", nameEn: "Bilberry", availableFrom: TODAY, availableThrough: TODAY });
  await database.insert(packages).values([["bilberry-5", 5000, 3500, true], ["bilberry-10", 10_000, 6000, false]].map(([id, volumeMl, priceCents, isDefault]) => ({ id: String(id), shopId: SHOP_ID, productId: "bilberry", labelFi: String(id), labelEn: String(id), volumeMl: Number(volumeMl), priceCents: Number(priceCents), isDefault: Boolean(isDefault) })));
  await database.insert(harvestSeasons).values({ id: "harvest", shopId: SHOP_ID, productId: "bilberry", sharedSeasonId: "season", nameFi: "Sato", nameEn: "Harvest", startDate: TODAY, endDate: TODAY, status: "ACTIVE", createdAt: made, updatedAt: made });
  await database.insert(availability).values({ id: "today", shopId: SHOP_ID, productId: "bilberry", seasonId: "harvest", businessDate: TODAY, capacityMl: 90_000, cutoffOverride: "OPEN", updatedAt: made });
  manager = await signIn("MANAGER");
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => {
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

const signIn = async (role: Role) => (await provisionAuthenticatedTestUser(database, { id: role, shopId: SHOP_ID, role, email: `${role.toLowerCase()}@example.test`, password: "Disposable-test-password-1503!" })).headers.get("cookie")!;
const request = (path: string, method = "GET", body?: object, cookie = manager) => new Request(`http://localhost/api/${path}`, { method, headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", "x-forwarded-for": `198.51.100.${++visitor % 250}`, ...(cookie && { cookie }) }, ...(body && { body: JSON.stringify(body) }) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
async function answer(response: Promise<Response>) {
  const result = await response;
  return { status: result.status, ...(await result.json()) };
}

const inShop = async (): Promise<string[]> => (await answer(SHOP(request("public/catalog?locale=en", "GET", undefined, "")))).data.products.map(({ id }: { id: string }) => id);
const wish = (size: string, more: object) => ({ idempotencyKey: crypto.randomUUID(), productId: "bilberry", packageId: size, quantity: 1, fulfillmentDate: TODAY, fulfillmentMethod: "PICKUP", customerName: "Anna Laine", mobile: "+358405550101", ...more });
const reserve = (size = "bilberry-5", more: object = {}) => answer(WEB_ORDER(request("public/orders", "POST", wish(size, { locale: "en", ...more }), "")));
const byPhone = (size = "bilberry-5", more: object = {}) => answer(PHONE_ORDER(request("admin/orders/external", "POST", wish(size, { status: "CONFIRMED", source: "PHONE", ...more }))));
const changeSize = (id: string, change: object, cookie = manager) => answer(CHANGE_SIZE(request(`admin/packages/${id}`, "PATCH", { action: "update", package: change }, cookie), params(id)));
const setInUse = (active: boolean) => answer(CHANGE_BERRY(request("admin/products/bilberry", "PATCH", { action: "active", active }), params("bilberry")));
const sizeNow = (id: string) => database.query.packages.findFirst({ where: eq(packages.id, id) });
const orderNow = (id: string) => database.query.orders.findFirst({ where: eq(orders.id, id) });
async function goOn(id: string, ...steps: string[]) {
  for (const status of steps) expect(await answer(ORDER_STATUS(request(`admin/orders/${id}/status`, "POST", { status, expectedVersion: (await orderNow(id))!.version, ...(status === "CONFIRMED" && { contactChannel: "PHONE" }) }), params(id)))).toMatchObject({ status: 200 });
}

it("[CAT-01] A new berry needs only its names and one size. It cannot be sold before it has a harvest and litres", async () => {
  const created = await answer(NEW_BERRY(request("admin/products", "POST", { nameFi: "Puolukka", nameEn: "Lingonberry", packages: [{ labelFi: "10 litraa", labelEn: "10 litres", volumeMl: 10_000, priceCents: 6000 }] })));
  expect(created.status).toBe(201);
  const berry = created.data.product.id as string, size = created.data.packages[0].id as string;
  const refused = async () => {
    for (const order of [reserve, byPhone]) expect((await order(size, { productId: berry })).status).not.toBe(201);
    expect((await answer(BERRY(request(`admin/products/${berry}`), params(berry)))).data.selling).toBe(false);
  };
  await refused();
  const plan = (litres?: object) => answer(PLAN_HARVEST(request("admin/seasons/season/products", "POST", { items: [{ productId: berry, startDate: TODAY, endDate: TODAY, status: "ACTIVE", ...(litres && { litres }) }] }), params("season")));
  expect((await plan()).status).toBeLessThan(300);
  await refused();

  const [harvest] = await database.select().from(harvestSeasons).where(eq(harvestSeasons.productId, berry));
  await database.insert(availability).values({ id: "lingonberry-today", shopId: SHOP_ID, productId: berry, seasonId: harvest.id, businessDate: TODAY, capacityMl: 40_000, cutoffOverride: "OPEN", updatedAt: made });
  expect((await reserve(size, { productId: berry })).status).toBe(201);
});

it("[CAT-02] A missing photo or text does not stop the sale", async () => {
  const { data } = await answer(BERRY(request("admin/products/bilberry"), params("bilberry")));
  expect(data).toMatchObject({ selling: true, gaps: ["DESCRIPTION_FI", "DESCRIPTION_EN", "PHOTO"] });
  expect(await inShop()).toEqual(["bilberry"]);
  expect((await reserve()).status).toBe(201);
});

it("[CAT-04] A hidden size cannot be reserved. Old orders keep it", async () => {
  expect((await reserve("bilberry-10")).status).toBe(201);
  const [old] = await database.select().from(orders);
  expect((await changeSize("bilberry-10", { active: false })).status).toBe(200);

  expect(await reserve("bilberry-10")).toMatchObject({ status: 404, code: "NOT_AVAILABLE" });
  expect((await reserve("bilberry-5", { mobile: "+358405550102", customerName: "Matti Koski" })).status).toBe(201);
  await goOn(old.id, "CONFIRMED", "PICKING", "READY", "PICKED_UP");
  expect(await orderNow(old.id)).toMatchObject({ packageId: "bilberry-10", packageLabelEn: "bilberry-10", volumeMl: 10_000, itemSubtotalCents: 6000 });
});

it("[CAT-06] Managers can change prices. Workers and content creators cannot", async () => {
  for (const role of ["STAFF", "CONTENT_CREATOR"] as const) expect((await changeSize("bilberry-5", { priceCents: 100 }, await signIn(role))).status, role).toBe(403);
  expect((await sizeNow("bilberry-5"))!.priceCents).toBe(3500);
  expect((await changeSize("bilberry-5", { priceCents: 4000 })).status).toBe(200);
  expect((await sizeNow("bilberry-5"))!.priceCents).toBe(4000);
});

it("[CAT-07] The history shows who changed a price, with the old and the new price", async () => {
  await changeSize("bilberry-5", { priceCents: 4000 });
  const { data } = await answer(AUDIT(request("admin/audit?limit=100")));
  const entry = data.items.find(({ action }: { action: string }) => action === "package.updated");
  expect(entry).toMatchObject({ actorInfo: { name: "manager@example.test" } });
  expect(entry.diff.changes).toEqual([{ field: "priceCents", oldVal: 3500, newVal: 4000 }]);
});

it("[CAT-08] A berry with orders cannot be deleted, only archived. It can be brought back", async () => {
  const id = (await byPhone()).data.id as string;
  // Only the order is left that uses it.
  await database.delete(availability);
  await database.update(orders).set({ seasonId: null });
  await database.delete(harvestSeasons);
  expect(await answer(DELETE_BERRY(request("admin/products/bilberry", "DELETE"), params("bilberry")))).toMatchObject({ status: 409, code: "PRODUCT_IN_USE", detail: { orders: 1, harvests: 0, plannedDays: 0 } });
  expect(await setInUse(false)).toMatchObject({ status: 200, data: { product: { active: false } } });
  expect(await orderNow(id)).toBeDefined();
  expect(await setInUse(true)).toMatchObject({ status: 200, data: { product: { active: true } } });
});

it("[LNK-36] Nobody can order an archived berry, not even staff. Its open orders go on", async () => {
  const id = (await byPhone()).data.id as string;
  await setInUse(false);
  expect(await inShop()).toEqual([]);
  for (const order of [reserve, byPhone]) expect(await order("bilberry-5", { customerName: "Matti Koski", mobile: "+358405550102" })).toMatchObject({ code: "NOT_AVAILABLE" });
  expect(await database.$count(orders)).toBe(1);

  await goOn(id, "PICKING", "READY", "PICKED_UP");
  expect(await orderNow(id)).toMatchObject({ status: "PICKED_UP", itemSubtotalCents: 3500 });
  await setInUse(true);
  expect(await inShop()).toEqual(["bilberry"]);
});

it("[LNK-37] A berry is archived while people wait for it: they stay on the list, and staff see that it is not sold now", async () => {
  await database.update(availability).set({ reservedMl: 90_000 });
  await database.insert(waitingListEntries).values({ id: "liisa", shopId: SHOP_ID, productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TODAY, name: "Liisa Salo", phone: "+358405550103", language: "fi", source: "PHONE", idempotencyKey: "liisa-key", createdAt: made, updatedAt: made });
  const liisa = async () => (await answer(WAITING_PERSON(request("admin/waiting-list/liisa"), params("liisa")))).data;
  expect(await liisa()).toMatchObject({ view: "waiting", dayClosedBecause: null });
  await setInUse(false);
  expect(await liisa()).toMatchObject({ view: "waiting", dayClosedBecause: "NOT_SOLD" });
  // Free litres do not help her while nobody can buy the berry.
  await database.update(availability).set({ reservedMl: 0 });
  expect(await liisa()).toMatchObject({ view: "waiting", dayClosedBecause: "NOT_SOLD" });
});
