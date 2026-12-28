import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { filterInspectorOrdersForProduct } from "@/app/admin/availability/inspector-selection";
import type { DateOrdersEntry } from "@/app/admin/availability/dialogs/date-inspector-drawer";
import { createDatabaseConnection, type Database } from "@/db/client";
import { customers, harvestSeasons, orderPayments, orders, packages, products, seasons, shops } from "@/db/schema";
import { getAvailabilityWorkspace } from "@/domain/availability";
import { getCustomerProfile, listCustomers } from "@/domain/customers";
import { getDashboard } from "@/domain/dashboard";
import { recordRefund } from "@/domain/orders";
import { getReport } from "@/domain/reports";
import { loadHarvestOrders } from "@/domain/season-reporting";
import { resetEnvForTests } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";

// ADR-0022: a handed-over order keeps its litres after a refund, and only the money the shop kept counts, on every screen.
const directory = mkdtempSync(join(tmpdir(), "metsanilo-refunded-totals-"));
const SHOP = "shop-main";
const today = todayInTimezone("Europe/Helsinki");
const now = new Date().toISOString();
let database: Database;
let closeDatabase = () => {};

const order = (id: string, total: number, values: Partial<typeof orders.$inferInsert> = {}): typeof orders.$inferInsert => ({
  id, shopId: SHOP, publicReference: id, idempotencyKey: id, productId: "berry", packageId: "pack", customerId: "aino", seasonId: "harvest", productNameFi: "Marja", productNameEn: "Berry", packageLabelFi: "1 l", packageLabelEn: "1 l",
  quantity: 1, volumeMl: 1000, itemSubtotalCents: total, finalTotalCents: total, fulfillmentDate: today, fulfillmentMethod: "PICKUP", customerName: "Aino", locale: "fi", status: "PICKED_UP", completedAt: now, createdAt: now, updatedAt: now, ...values,
});
const payment = (orderId: string, amountCents: number) => ({ id: `pay-${orderId}`, shopId: SHOP, orderId, amountCents, kind: "PAYMENT" as const, method: "CASH" as const, recordedAt: now, actor: "admin" });

beforeAll(async () => {
  const url = `file:${join(directory, "test.db")}`;
  Object.assign(process.env, { TURSO_DATABASE_URL: url, SHOP_ID: SHOP });
  resetEnvForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: "main", nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  await database.insert(products).values({ id: "berry", shopId: SHOP, code: "B", slug: "b", nameFi: "Marja", nameEn: "Berry", availableFrom: "2020-01-01", availableThrough: "2099-12-31" });
  await database.insert(packages).values({ id: "pack", shopId: SHOP, productId: "berry", labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
  await database.insert(customers).values({ id: "aino", shopId: SHOP, name: "Aino", createdAt: now, updatedAt: now });
  await database.insert(seasons).values({ id: "season", shopId: SHOP, nameFi: "Kausi", nameEn: "Season", startDate: "2020-01-01", endDate: "2099-12-31", status: "ACTIVE", createdAt: now, updatedAt: now });
  await database.insert(harvestSeasons).values({ id: "harvest", shopId: SHOP, productId: "berry", sharedSeasonId: "season", nameFi: "Sato", nameEn: "Harvest", startDate: "2020-01-01", endDate: "2099-12-31", status: "ACTIVE", createdAt: now, updatedAt: now });
  await database.insert(orders).values([
    order("kept", 1000),
    order("part", 2000, { volumeMl: 2000 }),
    // 500 of the 4,500 is the delivery fee.
    order("full", 4500, { volumeMl: 4000, itemSubtotalCents: 4000, deliveryFeeCents: 500, fulfillmentMethod: "DELIVERY", status: "DELIVERED" }),
    // Paid only half of 8,000 and got all of it back, so the shop kept nothing.
    order("half-paid", 8000, { volumeMl: 8000 }),
    // Marked refunded without a refund record, which the status command still allows (#768).
    order("marked", 16000, { volumeMl: 16000, status: "REFUNDED" }),
  ]);
  await database.insert(orderPayments).values([payment("kept", 1000), payment("part", 2000), payment("full", 4500), payment("half-paid", 4000)]);
  for (const [orderId, amountCents] of [["part", 300], ["part", 200], ["full", 4500], ["half-paid", 4000]] as const) await recordRefund(database, { idempotencyKey: crypto.randomUUID(), orderId, amountCents, method: "CASH", reason: "Bad berries", actor: "admin" });
});
afterAll(() => {
  closeDatabase();
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

const LITRES = 31000;
const KEPT = 1000 + 1500;

describe("refunded orders keep their litres and lose their money", () => {
  it("in the sales and customer reports, by dates and by season", async () => {
    for (const filters of [{ from: today, to: today }, { from: "", to: "", sharedSeasonId: "season" }]) {
      const { sales, customers: health, payments } = await getReport(database, filters);
      expect(sales).toMatchObject({ fulfilledOrders: 5, fulfilledLitresMl: LITRES, fulfilledSalesCents: KEPT, averageOrderValueCents: KEPT / 5, deliveryFeeCents: 0 });
      expect(sales.timeline).toEqual([{ date: today, orders: 5, litres: LITRES, salesCents: KEPT, deliveryCents: 0 }]);
      expect(sales.productMix).toMatchObject([{ litres: LITRES, salesCents: KEPT }]);
      expect(health.groups).toMatchObject([{ key: "aino", orders: 5, litres: LITRES, salesCents: KEPT }]);
      // The payment report still shows both movements.
      expect(payments).toMatchObject({ recordedPaymentsCents: 11500, refundsCents: 9000, netCashCents: 2500 });
    }
  });

  it("in the customer list, the profile and its season", async () => {
    const totals = { completedOrders: 5, lifetimeLitres: LITRES, totalSpendCents: KEPT };
    expect((await listCustomers(database)).items[0].metrics).toMatchObject(totals);
    const profile = (await getCustomerProfile(database, "aino"))!;
    expect(profile.metrics).toMatchObject(totals);
    // Staff without payment access may read a profile, so it never says what one order was refunded.
    expect(profile.orders[0]).not.toHaveProperty("revenueCents");
    expect(profile.timelineBySeason).toMatchObject([{ sharedSeasonId: "season", fulfilledMl: LITRES }]);
  });

  it("in Availability, for all products and one, with the order's own price unchanged", async () => {
    const day = async (options = {}) => ((await getAvailabilityWorkspace(database, { startDate: today, days: 1, ...options })).ordersByDate as Record<string, DateOrdersEntry>)[today];
    const expected = { pickupVolumeMl: 27000, deliveryVolumeMl: 4000, totalRevenueCents: KEPT };
    const all = await day();
    expect(all).toMatchObject(expected);
    expect(await day({ productId: "berry" })).toMatchObject(expected);
    expect(filterInspectorOrdersForProduct(all, "berry")).toMatchObject(expected);
    expect(all.orders.find((item) => item.id === "full")!.priceCents).toBe(4500);
    expect(await day({ canReadOrders: false })).toMatchObject({ totalRevenueCents: null, productRevenueCents: {} });
  });

  it("in the season's progress and on the dashboard", async () => {
    expect((await loadHarvestOrders(database, ["harvest"]))("harvest")).toEqual({ orderCount: 5, orderedVolumeMl: LITRES, fulfilledVolumeMl: LITRES });
    const { funnel, financials } = await getDashboard(database, { actorId: "admin", canReadNotifications: false, canReadOrders: true, canReadPayments: true, canReadSales: true });
    expect(funnel.done).toEqual({ count: 5, volumeLitres: 31 });
    expect(financials).toMatchObject({ fulfilledSalesCents: KEPT, fulfilledLitres: 31, grossBookedCents: KEPT, collectedCents: KEPT, outstandingCents: 0 });
  });
});
