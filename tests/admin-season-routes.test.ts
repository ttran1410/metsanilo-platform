import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq, inArray } from "drizzle-orm";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, orders, packages, products, seasons, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { GET as listSeasons, POST as createSeason } from "@/app/api/admin/seasons/route";
import { DELETE as deleteSeason, GET as getSeason, PATCH as commandSeason } from "@/app/api/admin/seasons/[id]/route";
import { GET as listMembers, POST as assignMember } from "@/app/api/admin/seasons/[id]/products/route";
import { DELETE as deleteMember, PATCH as commandMember } from "@/app/api/admin/seasons/[id]/products/[productId]/route";
import { GET as listProductSeasons, POST as createProductSeason } from "@/app/api/admin/products/[id]/seasons/route";
import { GET as getProductSeason, PATCH as updateProductSeason } from "@/app/api/admin/products/[id]/seasons/[seasonId]/route";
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
  return json(await assignMember(call(adminCookie, `${base}/${seasonId}/products`, "POST", { productId, startDate, endDate, targetVolumeMl: 50000, status }), params({ id: seasonId })));
}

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
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([shopValues(SHOP), shopValues("shop-other")]);
  const now = new Date().toISOString();
  await database.insert(seasons).values({ id: "foreign-season", shopId: "shop-other", nameFi: "Muu", nameEn: "Other", startDate: "2027-06-01", endDate: "2027-08-31", createdAt: now, updatedAt: now });
  for (const [id, shopId] of [["blueberry", SHOP], ["raspberry", SHOP], ["foreign-berry", "shop-other"]]) {
    await database.insert(products).values({ id, shopId, code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2027-06-01", availableThrough: "2027-09-30" });
    await database.insert(packages).values({ id: `package-${id}`, shopId, productId: id, labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
  }
  adminCookie = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "admin@example.com", password: "Admin!pass123", role: "ADMIN", id: "admin-user" })).headers.get("cookie")!;
  // CONTENT_CREATOR reads products but cannot write them or read orders.
  viewerCookie = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "viewer@example.com", password: "Viewer!pass123", role: "CONTENT_CREATOR", id: "viewer-user" })).headers.get("cookie")!;
});

afterEach(() => closeDatabase());

afterAll(() => {
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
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
    expect(detail.body.data.assignments).toEqual([expect.objectContaining({ assignmentId: window.assignmentId, sharedSeasonId: summer.id, orderMetrics: null, usage: null, product: { id: "blueberry", nameFi: "blueberry", nameEn: "blueberry" } })]);
    expect(write).toMatchObject({ status: 403, body: { code: "FORBIDDEN", correlationId: expect.any(String) } });
    expect(memberWrite).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });

    const id = params({ id: summer.id });
    const writes = await Promise.all([
      createSeason(call(viewerCookie, base, "POST", { nameFi: "Kesä", nameEn: "Summer", startDate: "2027-06-01", endDate: "2027-08-31" })),
      createSeason(call(viewerCookie, base, "POST", { action: "clone", sourceSeasonId: summer.id, nameFi: "Kesä", nameEn: "Summer", startDate: "2028-06-01", endDate: "2028-08-31" })),
      deleteSeason(call(viewerCookie, `${base}/${summer.id}?expectedVersion=1`, "DELETE"), id),
      assignMember(call(viewerCookie, `${base}/${summer.id}/products`, "POST", { productId: "raspberry", startDate: "2027-07-01", endDate: "2027-07-31" }), id),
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
      assignMember(call(adminCookie, `${base}/foreign-season/products`, "POST", { productId: "blueberry", startDate: "2027-07-01", endDate: "2027-07-31" }), foreign),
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
    expect(fromProduct.body.data).toEqual([expect.objectContaining({ assignmentId: window.id, sharedSeasonId: summer.id, effectiveStatus: "UPCOMING", season: expect.objectContaining({ id: summer.id, nameEn: "Summer 2027" }), usage: { hasUnfinishedOrders: true, hasOrders: true, hasCapacity: false } })]);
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
    const unused = { hasUnfinishedOrders: false, hasOrders: false, hasCapacity: false };
    expect(await read()).toEqual({ blueberry: ["ACTIVE", unused], raspberry: ["PAUSED", unused] });

    await insertOrder("open", blue.id);
    await database.insert(availability).values({ id: "day", shopId: SHOP, productId: "blueberry", seasonId: blue.id, businessDate: "2027-07-10", capacityMl: 5000, updatedAt: "2027-01-01" });
    expect((await read()).blueberry).toEqual(["ACTIVE", { hasUnfinishedOrders: true, hasOrders: true, hasCapacity: true }]);
    await database.update(orders).set({ status: "PICKED_UP" }).where(eq(orders.id, "open"));
    expect((await read()).blueberry).toEqual(["ACTIVE", { hasUnfinishedOrders: false, hasOrders: true, hasCapacity: true }]);

    // Pausing and resuming the season leaves the separately paused raspberry paused.
    await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "status", expectedVersion: 1, status: "PAUSED" }), id);
    expect(Object.values(await read()).map((row) => (row as unknown[])[0])).toEqual(["PAUSED", "PAUSED"]);
    await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "status", expectedVersion: 2, status: "ACTIVE" }), id);
    expect(await read()).toMatchObject({ blueberry: { 0: "ACTIVE" }, raspberry: { 0: "PAUSED" } });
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
    const badTarget = await json(await assignMember(call(adminCookie, `${base}/${summer.id}/products`, "POST", { productId: "blueberry", startDate: "2027-07-01", endDate: "2027-07-31", targetVolumeMl: 1.5 }), id));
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

    const stale = await json(await commandSeason(call(adminCookie, `${base}/${summer.id}`, "PATCH", { action: "status", expectedVersion: 1, status: "PAUSED" }), id));
    const duplicate = await assign(summer.id, "blueberry", "2027-08-01", "2027-08-10");
    const missingParent = await assign("no-such-season", "raspberry");
    const foreignProduct = await assign(summer.id, "foreign-berry");
    const notAMember = await json(await commandMember(call(adminCookie, `${base}/${summer.id}/products/raspberry`, "PATCH", { action: "update", expectedVersion: 1, notes: "x" }), params({ id: summer.id, productId: "raspberry" })));

    expect(stale).toMatchObject({ status: 409, body: { code: "STALE_VERSION", correlationId: expect.any(String) } });
    expect(duplicate).toMatchObject({ status: 409, body: { code: "SEASON_ASSIGNMENT_EXISTS" } });
    expect(missingParent).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect(foreignProduct).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect(notAMember).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
  });

  it("enforces expected versions on member commands", async () => {
    const { body: { data: summer } } = await createSummer();
    await assign(summer.id, "blueberry");
    const url = `${base}/${summer.id}/products/blueberry`;
    const member = params({ id: summer.id, productId: "blueberry" });

    const staleUpdate = await json(await commandMember(call(adminCookie, url, "PATCH", { action: "update", expectedVersion: 9, notes: "x" }), member));
    const staleArchive = await json(await commandMember(call(adminCookie, url, "PATCH", { action: "archive", expectedVersion: 9 }), member));
    const staleDelete = await json(await deleteMember(call(adminCookie, `${url}?expectedVersion=9`, "DELETE"), member));
    const missingUpdate = await json(await commandMember(call(adminCookie, url, "PATCH", { action: "update", notes: "x" }), member));
    const missingDelete = await json(await deleteMember(call(adminCookie, url, "DELETE"), member));

    for (const response of [staleUpdate, staleArchive, staleDelete]) expect(response).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    for (const response of [missingUpdate, missingDelete]) expect(response).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect((await json(await listMembers(call(adminCookie, `${base}/${summer.id}/products`), params({ id: summer.id })))).body.data)
      .toEqual([expect.objectContaining({ version: 1, notes: null, archivedAt: null })]);
  });

  it("edits, archives and deletes a product's window through its season", async () => {
    const { body: { data: summer } } = await createSummer();
    await assign(summer.id, "blueberry");
    await assign(summer.id, "raspberry");
    const blueberry = params({ id: summer.id, productId: "blueberry" });

    const edited = await json(await commandMember(call(adminCookie, `${base}/${summer.id}/products/blueberry`, "PATCH", { action: "update", expectedVersion: 1, endDate: "2027-08-15", status: "PAUSED" }), blueberry));
    const archived = await json(await commandMember(call(adminCookie, `${base}/${summer.id}/products/blueberry`, "PATCH", { action: "archive", expectedVersion: 2 }), blueberry));
    const deleted = await json(await deleteMember(call(adminCookie, `${base}/${summer.id}/products/raspberry?expectedVersion=1`, "DELETE"), params({ id: summer.id, productId: "raspberry" })));
    const members = await json(await listMembers(call(adminCookie, `${base}/${summer.id}/products`), params({ id: summer.id })));

    expect(edited.body.data).toMatchObject({ endDate: "2027-08-15", status: "PAUSED", version: 2 });
    expect(archived.body.data.archivedAt).toEqual(expect.any(String));
    expect(deleted).toMatchObject({ status: 200, body: { data: { deleted: true } } });
    expect(members.body.data.map((row: { productId: string }) => row.productId)).toEqual(["blueberry"]);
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
    const edited = await json(await commandMember(call(adminCookie, `${base}/${summer.id}/products/blueberry`, "PATCH", { action: "update", expectedVersion: 1, notes: "Edited" }), params({ id: summer.id, productId: "blueberry" })));
    expect(edited.status).toBe(200);
    expect(await sale()).toEqual({ product: { from: "2027-07-01", through: "2027-07-20" }, day: { acceptsOrders: true, version: 1 } });
  });

  it("rolls the whole clone back when a shifted window does not fit the new season", async () => {
    const { body: { data: summer } } = await createSummer();
    await assign(summer.id, "blueberry", "2027-08-20", "2027-08-31");

    const clone = await json(await createSeason(call(adminCookie, base, "POST", { action: "clone", sourceSeasonId: summer.id, nameFi: "Lyhyt", nameEn: "Short", startDate: "2028-06-01", endDate: "2028-07-31" })));

    expect(clone).toMatchObject({ status: 409, body: { code: "SEASON_OUTSIDE_PARENT" } });
    expect((await json(await listSeasons(call(adminCookie, base)))).body.data).toHaveLength(1);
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
