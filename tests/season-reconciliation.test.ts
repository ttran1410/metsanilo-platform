import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, orderPayments, orders, packages, products, seasons, shops, userPermissions } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { defaultPermissionsForRole } from "@/lib/permissions";
import { GET as previewRoute } from "@/app/api/admin/seasons/reconciliation/preview/route";
import { GET as countRoute } from "@/app/api/admin/seasons/reconciliation/count/route";
import { POST as applyRoute } from "@/app/api/admin/seasons/reconciliation/apply/route";
import { createHistoricalOrder } from "@/domain/operations";
import { transitionOrder, updateManagerOrder } from "@/domain/orders";
import { sellHarvestAgain } from "@/domain/sell-again";
import { countOrdersToReview, previewSeasonReconciliation } from "@/domain/season-reconciliation";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #486: reviewed season links for orders, through the routes, on a disposable database per test.
const SHOP = "shop-main";
const ADMIN = "admin@example.com";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-season-reconciliation-test-"));
const base = "http://localhost/api/admin/seasons/reconciliation";
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;
let cookies: Record<"admin" | "staff" | "granted", string>;

type Choice = { orderId: string; expectedVersion: number; assignmentId: string | null; assignmentVersion?: number };
const preview = async (query = "", cookie = cookies.admin) => {
  const response = await previewRoute(new Request(`${base}/preview${query}`, { headers: { cookie } }));
  return { status: response.status, body: await response.json() };
};
const waiting = async (cookie = cookies.admin) => {
  const response = await countRoute(new Request(`${base}/count`, { headers: { cookie } }));
  return { status: response.status, body: await response.json() };
};
const send = async (body: unknown, cookie = cookies.admin) => {
  const response = await applyRoute(new Request(`${base}/apply`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
};
const apply = (choices: Choice[], reason = "Checked the delivery list") => send({ reason, choices });
const link = (orderId: string, assignmentId: string | null, expectedVersion = 1): Choice =>
  assignmentId === null ? { orderId, expectedVersion, assignmentId } : { orderId, expectedVersion, assignmentId, assignmentVersion: 1 };
const reload = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
const linkAudit = () => database.select().from(auditEntries).where(eq(auditEntries.action, "order.season_link_changed"));
const groupOf = async (group: string) => (await preview(`?group=${group}`)).body.data.orders as Array<{ id: string; reason: string | null; options: Array<{ assignmentId: string }> }>;

async function insertOrder(id: string, values: Partial<typeof orders.$inferInsert> = {}) {
  const now = new Date().toISOString();
  await database.insert(orders).values({
    id, shopId: SHOP, publicReference: id, idempotencyKey: id, productId: "blueberry", packageId: "package-blueberry", seasonId: null,
    productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "1 l", packageLabelEn: "1 l", quantity: 1, volumeMl: 1000,
    itemSubtotalCents: 1000, deliveryFeeCents: 0, finalTotalCents: 1000, fulfillmentDate: "2027-07-10", fulfillmentMethod: "PICKUP", customerName: "Private Person", mobile: "+358401234567",
    locale: "fi", status: "PICKED_UP", createdAt: now, updatedAt: now, ...values,
  });
}
async function insertHarvest(id: string, values: Partial<typeof harvestSeasons.$inferInsert> = {}) {
  const now = new Date().toISOString();
  await database.insert(harvestSeasons).values({ id, shopId: SHOP, productId: "blueberry", sharedSeasonId: "summer", nameFi: id, nameEn: id, startDate: "2027-07-01", endDate: "2027-07-31", status: "ACTIVE", createdAt: now, updatedAt: now, ...values });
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
  await migrate(database, { migrationsFolder: "./drizzle" });
  const now = new Date().toISOString();
  for (const shopId of [SHOP, "shop-other"]) {
    await database.insert(shops).values({ id: shopId, slug: shopId, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instructions" });
  }
  for (const [id, shopId] of [["blueberry", SHOP], ["raspberry", SHOP], ["foreign", "shop-other"]]) {
    await database.insert(products).values({ id, shopId, code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2027-06-01", availableThrough: "2027-09-30" });
    await database.insert(packages).values({ id: `package-${id}`, shopId, productId: id, labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
  }
  await database.insert(seasons).values([
    { id: "summer", shopId: SHOP, nameFi: "Kesä", nameEn: "Summer", startDate: "2027-06-01", endDate: "2027-08-31", status: "ACTIVE", createdAt: now, updatedAt: now },
    { id: "old", shopId: SHOP, nameFi: "Vanha", nameEn: "Old", startDate: "2026-06-01", endDate: "2026-08-31", status: "COMPLETED", archivedAt: now, createdAt: now, updatedAt: now },
  ]);
  await insertHarvest("blue-july");
  await insertHarvest("rasp-july", { productId: "raspberry" });
  const user = async (id: string, role: "ADMIN" | "STAFF") => (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: `${id}@example.com`, password: "Valid!pass123", role, id })).headers.get("cookie")!;
  cookies = { admin: await user("admin", "ADMIN"), staff: await user("staff", "STAFF"), granted: await user("granted", "STAFF") };
  await database.insert(userPermissions).values({ id: "grant", shopId: SHOP, userId: "granted", permission: "orders.season_link", granted: true, updatedAt: now });
});

afterEach(() => closeDatabase());
afterAll(() => {
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

describe("reconciliation preview", () => {
  it("separates orders by what the reviewer must decide and leaves settled ones out", async () => {
    await insertHarvest("blue-old", { sharedSeasonId: "old", startDate: "2026-07-01", endDate: "2026-07-31", archivedAt: "2026-09-01" });
    await insertHarvest("blue-unmapped", { sharedSeasonId: null, startDate: "2027-08-01", endDate: "2027-08-10" });
    // Overlapping harvests exist only in data from before shared seasons.
    await insertHarvest("rasp-overlap", { productId: "raspberry", sharedSeasonId: "old", startDate: "2027-07-20", endDate: "2027-08-05" });
    await insertOrder("first-day", { fulfillmentDate: "2027-07-01", status: "CONFIRMED" });
    await insertOrder("cancelled", { fulfillmentDate: "2027-07-31", status: "CANCELLED" });
    await insertOrder("archived-season", { fulfillmentDate: "2026-07-15" });
    await insertOrder("two-harvests", { productId: "raspberry", packageId: "package-raspberry", fulfillmentDate: "2027-07-20" });
    await insertOrder("no-harvest", { fulfillmentDate: "2027-08-11" });
    await insertOrder("unmapped", { fulfillmentDate: "2027-08-10" });
    await insertOrder("settled", { seasonId: "blue-july" });
    await insertOrder("moved-out", { seasonId: "blue-july", fulfillmentDate: "2027-08-12" });
    await insertOrder("linked", { reportingAssignmentId: "blue-july" });
    await insertOrder("link-outdated", { reportingAssignmentId: "blue-july", fulfillmentDate: "2027-06-30" });
    await insertOrder("link-unmapped", { reportingAssignmentId: "blue-unmapped", fulfillmentDate: "2027-08-02" });
    await insertOrder("other-shop", { shopId: "shop-other", productId: "foreign", packageId: "package-foreign" });

    const { status, body } = await preview();
    expect(status).toBe(200);
    expect(body.data.counts).toEqual({ SUGGESTED: 3, AMBIGUOUS: 1, CONFLICT: 3, MISSING: 2, LINKED: 1 });
    expect(body.data.orders.map((order: { id: string; options: Array<{ assignmentId: string }> }) => [order.id, order.options.map((option) => option.assignmentId)])).toEqual([
      ["cancelled", ["blue-july"]], ["first-day", ["blue-july"]], ["archived-season", ["blue-old"]],
    ]);
    expect(JSON.stringify(body)).not.toMatch(/Private Person|\+358/);
    // Everything but the linked orders waits; "sold-moved" was linked to the harvest it was sold from, which counts as reviewed.
    await insertOrder("sold-moved", { seasonId: "blue-july", reportingAssignmentId: "blue-july", fulfillmentDate: "2027-08-12" });
    expect((await preview()).body.data.counts.LINKED).toBe(2);
    expect((await waiting()).body.data).toEqual({ waiting: 9 });
    expect((await groupOf("AMBIGUOUS"))[0].options.map((option) => option.assignmentId)).toEqual(["rasp-july", "rasp-overlap"]);
    expect((await groupOf("MISSING")).map((order) => [order.id, order.reason])).toEqual([["no-harvest", "NO_HARVEST"], ["unmapped", "HARVEST_WITHOUT_SEASON"]]);
    // The harvest the order was sold from stays available, so staff can confirm it.
    expect((await groupOf("CONFLICT")).map((order) => [order.id, order.options.map((option) => option.assignmentId)])).toEqual([["moved-out", ["blue-july"]], ["link-unmapped", []], ["link-outdated", []]]);
  });

  it("pages through a group and shows the last page when the asked one is gone", async () => {
    for (let index = 0; index < 26; index += 1) await insertOrder(`order-${String(index).padStart(2, "0")}`);
    const last = (await preview("?page=9")).body.data;
    expect(last).toMatchObject({ page: 2, pageSize: 25, total: 26 });
    expect(last.orders.map((order: { id: string }) => order.id)).toEqual(["order-25"]);
  });
});

describe("reconciliation filters (#789)", () => {
  const five = { volumeMl: 5000, quantity: 5 };
  beforeEach(async () => {
    await insertHarvest("rasp-overlap", { productId: "raspberry", sharedSeasonId: "old", startDate: "2027-07-20", endDate: "2027-08-05" });
    const raspberry = { productId: "raspberry", packageId: "package-raspberry" };
    await insertOrder("blue-first", { fulfillmentDate: "2027-07-05" });
    await insertOrder("blue-last", { fulfillmentDate: "2027-07-20", ...five });
    await insertOrder("blue-after", { fulfillmentDate: "2027-07-21" });
    await insertOrder("blue-none", { fulfillmentDate: "2027-08-20", ...five });
    await insertOrder("blue-linked", { fulfillmentDate: "2027-07-04", reportingAssignmentId: "blue-july" });
    await insertOrder("blue-moved", { fulfillmentDate: "2027-08-12", seasonId: "blue-july" });
    await insertOrder("rasp-one", { ...raspberry, fulfillmentDate: "2027-07-05", ...five });
    await insertOrder("rasp-two", { ...raspberry, fulfillmentDate: "2027-07-20" });
  });

  it.each([
    ["nothing", "", { SUGGESTED: 4, AMBIGUOUS: 1, CONFLICT: 1, MISSING: 1, LINKED: 1 }, ["blue-after", "blue-last", "blue-first", "rasp-one"], 12_000],
    ["a product", "productId=blueberry", { SUGGESTED: 3, AMBIGUOUS: 0, CONFLICT: 1, MISSING: 1, LINKED: 1 }, ["blue-after", "blue-last", "blue-first"], 7000],
    ["both days of a range", "from=2027-07-05&to=2027-07-20", { SUGGESTED: 3, AMBIGUOUS: 1, CONFLICT: 0, MISSING: 0, LINKED: 0 }, ["blue-last", "blue-first", "rasp-one"], 11_000],
    ["only a first day", "from=2027-07-21", { SUGGESTED: 1, AMBIGUOUS: 0, CONFLICT: 1, MISSING: 1, LINKED: 0 }, ["blue-after"], 1000],
    ["only a last day", "to=2027-07-04", { SUGGESTED: 0, AMBIGUOUS: 0, CONFLICT: 0, MISSING: 0, LINKED: 1 }, [], 0],
    ["a product and one day", "productId=raspberry&from=2027-07-20&to=2027-07-20", { SUGGESTED: 0, AMBIGUOUS: 1, CONFLICT: 0, MISSING: 0, LINKED: 0 }, [], 0],
    ["an unknown product", "productId=foreign", { SUGGESTED: 0, AMBIGUOUS: 0, CONFLICT: 0, MISSING: 0, LINKED: 0 }, [], 0],
  ])("filters the counts, orders and litres of every group by %s", async (_label, query, counts, ids, volumeMl) => {
    const { status, body } = await preview(`?${query}`);
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ counts, total: ids.length, totalVolumeMl: volumeMl });
    expect(body.data.orders.map((order: { id: string }) => order.id)).toEqual(ids);
    for (const [group, count] of Object.entries(counts)) expect((await preview(`?group=${group}&${query}`)).body.data.orders).toHaveLength(count);
  });

  it("offers this shop's products and counts the litres of every page", async () => {
    for (let index = 0; index < 26; index += 1) await insertOrder(`more-${index}`, { fulfillmentDate: "2027-07-25" });
    const { data } = (await preview("?from=2027-07-25&page=2")).body;
    expect(data).toMatchObject({ page: 2, total: 26, totalVolumeMl: 26_000 });
    expect(data.orders).toHaveLength(1);
    expect(data.products.map((product: { id: string }) => product.id)).toEqual(["blueberry", "raspberry"]);
  });

  it("refuses dates that do not exist or are in the wrong order", async () => {
    for (const query of ["?from=2027-02-30", "?to=soon"]) expect(await preview(query)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect(await preview("?from=2027-07-02&to=2027-07-01")).toMatchObject({ status: 422, body: { fieldErrors: { to: "The last day cannot be before the first day" } } });
  });
});

describe("applying reviewed links", () => {
  it("links manual and archived-season orders without touching capacity, money or the original season", async () => {
    await insertHarvest("blue-old", { sharedSeasonId: "old", startDate: "2026-07-01", endDate: "2026-07-31", archivedAt: "2026-09-01" });
    const manual = await createHistoricalOrder(database, { idempotencyKey: crypto.randomUUID(), productId: "blueberry", packageId: "package-blueberry", quantity: 1, fulfillmentDate: "2026-07-15", fulfillmentMethod: "PICKUP", customerName: "Private Person", mobile: "0401234567", completedStatus: "PICKED_UP", completedAt: "2026-07-15T10:00:00.000Z", source: "PHONE", reason: "Paper list", paymentAmountCents: 1000 }, ADMIN);
    await insertOrder("legacy");
    await database.insert(availability).values({ id: "legacy-day", shopId: SHOP, productId: "blueberry", businessDate: "2027-07-10", capacityMl: 9000, reservedMl: 1000, updatedAt: new Date().toISOString() });
    const untouched = async () => ({ days: await database.select().from(availability), payments: await database.select().from(orderPayments) });
    const before = await untouched();

    const result = await apply([link(manual.id, "blue-old"), link("legacy", "blue-july")]);

    expect(result).toMatchObject({ status: 200, body: { data: { changed: 2, unchanged: 0 } } });
    expect(await untouched()).toEqual(before);
    expect(await reload(manual.id)).toEqual({ ...manual, reportingAssignmentId: "blue-old", version: 2, updatedAt: expect.any(String) });
    expect((await reload("legacy")).seasonId).toBeNull();
    const audit = (await linkAudit()).find((entry) => entry.entityId === "legacy")!;
    expect(audit).toMatchObject({ actor: "admin", shopId: SHOP });
    expect(JSON.parse(audit.detailsJson)).toEqual({ before: { reportingAssignmentId: null }, after: { reportingAssignmentId: "blue-july" }, originalAssignmentId: null, reason: "Checked the delivery list" });
  });

  it("is safe to retry, and a removal returns the order to review", async () => {
    await insertOrder("legacy");
    await apply([link("legacy", "blue-july")]);
    expect((await apply([link("legacy", "blue-july")])).body.data).toEqual({ changed: 0, unchanged: 1 });
    expect(await linkAudit()).toHaveLength(1);
    expect((await reload("legacy")).version).toBe(2);

    expect((await apply([link("legacy", null, 2)], "Wrong season")).body.data).toEqual({ changed: 1, unchanged: 0 });
    expect(await reload("legacy")).toMatchObject({ reportingAssignmentId: null, version: 3 });
    expect((await groupOf("SUGGESTED")).map((order) => order.id)).toEqual(["legacy"]);
    // A late retry of the first save must not bring the removed link back.
    expect(await apply([link("legacy", "blue-july")])).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
  });

  it("saves nothing when one order or harvest changed since the review", async () => {
    await insertOrder("fresh");
    await insertOrder("edited", { version: 4 });
    expect(await apply([link("fresh", "blue-july"), link("edited", "blue-july", 3)])).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    await database.update(harvestSeasons).set({ version: 2 }).where(eq(harvestSeasons.id, "blue-july"));
    expect(await apply([link("fresh", "blue-july")])).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(await reload("fresh")).toMatchObject({ reportingAssignmentId: null, version: 1 });
    expect(await linkAudit()).toEqual([]);
  });

  it("lets only one of two concurrent corrections win", async () => {
    await insertHarvest("blue-second", { sharedSeasonId: "old", startDate: "2027-07-05", endDate: "2027-07-20" });
    await insertOrder("legacy");
    const results = await Promise.all([apply([link("legacy", "blue-july")]), apply([link("legacy", "blue-second")])]);
    expect(results.filter((result) => result.status === 200)).toHaveLength(1);
    expect(await linkAudit()).toHaveLength(1);
    expect((await reload("legacy")).version).toBe(2);
  });

  it("refuses harvests of another date, product, shop or without a season, except the one the order was sold from", async () => {
    await insertHarvest("foreign-harvest", { shopId: "shop-other", productId: "foreign", sharedSeasonId: null });
    await insertHarvest("blue-unmapped", { sharedSeasonId: null, startDate: "2027-08-01", endDate: "2027-08-10" });
    await insertOrder("late", { fulfillmentDate: "2027-08-01" });
    await insertOrder("moved-out", { seasonId: "blue-july", fulfillmentDate: "2027-08-12" });
    await insertOrder("other-shop", { shopId: "shop-other", productId: "foreign", packageId: "package-foreign" });

    expect(await apply([link("late", "blue-july")])).toMatchObject({ status: 409, body: { code: "SEASON_MISMATCH", detail: { reason: "OUTSIDE_HARVEST_DATES" } } });
    expect(await apply([link("late", "blue-unmapped")])).toMatchObject({ status: 409, body: { code: "SEASON_MISMATCH", detail: { reason: "HARVEST_WITHOUT_SEASON" } } });
    for (const target of ["rasp-july", "foreign-harvest"]) expect(await apply([link("late", target)])).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect(await apply([link("other-shop", "blue-july")])).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect((await apply([link("moved-out", "blue-july")])).status).toBe(200);
    expect((await groupOf("CONFLICT"))).toEqual([]);
    expect((await groupOf("LINKED")).map((order) => order.id)).toEqual(["moved-out"]);
  });
});

describe("unfinished orders and closed harvests (#778)", () => {
  const at = "2027-08-01T00:00:00.000Z";
  const close = async (harvest: Partial<typeof harvestSeasons.$inferInsert>, season: Partial<typeof seasons.$inferInsert> = {}) => {
    await database.update(harvestSeasons).set({ updatedAt: at, ...harvest }).where(eq(harvestSeasons.id, "blue-july"));
    await database.update(seasons).set({ updatedAt: at, ...season }).where(eq(seasons.id, "summer"));
  };

  it.each([
    ["completed harvest", { status: "COMPLETED" }, {}],
    ["archived harvest", { archivedAt: at }, {}],
    ["completed season", {}, { status: "COMPLETED" }],
    ["archived season", { status: "COMPLETED" }, { status: "COMPLETED", archivedAt: at }],
  ] as const)("links only finished orders to a harvest in a closed state: %s", async (_label, harvest, season) => {
    const unfinished = ["NEW", "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY"] as const;
    for (const status of unfinished) await insertOrder(status, { status });
    await insertOrder("done");
    await close(harvest, season);

    for (const id of unfinished) {
      expect(await apply([link("done", "blue-july"), link(id, "blue-july")])).toMatchObject({ status: 409, body: { code: "SEASON_HAS_UNFINISHED_ORDERS", message: expect.stringContaining(id), detail: { orderId: id } } });
      expect(await reload(id)).toMatchObject({ reportingAssignmentId: null, version: 1 });
    }
    expect((await reload("done")).reportingAssignmentId).toBeNull();
    expect(await linkAudit()).toEqual([]);

    expect((await groupOf("SUGGESTED")).map((order) => order.id)).toEqual(["done"]);
    expect((await preview("?group=MISSING")).body.data.orders.map((order: { id: string; reason: string | null; finishFirst: boolean; options: unknown[] }) => [order.id, order.reason, order.finishFirst, order.options])).toEqual([...unfinished].sort().map((id) => [id, null, true, []]));

    expect((await apply([link("done", "blue-july")])).status).toBe(200);
    await database.update(orders).set({ status: "PICKED_UP" }).where(eq(orders.id, "READY"));
    expect((await apply([link("READY", "blue-july")])).status).toBe(200);
  });

  it("keeps a retry and a removal safe after the harvest closes, and refuses one that closed after the review", async () => {
    await insertOrder("linked", { status: "READY" });
    await insertOrder("late", { status: "READY" });
    await apply([link("linked", "blue-july")]);
    await close({}, { status: "COMPLETED" });
    expect((await apply([link("linked", "blue-july")])).body.data).toEqual({ changed: 0, unchanged: 1 });
    expect((await groupOf("LINKED")).map((order) => order.id)).toEqual(["linked"]);
    expect(await apply([link("late", "blue-july")])).toMatchObject({ status: 409, body: { code: "SEASON_HAS_UNFINISHED_ORDERS" } });
    expect((await apply([link("linked", null, 2)])).status).toBe(200);
  });
});

describe("orders after a link", () => {
  const actor = ADMIN;
  async function openLinkedOrder() {
    const updatedAt = new Date().toISOString();
    for (const [productId, businessDate] of [["blueberry", "2027-07-10"], ["blueberry", "2027-07-11"], ["raspberry", "2027-07-10"]]) {
      await database.insert(availability).values([null, productId === "blueberry" ? "blue-july" : "rasp-july"].map((seasonId) => ({ id: `${productId}-${businessDate}-${seasonId}`, shopId: SHOP, productId, businessDate, seasonId, capacityMl: 9000, reservedMl: seasonId ? 0 : 1000, updatedAt })));
    }
    await insertOrder("open", { status: "CONFIRMED" });
    await apply([link("open", "blue-july")]);
  }
  const reserved = async (id: string) => (await database.query.availability.findFirst({ where: eq(availability.id, id) }))!.reservedMl;

  it("releases the original season-less capacity when a linked order is cancelled", async () => {
    await openLinkedOrder();
    await transitionOrder(database, { orderId: "open", status: "CANCELLED", expectedVersion: 2, actor, reason: "Customer called" });
    expect(await reserved("blueberry-2027-07-10-null")).toBe(0);
    expect(await reserved("blueberry-2027-07-10-blue-july")).toBe(0);
    expect((await reload("open")).reportingAssignmentId).toBe("blue-july");
  });

  it.each([
    ["date", { fulfillmentDate: "2027-07-11" }],
    ["product", { productId: "raspberry", packageId: "package-raspberry" }],
  ])("removes the link and records it when staff change the %s", async (_label, change) => {
    await openLinkedOrder();
    const updated = await updateManagerOrder(database, { orderId: "open", expectedVersion: 2, actor, ...change });
    expect(updated.reportingAssignmentId).toBeNull();
    expect((await reload("open")).reportingAssignmentId).toBeNull();
    const [audit] = await database.select().from(auditEntries).where(eq(auditEntries.action, "order.updated"));
    expect(JSON.parse(audit.detailsJson)).toMatchObject({ removedReportingAssignmentId: "blue-july" });
  });

  it("keeps the link when only contact details change", async () => {
    await openLinkedOrder();
    await updateManagerOrder(database, { orderId: "open", expectedVersion: 2, actor, customerName: "New Name" });
    expect((await reload("open")).reportingAssignmentId).toBe("blue-july");
  });
});

describe("selling a harvest again (#1248)", () => {
  afterEach(() => { vi.useRealTimers(); delete process.env.SHARED_SEASONS_ENFORCED; resetEnvForTests(); });

  it("keeps every order of the first days linked, unchanged and out of Review orders", async () => {
    process.env.SHARED_SEASONS_ENFORCED = "true";
    resetEnvForTests();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-08-02T09:00:00Z") });
    await database.insert(availability).values({ id: "july-10", shopId: SHOP, productId: "blueberry", seasonId: "blue-july", businessDate: "2027-07-10", capacityMl: 20_000, reservedMl: 2000, updatedAt: "2027-07-01" });
    await insertOrder("handed-over", { seasonId: "blue-july", fulfillmentDate: "2027-07-10", volumeMl: 2000, finalTotalCents: 2400 });
    await insertOrder("still-open", { seasonId: "blue-july", fulfillmentDate: "2027-07-31", status: "CONFIRMED" });
    await insertOrder("linked", { reportingAssignmentId: "blue-july", fulfillmentDate: "2027-07-20" });
    // The sign-in of this test's staff would have expired by August, so Review orders is read without its route.
    const review = async () => ({ waiting: await countOrdersToReview(database), counts: (await previewSeasonReconciliation(database, { group: "SUGGESTED", page: 1 })).counts });
    const before = { orders: await database.select().from(orders), july: await database.select().from(availability), review: await review() };

    await sellHarvestAgain(database, "summer", "blueberry", { assignmentId: "blue-july", expectedVersion: 1, capacityMl: 10_000, dates: ["2027-08-10", "2027-08-20"] }, "admin");

    expect(await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, "blue-july") })).toMatchObject({ startDate: "2027-07-01", endDate: "2027-08-20" });
    expect(await database.select().from(orders)).toEqual(before.orders);
    expect((await database.select().from(availability)).filter(({ businessDate }) => businessDate < "2027-08-01")).toEqual(before.july);
    expect(await review()).toEqual(before.review);
    expect(before.review.waiting).toEqual({ waiting: 0 });
  });
});

describe("reconciliation access", () => {
  it("needs the season link permission, which Admin and Manager have by default", async () => {
    await insertOrder("legacy");
    const body = { reason: "Checked", choices: [link("legacy", "blue-july")] };
    expect([(await waiting("")).status, (await waiting(cookies.staff)).status, (await waiting(cookies.granted)).status]).toEqual([401, 403, 200]);
    expect([(await preview("", "")).status, (await send(body, "")).status]).toEqual([401, 401]);
    expect(await preview("", cookies.staff)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    expect(await send(body, cookies.staff)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    expect((await reload("legacy")).reportingAssignmentId).toBeNull();
    expect((await send(body, cookies.granted)).status).toBe(200);
    expect(defaultPermissionsForRole("MANAGER")).toContain("orders.season_link");
  });

  it.each([
    ["no reason", { reason: " ", choices: [link("legacy", "blue-july")] }],
    ["no orders", { reason: "Checked", choices: [] }],
    ["a harvest without its reviewed version", { reason: "Checked", choices: [{ orderId: "legacy", expectedVersion: 1, assignmentId: "blue-july" }] }],
    ["the same order twice", { reason: "Checked", choices: [link("legacy", "blue-july"), link("legacy", null)] }],
    ["too many orders", { reason: "Checked", choices: Array.from({ length: 26 }, (_, index) => link(`order-${index}`, "blue-july")) }],
  ])("refuses a save with %s", async (_label, body) => {
    await insertOrder("legacy");
    expect(await send(body)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect((await reload("legacy")).version).toBe(1);
  });

  it("refuses an unknown group or page", async () => {
    for (const query of ["?group=ALL", "?page=0"]) expect(await preview(query)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
  });
});
