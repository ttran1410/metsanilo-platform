import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { customers, harvestSeasons, orders, packages, products, seasons, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { GET as getProfile } from "@/app/api/admin/customers/[id]/route";
import { listCustomers } from "@/domain/customers";
import { CAPACITY_RELEASING_STATUSES } from "@/domain/order-transitions";
import { getReport } from "@/domain/reports";
import { applySeasonReconciliation } from "@/domain/season-reconciliation";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #487: the customer timeline groups orders by shared season, through the profile route.
const SHOP = "shop-main";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-customer-timeline-test-"));
let database: Database;
let closeDatabase = () => {};
let cookie = "";
let testNumber = 0;
const now = "2027-01-01T00:00:00.000Z";

type Group = { sharedSeasonId: string | null; orderCount: number; fulfilledMl: number; orders: Array<{ id: string }> };
async function profile(id = "aino") {
  const response = await getProfile(new Request(`http://localhost/api/admin/customers/${id}`, { headers: { cookie } }), { params: Promise.resolve({ id }) });
  expect(response.status).toBe(200);
  return (await response.json()).data;
}
const summary = (groups: Group[]) => groups.map((group) => [group.sharedSeasonId, group.orderCount, group.fulfilledMl, group.orders.map((order) => order.id)]);

async function insertOrder(id: string, values: Partial<typeof orders.$inferInsert> = {}) {
  const productId = values.productId ?? "blue";
  await database.insert(orders).values({
    id, shopId: SHOP, publicReference: id, idempotencyKey: id, productId, packageId: `package-${productId}`, customerId: "aino", seasonId: null,
    productNameFi: productId, productNameEn: productId, packageLabelFi: "1 l", packageLabelEn: "1 l", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000,
    fulfillmentDate: "2027-07-10", fulfillmentMethod: "PICKUP", customerName: "Aino", locale: "fi", status: "PICKED_UP", createdAt: now, updatedAt: now, ...values,
  });
}

beforeEach(async () => {
  testNumber += 1;
  const url = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  for (const id of [SHOP, "shop-other"]) await database.insert(shops).values({ id, slug: id, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  for (const [id, shopId] of [["blue", SHOP], ["rasp", SHOP], ["foreign", "shop-other"]]) {
    await database.insert(products).values({ id, shopId, code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2027-06-01", availableThrough: "2027-09-30" });
    await database.insert(packages).values({ id: `package-${id}`, shopId, productId: id, labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
  }
  await database.insert(customers).values({ id: "aino", shopId: SHOP, name: "Aino", createdAt: now, updatedAt: now });
  const season = (id: string, startDate: string, endDate: string, archivedAt: string | null = null) => ({ id, shopId: SHOP, nameFi: "Kausi", nameEn: "Season", startDate, endDate, archivedAt, createdAt: now, updatedAt: now });
  // Same names, two in one year, two starting the same day, and one that crosses the year.
  await database.insert(seasons).values([season("s-early", "2027-06-01", "2027-07-31"), season("s-late-b", "2027-08-01", "2027-09-30"), season("s-late-a", "2027-08-01", "2027-08-31"), season("s-winter", "2026-11-01", "2027-02-28", now)]);
  const harvest = (id: string, productId: string, sharedSeasonId: string | null, startDate: string, endDate: string) => ({ id, shopId: SHOP, productId, sharedSeasonId, nameFi: id, nameEn: id, startDate, endDate, createdAt: now, updatedAt: now });
  await database.insert(harvestSeasons).values([
    harvest("blue-early", "blue", "s-early", "2027-07-01", "2027-07-31"), harvest("rasp-early", "rasp", "s-early", "2027-07-01", "2027-07-31"),
    harvest("blue-late", "blue", "s-late-b", "2027-08-01", "2027-08-31"), harvest("rasp-late", "rasp", "s-late-a", "2027-08-01", "2027-08-31"),
    harvest("blue-winter", "blue", "s-winter", "2026-12-01", "2027-01-31"), harvest("blue-unmapped", "blue", null, "2027-09-01", "2027-09-10"),
  ]);
  cookie = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "admin@example.com", password: "Valid!pass123", role: "ADMIN", id: "admin" })).headers.get("cookie")!;
});
afterEach(() => closeDatabase());
afterAll(() => {
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

describe("customer timeline by season", () => {
  it("groups by season identity in a stable order, combines berries, and counts only fulfilled litres", async () => {
    await insertOrder("blue-5l", { seasonId: "blue-early", volumeMl: 5000, status: "DELIVERED" });
    await insertOrder("rasp-3l", { seasonId: "rasp-early", productId: "rasp", volumeMl: 3000, fulfillmentDate: "2027-07-12" });
    await insertOrder("open", { seasonId: "blue-early", status: "CONFIRMED", createdAt: "2027-01-02T00:00:00.000Z" });
    // Newest, so its season is read first and only the ID can put it after the other one starting that day.
    await insertOrder("cancelled", { seasonId: "blue-late", status: "CANCELLED", fulfillmentDate: "2027-08-02", createdAt: "2027-01-03T00:00:00.000Z" });
    await insertOrder("no-show", { seasonId: "rasp-late", productId: "rasp", status: "NO_SHOW", fulfillmentDate: "2027-08-02" });
    await insertOrder("winter", { seasonId: "blue-winter", fulfillmentDate: "2027-01-05" });
    await insertOrder("manual", { historicalEntry: true, fulfillmentDate: "2027-12-30" });
    await insertOrder("unmapped", { seasonId: "blue-unmapped", fulfillmentDate: "2027-09-02" });
    await insertOrder("other-customer", { customerId: null, seasonId: "blue-early" });
    await insertOrder("other-shop", { shopId: "shop-other", productId: "foreign" });

    const data = await profile();
    expect(summary(data.timelineBySeason)).toEqual([
      ["s-late-a", 1, 0, ["no-show"]],
      ["s-late-b", 1, 0, ["cancelled"]],
      ["s-early", 3, 8000, ["rasp-3l", "open", "blue-5l"]],
      ["s-winter", 1, 1000, ["winter"]],
      [null, 2, 2000, ["manual", "unmapped"]],
    ]);
    expect(data.timelineBySeason[3]).toMatchObject({ nameFi: "Kausi", nameEn: "Season", startDate: "2026-11-01", endDate: "2027-02-28", archivedAt: now });
    expect(data.orders).toHaveLength(8);
    // Lifetime metrics keep their own rule: every order that was not cancelled, rejected or missed.
    expect(data.metrics).toMatchObject({ totalOrders: 8, completedOrders: 6, lifetimeLitres: 12000 });
  });

  it.each([101, 1000])("covers all %i orders of a customer, so an old season shows and totals match Reports (#756)", async (total) => {
    const at = (index: number) => new Date(Date.parse(now) + index * 60_000).toISOString();
    // The oldest order is a delivery from before seasons, linked by review; every tenth later one was cancelled.
    await insertOrder("oldest", { historicalEntry: true, volumeMl: 4000, status: "DELIVERED", reportingAssignmentId: "blue-late", fulfillmentDate: "2027-08-05" });
    const template = (await database.query.orders.findFirst())!;
    const later = Array.from({ length: total - 1 }, (_, index) => ({
      ...template, id: `o-${index}`, publicReference: `o-${index}`, idempotencyKey: `o-${index}`, historicalEntry: false, volumeMl: 1000, reportingAssignmentId: null, fulfillmentDate: "2027-07-10",
      seasonId: index === 0 ? null : "blue-early", status: index % 10 === 1 ? "CANCELLED" as const : "PICKED_UP" as const, createdAt: at(index + 1),
    }));
    for (let start = 0; start < later.length; start += 100) await database.insert(orders).values(later.slice(start, start + 100));
    await insertOrder("other-shop", { shopId: "shop-other", productId: "foreign" });

    const data = await profile();
    const groups: Group[] = data.timelineBySeason;
    const cancelled = later.filter((order) => order.status === "CANCELLED").length;
    expect(groups.map((group) => [group.sharedSeasonId, group.orderCount, group.fulfilledMl])).toEqual([["s-late-b", 1, 4000], ["s-early", total - 2, (total - 2 - cancelled) * 1000], [null, 1, 1000]]);
    expect(new Set(groups.flatMap((group) => group.orders.map((order) => order.id))).size).toBe(total);
    for (const group of groups.slice(0, 2)) {
      expect((await getReport(database, { from: "", to: "", sharedSeasonId: group.sharedSeasonId! })).sales.fulfilledLitresMl).toBe(group.fulfilledMl);
    }
    expect(data.metrics).toMatchObject({ totalOrders: total, lifetimeLitres: 4000 + (total - 1 - cancelled) * 1000 });
  });

  it("never shows a season of another shop, even through a corrupt order link", async () => {
    await database.insert(seasons).values({ id: "s-foreign", shopId: "shop-other", nameFi: "Muu", nameEn: "Other", startDate: "2027-06-01", endDate: "2027-08-31", createdAt: now, updatedAt: now });
    await database.insert(harvestSeasons).values({ id: "foreign-harvest", shopId: "shop-other", productId: "foreign", sharedSeasonId: "s-foreign", nameFi: "f", nameEn: "f", startDate: "2027-07-01", endDate: "2027-07-31", createdAt: now, updatedAt: now });
    // The database refuses this link since 0053; a row stored before it would still be there.
    await database.run(sql`DROP TRIGGER orders_season_consistent_insert`);
    await insertOrder("corrupt", { seasonId: "foreign-harvest" });
    expect(summary((await profile()).timelineBySeason)).toEqual([[null, 1, 1000, ["corrupt"]]]);
  });

  it("follows a reviewed link over the original harvest, and back when it is removed", async () => {
    await insertOrder("manual", { historicalEntry: true, volumeMl: 4000 });
    await insertOrder("moved", { seasonId: "blue-early", reportingAssignmentId: "blue-late", fulfillmentDate: "2027-08-02" });
    expect(summary((await profile()).timelineBySeason)).toEqual([["s-late-b", 1, 1000, ["moved"]], [null, 1, 4000, ["manual"]]]);

    await applySeasonReconciliation(database, { reason: "Delivery list", choices: [{ orderId: "manual", expectedVersion: 1, assignmentId: "blue-early", assignmentVersion: 1 }, { orderId: "moved", expectedVersion: 1, assignmentId: null }] }, "admin@example.com");
    expect(summary((await profile()).timelineBySeason)).toEqual([["s-early", 2, 5000, ["moved", "manual"]]]);
  });
});

// #719: the profile and the list used their own status lists, which missed customer-cancelled orders.
describe("customer totals", () => {
  async function totals() {
    const data = await profile();
    const listed = (await listCustomers(database)).items.find((item) => item.id === "aino")!.metrics;
    expect(data.metrics).toMatchObject(listed);
    return { metrics: listed, orders: data.orders as unknown[] };
  }

  it.each(CAPACITY_RELEASING_STATUSES)("leaves a %s order out of the totals and keeps it in the history", async (status) => {
    await insertOrder("ended", { status, volumeMl: 20000, itemSubtotalCents: 20000 });
    const missed = status === "NO_SHOW";
    const { metrics, orders: history } = await totals();
    expect(metrics).toMatchObject({ totalOrders: 1, completedOrders: 0, lifetimeLitres: 0, totalSpendCents: 0, isVip: false, lastFulfillmentDate: null, noShowCount: missed ? 1 : 0, reliabilityRatePercent: missed ? 0 : 100 });
    expect(history).toHaveLength(1);
  });

  it("counts open, fulfilled and refunded orders, and ignores a larger customer-cancelled delivery and other shops", async () => {
    await insertOrder("pickup", { volumeMl: 10000, itemSubtotalCents: 9000, finalTotalCents: 8000 });
    await insertOrder("open", { volumeMl: 2000, itemSubtotalCents: 2000, status: "CONFIRMED" });
    await insertOrder("refunded", { volumeMl: 3000, itemSubtotalCents: 3000, status: "REFUNDED" });
    for (const id of ["cancelled-1", "cancelled-2", "cancelled-3", "cancelled-4"]) await insertOrder(id, { volumeMl: 20000, itemSubtotalCents: 20000, status: "CANCELLED_BY_CUSTOMER", fulfillmentMethod: "DELIVERY" });
    await insertOrder("no-show", { status: "NO_SHOW" });
    await insertOrder("other-shop", { shopId: "shop-other", productId: "foreign", volumeMl: 50000 });
    expect((await totals()).metrics).toMatchObject({ totalOrders: 8, completedOrders: 3, lifetimeLitres: 15000, totalSpendCents: 13000, isVip: false, preferredMethod: "PICKUP", noShowCount: 1, reliabilityRatePercent: 75 });
  });

  it("shows the newest order's method in the list and the profile when pickups and deliveries are equal", async () => {
    await insertOrder("old-pickup");
    await insertOrder("new-delivery", { fulfillmentMethod: "DELIVERY", status: "DELIVERED", fulfillmentDate: "2027-07-20", createdAt: "2027-01-02T00:00:00.000Z" });
    expect((await totals()).metrics).toMatchObject({ preferredMethod: "DELIVERY", lastFulfillmentDate: "2027-07-20" });
  });
});
