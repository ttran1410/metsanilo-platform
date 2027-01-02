import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desc, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getNavigationSummary } from "@/app/api/admin/navigation-summary/route";
import { PATCH as patchPackage } from "@/app/api/admin/packages/[id]/route";
import { DELETE as deleteProduct, GET as getProduct, PATCH as patchProduct } from "@/app/api/admin/products/[id]/route";
import { POST as createPackage } from "@/app/api/admin/products/[id]/packages/route";
import { GET as getProducts, POST as createProduct } from "@/app/api/admin/products/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, mediaAssets, mediaAttachments, orders, packages, products, reviews, seasons, shops, userPermissions, users, waitingListEntries } from "@/db/schema";
import { ORDER_STATUSES } from "@/domain/order-transitions";
import { resetEnvForTests } from "@/lib/env";
import type { Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #952: what the products list and editor read and save.
const SHOP = "shop-main";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-products-api-test-"));
const created = "2027-01-01T00:00:00.000Z";
let database: Database;
let closeDatabase = () => {};
let cookie = "";
let count = 0;

const product = (id: string, values: Partial<typeof products.$inferInsert> = {}) => ({ id, shopId: SHOP, code: id.toUpperCase(), slug: id, nameFi: `${id}-fi`, nameEn: `${id}-en`, descriptionFi: "Teksti", descriptionEn: "Text", availableFrom: "2027-07-01", availableThrough: "2027-07-31", color: "blue" as const, ...values });
const pack = (productId: string, values: Partial<typeof packages.$inferInsert> = {}) => ({ id: `package-${productId}`, shopId: SHOP, productId, labelFi: "5 l", labelEn: "5 L", volumeMl: 5000, priceCents: 4500, isDefault: true, ...values });
async function addPhoto(productId: string, assetShop = SHOP) {
  const id = `photo-${++count}`;
  await database.insert(mediaAssets).values({ id, shopId: assetShop, pathname: id, url: `/${id}.png`, mimeType: "image/png", sizeBytes: 1, altFi: "", altEn: "", createdAt: created });
  await database.insert(mediaAttachments).values({ id: `at-${id}`, shopId: SHOP, assetId: id, productId, isPrimary: true });
}
const day = (productId: string, businessDate: string, values: Partial<typeof availability.$inferInsert> = {}) => ({ id: `${productId}-${businessDate}`, shopId: SHOP, productId, businessDate, capacityMl: 20_000, updatedAt: created, ...values });
const order = (id: string, values: Partial<typeof orders.$inferInsert> = {}) => ({ id, shopId: SHOP, publicReference: id, idempotencyKey: id, productId: "blue", packageId: "package-blue", productNameFi: "x", productNameEn: "x", packageLabelFi: "x", packageLabelEn: "x", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, fulfillmentDate: "2027-07-14", fulfillmentMethod: "PICKUP" as const, customerName: "Test Person", locale: "fi" as const, status: "NEW" as const, createdAt: created, updatedAt: created, ...values });

beforeEach(async () => {
  // Only the clock's day is fixed: 00.30 on 14 July in Finland, still 13 July in UTC.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-07-13T21:30:00.000Z") });
  const url = `file:${join(directory, `test-${++count}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  for (const id of [SHOP, "shop-other"]) await database.insert(shops).values({ id, slug: id, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  await database.insert(products).values([
    product("blue"), product("nophoto", { color: "amber", descriptionEn: "" }), product("bare", { descriptionFi: "", descriptionEn: "" }),
    product("hidden", { showOnHomepage: false, showOnReserve: false }), product("old", { active: false }), product("foreign", { shopId: "shop-other" }),
  ]);
  await database.insert(packages).values([pack("blue"), pack("nophoto"), pack("hidden"), pack("bare", { active: false }), pack("foreign", { shopId: "shop-other" })]);
  for (const id of ["blue", "hidden"]) await addPhoto(id);
  await database.insert(availability).values([day("blue", "2027-07-14", { reservedMl: 5_000 }), day("nophoto", "2027-07-20"), day("hidden", "2027-07-20"), day("bare", "2027-07-13")]);
  cookie = await signIn("ADMIN");
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); vi.useRealTimers(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function signIn(role: Role) {
  const session = await provisionAuthenticatedTestUser(database, { id: role, shopId: SHOP, role, email: `${role.toLowerCase()}@example.test`, password: "Disposable-test-password-952!" });
  return session.headers.get("cookie")!;
}
const setPermission = (userId: Role, permission: string, granted: boolean) => database.insert(userPermissions).values({ id: `${userId}-${permission}`, shopId: SHOP, userId, permission, granted, updatedAt: created });
const request = (path: string, method = "GET", body?: unknown) => new Request(`http://localhost/api/admin/${path}`, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
async function answer(response: Promise<Response>) {
  const result = await response;
  return { status: result.status, ...(await result.json()) };
}
const byId = (id: string) => ({ params: Promise.resolve({ id }) });
const list = (query: string) => answer(getProducts(request(`products?${query}`)));
const detail = (id: string) => answer(getProduct(request(`products/${id}`), byId(id)));
const save = (id: string, change: object, expected?: object) => answer(patchProduct(request(`products/${id}`, "PATCH", { action: "update", product: change, expected }), byId(id)));
const setActive = (id: string, active: boolean) => answer(patchProduct(request(`products/${id}`, "PATCH", { action: "active", active }), byId(id)));
const savePackage = (id: string, change: object, expected?: object) => answer(patchPackage(request(`packages/${id}`, "PATCH", { action: "update", package: change, expected }), byId(id)));
const add = (body: object) => answer(createProduct(request("products", "POST", body)));
const stored = async (id: string) => (await database.query.products.findFirst({ where: eq(products.id, id) }))!;
const audits = (id: string) => database.select().from(auditEntries).where(eq(auditEntries.entityId, id)).orderBy(desc(auditEntries.createdAt));
const ids = (result: { data: { items: Array<{ product: { id: string } }> } }) => result.data.items.map((item) => item.product.id).sort();

describe("products list", () => {
  it("says what each product lacks", async () => {
    const { data } = await list("page=1");
    const rows = Object.fromEntries(data.items.map((item: { product: { id: string }; gaps: string[]; selling: boolean }) => [item.product.id, [item.selling, ...item.gaps]]));
    expect(rows).toEqual({
      blue: [true],
      nophoto: [true, "DESCRIPTION_EN", "PHOTO"],
      bare: [false, "DESCRIPTION_FI", "DESCRIPTION_EN", "PACKAGE", "PHOTO", "CAPACITY"],
      hidden: [false],
      old: [false, "PACKAGE", "PHOTO", "CAPACITY"],
    });
  });

  it("counts as selling only what customers can order, and staff-only as no gap (#1067)", async () => {
    const shown = (showOnHomepage: boolean, showOnReserve: boolean) => database.update(products).set({ showOnHomepage, showOnReserve }).where(eq(products.id, "blue"));
    await shown(false, true);
    expect(ids(await list("page=1&view=selling"))).toContain("blue");
    await shown(true, false);
    expect(ids(await list("page=1&view=selling"))).not.toContain("blue");
    expect(ids(await list("page=1&view=needs_work"))).not.toContain("blue");
    expect((await detail("blue")).data).toMatchObject({ selling: false, gaps: [] });
  });

  it("takes what customers see out of season, and keeps showing a product when it is left out (#1066)", async () => {
    expect((await detail("blue")).data.product.offSeasonDisplay).toBe("SHOW");
    expect((await save("blue", { offSeasonDisplay: "HIDE" }, { offSeasonDisplay: "SHOW" })).data.product.offSeasonDisplay).toBe("HIDE");
    expect(await save("blue", { offSeasonDisplay: "SHOW" }, { offSeasonDisplay: "SHOW" })).toMatchObject({ status: 409, code: "STALE_VERSION" });
    expect(await save("blue", { offSeasonDisplay: "LATER" })).toMatchObject({ status: 422, code: "VALIDATION_ERROR" });
  });

  it("does not take another shop's picture for a photo", async () => {
    await addPhoto("nophoto", "shop-other");
    expect((await detail("nophoto")).data.gaps).toContain("PHOTO");
  });

  it("filters by view with shop-wide counts, so a product that sells without a photo is in both", async () => {
    const viewCounts = { all: 4, selling: 2, needsWork: 2, archived: 1 };
    for (const [view, expected] of [["all", ["bare", "blue", "hidden", "nophoto"]], ["selling", ["blue", "nophoto"]], ["needs_work", ["bare", "nophoto"]], ["archived", ["old"]]] as const) {
      const result = await list(`view=${view}`);
      expect(ids(result), view).toEqual(expected);
      expect(result.data).toMatchObject({ total: expected.length, viewCounts });
    }
    expect((await list("view=needs_work&q=nophoto&pageSize=1")).data).toMatchObject({ total: 1, viewCounts });
    expect((await list("view=needs_work&page=2&pageSize=1")).data).toMatchObject({ total: 2, items: [expect.anything()] });
  });

  it("filters by a season the product is in", async () => {
    await database.insert(seasons).values({ id: "summer", shopId: SHOP, nameFi: "Kesä", nameEn: "Summer", startDate: "2027-06-01", endDate: "2027-10-31", createdAt: created, updatedAt: created });
    const harvest = (productId: string, archivedAt: string | null) => ({ id: `h-${productId}`, shopId: SHOP, productId, sharedSeasonId: "summer", nameFi: "x", nameEn: "x", startDate: "2027-07-01", endDate: "2027-07-31", createdAt: created, updatedAt: created, archivedAt });
    await database.insert(harvestSeasons).values([harvest("blue", null), harvest("bare", created)]);
    expect(ids(await list("seasonId=summer"))).toEqual(["blue"]);
    expect(ids(await list("seasonId=none"))).toEqual([]);
  });

  it("refuses an unknown view, a person who is signed out and one who may not read products", async () => {
    expect(await list("view=broken")).toMatchObject({ status: 422, code: "VALIDATION_ERROR", fieldErrors: { view: expect.any(String) } });
    cookie = await signIn("STAFF");
    await setPermission("STAFF", "catalog.product.read", false);
    expect((await list("view=all")).status).toBe(403);
    cookie = "";
    expect((await list("view=all")).status).toBe(401);
  });

  it("counts products that need work for the menu, only for people who read products", async () => {
    const summary = async () => (await answer(getNavigationSummary(request("navigation-summary")))).data;
    expect((await summary()).productsNeedingWorkCount).toBe(2);
    cookie = await signIn("STAFF");
    await setPermission("STAFF", "catalog.product.read", false);
    expect(await summary()).not.toHaveProperty("productsNeedingWorkCount");
  });
});

describe("one product", () => {
  it("counts what uses it, with finished orders apart (#802), and the litres of the next seven days", async () => {
    await database.insert(orders).values(ORDER_STATUSES.map((status) => order(`order-${status}`, { status })));
    await database.insert(orders).values([order("other-product", { productId: "nophoto", packageId: "package-nophoto" }), order("other-shop", { shopId: "shop-other", productId: "foreign", packageId: "package-foreign" })]);
    await database.insert(availability).values([day("blue", "2027-07-13", { reservedMl: 3_000 }), day("blue", "2027-07-20", { reservedMl: 1_000 }), day("blue", "2027-07-21"), day("blue", "2027-07-19", { acceptsOrders: false })]);
    const { data } = await detail("blue");
    expect(data.impact).toEqual({ openOrders: 5, orders: ORDER_STATUSES.length, harvests: 0, plannedDays: 5, photos: 1, reviews: 0, waitingPlaces: 0, pickingTrips: 0, berryPurchases: 0 });
    // 15 L today and 19 L on the seventh day; the closed day sells nothing, yesterday and the eighth day are outside.
    expect(data.week).toEqual({ from: "2027-07-14", to: "2027-07-20", reservedMl: 6_000, leftMl: 34_000 });
  });

  it("counts the people who still wait, one person once, and archiving changes no order and no place (#1504)", async () => {
    const place = (id: string, phone: string, values: Partial<typeof waitingListEntries.$inferInsert> = {}) => ({ id, shopId: SHOP, productId: "blue", packageId: "package-blue", quantity: 1, fulfillmentDate: "2027-07-14", name: "Testi", phone, language: "fi" as const, source: "PHONE" as const, idempotencyKey: id, createdAt: created, updatedAt: created, ...values });
    await database.insert(orders).values([order("open"), order("done", { status: "PICKED_UP" })]);
    await database.insert(waitingListEntries).values([
      place("today", "+358405550101"), place("same-person", "+358405550101", { fulfillmentDate: "2027-07-20" }),
      place("any-day", "+358405550102", { fulfillmentDate: null, waitsThrough: "2027-08-31" }), place("asked", "+358405550103", { askedAt: created, askedVia: "PHONE" }),
      place("archived", "+358405550104", { archivedAt: created }), place("passed", "+358405550105", { fulfillmentDate: "2027-07-13" }),
      place("other-berry", "+358405550106", { productId: "nophoto", packageId: "package-nophoto" }), place("other-shop", "+358405550107", { shopId: "shop-other", productId: "foreign", packageId: "package-foreign" }),
    ]);
    const { data } = await detail("blue");
    expect(data).toMatchObject({ peopleWaiting: 3, impact: { openOrders: 1, waitingPlaces: 6 } });
    expect((await detail("hidden")).data.peopleWaiting).toBe(0);

    const kept = async () => [await database.select().from(orders), await database.select().from(waitingListEntries)];
    const before = await kept();
    expect((await setActive("blue", false)).status).toBe(200);
    expect(await kept()).toEqual(before);
  });

  it("gives the number of people who wait only to staff who may read the waiting list (#1504)", async () => {
    cookie = await signIn("STAFF");
    expect((await detail("blue")).data.peopleWaiting).toBe(0);
    await setPermission("STAFF", "waiting_list.read", false);
    expect((await detail("blue")).data.peopleWaiting).toBeNull();
  });

  it("refuses an unknown product, a person who is signed out and one who may not read or delete products", async () => {
    const remove = async () => (await answer(deleteProduct(request("products/blue", "DELETE"), byId("blue")))).status;
    expect((await detail("foreign")).status).toBe(404);
    cookie = await signIn("STAFF");
    await setPermission("STAFF", "catalog.product.read", false);
    expect([(await detail("blue")).status, await remove()]).toEqual([403, 403]);
    cookie = "";
    expect([(await detail("blue")).status, await remove()]).toEqual([401, 401]);
    expect(await stored("blue")).toBeDefined();
  });

  it("says by what a product is used when it cannot be deleted", async () => {
    await database.insert(orders).values([order("done", { status: "PICKED_UP" }), order("open")]);
    await database.insert(reviews).values({ id: "review", shopId: SHOP, productId: "blue", rating: 5, originalText: "Hyvä", displayText: "Hyvä", displayName: "T", reviewerName: "T", createdAt: created, updatedAt: created });
    const result = await answer(deleteProduct(request("products/blue", "DELETE"), byId("blue")));
    expect(result).toMatchObject({ status: 409, code: "PRODUCT_IN_USE", detail: { openOrders: 1, orders: 2, harvests: 0, plannedDays: 1, photos: 1, reviews: 1 } });
    expect(await stored("blue")).toBeDefined();
  });
});

describe("adding a product", () => {
  const firstPackage = { labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 4500 };
  const berry = { nameFi: "Mansikka", nameEn: "Wild Strawberry", packages: [firstPackage] };

  it("needs only names and a package, and gives a free code and slug", async () => {
    expect(await add(berry)).toMatchObject({ status: 201, data: { product: { code: "WILD-STRAWBERRY", slug: "wild-strawberry", active: true }, sales: { state: "NO_HARVEST" }, selling: false, packages: [{ isDefault: true, priceCents: 4500 }] } });
    expect((await add(berry)).data.product).toMatchObject({ code: "WILD-STRAWBERRY-2", slug: "wild-strawberry-2" });
    expect((await add({ ...berry, nameEn: "Crème & Äpple!" })).data.product).toMatchObject({ code: "CREME-APPLE", slug: "creme-apple" });
    expect((await add({ ...berry, nameEn: "漿果" })).data.product).toMatchObject({ code: "PRODUCT", slug: "product" });
    const long = "a".repeat(100);
    expect((await add({ ...berry, nameEn: long })).data.product).toMatchObject({ code: "A".repeat(40), slug: "a".repeat(80) });
    expect((await add({ ...berry, nameEn: long })).data.product).toMatchObject({ code: `${"A".repeat(38)}-2`, slug: `${"a".repeat(78)}-2` });
    // Another shop's product does not take the name.
    expect((await add({ ...berry, nameEn: "Foreign" })).data.product).toMatchObject({ code: "FOREIGN", slug: "foreign" });
  });

  it("refuses a missing name or package label at its field, a used code, and an inactive default package (#735)", async () => {
    const before = (await database.select().from(products)).length;
    expect(await add({ ...berry, nameEn: " " })).toMatchObject({ status: 422, fieldErrors: { nameEn: expect.any(String) } });
    expect(await add({ nameFi: "Mansikka", packages: [firstPackage] })).toMatchObject({ status: 422, fieldErrors: { nameEn: expect.any(String) } });
    expect(await add({ ...berry, packages: [{ ...firstPackage, labelEn: "" }] })).toMatchObject({ status: 422, fieldErrors: { labelEn: expect.any(String) } });
    expect(await add({ ...berry, code: "blue" })).toMatchObject({ status: 409, code: "DUPLICATE_PRODUCT", fieldErrors: { code: expect.any(String) } });
    expect(await add({ ...berry, packages: [{ ...firstPackage, active: false }] })).toMatchObject({ status: 409, code: "DEFAULT_PACKAGE_REQUIRED" });
    expect(await database.select().from(products)).toHaveLength(before);
  });

  it("refuses an inactive default for a later package too, and keeps the old default (#735)", async () => {
    const addPackage = (body: object) => answer(createPackage(request("products/blue/packages", "POST", { ...firstPackage, ...body }), byId("blue")));
    expect(await addPackage({ active: false, isDefault: true })).toMatchObject({ status: 409, code: "DEFAULT_PACKAGE_REQUIRED" });
    const rows = await database.select().from(packages).where(eq(packages.productId, "blue"));
    expect(rows).toMatchObject([{ id: "package-blue", isDefault: true }]);
  });

  it("is refused when signed out and without the right to edit products", async () => {
    cookie = await signIn("STAFF");
    await setPermission("STAFF", "catalog.product.write", false);
    expect((await add(berry)).status).toBe(403);
    cookie = "";
    expect((await add(berry)).status).toBe(401);
  });
});

describe("saving a product", () => {
  it("keeps every field that is left out", async () => {
    const before = await stored("nophoto");
    expect((await save("nophoto", { nameEn: "Cloudberry" }, { nameEn: "nophoto-en" })).status).toBe(200);
    expect(await stored("nophoto")).toEqual({ ...before, nameEn: "Cloudberry" });
  });

  it("does not put an archived product back on sale, and records who archived it (#726)", async () => {
    // The colleague archives it while the old form is open; the form changes only the name.
    await setActive("blue", false);
    expect((await save("blue", { nameEn: "Bilberry" }, { nameEn: "blue-en" })).status).toBe(200);
    expect(await stored("blue")).toMatchObject({ active: false, nameEn: "Bilberry" });

    const { displayName } = (await database.query.users.findFirst({ where: eq(users.id, "ADMIN") }))!;
    expect(await save("blue", { active: true }, { active: true })).toMatchObject({ status: 409, code: "STALE_VERSION", detail: { changedFields: ["active"], updatedBy: displayName, updatedAt: expect.any(String) } });
    expect((await stored("blue")).active).toBe(false);
    expect((await save("blue", { active: true }, { active: false })).status).toBe(200);
    expect(JSON.parse((await audits("blue")).find((entry) => JSON.parse(entry.detailsJson).after?.active === true)!.detailsJson)).toMatchObject({ changedFields: ["active"], before: { active: false }, after: { active: true } });
  });

  it("refuses an old value of the same field and writes nothing", async () => {
    await save("blue", { descriptionEn: "First" }, { descriptionEn: "Text" });
    const entries = (await audits("blue")).length;
    expect(await save("blue", { descriptionEn: "Second" }, { descriptionEn: "Text" })).toMatchObject({ status: 409, code: "STALE_VERSION", detail: { changedFields: ["descriptionEn"] } });
    expect((await stored("blue")).descriptionEn).toBe("First");
    expect(await audits("blue")).toHaveLength(entries);
  });

  it("names a code or slug that another product has (#799)", async () => {
    for (const [change, field] of [[{ code: "nophoto" }, "code"], [{ slug: "NOPHOTO" }, "slug"]] as const) {
      const result = await save("blue", change);
      expect(result).toMatchObject({ status: 409, code: "DUPLICATE_PRODUCT" });
      expect(Object.keys(result.fieldErrors)).toEqual([field]);
    }
    expect(await stored("blue")).toMatchObject({ code: "BLUE", slug: "blue" });
    expect(await audits("blue")).toEqual([]);
    expect((await save("blue", { code: "BLUE", slug: "blue" })).status).toBe(200);
  });

  it("changes the colour, also to one another product has, and records both", async () => {
    expect(await save("blue", { color: "amber" }, { color: "blue" })).toMatchObject({ status: 200, data: { product: { color: "amber" } } });
    expect(JSON.parse((await audits("blue"))[0].detailsJson)).toMatchObject({ before: { color: "blue" }, after: { color: "amber" } });
    expect(await save("blue", { color: "red" }, { color: "blue" })).toMatchObject({ status: 409, code: "STALE_VERSION" });
    expect(await save("blue", { color: "purple" })).toMatchObject({ status: 422, fieldErrors: { "product.color": expect.any(String) } });
    await database.update(products).set({ color: null }).where(eq(products.id, "blue"));
    expect((await save("blue", { color: "red" }, { color: null })).status).toBe(200);
  });

  it("lets a person who may only edit texts change a text, not the colour", async () => {
    cookie = await signIn("STAFF");
    await setPermission("STAFF", "catalog.product.write", false);
    await setPermission("STAFF", "catalog.product.copy", true);
    expect(await save("blue", { color: "red" })).toMatchObject({ status: 403, message: "Permission required: catalog.product.write" });
    expect((await save("blue", { descriptionEn: "Hand-picked" })).status).toBe(200);
    expect(await stored("blue")).toMatchObject({ color: "blue", descriptionEn: "Hand-picked" });
    cookie = "";
    expect((await save("blue", { color: "red" })).status).toBe(401);
  });
});

describe("saving a package", () => {
  const storedPackage = async () => (await database.query.packages.findFirst({ where: eq(packages.id, "package-blue") }))!;

  it("never puts an old price back (#812)", async () => {
    await database.update(packages).set({ sortOrder: 3 }).where(eq(packages.id, "package-blue"));
    expect((await savePackage("package-blue", { priceCents: 6000 }, { priceCents: 4500 })).status).toBe(200);
    // Another field from an old form is saved and leaves the new price and the order alone.
    expect((await savePackage("package-blue", { labelEn: "Box" }, { labelEn: "5 L" })).status).toBe(200);
    expect(await storedPackage()).toMatchObject({ priceCents: 6000, labelEn: "Box", sortOrder: 3, isDefault: true });

    const entries = (await audits("package-blue")).length;
    expect(await savePackage("package-blue", { priceCents: 4000 }, { priceCents: 4500 })).toMatchObject({ status: 409, code: "STALE_VERSION", detail: { changedFields: ["priceCents"], updatedBy: expect.any(String) } });
    expect((await storedPackage()).priceCents).toBe(6000);
    expect(await audits("package-blue")).toHaveLength(entries);
  });

  it("refuses wrong input, another shop's package and a person without the right", async () => {
    expect(await savePackage("package-blue", { priceCents: "45" })).toMatchObject({ status: 422, fieldErrors: { "package.priceCents": expect.any(String) } });
    expect(await savePackage("package-blue", { volumeMl: 0 })).toMatchObject({ status: 422, fieldErrors: { volumeMl: expect.any(String) } });
    expect((await savePackage("package-foreign", { priceCents: 1 })).status).toBe(404);
    cookie = await signIn("STAFF");
    await setPermission("STAFF", "catalog.package.write", false);
    expect((await savePackage("package-blue", { priceCents: 1 })).status).toBe(403);
    cookie = "";
    expect((await savePackage("package-blue", { priceCents: 1 })).status).toBe(401);
    expect((await storedPackage()).priceCents).toBe(4500);
  });
});
