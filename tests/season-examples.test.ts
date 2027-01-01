import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH as EDIT_ORDER } from "@/app/api/admin/orders/[id]/route";
import { POST as ORDER_STATUS } from "@/app/api/admin/orders/[id]/status/route";
import { POST as PHONE_ORDER } from "@/app/api/admin/orders/external/route";
import { GET as REPORT } from "@/app/api/admin/reports/[report]/route";
import { DELETE as REMOVE_BERRY, PATCH as CHANGE_BERRY } from "@/app/api/admin/seasons/[id]/products/[productId]/route";
import { POST as ADD_BERRIES } from "@/app/api/admin/seasons/[id]/products/route";
import { PATCH as CHANGE_SEASON } from "@/app/api/admin/seasons/[id]/route";
import { POST as NEW_SEASON } from "@/app/api/admin/seasons/route";
import { POST as WEB_ORDER } from "@/app/api/public/orders/route";
import { POST as JOIN } from "@/app/api/public/waiting-list/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, harvestSeasons, notifications, orders, packages, products, seasons, shops, waitingListEntries } from "@/db/schema";
import { getPublicCatalog } from "@/domain/availability";
import { reserveProducts } from "@/domain/storefront-offer";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// The seasons workflow as the owner approved it (#1462), through the same requests as the shop and the admin.
// Today is 20 June 2027, seasons control sales, and every berry has a 5 L and a 10 L bucket.
const directory = mkdtempSync(join(tmpdir(), "metsanilo-season-examples-"));
const SUMMER = { nameFi: "Kesä 2027", nameEn: "Summer 2027", startDate: "2027-07-01", endDate: "2027-08-31" };
const JULY = { startDate: "2027-07-01", endDate: "2027-07-31" };
const MONDAY = "2027-07-05";
const TUESDAY = "2027-07-06";
const WEDNESDAY = "2027-07-07";
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;
let visitor = 0;
let manager = "";

type Harvest = { id: string; productId: string; version: number };
const answer = async (response: Response) => { const body = await response.json(); return { status: response.status, code: body.code, reason: body.detail?.reason, fieldErrors: body.fieldErrors, data: body.data }; };
const request = (path: string, method: string, body?: object, cookie = manager) => new Request(`http://localhost/api/${path}`, {
  method, headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", "x-forwarded-for": `198.51.100.${++visitor % 250}`, ...(cookie && { cookie }) }, ...(body && { body: JSON.stringify(body) }),
});
const params = <Values extends object>(values: Values) => ({ params: Promise.resolve(values) });

const seasonRow = async (id: string) => (await database.query.seasons.findFirst({ where: eq(seasons.id, id) }))!;
const harvestRow = async (id: string) => (await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, id) }))!;
const orderRow = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
const dayRow = async (productId: string, date: string) => (await database.select().from(availability)).find((day) => day.productId === productId && day.businessDate === date);
const everything = async () => [await database.select().from(seasons), await database.select().from(harvestSeasons), await database.select().from(availability)];

const litres = (...dates: string[]) => ({ capacityMl: 20_000, dates });
/** Saves a season with its berries, as the guided setup does. Nothing is on sale yet. */
const saveSeason = async (berries: object[], values: object = {}) => answer(await NEW_SEASON(request("admin/seasons", "POST", { id: crypto.randomUUID(), ...SUMMER, ...values, products: berries })));
const changeSeason = async (id: string, body: object) => answer(await CHANGE_SEASON(request(`admin/seasons/${id}`, "PATCH", { expectedVersion: (await seasonRow(id)).version, ...body }), params({ id })));
const status = (id: string, value: string, more: object = {}) => changeSeason(id, { action: "status", status: value, ...more });
/** "Start selling": the season with these berries. */
const start = async (id: string, harvests: Harvest[]) => expect((await status(id, "ACTIVE", { harvests: harvests.map((harvest) => ({ assignmentId: harvest.id, expectedVersion: harvest.version })) })).status).toBe(200);
const changeBerry = async (seasonId: string, { id, productId }: Harvest, body: object) => answer(await CHANGE_BERRY(request(`admin/seasons/${seasonId}/products/${productId}`, "PATCH", { action: "update", assignmentId: id, expectedVersion: (await harvestRow(id)).version, ...body }), params({ id: seasonId, productId })));
const addBerry = async (seasonId: string, berry: object) => answer(await ADD_BERRIES(request(`admin/seasons/${seasonId}/products`, "POST", { items: [berry] }), params({ id: seasonId })));

/** A season on sale. */
async function onSale(berries: object[], values: object = {}) {
  const { data } = await saveSeason(berries, values);
  const harvests: Harvest[] = data.assignments;
  await start(data.id, harvests);
  return { id: data.id as string, harvests, of: (productId: string) => harvests.find((harvest) => harvest.productId === productId)! };
}
const bilberry = { productId: "bilberry", ...JULY, litres: litres(MONDAY, TUESDAY) };
const lingonberry = { productId: "lingonberry", ...JULY, litres: litres(MONDAY, TUESDAY) };

const wish = (productId: string, fulfillmentDate: string) => ({ idempotencyKey: crypto.randomUUID(), locale: "en", productId, packageId: `${productId}-5`, quantity: 1, fulfillmentDate, fulfillmentMethod: "PICKUP", customerName: "Anna Esimerkki", mobile: "040 555 0101" });
const reserve = async (productId: string, date: string) => answer(await WEB_ORDER(request("public/orders", "POST", wish(productId, date), "")));
const phoneOrder = async (productId: string, date: string, more: object = {}) => answer(await PHONE_ORDER(request("admin/orders/external", "POST", { ...wish(productId, date), source: "PHONE", status: "NEW", ...more })));
const edit = async (id: string, body: object) => answer(await EDIT_ORDER(request(`admin/orders/${id}`, "PATCH", { expectedVersion: (await orderRow(id)).version, ...body }), params({ id })));
const move = async (id: string, value: string, more: object = {}) => answer(await ORDER_STATUS(request(`admin/orders/${id}/status`, "POST", { status: value, expectedVersion: (await orderRow(id)).version, ...more }), params({ id })));
/** An order from the shop, and its ID. */
async function reserved(productId: string, date: string) {
  expect((await reserve(productId, date)).status).toBe(201);
  return (await database.select().from(orders)).at(-1)!.id;
}
/** The days a customer can choose for a berry in the shop. */
const daysInShop = async (productId: string) => (reserveProducts((await getPublicCatalog(database))!, "en").find(({ id }) => id === productId)?.dates ?? []).filter((day) => day.acceptsOrders && !day.soldOut).map(({ date }) => date).sort();

beforeEach(async () => {
  // Before the sign-in below, so that stays valid.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-06-20T09:00:00Z") });
  const url = `file:${join(directory, `test-${++testNumber}.db`)}`;
  Object.assign(process.env, { TURSO_DATABASE_URL: url, SHOP_ID: "shop-main", SHARED_SEASONS_ENFORCED: "true" });
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: "shop-main", slug: "shop-main", nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, waitingListVisible: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instructions" });
  for (const [id, nameFi, nameEn] of [["bilberry", "Mustikka", "Bilberry"], ["lingonberry", "Puolukka", "Lingonberry"]]) {
    await database.insert(products).values({ id, shopId: "shop-main", code: id, slug: id, nameFi, nameEn, availableFrom: "2027-01-01", availableThrough: "2027-12-31" });
    await database.insert(packages).values([5, 10].map((size) => ({ id: `${id}-${size}`, shopId: "shop-main", productId: id, labelFi: `${size} l`, labelEn: `${size} l`, volumeMl: size * 1000, priceCents: size * 700 })));
  }
  manager = (await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "manager@example.com", password: "Manager!pass123", role: "MANAGER" })).headers.get("cookie")!;
});
afterEach(() => { closeDatabase(); vi.useRealTimers(); });
afterAll(() => {
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

describe("the season and its harvests (#1462)", () => {
  it("[SEA-01] A berry is sold only on harvest days that have litres", async () => {
    const summer = await onSale([bilberry, { productId: "lingonberry", ...JULY }]);
    expect(await daysInShop("bilberry")).toEqual([MONDAY, TUESDAY]);
    expect(await daysInShop("lingonberry")).toEqual([]);
    // In the harvest, without litres.
    for (const [berry, date] of [["bilberry", WEDNESDAY], ["lingonberry", MONDAY]]) expect((await reserve(berry, date)).status).toBe(409);
    // With litres, but no longer in the harvest.
    expect((await changeBerry(summer.id, summer.of("bilberry"), { endDate: MONDAY })).status).toBe(200);
    expect(await daysInShop("bilberry")).toEqual([MONDAY]);
    expect((await reserve("bilberry", TUESDAY)).status).toBe(409);
    expect(await database.select().from(orders)).toEqual([]);
    expect((await reserve("bilberry", MONDAY)).status).toBe(201);
  });

  it("[SEA-02] A new season is saved with all its berries or not at all: one wrong berry, and nothing is saved", async () => {
    const outside = { ...lingonberry, endDate: "2027-09-15" };
    expect(await saveSeason([bilberry, outside])).toMatchObject({ status: 409, code: "SEASON_OUTSIDE_PARENT" });
    expect(await everything()).toEqual([[], [], []]);
    expect((await saveSeason([bilberry, lingonberry])).status).toBe(201);
    expect((await everything()).map((rows) => rows.length)).toEqual([1, 2, 4]);
  });

  it("[SEA-03] A berry has one harvest in a season, and its harvests never share a day", async () => {
    const { data: summer } = await saveSeason([bilberry]);
    const { data: autumn } = await saveSeason([], { nameFi: "Syksy", nameEn: "Autumn", startDate: "2027-07-31", endDate: "2027-10-31" });
    const before = await everything();
    expect(await addBerry(summer.id, { productId: "bilberry", startDate: "2027-08-10", endDate: "2027-08-20" })).toMatchObject({ status: 409, code: "SEASON_ASSIGNMENT_EXISTS" });
    // 31 July is the last day of the first harvest.
    expect(await addBerry(autumn.id, { productId: "bilberry", startDate: "2027-07-31", endDate: "2027-08-20" })).toMatchObject({ status: 409, code: "SEASON_WINDOW_CONFLICT" });
    expect(await everything()).toEqual(before);
    expect((await addBerry(autumn.id, { productId: "bilberry", startDate: "2027-08-01", endDate: "2027-08-20" })).status).toBe(201);
  });

  it("[SEA-04] A harvest cannot go outside the days of its season", async () => {
    const { data: summer } = await saveSeason([bilberry]);
    const [harvest] = summer.assignments;
    const before = await everything();
    for (const days of [{ startDate: "2027-06-30" }, { endDate: "2027-09-01" }]) {
      expect(await changeBerry(summer.id, harvest, days)).toMatchObject({ status: 409, code: "SEASON_OUTSIDE_PARENT" });
      expect(await addBerry(summer.id, { productId: "lingonberry", ...JULY, ...days })).toMatchObject({ status: 409, code: "SEASON_OUTSIDE_PARENT" });
    }
    // Nor can the season get shorter than its harvest.
    expect(await changeSeason(summer.id, { action: "update", endDate: "2027-07-30" })).toMatchObject({ status: 409, code: "SEASON_WINDOW_CONFLICT" });
    expect(await everything()).toEqual(before);
    expect((await changeBerry(summer.id, harvest, { endDate: SUMMER.endDate })).status).toBe(200);
  });

  it("[SEA-05] Harvest days cannot be cut if an unfinished order would be left outside", async () => {
    const summer = await onSale([bilberry]);
    const order = await reserved("bilberry", TUESDAY);
    // Without reserved litres only the order is in the way.
    await database.update(availability).set({ reservedMl: 0 });
    for (const days of [{ endDate: MONDAY }, { startDate: WEDNESDAY }]) expect(await changeBerry(summer.id, summer.of("bilberry"), days)).toMatchObject({ status: 409, code: "PRODUCT_WINDOW_CONFLICT" });
    expect(await harvestRow(summer.of("bilberry").id)).toMatchObject(JULY);
    await database.update(availability).set({ reservedMl: 5000 }).where(eq(availability.businessDate, TUESDAY));
    // Up to the day of the order is fine, and after a cancellation the rest too.
    expect((await changeBerry(summer.id, summer.of("bilberry"), { endDate: TUESDAY })).status).toBe(200);
    expect((await move(order, "CUSTOMER_DECLINED", { reason: "Cannot come" })).status).toBe(200);
    expect((await changeBerry(summer.id, summer.of("bilberry"), { endDate: MONDAY })).status).toBe(200);
  });

  it("[SEA-06] Before the season starts, customers cannot order, but a manager can save a phone order", async () => {
    await saveSeason([bilberry]);
    expect(await daysInShop("bilberry")).toEqual([]);
    expect(await reserve("bilberry", MONDAY)).toMatchObject({ status: 409, code: "DATE_CLOSED" });
    expect(await database.select().from(orders)).toEqual([]);
    expect((await phoneOrder("bilberry", MONDAY, { allowDateOverride: true })).status).toBe(201);
    expect(await dayRow("bilberry", MONDAY)).toMatchObject({ capacityMl: 20_000, reservedMl: 5000 });
  });

  it("[SEA-07] After the start, customers can order days before the harvest begins", async () => {
    // Today is 20 June, and the harvest begins on 1 July.
    await onSale([bilberry]);
    expect(await daysInShop("bilberry")).toEqual([MONDAY, TUESDAY]);
    expect((await reserve("bilberry", MONDAY)).status).toBe(201);
  });

  it("[SEA-08] Pausing one berry stops only that berry. When a paused season resumes, a berry that was paused by itself stays paused", async () => {
    const summer = await onSale([bilberry, lingonberry]);
    expect((await changeBerry(summer.id, summer.of("bilberry"), { status: "PAUSED", reason: "Few berries" })).status).toBe(200);
    expect(await reserve("bilberry", MONDAY)).toMatchObject({ status: 409, code: "DATE_CLOSED" });
    expect((await reserve("lingonberry", MONDAY)).status).toBe(201);

    expect((await status(summer.id, "PAUSED", { reason: "Heavy rain" })).status).toBe(200);
    for (const berry of ["bilberry", "lingonberry"]) expect(await reserve(berry, MONDAY)).toMatchObject({ status: 409, code: "DATE_CLOSED" });
    expect((await status(summer.id, "ACTIVE")).status).toBe(200);
    expect((await reserve("lingonberry", MONDAY)).status).toBe(201);
    expect(await reserve("bilberry", MONDAY)).toMatchObject({ status: 409, code: "DATE_CLOSED" });
    expect([await daysInShop("bilberry"), await daysInShop("lingonberry")]).toEqual([[], [MONDAY, TUESDAY]]);
  });

  it("[SEA-09] \"Sell again\" makes the same harvest longer, and the days between stay closed", async () => {
    const summer = await onSale([{ ...bilberry, litres: { capacityMl: 5000, dates: [MONDAY, TUESDAY] } }]);
    const order = await reserved("bilberry", MONDAY);
    // Staff end the harvest early: its litres on Tuesday are outside it now.
    expect((await changeBerry(summer.id, summer.of("bilberry"), { endDate: MONDAY })).status).toBe(200);
    expect(await daysInShop("bilberry")).toEqual([]);
    const again = { action: "sell_again", capacityMl: 20_000, dates: ["2027-08-09", "2027-08-10"] };
    expect((await changeBerry(summer.id, summer.of("bilberry"), again)).status).toBe(200);
    expect(await database.select().from(harvestSeasons)).toMatchObject([{ id: summer.of("bilberry").id, startDate: JULY.startDate, endDate: "2027-08-10" }]);
    expect(await daysInShop("bilberry")).toEqual(["2027-08-09", "2027-08-10"]);
    for (const between of [TUESDAY, "2027-07-20"]) expect((await reserve("bilberry", between)).status).toBe(409);
    expect((await orderRow(order)).seasonId).toBe((await orderRow(await reserved("bilberry", "2027-08-09"))).seasonId);
  });

  it("[SEA-11] A berry with orders cannot be removed from its season, only archived", async () => {
    const summer = await onSale([bilberry, { productId: "lingonberry", ...JULY }]);
    const order = await reserved("bilberry", MONDAY);
    const remove = async ({ id, productId }: Harvest) => answer(await REMOVE_BERRY(request(`admin/seasons/${summer.id}/products/${productId}?assignmentId=${id}&expectedVersion=${(await harvestRow(id)).version}`, "DELETE"), params({ id: summer.id, productId })));
    // Also after the order is finished.
    expect(await remove(summer.of("bilberry"))).toMatchObject({ status: 409, code: "SEASON_IN_USE" });
    expect((await move(order, "CUSTOMER_DECLINED", { reason: "Cannot come" })).status).toBe(200);
    // Without litres only the order is in the way.
    await database.update(availability).set({ capacityMl: 0 });
    expect(await remove(summer.of("bilberry"))).toMatchObject({ status: 409, code: "SEASON_IN_USE" });
    expect((await changeBerry(summer.id, summer.of("bilberry"), { action: "archive" })).status).toBe(200);
    expect(await harvestRow(summer.of("bilberry").id)).toMatchObject({ archivedAt: expect.any(String) });
    expect((await orderRow(order)).seasonId).toBe(summer.of("bilberry").id);
    // A berry that never had an order can go.
    expect((await remove(summer.of("lingonberry"))).status).toBe(200);
  });
});

describe("what a season does to orders, the waiting list and reports (#1462)", () => {
  /** The season or the berry is paused. */
  const pauses = ["the season", "the berry"] as const;
  const pause = async (what: typeof pauses[number], summer: Awaited<ReturnType<typeof onSale>>) => {
    const paused = { status: "PAUSED", reason: "Heavy rain" };
    expect((await (what === "the season" ? changeSeason(summer.id, { action: "status", ...paused }) : changeBerry(summer.id, summer.of("bilberry"), paused))).status).toBe(200);
  };

  it.each(pauses)("[LNK-20] During a pause, old orders go on. They can get smaller or be cancelled, but not bigger: %s", async (what) => {
    const summer = await onSale([bilberry]);
    const [goesOn, cancelled] = [await reserved("bilberry", MONDAY), await reserved("bilberry", MONDAY)];
    expect((await edit(goesOn, { packageId: "bilberry-10" })).status).toBe(200);
    await pause(what, summer);

    expect(await edit(goesOn, { quantity: 2 })).toMatchObject({ status: 409, code: "DATE_CLOSED" });
    expect(await orderRow(goesOn)).toMatchObject({ volumeMl: 10_000 });
    expect((await edit(goesOn, { packageId: "bilberry-5" })).status).toBe(200);
    expect(await dayRow("bilberry", MONDAY)).toMatchObject({ reservedMl: 10_000 });
    expect((await edit(goesOn, { fulfillmentDate: TUESDAY })).status).toBe(200);
    expect((await move(cancelled, "CUSTOMER_DECLINED", { reason: "Cannot come" })).status).toBe(200);
    expect([await dayRow("bilberry", MONDAY), await dayRow("bilberry", TUESDAY)]).toMatchObject([{ reservedMl: 0 }, { reservedMl: 5000 }]);
    for (const [step, more] of [["CONFIRMED", { contactChannel: "PHONE" }], ["PICKING", {}], ["READY", {}]] as const) expect((await move(goesOn, step, more)).status).toBe(200);
  });

  it.each(pauses)("[LNK-21] A pause stops every new order, also a phone order by a manager: %s", async (what) => {
    const summer = await onSale([bilberry]);
    await pause(what, summer);
    expect(await reserve("bilberry", MONDAY)).toMatchObject({ status: 409, code: "DATE_CLOSED" });
    for (const more of [{}, { allowDateOverride: true }]) expect(await phoneOrder("bilberry", MONDAY, more)).toMatchObject({ status: 409, code: "DATE_CLOSED" });
    expect(await database.select().from(orders)).toEqual([]);
    expect(await dayRow("bilberry", MONDAY)).toMatchObject({ reservedMl: 0 });
  });

  const joinForAnyNewDay = async (harvest: Harvest) => expect(await answer(await JOIN(request("public/waiting-list", "POST", {
    idempotencyKey: crypto.randomUUID(), productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: null, waitWindow: `harvest:${harvest.id}`, name: "Kaisa Esimerkki", phone: "040 555 0102", language: "en",
  }, "")))).toMatchObject({ status: 201 });

  it.each(["with its season", "later, by itself"])("[LNK-22] When a harvest with free days starts, staff are told who on the waiting list can get berries: %s", async (when) => {
    const alone = when === "later, by itself";
    const { data: summer } = await saveSeason([bilberry]);
    const [harvest] = summer.assignments;
    if (alone) await start(summer.id, []);
    await joinForAnyNewDay(harvest);
    const alerts = () => database.select().from(notifications).where(eq(notifications.category, "WAITING_LIST_FREE"));
    expect(await alerts()).toEqual([]);
    if (alone) expect((await changeBerry(summer.id, harvest, { status: "ACTIVE" })).status).toBe(200);
    else await start(summer.id, [harvest]);
    expect((await alerts()).map(({ body }) => body)).toEqual(["1 person on the waiting list can get bilberry for Mon 5 Jul."]);
  });

  it("[LNK-23] Completing a season deletes the places of people who wait for \"any new day\"", async () => {
    const { data: summer } = await saveSeason([bilberry]);
    await joinForAnyNewDay(summer.assignments[0]);
    await start(summer.id, summer.assignments);
    expect(await database.select().from(waitingListEntries)).toMatchObject([{ name: "Kaisa Esimerkki", fulfillmentDate: null }]);
    // A pause deletes nothing.
    expect((await status(summer.id, "PAUSED", { reason: "Heavy rain" })).status).toBe(200);
    expect(await database.select().from(waitingListEntries)).toHaveLength(1);
    expect((await status(summer.id, "COMPLETED")).status).toBe(200);
    expect(await database.select().from(waitingListEntries)).toEqual([]);
  });

  it("[LNK-24] A season's report counts only the orders of that season", async () => {
    const summer = await onSale([bilberry]);
    // On the same days, so the dates cannot tell them apart.
    const other = await onSale([lingonberry], { nameFi: "Puolukkakausi", nameEn: "Lingonberry season" });
    for (const date of [MONDAY, TUESDAY]) await reserved("bilberry", date);
    await reserved("lingonberry", MONDAY);
    await database.update(orders).set({ status: "PICKED_UP" });
    const sales = async (id: string) => (await answer(await REPORT(request(`admin/reports/sales?sharedSeasonId=${id}`, "GET"), params({ report: "sales" })))).data.sales;
    expect(await sales(summer.id)).toMatchObject({ fulfilledOrders: 2, fulfilledLitresMl: 10_000 });
    expect(await sales(other.id)).toMatchObject({ fulfilledOrders: 1, fulfilledLitresMl: 5000 });
  });
});
