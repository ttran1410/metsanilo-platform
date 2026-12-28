import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { availability, harvestSeasons, orders, packages, products, seasons, shops } from "@/db/schema";
import type { DateOrdersEntry } from "@/app/admin/availability/dialogs/date-inspector-drawer";
import { filterInspectorOrdersForProduct } from "@/app/admin/availability/inspector-selection";
import { getAvailabilityWorkspace, getDaysInMonth, getPublicCatalog, getStartOfWeek, updateAvailability } from "@/domain/availability";
import { resetEnvForTests } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-availability-workspace-test-"));
let databaseUrl = "";
let database: Database;
let closeDatabase: () => void = () => {};
let testNumber = 0;

beforeEach(async () => {
  testNumber += 1;
  databaseUrl = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  process.env.SHOP_TIMEZONE = "Europe/Helsinki";
  resetEnvForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({
    id: "shop-main",
    slug: "main",
    nameFi: "Testikauppa",
    nameEn: "Test shop",
    timezone: "Europe/Helsinki",
    active: true,
    pickupNameFi: "Nouto",
    pickupNameEn: "Pickup",
    pickupAddress: "Osoite",
    pickupInstructionsFi: "Ohje",
    pickupInstructionsEn: "Instruction",
    pickupTime: "20:00",
  });
});

afterEach(() => {
  closeDatabase();
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("getAvailabilityWorkspace date anchoring", () => {
  it("returns exactly the requested window when startDate is provided", async () => {
    const workspace = await getAvailabilityWorkspace(database, { startDate: "2099-08-17", days: 7 });
    expect(workspace.dates).toHaveLength(7);
    expect(workspace.startDate).toBe("2099-08-17");
    expect(workspace.endDate).toBe("2099-08-23");
    expect(workspace.dates[workspace.dates.length - 1]).toBe("2099-08-23");
    expect(workspace.today).toBe(todayInTimezone("Europe/Helsinki"));
  });

  it("defaults to shop-timezone today when no options are given", async () => {
    const workspace = await getAvailabilityWorkspace(database);
    expect(workspace.startDate).toBe(workspace.today);
    expect(workspace.dates[0]).toBe(workspace.today);
  });

  it("accepts up to 60 requested days and rejects larger ranges", async () => {
    const workspace = await getAvailabilityWorkspace(database, { startDate: "2099-08-17", days: 60 });
    expect(workspace.dates).toHaveLength(60);
    await expect(getAvailabilityWorkspace(database, { startDate: "2099-08-17", days: 61 })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      status: 422,
    });
  });

  it("returns an anchored empty payload when the shop is missing", async () => {
    process.env.SHOP_ID = "shop-other";
    resetEnvForTests();
    const workspace = await getAvailabilityWorkspace(database);
    expect(workspace.dates).toHaveLength(0);
    expect(workspace.startDate).toBe(workspace.today);
    expect(workspace.today).toBe(todayInTimezone("Europe/Helsinki"));
  });
});

// #722: one row per product and day is the one staff act on, as checkout picks it.
describe("getAvailabilityWorkspace row masks", () => {
  const now = "2099-01-01T00:00:00.000Z";
  const harvest = (id: string, startDate: string, endDate: string) => ({ id, shopId: "shop-main", productId: "berry", sharedSeasonId: `season-${id}`, nameFi: id, nameEn: id, startDate, endDate, status: "ACTIVE" as const, createdAt: now, updatedAt: now });
  const day = (id: string, businessDate: string, seasonId: string | null) => ({ id, shopId: "shop-main", productId: "berry", businessDate, seasonId, capacityMl: 50000, reservedMl: 0, updatedAt: now });

  beforeEach(async () => {
    await database.insert(products).values({ id: "berry", shopId: "shop-main", code: "BERRY", slug: "berry", nameFi: "Marja", nameEn: "Berry", availableFrom: "2099-08-01", availableThrough: "2099-08-31", active: true });
    await database.insert(packages).values({ id: "pack", shopId: "shop-main", productId: "berry", labelFi: "5 L", labelEn: "5 L", volumeMl: 5000, priceCents: 4000, active: true });
    await database.insert(seasons).values(["early", "late"].map((id) => ({ id: `season-${id}`, shopId: "shop-main", nameFi: id, nameEn: id, startDate: "2099-08-01", endDate: "2099-08-31", status: "ACTIVE" as const, createdAt: now, updatedAt: now })));
    await database.insert(harvestSeasons).values([harvest("early", "2099-08-10", "2099-08-12"), harvest("late", "2099-08-12", "2099-08-14")]);
    await database.insert(availability).values([
      day("a-old-10", "2099-08-10", null), day("z-early-10", "2099-08-10", "early"),
      day("a-early-13", "2099-08-13", "early"), day("m-old-13", "2099-08-13", null), day("z-late-13", "2099-08-13", "late"),
      day("old-11", "2099-08-11", null),
      day("early-12", "2099-08-12", "early"), day("late-12", "2099-08-12", "late"),
      day("old-15", "2099-08-15", null), day("late-16", "2099-08-16", "late"),
    ]);
  });

  it("keeps ended orders in the day's list but out of its counts, litres and revenue (#795)", async () => {
    await database.insert(products).values({ id: "other", shopId: "shop-main", code: "OTHER", slug: "other", nameFi: "Toinen", nameEn: "Other", availableFrom: "2099-08-01", availableThrough: "2099-08-31", active: true });
    await database.insert(packages).values({ id: "pack-other", shopId: "shop-main", productId: "other", labelFi: "5 L", labelEn: "5 L", volumeMl: 5000, priceCents: 4000, active: true });
    const order = (id: string, status: typeof orders.$inferInsert.status, volumeMl: number, values: Partial<typeof orders.$inferInsert> = {}) => ({
      id, shopId: "shop-main", publicReference: id, idempotencyKey: id, productId: "berry", packageId: "pack", seasonId: "early", productNameFi: "Marja", productNameEn: "Berry", packageLabelFi: "5 L", packageLabelEn: "5 L",
      quantity: 1, volumeMl, itemSubtotalCents: volumeMl, fulfillmentDate: "2099-08-10", fulfillmentMethod: "PICKUP" as const, customerName: "Aino", locale: "fi" as const, status, createdAt: now, updatedAt: now, ...values,
    });
    const delivery = { fulfillmentMethod: "DELIVERY" as const };
    await database.insert(orders).values([
      order("open", "CONFIRMED", 1000), order("picked-up", "PICKED_UP", 2000), order("refunded", "REFUNDED", 4000), order("delivered", "DELIVERED", 8000, { ...delivery, finalTotalCents: 9000 }),
      ...(["CANCELLED", "CANCELLED_BY_CUSTOMER", "CUSTOMER_DECLINED", "REJECTED", "NO_SHOW"] as const).flatMap((status) => [order(`${status}-p`, status, 100000), order(`${status}-d`, status, 100000, delivery)]),
      order("other-product", "NEW", 16000, { productId: "other", packageId: "pack-other", seasonId: null }),
    ]);
    const day = async (options: object, canReadOrders = true) => ((await getAvailabilityWorkspace(database, { startDate: "2099-08-10", days: 1, canReadOrders, ...options })).ordersByDate as Record<string, DateOrdersEntry>)["2099-08-10"];
    const berry = { pickupCount: 3, pickupVolumeMl: 7000, deliveryCount: 1, deliveryVolumeMl: 8000, totalRevenueCents: 16000 };

    const all = await day({});
    expect(all).toMatchObject({ ...berry, pickupCount: 4, pickupVolumeMl: 23000, totalRevenueCents: 32000 });
    expect(all.orders).toHaveLength(15);
    for (const filter of [{ productId: "berry" }, { sharedSeasonId: "season-early" }]) {
      const filtered = await day(filter);
      expect(filtered, JSON.stringify(filter)).toMatchObject(berry);
      expect(filtered.orders).toHaveLength(14);
    }
    const hidden = await day({ productId: "berry" }, false);
    expect(hidden).toMatchObject({ ...berry, totalRevenueCents: null });
    expect(filterInspectorOrdersForProduct(all, "berry")).toMatchObject(berry);
    expect(filterInspectorOrdersForProduct(await day({}, false), "berry")).toMatchObject({ ...berry, totalRevenueCents: null });
  });

  it("masks every row except the covering harvest's, or the old row of a day without a harvest", async () => {
    for (const enforced of ["false", "true"]) {
      process.env.SHARED_SEASONS_ENFORCED = enforced;
      resetEnvForTests();
      const { rows } = await getAvailabilityWorkspace(database, { startDate: "2099-08-10", days: 7 });
      expect(Object.fromEntries(rows.map((row) => [row.availability.id, row.mask]))).toEqual({
        "a-old-10": "HARVEST_COVERS", "z-early-10": null,
        "a-early-13": "HARVEST_COVERS", "m-old-13": "HARVEST_COVERS", "z-late-13": null,
        "old-11": "HARVEST_COVERS",
        "early-12": "AMBIGUOUS", "late-12": "AMBIGUOUS",
        "old-15": null, "late-16": "OUTSIDE_HARVEST",
      });
    }
    delete process.env.SHARED_SEASONS_ENFORCED;
  });

  it("closes the day for customers when the unmasked row is frozen", async () => {
    const onSale = async () => (await getPublicCatalog(database))!.rows.some(({ availability: row }) => row?.businessDate === "2099-08-10" && row.acceptsOrders && !row.manualSoldOut);
    const { rows } = await getAvailabilityWorkspace(database, { startDate: "2099-08-10", days: 1 });
    const target = rows.find((row) => row.mask === null)!.availability;
    expect(await onSale()).toBe(true);
    await updateAvailability(database, { id: target.id, expectedVersion: target.version, operation: "SOLD_OUT", manualSoldOut: true, soldOutReason: "Rain" });
    expect(await onSale()).toBe(false);
  });
});

describe("availability calendar helpers", () => {
  it("anchors weeks on Monday", () => {
    expect(getStartOfWeek("2026-08-21")).toBe("2026-08-17");
    expect(getStartOfWeek("2026-08-17")).toBe("2026-08-17");
    expect(getStartOfWeek("2026-08-23")).toBe("2026-08-17");
  });

  it("counts calendar days per month", () => {
    expect(getDaysInMonth("2026-08-01")).toBe(31);
    expect(getDaysInMonth("2026-02-01")).toBe(28);
    expect(getDaysInMonth("2028-02-01")).toBe(29);
  });
});
