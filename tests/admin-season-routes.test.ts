import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq, inArray, like } from "drizzle-orm";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, orders, packages, products, seasons, shops, userPermissions, users, waitingListEntries } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { GET as listSeasons, POST as createSeason } from "@/app/api/admin/seasons/route";
import { DELETE as deleteSeason, GET as getSeason, PATCH as commandSeason } from "@/app/api/admin/seasons/[id]/route";
import { GET as listMembers, POST as assignMember } from "@/app/api/admin/seasons/[id]/products/route";
import { GET as listProductOptions } from "@/app/api/admin/seasons/[id]/product-options/route";
import { GET as listDatedOptions } from "@/app/api/admin/seasons/product-options/route";
import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";
import { createSeasonWithHarvests } from "@/domain/season-setup";
import { addCalendarDays } from "@/lib/calendar-date";
import { todayInTimezone } from "@/lib/format";
import { DELETE as deleteMember, PATCH as commandMember } from "@/app/api/admin/seasons/[id]/products/[productId]/route";
import { GET as listProductSeasons, POST as createProductSeason } from "@/app/api/admin/products/[id]/seasons/route";
import { DELETE as deleteProductSeason, GET as getProductSeason, PATCH as updateProductSeason } from "@/app/api/admin/products/[id]/seasons/[seasonId]/route";
import { PATCH as updateProduct } from "@/app/api/admin/products/[id]/route";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #479: /api/admin/seasons routes and the product season adapters, end to end on a disposable database.
const SHOP = "shop-main";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-season-routes-test-"));
let database: Database;
let closeDatabase = () => {};
let adminCookie = "";
let viewerCookie = "";
let testNumber = 0;

const base = "http://localhost/api/admin/seasons";
const call = (cookie: string, url: string, method = "GET", body?: unknown) =>
  new Request(url, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });
const json = async (response: Response) => ({ status: response.status, body: await response.json() });

function shopValues(id: string) {
  return { id, slug: id, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instructions" };
}

async function createSummer(cookie = adminCookie) {
  return json(await createSeason(call(cookie, base, "POST", { nameFi: "Kesä 2027", nameEn: "Summer 2027", startDate: "2027-06-01", endDate: "2027-08-31", status: "ACTIVE" })));
}

async function insertOrder(id: string, seasonId: string) {
  const now = new Date().toISOString();
  await database.insert(orders).values({
    id, shopId: SHOP, publicReference: id, idempotencyKey: id, productId: "blueberry", packageId: "package-blueberry", seasonId,
    productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "1 l", packageLabelEn: "1 l", quantity: 2, volumeMl: 2000, itemSubtotalCents: 2000,
    fulfillmentDate: "2027-07-10", fulfillmentMethod: "PICKUP", customerName: "Customer", locale: "fi", status: "CONFIRMED", createdAt: now, updatedAt: now,
  });
}

async function assign(seasonId: string, productId: string, startDate = "2027-07-01", endDate = "2027-07-31", status?: string) {
  const { status: code, body } = await assignAll(seasonId, [{ productId, startDate, endDate, targetVolumeMl: 50000, status }]);
  return { status: code, body: { ...body, data: body.data?.[0] } };
}
async function assignAll(seasonId: string, items: object[]) {
  return json(await assignMember(call(adminCookie, `${base}/${seasonId}/products`, "POST", { items }), params({ id: seasonId })));
}

async function setPermissions(userId: string, grants: Record<string, boolean>) {
  await database.delete(userPermissions).where(eq(userPermissions.userId, userId));
  await database.insert(userPermissions).values(Object.entries(grants).map(([permission, granted]) => ({ id: `${userId}-${permission}`, shopId: SHOP, userId, permission, granted, updatedAt: new Date().toISOString() })));
}

beforeEach(async () => {
  // The tests send fixed 2027 dates, which the server refuses once they are past (#1272).
  // The clock stops before the login sessions below are made, so they stay valid.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-05-03T09:00:00Z") });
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
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([shopValues(SHOP), shopValues("shop-other")]);
  const now = new Date().toISOString();
  await database.insert(seasons).values({ id: "foreign-season", shopId: "shop-other", nameFi: "Muu", nameEn: "Other", startDate: "2027-06-01", endDate: "2027-08-31", createdAt: now, updatedAt: now });
  for (const [id, shopId] of [["blueberry", SHOP], ["raspberry", SHOP], ["foreign-berry", "shop-other"]]) {
    await database.insert(products).values({ id, shopId, code: id, slug: id, nameFi: id, nameEn: id, color: id === "blueberry" ? "blue" : null, availableFrom: "2027-06-01", availableThrough: "2027-09-30" });
    await database.insert(packages).values({ id: `package-${id}`, shopId, productId: id, labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
  }
  adminCookie = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "admin@example.com", password: "Admin!pass123", role: "ADMIN", id: "admin-user" })).headers.get("cookie")!;
  // CONTENT_CREATOR reads products but cannot write them or read orders.
  viewerCookie = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "viewer@example.com", password: "Viewer!pass123", role: "CONTENT_CREATOR", id: "viewer-user" })).headers.get("cookie")!;
});

afterEach(() => {
  closeDatabase();
  vi.useRealTimers();
});

afterAll(() => {
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

describe("products a season can still take (#826)", () => {
  const optionsOf = async (seasonId: string, cookie = adminCookie) => json(await listProductOptions(call(cookie, `${base}/${seasonId}/product-options`), params({ id: seasonId })));
  const newSeason = async (nameFi: string, nameEn: string, startDate: string, endDate: string) => (await json(await createSeason(call(adminCookie, base, "POST", { nameFi, nameEn, startDate, endDate })))).body.data;

  it("lists active products outside the season with the harvests that hold its days", async () => {
    const summer = await newSeason("Kesä 2027", "Summer 2027", "2027-06-01", "2027-08-31");
    const autumn = await newSeason("Syksy 2027", "Autumn 2027", "2027-08-31", "2027-10-31");
    const later = await newSeason("Talvi 2027", "Winter 2027", "2027-11-01", "2027-12-31");
    await assign(summer.id, "blueberry", "2027-08-01", "2027-08-31");
    await assign(later.id, "blueberry", "2027-11-01", "2027-11-30");
    await assign(autumn.id, "raspberry", "2027-09-01", "2027-09-30");
    await database.insert(products).values({ id: "retired", shopId: SHOP, code: "retired", slug: "retired", nameFi: "retired", nameEn: "retired", active: false, availableFrom: "2027-06-01", availableThrough: "2027-09-30" });

    const held = [{ startDate: "2027-08-01", endDate: "2027-08-31", seasonName: "Summer 2027" }];
    expect(await optionsOf(autumn.id)).toMatchObject({ status: 200, body: { data: [{ id: "blueberry", nameFi: "blueberry", nameEn: "blueberry", color: "blue", harvests: held }] } });
    expect(await assign(autumn.id, "blueberry", "2027-08-31", "2027-09-05")).toMatchObject({ status: 409, body: { code: "SEASON_WINDOW_CONFLICT", fieldErrors: { startDate: "Overlaps Summer 2027 (Kesä 2027), 1 Aug 2027 – 31 Aug 2027" } } });
    // An archived harvest keeps its days (R4).
    await database.update(harvestSeasons).set({ archivedAt: "2027-12-01" }).where(eq(harvestSeasons.sharedSeasonId, summer.id));
    expect((await optionsOf(autumn.id)).body.data[0].harvests).toEqual(held);
  });

  it("shows the litres orders without a harvest hold only to staff who plan litres (#1247)", async () => {
    const summer = await newSeason("Kesä 2027", "Summer 2027", "2027-06-01", "2027-08-31");
    await database.insert(availability).values({ id: "legacy", shopId: SHOP, productId: "blueberry", seasonId: null, businessDate: "2027-07-10", capacityMl: 5000, reservedMl: 2000, updatedAt: "2027-01-01" });
    const held = async (cookie: string) => (await optionsOf(summer.id, cookie)).body.data.find(({ id }: { id: string }) => id === "blueberry").legacyReservations;
    expect(await held(adminCookie)).toEqual([{ date: "2027-07-10", reservedMl: 2000, remainingMl: 3000 }]);
    await setPermissions("viewer-user", { "catalog.product.write": true, "availability.write": false });
    expect(await held(viewerCookie)).toEqual([]);
  });

  it("is only for staff who may add products, in their own shop", async () => {
    const summer = (await createSummer()).body.data;
    expect(await optionsOf(summer.id, viewerCookie)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    expect(await optionsOf("foreign-season")).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
  });
});

it("counts paused products in the list by the state they behave with (#790)", async () => {
  const summer = (await createSummer()).body.data;
  const now = new Date().toISOString();
  for (const [id, status, archivedAt] of [["one", "ACTIVE", null], ["two", "ACTIVE", null], ["three", "PAUSED", null], ["four", "UPCOMING", null], ["five", "COMPLETED", now]] as const) {
    await database.insert(products).values({ id, shopId: SHOP, code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2027-06-01", availableThrough: "2027-09-30" });
    await database.insert(harvestSeasons).values({ id: `h-${id}`, shopId: SHOP, productId: id, sharedSeasonId: summer.id, nameFi: id, nameEn: id, startDate: "2027-07-01", endDate: "2027-07-31", status, archivedAt, createdAt: now, updatedAt: now });
  }
  const listed = async (values: Partial<typeof seasons.$inferInsert>) => {
    await database.update(seasons).set(values).where(eq(seasons.id, summer.id));
    const { productCount, pausedCount } = (await json(await listSeasons(call(viewerCookie, base)))).body.data.find((row: { id: string }) => row.id === summer.id);
    return [productCount, pausedCount];
  };
  expect(await listed({ status: "ACTIVE" })).toEqual([5, 1]);
  expect(await listed({ status: "PAUSED" })).toEqual([5, 4]);
  expect(await listed({ status: "UPCOMING" })).toEqual([5, 1]);
  expect(await listed({ status: "COMPLETED" })).toEqual([5, 0]);
});

it("shows the same target progress in the list as on the season page, only to staff who read orders (#790)", async () => {
  const summer = (await createSummer()).body.data;
  const empty = (await json(await createSeason(call(adminCookie, base, "POST", { nameFi: "Tyhjä", nameEn: "Empty", startDate: "2028-06-01", endDate: "2028-08-31" })))).body.data;
  const blue = (await assign(summer.id, "blueberry")).body.data;
  const rasp = (await assign(summer.id, "raspberry")).body.data;
  await database.update(harvestSeasons).set({ targetVolumeMl: 3000 }).where(eq(harvestSeasons.id, blue.id));
  await database.update(harvestSeasons).set({ targetVolumeMl: null }).where(eq(harvestSeasons.id, rasp.id));
  // 4 L fulfilled of the 3 L target; 2 L of a product without a target count towards nothing.
  for (const id of ["one", "two", "three"]) await insertOrder(id, blue.id);
  await database.update(orders).set({ status: "PICKED_UP" });
  await database.update(orders).set({ productId: "raspberry", packageId: "package-raspberry", seasonId: rasp.id }).where(eq(orders.id, "three"));

  const read = async (cookie: string) => Object.fromEntries((await json(await listSeasons(call(cookie, base)))).body.data.map((row: { id: string; progress: unknown }) => [row.id, row.progress]));
  const progress = await read(adminCookie);
  expect(progress).toEqual({ [summer.id]: { targetCount: 1, targetVolumeMl: 3000, fulfilledTowardsTargetMl: 4000 }, [empty.id]: { targetCount: 0, targetVolumeMl: 0, fulfilledTowardsTargetMl: 0 } });
  const { totals } = (await json(await getSeason(call(adminCookie, `${base}/${summer.id}`), params({ id: summer.id })))).body.data;
  expect({ targetCount: totals.targetCount, targetVolumeMl: totals.targetVolumeMl, fulfilledTowardsTargetMl: totals.orderMetrics.fulfilledTowardsTargetMl }).toEqual(progress[summer.id]);
  expect(await read(viewerCookie)).toEqual({ [summer.id]: null, [empty.id]: null });
});

it("counts the orders that block a removal only for staff who read orders (#790)", async () => {
  const summer = (await createSummer()).body.data;
  const blue = (await assign(summer.id, "blueberry")).body.data;
  await insertOrder("one", blue.id);
  await setPermissions("viewer-user", { "catalog.product.write": true });
  const detail = await json(await getSeason(call(viewerCookie, `${base}/${summer.id}`), params({ id: summer.id })));
  const onProduct = await json(await listProductSeasons(call(viewerCookie, "http://localhost/api/admin/products/blueberry/seasons"), params({ id: "blueberry" })));
  for (const [row] of [detail.body.data.assignments, onProduct.body.data]) expect(row.usage).toMatchObject({ hasOrders: true, orderCount: null, orderDays: { first: "2027-07-10", last: "2027-07-10" } });
});

it("says at the last day that the dates are in the wrong order (#827)", async () => {
  const wrong = { nameFi: "Kesä", nameEn: "Summer", startDate: "2027-08-31", endDate: "2027-06-01" };
  expect(await json(await createSeason(call(adminCookie, base, "POST", wrong)))).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { endDate: "The last day cannot be before the first day" } } });
});

describe("season route authorization", () => {
  it("refuses every season route without a session", async () => {
    const id = params({ id: "season-1" });
    const member = params({ id: "season-1", productId: "blueberry" });
    const responses = await Promise.all([
      listSeasons(call("", base)),
      createSeason(call("", base, "POST", {})),
      getSeason(call("", `${base}/season-1`), id),
      commandSeason(call("", `${base}/season-1`, "PATCH", {}), id),
      deleteSeason(call("", `${base}/season-1?expectedVersion=1`, "DELETE"), id),
      listMembers(call("", `${base}/season-1/products`), id),
      listProductOptions(call("", `${base}/season-1/product-options`), id),
      assignMember(call("", `${base}/season-1/products`, "POST", {}), id),
      commandMember(call("", `${base}/season-1/products/blueberry`, "PATCH", {}), member),
      deleteMember(call("", `${base}/season-1/products/blueberry?expectedVersion=1`, "DELETE"), member),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ code: "UNAUTHORIZED", correlationId: expect.any(String) });
    }
  });

  it("lets a product reader see seasons without order metrics, and refuses their writes", async () => {
    const { body: { data: summer } } = await createSummer();
    const { body: { data: window } } = await assign(summer.id, "blueberry");

    const list = await json(await listSeasons(call(viewerCookie, base)));
    const detail = await json(await getSeason(call(viewerCookie, `${base}/${summer.id}`), params({ id: summer.id })));
    const write = await json(await commandSeason(call(viewerCookie, `${base}/${summer.id}`, "PATCH", { action: "update", expectedVersion: 1, nameEn: "Renamed" }), params({ id: summer.id })));
    const memberWrite = await json(await commandMember(call(viewerCookie, `${base}/${summer.id}/products/blueberry`, "PATCH", { action: "archive", expectedVersion: 1 }), params({ id: summer.id, productId: "blueberry" })));

    expect(list).toMatchObject({ status: 200, body: { data: [{ id: summer.id, sharedSeasonId: summer.id, productCount: 1 }] } });
    expect(detail.body.data.assignments).toEqual([expect.objectContaining({ assignmentId: window.assignmentId, sharedSeasonId: summer.id, orderMetrics: null, usage: null, otherHarvests: [], product: { id: "blueberry", nameFi: "blueberry", nameEn: "blueberry", color: "blue" } })]);
    expect(write).toMatchObject({ status: 403, body: { code: "FORBIDDEN", correlationId: expect.any(String) } });
    expect(memberWrite).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });

    const id = params({ id: summer.id });
    const writes = await Promise.all([
      createSeason(call(viewerCookie, base, "POST", { nameFi: "Kesä", nameEn: "Summer", startDate: "2027-06-01", endDate: "2027-08-31" })),
      createSeason(call(viewerCookie, base, "POST", { action: "clone", sourceSeasonId: summer.id, nameFi: "Kesä", nameEn: "Summer", startDate: "2028-06-01", endDate: "2028-08-31" })),
      deleteSeason(call(viewerCookie, `${base}/${summer.id}?expectedVersion=1`, "DELETE"), id),
      assignMember(call(viewerCookie, `${base}/${summer.id}/products`, "POST", { items: [{ productId: "raspberry", startDate: "2027-07-01", endDate: "2027-07-31" }] }), id),
      deleteMember(call(viewerCookie, `${base}/${summer.id}/products/blueberry?expectedVersion=1`, "DELETE"), params({ id: summer.id, productId: "blueberry" })),
    ]);
    for (const response of writes) expect(await json(response)).toMatchObject({ status: 403, body: { code: "FORBIDDEN", correlationId: expect.any(String) } });

    const members = await json(await listMembers(call(viewerCookie, `${base}/${summer.id}/products`), id));
    await insertOrder("viewer-order", window.id);
    const productSummary = await json(await getProductSeason(call(viewerCookie, `http://localhost/api/admin/products/blueberry/seasons/${window.id}`), params({ id: "blueberry", seasonId: window.id })));
    expect(members.body.data).toEqual([expect.objectContaining({ assignmentId: window.id, orderMetrics: null })]);
    // The product summary must not reveal what the season detail withholds.
    expect(productSummary.body.data).toMatchObject({ orderCount: null, orderedVolumeMl: null, availabilityDays: 0 });
  });

  it("hides seasons of another shop", async () => {
    const foreign = params({ id: "foreign-season" });
    const list = await json(await listSeasons(call(adminCookie, base)));
    const responses = await Promise.all([
      getSeason(call(adminCookie, `${base}/foreign-season`), foreign),
      commandSeason(call(adminCookie, `${base}/foreign-season`, "PATCH", { action: "update", expectedVersion: 1, nameEn: "Mine" }), foreign),
      deleteSeason(call(adminCookie, `${base}/foreign-season?expectedVersion=1`, "DELETE"), foreign),
      assignMember(call(adminCookie, `${base}/foreign-season/products`, "POST", { items: [{ productId: "blueberry", startDate: "2027-07-01", endDate: "2027-07-31" }] }), foreign),
    ]);

    expect(list.body.data).toEqual([]);
    for (const response of responses) expect(await json(response)).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect(await database.query.seasons.findFirst({ where: eq(seasons.id, "foreign-season") })).toMatchObject({ nameEn: "Other", version: 1 });
  });
});

describe("season and member commands", () => {
  it("returns both IDs from both entry points and order metrics to staff who read orders", async () => {
    const { status, body: { data: summer } } = await createSummer();
    const { body: { data: window } } = await assign(summer.id, "blueberry");
    await insertOrder("order-1", window.assignmentId);

    const fromProduct = await json(await listProductSeasons(call(adminCookie, "http://localhost/api/admin/products/blueberry/seasons"), params({ id: "blueberry" })));
    const detail = await json(await getSeason(call(adminCookie, `${base}/${summer.id}`), params({ id: summer.id })));

    expect(status).toBe(201);
    expect(summer).toMatchObject({ sharedSeasonId: summer.id, status: "ACTIVE", version: 1 });
    expect(window).toMatchObject({ assignmentId: window.id, sharedSeasonId: summer.id, productId: "blueberry", status: "UPCOMING" });
    expect(fromProduct.body.data).toEqual([expect.objectContaining({ assignmentId: window.id, sharedSeasonId: summer.id, effectiveStatus: "UPCOMING", season: expect.objectContaining({ id: summer.id, nameEn: "Summer 2027" }), usage: { hasUnfinishedOrders: true, hasSales: true, hasOrders: true, orderCount: 1, plannedDays: 0, orderDays: { first: "2027-07-10", last: "2027-07-10" } } })]);
    expect(detail.body.data.assignments[0].orderMetrics).toEqual({ orderCount: 1, orderedVolumeMl: 2000, fulfilledVolumeMl: 0 });

    const productUpdate = await json(await updateProductSeason(call(adminCookie, `http://localhost/api/admin/products/blueberry/seasons/${window.id}`, "PATCH", { action: "update", notes: "Edited", expectedVersion: 1 }), params({ id: "blueberry", seasonId: window.id })));
    const productSummary = await json(await getProductSeason(call(adminCookie, `http://localhost/api/admin/products/blueberry/seasons/${window.id}`), params({ id: "blueberry", seasonId: window.id })));
    expect(productUpdate.body.data).toMatchObject({ assignmentId: window.id, sharedSeasonId: summer.id, notes: "Edited", version: 2 });
    expect(productSummary.body.data).toMatchObject({ orderCount: 1, orderedVolumeMl: 2000, season: { assignmentId: window.id, sharedSeasonId: summer.id } });
  });

  it("says per product what blocks closing or removing it, and its status with the season (#484)", async () => {
    const { body: { data: summer } } = await createSummer();
    const id = params({ id: summer.id });
    const { body: { data: blue } } = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31", "ACTIVE");
    await assign(summer.id, "raspberry", "2027-07-01", "2027-07-31", "PAUSED");
    const read = async () => Object.fromEntries((await json(await getSeason(call(adminCookie, `${base}/${summer.id}`), id))).body.data.assignments
      .map((row: { productId: string; effectiveStatus: string; usage: unknown }) => [row.productId, [row.effectiveStatus, row.usage]]));
    const unused = { hasUnfinishedOrders: false, hasSales: false, hasOrders: false, orderCount: 0, plannedDays: 0, orderDays: null };
    const orderDays = { first: "2027-07-10", last: "2027-07-10" };
    expect(await read()).toEqual({ blueberry: ["ACTIVE", unused], raspberry: ["PAUSED", unused] });

    await insertOrder("open", blue.id);
    await database.insert(availability).values({ id: "day", shopId: SHOP, productId: "blueberry", seasonId: blue.id, businessDate: "2027-07-10", capacityMl: 5000, reservedMl: 2000, updatedAt: "2027-01-01" });
    expect((await read()).blueberry).toEqual(["ACTIVE", { hasUnfinishedOrders: true, hasSales: true, hasOrders: true, orderCount: 1, plannedDays: 1, orderDays }]);
    await database.update(orders).set({ status: "PICKED_UP" }).where(eq(orders.id, "open"));
    expect((await read()).blueberry).toEqual(["ACTIVE", { hasUnfinishedOrders: false, hasSales: true, hasOrders: true, orderCount: 1, plannedDays: 1, orderDays }]);

    // An order only credited here by a reviewed link blocks removal too, but staff can remove that link (#827).
    const raspberry = (await json(await getSeason(call(adminCookie, `${base}/${summer.id}`), id))).body.data.assignments.find((row: { productId: string }) => row.productId === "raspberry");
    await insertOrder("credited", blue.id);
    // Sold from and credited to the same harvest is one order.
    await database.update(orders).set({ reportingAssignmentId: blue.id }).where(eq(orders.id, "open"));
    expect((await read()).blueberry).toMatchObject({ 1: { orderCount: 2 } });
    await database.update(orders).set({ status: "PICKED_UP", productId: "raspberry", packageId: "package-raspberry", seasonId: null, reportingAssignmentId: raspberry.id }).where(eq(orders.id, "credited"));
    expect((await read()).raspberry).toEqual(["PAUSED", { hasUnfinishedOrders: false, hasSales: false, hasOrders: true, orderCount: 1, plannedDays: 0, orderDays }]);

    // Pausing and resuming the season leaves the separately paused raspberry paused.
    await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "status", expectedVersion: 1, status: "PAUSED", reason: "Heavy rain" }), id);
    expect(Object.values(await read()).map((row) => (row as unknown[])[0])).toEqual(["PAUSED", "PAUSED"]);
    await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "status", expectedVersion: 2, status: "ACTIVE" }), id);
    expect(await read()).toMatchObject({ blueberry: { 0: "ACTIVE" }, raspberry: { 0: "PAUSED" } });
  });

  it("counts the people who wait for any new day, only for staff who may read the waiting list (#1464)", async () => {
    const summer = (await createSummer()).body.data;
    const [blueberry, raspberry] = [(await assign(summer.id, "blueberry")).body.data, (await assign(summer.id, "raspberry")).body.data];
    const now = new Date().toISOString();
    const place = (id: string, harvest: { id: string; productId: string } | null, phone: string, more: Partial<typeof waitingListEntries.$inferInsert> = {}) => ({
      id, shopId: SHOP, productId: harvest?.productId ?? "blueberry", packageId: `package-${harvest?.productId ?? "blueberry"}`, quantity: 1, harvestId: harvest?.id ?? null, name: "Kaisa Esimerkki", phone, language: "fi" as const, source: "WEBSITE" as const, idempotencyKey: id, createdAt: now, updatedAt: now, ...more,
    });
    await database.insert(waitingListEntries).values([
      // One person waits for both berries.
      place("a", blueberry, "+358405550101"), place("b", raspberry, "+358405550101"), place("c", blueberry, "+358405550102"),
      // Done already, and one who waits for a day: completing deletes no place of these people.
      place("d", blueberry, "+358405550103", { archivedAt: now }), place("e", null, "+358405550104", { fulfillmentDate: "2027-07-10" }),
    ]);
    const read = async (cookie: string) => {
      const season = await json(await getSeason(call(cookie, `${base}/${summer.id}`), params({ id: summer.id })));
      const product = await json(await listProductSeasons(call(cookie, "http://localhost/api/admin/products/blueberry/seasons"), params({ id: "blueberry" })));
      for (const { body } of [season, product]) expect(JSON.stringify(body)).not.toMatch(/Kaisa|4055501/);
      return [season.body.data.peopleWaiting, ...["blueberry", "raspberry"].map((id) => season.body.data.assignments.find((row: { productId: string }) => row.productId === id).peopleWaiting), product.body.data[0].peopleWaiting];
    };
    expect(await read(adminCookie)).toEqual([2, 2, 1, 2]);
    await setPermissions("viewer-user", { "catalog.product.read": true, "catalog.product.write": true, "orders.read": true, "waiting_list.read": false });
    expect(await read(viewerCookie)).toEqual([null, null, null, null]);
  });

  it("moves a season with its harvests in one request, and only with the write permission (#710)", async () => {
    const { body: { data: summer } } = await createSummer();
    const { body: { data: blue } } = await assign(summer.id, "blueberry");
    const send = async (cookie: string, harvest: object) => json(await commandSeason(call(cookie, `${base}/${summer.id}`, "PATCH", { action: "update", expectedVersion: 1, startDate: "2027-08-01", endDate: "2027-09-30", harvests: [{ assignmentId: blue.id, startDate: "2027-08-01", endDate: "2027-08-31", ...harvest }] }), params({ id: summer.id })));

    expect(await send(viewerCookie, { expectedVersion: 1 })).toMatchObject({ status: 403 });
    expect(await send(adminCookie, {})).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect(await send(adminCookie, { expectedVersion: 2 })).toMatchObject({ status: 409, body: { code: "STALE_VERSION", detail: { productId: "blueberry" } } });
    expect(await send(adminCookie, { expectedVersion: 1 })).toMatchObject({ status: 200, body: { data: { startDate: "2027-08-01", version: 2 } } });
    expect((await json(await listMembers(call(adminCookie, `${base}/${summer.id}/products`), params({ id: summer.id })))).body.data).toEqual([expect.objectContaining({ startDate: "2027-08-01", endDate: "2027-08-31", version: 2 })]);
  });

  it("archives a completed season and deletes an unused one", async () => {
    const { body: { data: summer } } = await createSummer();
    const { body: { data: spare } } = await createSummer();
    const id = params({ id: summer.id });

    const completed = await json(await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "status", expectedVersion: 1, status: "COMPLETED" }), id));
    const archived = await json(await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "archive", expectedVersion: 2 }), id));
    const staleDelete = await json(await deleteSeason(call(adminCookie, `${base}/${spare.id}?expectedVersion=2`, "DELETE"), params({ id: spare.id })));
    const deleted = await json(await deleteSeason(call(adminCookie, `${base}/${spare.id}?expectedVersion=1`, "DELETE"), params({ id: spare.id })));

    expect(completed.body.data).toMatchObject({ status: "COMPLETED", version: 2 });
    expect(archived.body.data).toMatchObject({ archivedAt: expect.any(String), sharedSeasonId: summer.id });
    expect(staleDelete).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(deleted).toMatchObject({ status: 200, body: { data: { deleted: true } } });
    expect((await json(await listSeasons(call(adminCookie, base)))).body.data.map((row: { id: string }) => row.id)).toEqual([summer.id]);
  });

  it("validates real dates, expected versions and statuses at the boundary", async () => {
    const { body: { data: summer } } = await createSummer();
    const id = params({ id: summer.id });

    const badDate = await json(await createSeason(call(adminCookie, base, "POST", { nameFi: "Kesä", nameEn: "Summer", startDate: "2027-02-29", endDate: "2027-03-31" })));
    const noVersion = await json(await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "update", nameEn: "Renamed" }), id));
    const badStatus = await json(await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "status", expectedVersion: 1, status: "OPEN" }), id));
    const badTarget = await json(await assignMember(call(adminCookie, `${base}/${summer.id}/products`, "POST", { items: [{ productId: "blueberry", startDate: "2027-07-01", endDate: "2027-07-31", targetVolumeMl: 1.5 }] }), id));
    const deleteWithoutVersion = await json(await deleteSeason(call(adminCookie, `${base}/${summer.id}`, "DELETE"), id));

    for (const response of [badDate, noVersion, badStatus, badTarget, deleteWithoutVersion]) {
      expect(response).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", correlationId: expect.any(String) } });
    }
  });

  it("maps stale versions, duplicates, missing parents and foreign products to stable errors", async () => {
    const { body: { data: summer } } = await createSummer();
    await assign(summer.id, "blueberry");
    const id = params({ id: summer.id });
    await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "update", expectedVersion: 1, nameEn: "Summer 2027" }), id);

    const stale = await json(await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "status", expectedVersion: 1, status: "PAUSED", reason: "Heavy rain" }), id));
    const duplicate = await assign(summer.id, "blueberry", "2027-08-01", "2027-08-10");
    const missingParent = await assign("no-such-season", "raspberry");
    const foreignProduct = await assign(summer.id, "foreign-berry");
    const notAMember = await json(await commandMember(call(adminCookie, `${base}/${summer.id}/products/raspberry`, "PATCH", { action: "update", assignmentId: "none", expectedVersion: 1, notes: "x" }), params({ id: summer.id, productId: "raspberry" })));

    expect(stale).toMatchObject({ status: 409, body: { code: "STALE_VERSION", correlationId: expect.any(String) } });
    expect(duplicate).toMatchObject({ status: 409, body: { code: "SEASON_ASSIGNMENT_EXISTS" } });
    expect(missingParent).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect(foreignProduct).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect(notAMember).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
  });

  it("enforces expected versions on member commands", async () => {
    const { body: { data: summer } } = await createSummer();
    const { body: { data: { assignmentId } } } = await assign(summer.id, "blueberry");
    const url = `${base}/${summer.id}/products/blueberry`;
    const member = params({ id: summer.id, productId: "blueberry" });

    const staleUpdate = await json(await commandMember(call(adminCookie, url, "PATCH", { action: "update", assignmentId, expectedVersion: 9, notes: "x" }), member));
    const staleArchive = await json(await commandMember(call(adminCookie, url, "PATCH", { action: "archive", assignmentId, expectedVersion: 9 }), member));
    const staleDelete = await json(await deleteMember(call(adminCookie, `${url}?assignmentId=${assignmentId}&expectedVersion=9`, "DELETE"), member));
    const missingUpdate = await json(await commandMember(call(adminCookie, url, "PATCH", { action: "update", assignmentId, notes: "x" }), member));
    const missingDelete = await json(await deleteMember(call(adminCookie, `${url}?assignmentId=${assignmentId}`, "DELETE"), member));
    const noAssignment = await json(await commandMember(call(adminCookie, url, "PATCH", { action: "archive", expectedVersion: 1 }), member));
    const deleteNoAssignment = await json(await deleteMember(call(adminCookie, `${url}?expectedVersion=1`, "DELETE"), member));

    for (const response of [staleUpdate, staleArchive, staleDelete]) expect(response).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    for (const response of [missingUpdate, missingDelete, noAssignment, deleteNoAssignment]) expect(response).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect((await json(await listMembers(call(adminCookie, `${base}/${summer.id}/products`), params({ id: summer.id })))).body.data)
      .toEqual([expect.objectContaining({ version: 1, notes: null, archivedAt: null })]);
  });

  it("edits, archives and deletes a product's window through its season", async () => {
    const { body: { data: summer } } = await createSummer();
    const { body: { data: { assignmentId } } } = await assign(summer.id, "blueberry");
    const { body: { data: rasp } } = await assign(summer.id, "raspberry");
    const blueberry = params({ id: summer.id, productId: "blueberry" });

    const edited = await json(await commandMember(call(adminCookie, `${base}/${summer.id}/products/blueberry`, "PATCH", { action: "update", assignmentId, expectedVersion: 1, endDate: "2027-08-15", status: "PAUSED", reason: "Heavy rain" }), blueberry));
    const archived = await json(await commandMember(call(adminCookie, `${base}/${summer.id}/products/blueberry`, "PATCH", { action: "archive", assignmentId, expectedVersion: 2 }), blueberry));
    const deleted = await json(await deleteMember(call(adminCookie, `${base}/${summer.id}/products/raspberry?assignmentId=${rasp.assignmentId}&expectedVersion=1`, "DELETE"), params({ id: summer.id, productId: "raspberry" })));
    const members = await json(await listMembers(call(adminCookie, `${base}/${summer.id}/products`), params({ id: summer.id })));

    expect(edited.body.data).toMatchObject({ endDate: "2027-08-15", status: "PAUSED", version: 2 });
    expect(archived.body.data.archivedAt).toEqual(expect.any(String));
    expect(deleted).toMatchObject({ status: 200, body: { data: { deleted: true } } });
    expect(members.body.data.map((row: { productId: string }) => row.productId)).toEqual(["blueberry"]);
  });
});

describe("adding several products to a season", () => {
  const july = (productId: string, startDate = "2027-07-01") => ({ productId, startDate, endDate: "2027-07-31" });
  const saved = () => database.select().from(harvestSeasons);

  it("adds them together, each with its own window and audit entry", async () => {
    const summer = (await createSummer()).body.data;
    const added = await assignAll(summer.id, [{ ...july("raspberry", "2027-07-05"), targetVolumeMl: 9000 }, july("blueberry")]);
    expect(added).toMatchObject({ status: 201, body: { data: [{ productId: "raspberry", startDate: "2027-07-05", targetVolumeMl: 9000, status: "UPCOMING", nameEn: "Summer 2027" }, { productId: "blueberry", startDate: "2027-07-01", targetVolumeMl: null }] } });
    const entries = await database.select().from(auditEntries).where(eq(auditEntries.action, "harvest_season.created"));
    expect(entries.map(({ entityId, actor }) => [entityId, actor]).sort()).toEqual(added.body.data.map((row: { assignmentId: string }) => [row.assignmentId, "admin-user"]).sort());
  });

  it("adds none when the last one is refused, and names that product", async () => {
    const summer = (await createSummer()).body.data;
    const before = await database.select().from(products).orderBy(products.id);
    const refusals: Array<[string, object, number]> = [
      ["SEASON_OUTSIDE_PARENT", july("blueberry", "2027-05-31"), 409],
      ["NOT_FOUND", july("foreign-berry"), 404],
    ];
    for (const [code, item, status] of refusals) {
      expect(await assignAll(summer.id, [july("raspberry"), item])).toMatchObject({ status, body: { code, detail: { productId: (item as { productId: string }).productId } } });
    }
    expect(await saved()).toEqual([]);
    // The sale dates of the first one are back too.
    expect(await database.select().from(products).orderBy(products.id)).toEqual(before);
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "harvest_season.created"))).toEqual([]);

    await assign(summer.id, "blueberry");
    expect(await assignAll(summer.id, [july("raspberry"), july("blueberry")])).toMatchObject({ status: 409, body: { code: "SEASON_ASSIGNMENT_EXISTS", detail: { productId: "blueberry" } } });
    expect((await saved()).map(({ productId }) => productId)).toEqual(["blueberry"]);
  });

  it("saves litres with the harvest only for staff who plan litres, once, and only well-formed (#1247)", async () => {
    process.env.SHARED_SEASONS_ENFORCED = "true";
    resetEnvForTests();
    const summer = (await createSummer()).body.data;
    const send = (item: object, cookie = adminCookie) => assignMember(call(cookie, `${base}/${summer.id}/products`, "POST", { items: [{ productId: "blueberry", startDate: "2027-07-01", endDate: "2027-07-31", ...item }] }), params({ id: summer.id })).then(json);
    const litres = { capacityMl: 25_000, dates: ["2027-07-02", "2027-07-05"] };
    await setPermissions("viewer-user", { "catalog.product.write": true, "availability.write": false });
    expect(await send({ litres }, viewerCookie)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    // The permission comes first: an unknown product or season is not given away.
    expect(await json(await assignMember(call(viewerCookie, `${base}/unknown/products`, "POST", { items: [{ productId: "unknown", startDate: "2027-07-01", endDate: "2027-07-31", litres }] }), params({ id: "unknown" })))).toMatchObject({ status: 403 });
    await setPermissions("viewer-user", { "catalog.product.write": false, "availability.write": true });
    expect(await send({ litres }, viewerCookie)).toMatchObject({ status: 403 });
    for (const wrong of [{ ...litres, capacityMl: 0 }, { ...litres, capacityMl: 1.5 }, { ...litres, dates: [] }, { ...litres, dates: ["2027-02-30"] }, { capacityMl: 1000 }, { ...litres, reservedMl: 1 }]) {
      expect(await send({ litres: wrong })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    }
    expect(await database.select().from(harvestSeasons)).toEqual([]);
    expect(await database.select().from(availability)).toEqual([]);

    // A repeated request finds the harvest of the first.
    const answers = [await send({ litres }), await send({ litres })];
    expect(answers.map(({ status, body }) => [status, body.code])).toEqual([[201, undefined], [409, "SEASON_ASSIGNMENT_EXISTS"]]);
    expect(await database.select().from(harvestSeasons)).toHaveLength(1);
    expect((await database.select().from(availability)).map(({ businessDate, capacityMl }) => [businessDate, capacityMl])).toEqual([["2027-07-02", 25_000], ["2027-07-05", 25_000]]);
    expect((await database.select().from(auditEntries).where(eq(auditEntries.action, "availability.planned"))).map(({ actor }) => actor)).toEqual(["admin-user"]);

    // Without litres the harvest needs no second permission.
    await setPermissions("viewer-user", { "catalog.product.write": true, "availability.write": false });
    expect(await send({ productId: "raspberry" }, viewerCookie)).toMatchObject({ status: 201 });
  });

  it("sells a sold harvest again only for staff who plan litres too, once, and only well-formed (#1248)", async () => {
    process.env.SHARED_SEASONS_ENFORCED = "true";
    resetEnvForTests();
    const summer = (await createSummer()).body.data;
    const july = (await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31", "ACTIVE")).body.data;
    await insertOrder("sold", july.id);
    const command = { action: "sell_again", assignmentId: july.id, expectedVersion: july.version, capacityMl: 30_000, dates: ["2027-08-10", "2027-08-12"] };
    const send = (body: object, cookie = adminCookie) => commandMember(call(cookie, `${base}/${summer.id}/products/blueberry`, "PATCH", body), params({ id: summer.id, productId: "blueberry" })).then(json);
    const unchanged = async () => {
      expect(await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, july.id) })).toMatchObject({ endDate: "2027-07-31", version: july.version });
      expect(await database.select().from(availability)).toEqual([]);
    };

    expect(await send(command, "")).toMatchObject({ status: 401, body: { code: "UNAUTHORIZED" } });
    await setPermissions("viewer-user", { "catalog.product.write": true, "availability.write": false });
    expect(await send(command, viewerCookie)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    await setPermissions("viewer-user", { "catalog.product.write": false, "availability.write": true });
    expect(await send(command, viewerCookie)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    for (const wrong of [{ ...command, capacityMl: 0 }, { ...command, capacityMl: 1.5 }, { ...command, dates: [] }, { ...command, dates: ["2027-02-30"] }, { ...command, startDate: "2027-07-01" }, { ...command, assignmentId: undefined }, { ...command, expectedVersion: undefined }]) {
      expect(await send(wrong)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    }
    await unchanged();

    const saved = await send(command);
    expect(saved).toMatchObject({ status: 200, body: { data: { id: july.id, assignmentId: july.id, startDate: "2027-07-01", endDate: "2027-08-12", version: july.version + 1 } } });
    // The same request again, or anyone's edit from the old version, is a conflict.
    expect(await send(command)).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect((await database.select().from(availability)).map(({ businessDate, capacityMl }) => [businessDate, capacityMl])).toEqual([["2027-08-10", 30_000], ["2027-08-12", 30_000]]);
    expect((await database.select().from(auditEntries).where(inArray(auditEntries.action, ["harvest_season.updated", "availability.planned"]))).map(({ actor, action }) => [actor, action])).toEqual([["admin-user", "harvest_season.updated"], ["admin-user", "availability.planned"]]);
  });

  it("refuses an empty list, a product named twice and a single product without a list", async () => {
    const summer = (await createSummer()).body.data;
    const send = async (body: object) => json(await assignMember(call(adminCookie, `${base}/${summer.id}/products`, "POST", body), params({ id: summer.id })));
    for (const body of [{ items: [] }, { items: [july("raspberry"), july("raspberry", "2027-07-20")] }, july("raspberry")]) {
      expect(await send(body)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    }
    expect(await saved()).toEqual([]);
  });
});

describe("season command integrity", () => {
  it("never lets a stale command reach the harvest that replaced its target (#761)", async () => {
    const { body: { data: summer } } = await createSummer();
    const member = params({ id: summer.id, productId: "blueberry" });
    const url = `${base}/${summer.id}/products/blueberry`;
    const { body: { data: first } } = await assign(summer.id, "blueberry");
    await deleteMember(call(adminCookie, `${url}?assignmentId=${first.id}&expectedVersion=1`, "DELETE"), member);
    const { body: { data: second } } = await assign(summer.id, "blueberry");
    const audits = () => database.select().from(auditEntries).where(eq(auditEntries.entityId, second.id));
    const auditsBefore = await audits();
    expect(second.version).toBe(first.version);

    const productUrl = `http://localhost/api/admin/products/blueberry/seasons/${first.id}`;
    const productMember = params({ id: "blueberry", seasonId: first.id });
    const stale = await Promise.all([
      commandMember(call(adminCookie, url, "PATCH", { action: "update", assignmentId: first.id, expectedVersion: 1, notes: "Old tab" }), member),
      commandMember(call(adminCookie, url, "PATCH", { action: "update", assignmentId: first.id, expectedVersion: 1, status: "PAUSED" }), member),
      commandMember(call(adminCookie, url, "PATCH", { action: "archive", assignmentId: first.id, expectedVersion: 1 }), member),
      deleteMember(call(adminCookie, `${url}?assignmentId=${first.id}&expectedVersion=1`, "DELETE"), member),
      updateProductSeason(call(adminCookie, productUrl, "PATCH", { action: "archive", expectedVersion: 1 }), productMember),
      deleteProductSeason(call(adminCookie, `${productUrl}?expectedVersion=1`, "DELETE"), productMember),
    ]);
    expect(stale.map((response) => response.status)).toEqual([404, 404, 404, 404, 404, 404]);

    // The right harvest through another season's or product's address is refused too.
    const { body: { data: autumn } } = await createSummer();
    const elsewhere = [{ id: autumn.id, productId: "blueberry" }, { id: summer.id, productId: "raspberry" }];
    for (const address of elsewhere) {
      const response = await commandMember(call(adminCookie, url, "PATCH", { action: "archive", assignmentId: second.id, expectedVersion: 1 }), params(address));
      expect(response.status).toBe(404);
    }
    expect((await json(await listMembers(call(adminCookie, `${base}/${summer.id}/products`), params({ id: summer.id })))).body.data).toEqual([expect.objectContaining({ id: second.id, version: 1, notes: null, status: second.status, archivedAt: null })]);
    expect(await audits()).toEqual(auditsBefore);

    const current = await json(await commandMember(call(adminCookie, url, "PATCH", { action: "update", assignmentId: second.id, expectedVersion: 1, notes: "Current" }), member));
    expect(current).toMatchObject({ status: 200, body: { data: { notes: "Current", version: 2 } } });
  });

  it("records the staff ID on every season change, also after the email changes (#762)", async () => {
    const { body: { data: summer } } = await createSummer();
    const { body: { data: blue } } = await assign(summer.id, "blueberry");
    const id = params({ id: summer.id });
    await database.update(users).set({ email: "renamed@example.com" }).where(eq(users.id, "admin-user"));
    await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "status", expectedVersion: 1, status: "PAUSED", reason: "Heavy rain" }), id);
    await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "update", expectedVersion: 2, notes: "Rain" }), id);
    await createSeason(call(adminCookie, base, "POST", { action: "clone", sourceSeasonId: summer.id, nameFi: "Kesä 2028", nameEn: "Summer 2028", startDate: "2028-06-01", endDate: "2028-08-31" }));
    const productMember = params({ id: "blueberry", seasonId: blue.id });
    await updateProductSeason(call(adminCookie, `${base}/x`, "PATCH", { action: "update", expectedVersion: 1, notes: "Rain" }), productMember);
    await deleteProductSeason(call(adminCookie, `${base}/x?expectedVersion=2`, "DELETE"), productMember);

    const entries = await database.select().from(auditEntries).where(like(auditEntries.action, "%season.%"));
    expect(entries.map((entry) => entry.action).sort()).toEqual(["harvest_season.created", "harvest_season.created", "harvest_season.deleted", "harvest_season.updated", "season.cloned", "season.created", "season.status_changed", "season.updated"].sort());
    expect(new Set(entries.map((entry) => entry.actor))).toEqual(new Set(["admin-user"]));
    expect(JSON.stringify(entries)).not.toContain("@example.com");
  });

  it("pauses a season or harvest only with a reason, through every route (#779)", async () => {
    const { body: { data: summer } } = await createSummer();
    const { body: { data: blue } } = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31", "ACTIVE");
    const memberUrl = `${base}/${summer.id}/products/blueberry`;
    const routes = {
      season: (cookie: string, body: object) => commandSeason(call(cookie, `${base}/${summer.id}`, "PATCH", { action: "status", ...body }), params({ id: summer.id })),
      member: (cookie: string, body: object) => commandMember(call(cookie, memberUrl, "PATCH", { action: "update", assignmentId: blue.id, ...body }), params({ id: summer.id, productId: "blueberry" })),
      product: (cookie: string, body: object) => updateProductSeason(call(cookie, `${base}/x`, "PATCH", { action: "update", ...body }), params({ id: "blueberry", seasonId: blue.id })),
    };
    const before = await database.select().from(auditEntries);
    for (const send of Object.values(routes)) {
      for (const reason of [undefined, "   ", " x ", "x".repeat(501)]) {
        expect(await json(await send(adminCookie, { status: "PAUSED", expectedVersion: 1, reason }))).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { reason: expect.any(String) } } });
      }
      expect(await json(await send(viewerCookie, { status: "PAUSED", expectedVersion: 1, reason: "Rain" }))).toMatchObject({ status: 403 });
      expect(await json(await send(adminCookie, { status: "PAUSED", expectedVersion: 9, reason: "Rain" }))).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    }
    expect(await database.select().from(auditEntries)).toEqual(before);

    expect((await routes.season(adminCookie, { status: "PAUSED", expectedVersion: 1, reason: "xy" })).status).toBe(200);
    expect((await routes.member(adminCookie, { status: "PAUSED", expectedVersion: 1, reason: "x".repeat(500) })).status).toBe(200);
    expect((await routes.product(adminCookie, { status: "PAUSED", expectedVersion: 2 })).status).toBe(200);
    expect((await routes.product(adminCookie, { status: "ACTIVE", expectedVersion: 3 })).status).toBe(200);
    expect((await routes.product(adminCookie, { status: "PAUSED", expectedVersion: 4, reason: " Frost " })).status).toBe(200);
    // Repeating a pause that is already in place adds no entry.
    const added = (await database.select().from(auditEntries)).slice(before.length).map((entry) => JSON.parse(entry.detailsJson));
    expect(added.map(({ to, reason }) => [to, reason])).toEqual([["PAUSED", "xy"], ["PAUSED", "x".repeat(500)], ["ACTIVE", undefined], ["PAUSED", "Frost"]]);
  });

  it("starts products with their season only for staff who may change it, from a well-formed request (#821)", async () => {
    const { body: { data: summer } } = await json(await createSeason(call(adminCookie, base, "POST", { nameFi: "Kesä", nameEn: "Summer", startDate: "2027-06-01", endDate: "2027-08-31" })));
    const { body: { data: blue } } = await assign(summer.id, "blueberry");
    const start = { assignmentId: blue.id, expectedVersion: 1 };
    const send = async (cookie: string, body: object) => json(await commandSeason(call(cookie, `${base}/${summer.id}`, "PATCH", { action: "status", status: "ACTIVE", expectedVersion: 1, harvests: [start], ...body }), params({ id: summer.id })));

    expect((await send("", {})).status).toBe(401);
    expect((await send(viewerCookie, {})).status).toBe(403);
    for (const body of [{ harvests: [start, start] }, { harvests: [{ assignmentId: blue.id }] }, { harvests: [{ ...start, status: "COMPLETED" }] }, { status: "PAUSED", reason: "Heavy rain" }]) {
      expect(await send(adminCookie, body)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    }
    const detail = async () => (await json(await getSeason(call(adminCookie, `${base}/${summer.id}`), params({ id: summer.id })))).body.data;
    expect(await detail()).toMatchObject({ season: { status: "UPCOMING", version: 1 }, assignments: [{ status: "UPCOMING", version: 1 }] });
    expect(await send(adminCookie, {})).toMatchObject({ status: 200, body: { data: { status: "ACTIVE", version: 2 } } });
    expect(await detail()).toMatchObject({ season: { status: "ACTIVE" }, assignments: [{ status: "ACTIVE", version: 2 }] });
  });

  it("refuses a combined move that names a harvest twice or carries unknown fields, before any write (#763)", async () => {
    const { body: { data: summer } } = await createSummer();
    const { body: { data: blue } } = await assign(summer.id, "blueberry");
    const before = await database.select().from(auditEntries);
    const move = (expectedVersion: number, extra: object = {}) => ({ assignmentId: blue.id, startDate: "2027-07-02", endDate: "2027-07-30", expectedVersion, ...extra });
    const bodies = [{ harvests: [move(1), move(1)] }, { harvests: [move(1), move(2)] }, { harvests: [move(1, { status: "PAUSED" })] }, { harvests: [move(1)], status: "PAUSED" }];
    for (const body of bodies) {
      const response = await json(await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "update", expectedVersion: 1, ...body }), params({ id: summer.id })));
      expect(response).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    }
    expect(await database.select().from(auditEntries)).toEqual(before);
    expect((await json(await getSeason(call(adminCookie, `${base}/${summer.id}`), params({ id: summer.id })))).body.data).toMatchObject({ season: { version: 1 }, assignments: [{ version: 1, startDate: "2027-07-01" }] });
  });

  it.each([["past", "2020-07-01", "2020-07-31"], ["covering today", "2020-01-01", "2090-12-31"], ["future", "2090-07-01", "2090-07-31"]])("adds a harvest without a status as upcoming through both routes, dates %s (#785)", async (_label, startDate, endDate) => {
    const { body: { data: season } } = await json(await createSeason(call(adminCookie, base, "POST", { nameFi: "Pitkä", nameEn: "Long", startDate: "2020-01-01", endDate: "2090-12-31", status: "ACTIVE" })));
    const names = { nameFi: "Sato", nameEn: "Harvest", startDate, endDate };
    const viaSeason = await assign(season.id, "blueberry", startDate, endDate);
    const viaProduct = await json(await createProductSeason(call(adminCookie, `${base}/x`, "POST", { sharedSeasonId: season.id, ...names }), params({ id: "raspberry" })));
    expect([viaSeason.body.data.status, viaProduct.body.data.status]).toEqual(["UPCOMING", "UPCOMING"]);
  });

  it("answers 404 for the harvests of an unknown or foreign product, after the permission check (#786)", async () => {
    const list = async (cookie: string, id: string) => json(await listProductSeasons(call(cookie, `http://localhost/api/admin/products/${id}/seasons`), params({ id })));
    for (const id of ["nope", "foreign-berry"]) expect(await list(adminCookie, id)).toMatchObject({ status: 404, body: { code: "NOT_FOUND", message: "Product not found", correlationId: expect.any(String) } });
    expect(await list(adminCookie, "blueberry")).toMatchObject({ status: 200, body: { data: [] } });
    await setPermissions("viewer-user", { "catalog.product.read": false });
    for (const id of ["nope", "blueberry"]) expect((await list(viewerCookie, id)).status).toBe(403);
  });

  it("refuses a product update from delete-only staff before looking the product up (#764)", async () => {
    const staff = await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "deleter@example.com", password: "Deleter!pass123", role: "STAFF", id: "delete-only" });
    await setPermissions("delete-only", { "catalog.product.delete": true, "catalog.product.copy": false, "catalog.product.write": false });
    const product = { code: "blueberry", slug: "blueberry", nameFi: "blueberry", nameEn: "blueberry", descriptionFi: "", descriptionEn: "", active: true };
    const send = async (cookie: string, id: string, values: object = {}) => (await updateProduct(call(cookie, `http://localhost/api/admin/products/${id}`, "PATCH", { action: "update", product: { ...product, ...values } }), params({ id }))).status;
    const cookie = staff.headers.get("cookie")!;
    const audits = await database.select().from(auditEntries).where(eq(auditEntries.action, "product.updated"));
    for (const id of ["blueberry", "nope", "foreign-berry"]) expect(await send(cookie, id)).toBe(403);
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "product.updated"))).toEqual(audits);
    // Copy editors still get past the check and meet the per-field one.
    expect(await send(viewerCookie, "nope")).toBe(404);
  });
});

describe("guided season setup (#830)", () => {
  const ID = "3b1f6c2e-8d4a-4f7b-9c1e-5a2d7e9f0b13";
  const litres = { capacityMl: 40_000, dates: ["2027-07-01", "2027-07-02", "2027-07-05"] };
  const setup = { id: ID, nameFi: "Kesä 2027", nameEn: "Summer 2027", startDate: "2027-06-01", endDate: "2027-08-31", products: [
    { productId: "blueberry", startDate: "2027-07-01", endDate: "2027-07-31", targetVolumeMl: 50_000, notes: "Lake side", litres },
    { productId: "raspberry", startDate: "2027-06-15", endDate: "2027-08-15" },
  ] };
  const send = async (body: object, cookie = adminCookie) => json(await createSeason(call(cookie, base, "POST", body)));
  const counts = async () => [(await database.select().from(seasons).where(eq(seasons.shopId, SHOP))).length, (await database.select().from(harvestSeasons)).length, (await database.select().from(availability)).length];
  const enforce = () => { process.env.SHARED_SEASONS_ENFORCED = "true"; resetEnvForTests(); };

  it("saves the season, its berries and their litres in one request, all upcoming, and starts with the existing command", async () => {
    enforce();
    const saved = await send(setup);
    expect(saved).toMatchObject({ status: 201, body: { data: { id: ID, sharedSeasonId: ID, status: "UPCOMING", assignments: [
      { productId: "blueberry", status: "UPCOMING", targetVolumeMl: 50_000, notes: "Lake side", nameEn: "Summer 2027" }, { productId: "raspberry", status: "UPCOMING" },
    ] } } });
    expect((await database.select().from(availability)).map(({ businessDate, capacityMl }) => [businessDate, capacityMl]).sort()).toEqual(litres.dates.map((date) => [date, 40_000]));
    const audit = await database.select().from(auditEntries).where(inArray(auditEntries.action, ["season.created", "harvest_season.created", "availability.planned"]));
    expect(audit.map(({ action, actor }) => [action, actor]).sort()).toEqual([["availability.planned", "admin-user"], ["harvest_season.created", "admin-user"], ["harvest_season.created", "admin-user"], ["season.created", "admin-user"]]);
    // Nothing sells before Start selling.
    const before = (await json(await getSeason(call(adminCookie, `${base}/${ID}`), params({ id: ID })))).body.data.assignments;
    expect(before.map(({ sale }: { sale: { state: string } }) => sale.state)).toEqual(["SEASON_NOT_STARTED", "SEASON_NOT_STARTED"]);

    const blue = saved.body.data.assignments.find(({ productId }: { productId: string }) => productId === "blueberry");
    const started = await json(await commandSeason(call(adminCookie, `${base}/${ID}`, "PATCH", { action: "status", status: "ACTIVE", expectedVersion: 1, harvests: [{ assignmentId: blue.assignmentId, expectedVersion: blue.version }] }), params({ id: ID })));
    expect(started).toMatchObject({ status: 200, body: { data: { status: "ACTIVE" } } });
    const after = (await json(await getSeason(call(adminCookie, `${base}/${ID}`), params({ id: ID })))).body.data.assignments;
    expect(after.map(({ productId, status, sale }: { productId: string; status: string; sale: { state: string } }) => [productId, status, sale.state])).toEqual([["raspberry", "UPCOMING", "HARVEST_NOT_STARTED"], ["blueberry", "ACTIVE", "ON_SALE"]]);
  });

  it("returns the saved season for the same request again, and refuses the same ID with other content or of another shop", async () => {
    enforce();
    const first = await send(setup);
    const again = await send(setup);
    expect(again).toMatchObject({ status: 201, body: { data: { id: ID, assignments: first.body.data.assignments.map(({ id }: { id: string }) => ({ id })) } } });
    // Also after the season has started.
    await database.update(seasons).set({ status: "ACTIVE", version: 2 }).where(eq(seasons.id, ID));
    expect((await send(setup)).status).toBe(201);
    expect(await counts()).toEqual([1, 2, 3]);

    const [blue, rasp] = setup.products;
    const other = [
      { ...setup, nameEn: "Summer 2027 B" },
      { ...setup, startDate: "2027-05-31" },
      { ...setup, endDate: "2027-09-01" },
      { ...setup, notes: "Early" },
      { ...setup, products: [setup.products[0]] },
      { ...setup, products: [blue, { ...rasp, productId: "strawberry" }] },
      { ...setup, products: [blue, { ...rasp, startDate: "2027-06-16" }] },
      { ...setup, products: [{ ...blue, targetVolumeMl: 40_000 }, rasp] },
      { ...setup, products: [blue, { ...rasp, targetVolumeMl: 1000 }] },
      { ...setup, products: [{ ...blue, notes: "Hill side" }, rasp] },
      { ...setup, products: [{ ...setup.products[0], litres: { ...litres, capacityMl: 30_000 } }, setup.products[1]] },
      { ...setup, products: [{ ...setup.products[0], litres: { ...litres, dates: litres.dates.slice(1) } }, setup.products[1]] },
      { ...setup, products: [setup.products[0], { ...setup.products[1], endDate: "2027-08-16" }] },
    ];
    for (const body of other) expect(await send(body)).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_CONFLICT" } });
    await database.insert(seasons).values({ id: "4c2e7d3f-9e5b-4a8c-8d2f-6b3e8f0a1c24", shopId: "shop-other", nameFi: "Muu", nameEn: "Other", startDate: "2027-06-01", endDate: "2027-08-31", createdAt: "2027-01-01", updatedAt: "2027-01-01" });
    const foreign = await send({ ...setup, id: "4c2e7d3f-9e5b-4a8c-8d2f-6b3e8f0a1c24" });
    expect(foreign).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_CONFLICT", message: (await send(other[0])).body.message } });
    expect(await counts()).toEqual([1, 2, 3]);
  });

  it("makes one season when the same request arrives twice at once", async () => {
    enforce();
    const answers = await Promise.all([send(setup), send(setup)]);
    expect(answers.map(({ status, body }) => [status, body.data?.id])).toEqual([[201, ID], [201, ID]]);
    expect(await counts()).toEqual([1, 2, 3]);
  });

  it("returns the season another request saved while this one checked, and refuses it with other content", async () => {
    enforce();
    await send(setup);
    // The other request commits between this one's check and its insert, so the insert meets the taken ID.
    const racing = (raced = false) => new Proxy(database, { get(target, key) {
      if (key === "transaction" && !raced) return () => { raced = true; return Promise.reject(new Error("Failed query", { cause: new Error("SQLITE_CONSTRAINT: UNIQUE constraint failed: seasons.id") })); };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    } });
    const saved = await createSeasonWithHarvests(racing(), setup, "admin-user");
    expect([saved.id, saved.assignments.map(({ productId }) => productId).sort()]).toEqual([ID, ["blueberry", "raspberry"]]);
    await expect(createSeasonWithHarvests(racing(), { ...setup, nameEn: "Summer 2027 B" }, "admin-user")).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect(await counts()).toEqual([1, 2, 3]);
  });

  it("saves nothing when one berry is refused, and names it", async () => {
    enforce();
    await send({ ...setup, id: undefined, nameEn: "Autumn 2027", startDate: "2027-08-01", endDate: "2027-09-30", products: [{ productId: "raspberry", startDate: "2027-08-10", endDate: "2027-09-30" }] });
    expect(await send(setup)).toMatchObject({ status: 409, body: { code: "SEASON_WINDOW_CONFLICT", detail: { productId: "raspberry" } } });
    expect(await send({ ...setup, products: [{ ...setup.products[0], endDate: "2027-09-01" }] })).toMatchObject({ status: 409, body: { detail: { productId: "blueberry" } } });
    expect(await counts()).toEqual([1, 1, 0]);
    expect(await database.select().from(auditEntries).where(eq(auditEntries.entityId, ID))).toEqual([]);
  });

  it("audits a copy with the season it copies, which must be this shop's", async () => {
    const source = (await createSummer()).body.data;
    expect(await send({ ...setup, sourceSeasonId: source.id, nameEn: "Summer 2028", startDate: "2028-06-01", endDate: "2028-08-31", products: [] })).toMatchObject({ status: 201 });
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.entityId, ID));
    expect([entry.action, entry.actor, JSON.parse(entry.detailsJson!).sourceSeasonId]).toEqual(["season.cloned", "admin-user", source.id]);
    expect(await send({ ...setup, id: undefined, sourceSeasonId: "foreign-season", products: [] })).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect(await counts()).toEqual([2, 0, 0]);
  });

  it("checks both permissions on the server, and the input at the boundary", async () => {
    enforce();
    expect((await send(setup, "")).status).toBe(401);
    expect(await send(setup, viewerCookie)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    await setPermissions("viewer-user", { "catalog.product.write": true, "availability.write": false });
    expect(await send(setup, viewerCookie)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    expect(await counts()).toEqual([0, 0, 0]);
    // Without litres the second permission is not needed.
    const withoutLitres = { ...setup, products: setup.products.map(({ productId, startDate, endDate }) => ({ productId, startDate, endDate })) };
    expect((await send(withoutLitres, viewerCookie)).status).toBe(201);

    for (const body of [
      { ...setup, id: "not-a-uuid" },
      { ...setup, status: "ACTIVE" },
      { ...setup, products: [{ ...setup.products[1], status: "ACTIVE" }] },
      { ...setup, products: [setup.products[1], setup.products[1]] },
      { ...setup, products: [{ ...setup.products[0], litres: { ...litres, capacityMl: 0 } }] },
    ]) expect(await send(body)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
  });

  it("takes a plan at the limit and refuses one above it before saving anything", async () => {
    enforce();
    const { maxPlans, maxBatchRows } = AVAILABILITY_PLAN_LIMITS;
    const berries = Array.from({ length: maxPlans + 1 }, (_, index) => `berry-${index}`);
    for (const id of berries) await database.insert(products).values({ id, shopId: SHOP, code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2027-06-01", availableThrough: "2027-09-30" });
    const days = (count: number, from = "2027-06-01") => Array.from({ length: count }, (_, index) => addCalendarDays(from, index));
    const plan = (ids: string[], perBerry: number) => ({ ...setup, id: undefined, startDate: "2027-01-01", endDate: "2027-12-31", products: ids.map((productId) => ({ productId, startDate: "2027-01-01", endDate: "2027-12-31", litres: { capacityMl: 1000, dates: days(perBerry) } })) });
    expect(await send(plan(berries, 10))).toMatchObject({ status: 422, body: { fieldErrors: { products: `At most ${maxPlans} berries can be set up together` } } });
    expect(await send(plan(berries.slice(0, maxPlans), maxBatchRows / maxPlans + 1))).toMatchObject({ status: 422, body: { message: `At most ${maxBatchRows} days can get litres together` } });
    expect(await counts()).toEqual([0, 0, 0]);
    expect((await send(plan(berries.slice(0, maxPlans), maxBatchRows / maxPlans))).status).toBe(201);
    expect(await counts()).toEqual([1, maxPlans, maxBatchRows]);
  });

  it("sets up a season that began last week, with litres only from today on", async () => {
    enforce();
    const today = todayInTimezone("Europe/Helsinki");
    const began = { ...setup, startDate: addCalendarDays(today, -7), endDate: addCalendarDays(today, 30) };
    const berry = { productId: "blueberry", startDate: addCalendarDays(today, -7), endDate: addCalendarDays(today, 30) };
    expect(await send({ ...began, products: [{ ...berry, litres: { capacityMl: 1000, dates: [addCalendarDays(today, -1)] } }] })).toMatchObject({ status: 409, body: { code: "HISTORICAL_DATE" } });
    expect(await counts()).toEqual([0, 0, 0]);
    expect(await send({ ...began, products: [{ ...berry, litres: { capacityMl: 1000, dates: [today, addCalendarDays(today, 1)] } }] })).toMatchObject({ status: 201 });
  });

  it("lists the berries a season that is not saved yet can take, by its days, with what keeps each off sale", async () => {
    const optionsOn = async (query: string, cookie = adminCookie) => json(await listDatedOptions(call(cookie, `${base}/product-options?${query}`)));
    const summer = (await createSummer()).body.data;
    await assign(summer.id, "blueberry", "2027-08-01", "2027-08-31");
    await database.update(packages).set({ active: false }).where(eq(packages.id, "package-raspberry"));
    await database.update(products).set({ showOnReserve: false }).where(eq(products.id, "blueberry"));
    const listed = await optionsOn("startDate=2027-08-15&endDate=2027-10-31");
    expect(listed).toMatchObject({ status: 200, body: { data: [
      { id: "blueberry", harvests: [{ startDate: "2027-08-01", endDate: "2027-08-31", seasonName: "Summer 2027" }], saleGaps: ["STAFF_ONLY"] },
      { id: "raspberry", harvests: [], saleGaps: ["NO_PACKAGE"] },
    ] } });
    expect(await optionsOn("startDate=2027-08-15&endDate=2027-08-01")).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect(await optionsOn("startDate=2027-08-15")).toMatchObject({ status: 422 });
    expect(await optionsOn("startDate=2027-08-15&endDate=2027-10-31", viewerCookie)).toMatchObject({ status: 403 });
    expect((await optionsOn("startDate=2027-08-15&endDate=2027-10-31", "")).status).toBe(401);
  });
});

describe("season clone", () => {
  it("copies configuration into an UPCOMING season and never orders or capacity", async () => {
    const { body: { data: summer } } = await createSummer();
    // ACTIVE keeps this window as the product's legacy window while the clone adds next year's (flag off).
    const { body: { data: window } } = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-20", "ACTIVE");
    await database.insert(availability).values({ id: "planned", shopId: SHOP, productId: "blueberry", seasonId: window.id, businessDate: "2027-07-05", capacityMl: 5000, reservedMl: 1000, updatedAt: new Date().toISOString() });
    await insertOrder("source-order", window.id);

    const clone = await json(await createSeason(call(adminCookie, base, "POST", { action: "clone", sourceSeasonId: summer.id, nameFi: "Kesä 2028", nameEn: "Summer 2028", startDate: "2028-06-03", endDate: "2028-09-02" })));

    expect(clone.status).toBe(201);
    expect(clone.body.data.season).toMatchObject({ status: "UPCOMING", nameEn: "Summer 2028", sharedSeasonId: clone.body.data.season.id });
    expect(clone.body.data.assignments).toEqual([expect.objectContaining({ productId: "blueberry", startDate: "2028-07-03", endDate: "2028-07-22", status: "UPCOMING", targetVolumeMl: 50000, sharedSeasonId: clone.body.data.season.id })]);
    const cloneIds = clone.body.data.assignments.map((row: { id: string }) => row.id);
    expect(await database.select().from(availability).where(inArray(availability.seasonId, cloneIds))).toEqual([]);
    expect(await database.select().from(orders).where(inArray(orders.seasonId, cloneIds))).toEqual([]);
    expect(await database.select({ id: orders.id }).from(orders)).toEqual([{ id: "source-order" }]);
    expect(await database.select({ id: availability.id }).from(availability)).toEqual([{ id: "planned" }]);
  });

  it("keeps the product's sale dates before the cutover, also when a harvest is edited afterwards (#692)", async () => {
    const { body: { data: summer } } = await createSummer();
    const { body: { data: window } } = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-20");
    await database.insert(availability).values({ id: "open-day", shopId: SHOP, productId: "blueberry", seasonId: window.id, businessDate: "2027-07-05", capacityMl: 5000, updatedAt: "2027-01-01" });
    // Sale dates staff set by hand, wider than the harvest.
    await database.update(products).set({ availableFrom: "2027-06-20", availableThrough: "2027-07-31" }).where(eq(products.id, "blueberry"));
    const sale = async () => ({
      product: (await database.select({ from: products.availableFrom, through: products.availableThrough }).from(products).where(eq(products.id, "blueberry")))[0],
      day: (await database.select({ acceptsOrders: availability.acceptsOrders, version: availability.version }).from(availability))[0],
    });
    const before = await sale();

    const clone = await json(await createSeason(call(adminCookie, base, "POST", { action: "clone", sourceSeasonId: summer.id, nameFi: "Kesä 2028", nameEn: "Summer 2028", startDate: "2028-06-01", endDate: "2028-08-31" })));
    expect(clone.status).toBe(201);
    expect(await sale()).toEqual(before);

    // An ordinary edit re-syncs to the nearest upcoming harvest, not to the copy.
    const edited = await json(await commandMember(call(adminCookie, `${base}/${summer.id}/products/blueberry`, "PATCH", { action: "update", assignmentId: window.id, expectedVersion: 1, notes: "Edited" }), params({ id: summer.id, productId: "blueberry" })));
    expect(edited.status).toBe(200);
    expect(await sale()).toEqual({ product: { from: "2027-07-01", through: "2027-07-20" }, day: { acceptsOrders: true, version: 1 } });
  });

  it.each([
    ["a full leap year", ["2028-01-01", "2028-12-31"], ["2028-01-01", "2028-12-31"], ["2029-01-01", "2029-12-31"], ["2029-01-01", "2029-12-31"]],
    ["into a leap year", ["2027-01-01", "2027-12-31"], ["2027-07-15", "2027-07-31"], ["2028-01-01", "2028-12-31"], ["2028-07-15", "2028-07-31"]],
    ["a harvest that ends on 29 February", ["2028-02-01", "2028-06-30"], ["2028-02-10", "2028-02-29"], ["2029-02-01", "2029-06-30"], ["2029-02-10", "2029-02-28"]],
    ["a season that starts on 29 February", ["2028-02-29", "2028-06-30"], ["2028-02-29", "2028-05-15"], ["2029-02-28", "2029-06-30"], ["2029-02-28", "2029-05-15"]],
    ["four years ahead", ["2028-02-01", "2028-06-30"], ["2028-02-29", "2028-05-15"], ["2032-02-01", "2032-06-30"], ["2032-02-29", "2032-05-15"]],
    ["to another day, by the same number of days", ["2027-01-01", "2027-12-31"], ["2027-07-15", "2027-07-31"], ["2028-01-02", "2028-12-31"], ["2028-07-15", "2028-07-31"]],
  ])("keeps calendar dates when the season moves by whole years: %s (#736)", async (_label, season, harvest, target, expected) => {
    const names = { nameFi: "Vuosi", nameEn: "Year" };
    const { body: { data: source } } = await json(await createSeason(call(adminCookie, base, "POST", { ...names, startDate: season[0], endDate: season[1] })));
    await assign(source.id, "blueberry", harvest[0], harvest[1]);
    const clone = await json(await createSeason(call(adminCookie, base, "POST", { action: "clone", sourceSeasonId: source.id, ...names, startDate: target[0], endDate: target[1] })));
    expect(clone.status).toBe(201);
    expect(clone.body.data.assignments.map((row: { startDate: string; endDate: string }) => [row.startDate, row.endDate])).toEqual([expected]);
  });

  it.each([
    ["everything by default", {}, { copyProducts: true, copyTargets: true }, [["blueberry", 50000], ["raspberry", null]]],
    ["everything when both are chosen", { copyProducts: true, copyTargets: true }, { copyProducts: true, copyTargets: true }, [["blueberry", 50000], ["raspberry", null]]],
    ["products without their targets", { copyTargets: false }, { copyProducts: true, copyTargets: false }, [["blueberry", null], ["raspberry", null]]],
    ["no products", { copyProducts: false }, { copyProducts: false, copyTargets: false }, []],
  ])("copies %s (#788)", async (_label, choices, recorded, expected) => {
    const { body: { data: summer } } = await createSummer();
    await assign(summer.id, "blueberry", "2027-07-01", "2027-07-20");
    const { body: { data: untargeted } } = await assign(summer.id, "raspberry", "2027-07-05", "2027-07-25");
    await database.update(harvestSeasons).set({ targetVolumeMl: null }).where(eq(harvestSeasons.id, untargeted.id));
    await database.insert(products).values({ id: "archived", shopId: SHOP, code: "archived", slug: "archived", nameFi: "archived", nameEn: "archived", availableFrom: "2027-06-01", availableThrough: "2027-09-30" });
    const { body: { data: archived } } = await assign(summer.id, "archived", "2027-07-01", "2027-07-20");
    await database.update(harvestSeasons).set({ status: "COMPLETED", archivedAt: "2027-09-01" }).where(eq(harvestSeasons.id, archived.id));

    const clone = await json(await createSeason(call(adminCookie, base, "POST", { action: "clone", sourceSeasonId: summer.id, nameFi: "Kesä 2028", nameEn: "Summer 2028", startDate: "2028-06-01", endDate: "2028-08-31", ...choices })));

    expect(clone.status).toBe(201);
    expect(clone.body.data.season.status).toBe("UPCOMING");
    const copied = clone.body.data.assignments.map((row: { productId: string; targetVolumeMl: number | null }) => [row.productId, row.targetVolumeMl]);
    expect(copied.sort()).toEqual(expected);
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "season.cloned"));
    expect(JSON.parse(entry!.detailsJson)).toEqual({ sourceSeasonId: summer.id, assignmentCount: expected.length, ...recorded });
  });

  it("refuses targets without products and saves nothing (#788)", async () => {
    const { body: { data: summer } } = await createSummer();
    const clone = await json(await createSeason(call(adminCookie, base, "POST", { action: "clone", sourceSeasonId: summer.id, nameFi: "Kesä 2028", nameEn: "Summer 2028", startDate: "2028-06-01", endDate: "2028-08-31", copyProducts: false, copyTargets: true })));
    expect(clone).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { copyTargets: expect.any(String) } } });
    expect((await json(await listSeasons(call(adminCookie, base)))).body.data).toHaveLength(1);
  });

  it("rolls the whole clone back when a shifted window does not fit the new season", async () => {
    const { body: { data: summer } } = await createSummer();
    await assign(summer.id, "blueberry", "2027-08-20", "2027-08-31");

    const clone = await json(await createSeason(call(adminCookie, base, "POST", { action: "clone", sourceSeasonId: summer.id, nameFi: "Lyhyt", nameEn: "Short", startDate: "2028-06-01", endDate: "2028-07-31" })));

    expect(clone).toMatchObject({ status: 409, body: { code: "SEASON_OUTSIDE_PARENT" } });
    expect((await json(await listSeasons(call(adminCookie, base)))).body.data).toHaveLength(1);

    // Without the products there is no harvest that has to fit (#788).
    const empty = await json(await createSeason(call(adminCookie, base, "POST", { action: "clone", sourceSeasonId: summer.id, nameFi: "Lyhyt", nameEn: "Short", startDate: "2028-06-01", endDate: "2028-07-31", copyProducts: false })));
    expect(empty).toMatchObject({ status: 201, body: { data: { assignments: [] } } });
  });
});

describe("product season adapter", () => {
  it.each(["false", "true"])("adds harvests only to an existing season (enforced: %s)", async (enforced) => {
    const { body: { data: summer } } = await createSummer();
    process.env.SHARED_SEASONS_ENFORCED = enforced;
    resetEnvForTests();
    const url = "http://localhost/api/admin/products/raspberry/seasons";
    const input = { nameFi: "Kesä", nameEn: "Summer", startDate: "2027-07-01", endDate: "2027-07-31" };

    const withoutParent = await json(await createProductSeason(call(adminCookie, url, "POST", input), params({ id: "raspberry" })));
    const withParent = await json(await createProductSeason(call(adminCookie, url, "POST", { ...input, sharedSeasonId: summer.id }), params({ id: "raspberry" })));

    expect(withoutParent).toMatchObject({ status: 422, body: { code: "SEASON_REQUIRED" } });
    expect(withParent).toMatchObject({ status: 201, body: { data: { sharedSeasonId: summer.id, assignmentId: expect.any(String) } } });
    expect(await database.query.products.findFirst({ where: eq(products.id, "raspberry") })).toMatchObject({ availableFrom: enforced === "true" ? "2027-06-01" : "2027-07-01" });
  });
});
