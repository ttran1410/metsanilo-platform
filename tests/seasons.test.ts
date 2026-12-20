import { beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { db } from "@/db/client";
import { auditEntries, availability, orders, packages, products, harvestSeasons, shops } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  createHarvestSeason,
  deleteHarvestSeason,
  extendHarvestSeason,
  getActiveHarvestSeason,
  listHarvestSeasons,
  updateHarvestSeason,
  cloneHarvestSeason,
} from "@/domain/seasons";
import {
  deleteAdminSeason,
  extendAdminSeason,
  updateAdminSeason,
} from "@/domain/admin-season-actions";
import { getAvailabilityWorkspace } from "@/domain/availability";
import { env } from "@/lib/env";

describe("Multi-Harvest Seasons Domain Logic", () => {
  const testSuffix = Date.now();
  const testProductId = `test-product-blueberry-${testSuffix}`;

  beforeEach(async () => {
    const { SHOP_ID } = env();
    const database = db();
    const otherProductId = `test-product-raspberry-${testSuffix}`;
    await migrate(database, { migrationsFolder: "./drizzle" });

    await database.insert(shops).values({
      id: SHOP_ID,
      slug: "metsanilo",
      nameFi: "Metsänilo",
      nameEn: "Metsänilo",
      timezone: "Europe/Helsinki",
      active: true,
      pickupNameFi: "Varasto",
      pickupNameEn: "Warehouse",
      pickupAddress: "Helsinki",
      pickupInstructionsFi: "Tule perälle",
      pickupInstructionsEn: "Come to back",
      pickupTime: "20:00",
      contactPhone: "0401234567",
      contactEmail: "info@metsanilo.fi",
      contactHours: "09-17",
    }).onConflictDoNothing();

    // Clean only this fixture. Other tables may legitimately reference products.
    await database.delete(orders).where(eq(orders.productId, testProductId));
    await database.delete(packages).where(eq(packages.productId, testProductId));
    await database.delete(availability).where(eq(availability.productId, testProductId));
    await database.delete(harvestSeasons).where(eq(harvestSeasons.productId, testProductId));
    await database.delete(products).where(eq(products.id, testProductId));
    await database.delete(availability).where(eq(availability.productId, otherProductId));
    await database.delete(harvestSeasons).where(eq(harvestSeasons.productId, otherProductId));
    await database.delete(products).where(eq(products.id, otherProductId));

    await database.insert(products).values({
      id: testProductId,
      shopId: SHOP_ID,
      code: `MUSTIKKA-${testSuffix}`,
      slug: `mustikka-${testSuffix}`,
      nameFi: "Metsämustikka",
      nameEn: "Wild Blueberry",
      availableFrom: "2026-07-01",
      availableThrough: "2026-08-31",
      active: true,
    });
  });

  it("creates a new harvest season and lists seasons for product", async () => {
    const season = await createHarvestSeason(
      db(),
      {
        productId: testProductId,
        nameFi: "Kesä 2026 Satokausi",
        nameEn: "Summer 2026 Harvest",
        startDate: "2026-07-01",
        endDate: "2026-08-31",
        notes: "Excellent berry yield expected",
      },
      "admin@metsanilo.fi"
    );

    expect(season.id).toBeDefined();
    expect(season.nameEn).toBe("Summer 2026 Harvest");
    expect(season.startDate).toBe("2026-07-01");

    const allSeasons = await listHarvestSeasons(db(), testProductId);
    expect(allSeasons.length).toBe(1);
    expect(allSeasons[0].nameFi).toBe("Kesä 2026 Satokausi");
  });

  it("extends a harvest season by +7 days", async () => {
    const season = await createHarvestSeason(db(), {
      productId: testProductId,
      nameFi: "Kesä 2026",
      nameEn: "Summer 2026",
      startDate: "2026-07-01",
      endDate: "2026-08-31",
    });

    const extended = await extendHarvestSeason(db(), season.id, testProductId, 7, "admin@metsanilo.fi");
    expect(extended.endDate).toBe("2026-09-07");

    const activeSeason = await getActiveHarvestSeason(db(), testProductId);
    expect(activeSeason?.endDate).toBe("2026-09-07");
  });

  it("updates and deletes a harvest season", async () => {
    const season = await createHarvestSeason(db(), {
      productId: testProductId,
      nameFi: "Syksy 2026",
      nameEn: "Autumn 2026",
      startDate: "2026-09-01",
      endDate: "2026-09-30",
    });

    const updated = await updateHarvestSeason(db(), season.id, testProductId, { nameEn: "Autumn 2026 Extended" });
    expect(updated.nameEn).toBe("Autumn 2026 Extended");

    await db().insert(availability).values({
      id: "season-delete-availability",
      shopId: env().SHOP_ID,
      productId: testProductId,
      seasonId: season.id,
      businessDate: "2026-09-10",
      capacityMl: 10000,
      reservedMl: 0,
      updatedAt: new Date().toISOString(),
    });
    // Planned capacity, even unreserved, keeps the season (#478): staff clear it first or archive.
    await expect(deleteHarvestSeason(db(), season.id, testProductId, "admin@metsanilo.fi"))
      .rejects.toMatchObject({ code: "SEASON_IN_USE", status: 409, fieldErrors: { availabilityId: "season-delete-availability" } });
    expect(await listHarvestSeasons(db(), testProductId)).toHaveLength(1);

    await db().delete(availability).where(eq(availability.id, "season-delete-availability"));
    await deleteHarvestSeason(db(), season.id, testProductId, "admin@metsanilo.fi");
    const remaining = await listHarvestSeasons(db(), testProductId);
    expect(remaining.length).toBe(0);
    expect(await db().select().from(auditEntries).where(eq(auditEntries.entityId, season.id)))
      .toEqual(expect.arrayContaining([expect.objectContaining({ action: "harvest_season.deleted" })]));
  });

  it("preserves historical orders and rolls back season deletion when orders reference it", async () => {
    const database = db();
    const season = await createHarvestSeason(database, {
      productId: testProductId,
      nameFi: "Kesä 2026",
      nameEn: "Summer 2026",
      startDate: "2026-07-01",
      endDate: "2026-08-31",
    });
    await database.insert(packages).values({
      id: "season-delete-package",
      shopId: env().SHOP_ID,
      productId: testProductId,
      labelFi: "1 l",
      labelEn: "1 l",
      volumeMl: 1000,
      priceCents: 1000,
    });
    await database.insert(availability).values({
      id: "season-delete-order-availability",
      shopId: env().SHOP_ID,
      productId: testProductId,
      seasonId: season.id,
      businessDate: "2026-08-13",
      capacityMl: 5000,
      reservedMl: 0,
      updatedAt: new Date().toISOString(),
    });
    await database.insert(orders).values({
      id: "season-delete-order",
      shopId: env().SHOP_ID,
      publicReference: "SEASON-DELETE-ORDER",
      idempotencyKey: "season-delete-order-key",
      productId: testProductId,
      packageId: "season-delete-package",
      seasonId: season.id,
      productNameFi: "Mustikka",
      productNameEn: "Blueberry",
      packageLabelFi: "1 l",
      packageLabelEn: "1 l",
      quantity: 1,
      volumeMl: 1000,
      itemSubtotalCents: 1000,
      fulfillmentDate: "2026-08-13",
      fulfillmentMethod: "PICKUP",
      customerName: "Test customer",
      locale: "fi",
      status: "PICKED_UP",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await expect(deleteHarvestSeason(database, season.id, testProductId, "admin@metsanilo.fi"))
      .rejects.toMatchObject({ code: "SEASON_IN_USE", status: 409 });

    expect(await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, season.id) })).toBeDefined();
    expect(await database.query.orders.findFirst({ where: eq(orders.id, "season-delete-order") }))
      .toMatchObject({ seasonId: season.id });
    expect(await database.query.availability.findFirst({ where: eq(availability.id, "season-delete-order-availability") }))
      .toBeDefined();
    expect((await database.select().from(auditEntries).where(eq(auditEntries.entityId, season.id)))
      .some((entry) => entry.action === "harvest_season.deleted")).toBe(false);
  });

  it("blocks deletion when season availability still has reserved capacity", async () => {
    const database = db();
    const season = await createHarvestSeason(database, {
      productId: testProductId,
      nameFi: "Kesä 2026",
      nameEn: "Summer 2026",
      startDate: "2026-07-01",
      endDate: "2026-08-31",
    });
    await database.insert(availability).values({
      id: "season-delete-reserved-availability",
      shopId: env().SHOP_ID,
      productId: testProductId,
      seasonId: season.id,
      businessDate: "2026-08-14",
      capacityMl: 5000,
      reservedMl: 1000,
      updatedAt: new Date().toISOString(),
    });

    await expect(deleteHarvestSeason(database, season.id, testProductId, "admin@metsanilo.fi"))
      .rejects.toMatchObject({ code: "SEASON_IN_USE", status: 409 });

    expect(await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, season.id) })).toBeDefined();
    expect(await database.query.availability.findFirst({ where: eq(availability.id, "season-delete-reserved-availability") }))
      .toMatchObject({ reservedMl: 1000 });
  });

  it("scopes update, extend, and delete to the requested product", async () => {
    const otherProductId = `test-product-raspberry-${testSuffix}`;
    const database = db();
    const { SHOP_ID } = env();
    await database.insert(products).values({
      id: otherProductId,
      shopId: SHOP_ID,
      code: `VADELMA-${testSuffix}`,
      slug: `vadelma-${testSuffix}`,
      nameFi: "Vadelma",
      nameEn: "Raspberry",
      availableFrom: "2026-07-01",
      availableThrough: "2026-08-31",
      active: true,
    });
    const season = await createHarvestSeason(database, {
      productId: testProductId,
      nameFi: "Kesä 2026",
      nameEn: "Summer 2026",
      startDate: "2026-07-01",
      endDate: "2026-08-31",
    });
    const context = {
      actor: { id: "admin", role: "ADMIN" as const, shopId: SHOP_ID, email: "admin@metsanilo.fi" },
      shop: { id: SHOP_ID },
    };

    await expect(updateAdminSeason(database, context, season.id, otherProductId, { nameEn: "Wrong product" }))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(extendAdminSeason(database, context, season.id, otherProductId, 7))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(deleteAdminSeason(database, context, season.id, otherProductId))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(updateAdminSeason(database, context, "", testProductId, { nameEn: "Missing season" }))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(extendAdminSeason(database, context, "", testProductId, 7))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(deleteAdminSeason(database, context, "", testProductId))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(updateAdminSeason(database, context, season.id, "", { nameEn: "Missing product" }))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(extendAdminSeason(database, context, season.id, "", 7))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(deleteAdminSeason(database, context, season.id, ""))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });

    const unchanged = await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, season.id) });
    expect(unchanged).toMatchObject({ nameEn: "Summer 2026", endDate: "2026-08-31" });

    const updated = await updateAdminSeason(database, context, season.id, testProductId, { nameEn: "Correct product" });
    expect(updated.nameEn).toBe("Correct product");
    const extended = await extendAdminSeason(database, context, season.id, testProductId, 7);
    expect(extended.endDate).toBe("2026-09-07");
    await deleteAdminSeason(database, context, season.id, testProductId);
    expect(await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, season.id) })).toBeUndefined();
  });

  it("does not mutate seasons owned by another shop", async () => {
    const database = db();
    const { SHOP_ID } = env();
    const foreignShopId = `test-shop-${testSuffix}`;
    const foreignProductId = `test-product-foreign-${testSuffix}`;
    const foreignSeasonId = `test-season-foreign-${testSuffix}`;
    const now = new Date().toISOString();
    await database.insert(shops).values({
      id: foreignShopId,
      slug: `test-shop-${testSuffix}`,
      nameFi: "Test shop",
      nameEn: "Test shop",
      timezone: "Europe/Helsinki",
      active: true,
      pickupNameFi: "Varasto",
      pickupNameEn: "Warehouse",
      pickupAddress: "Helsinki",
      pickupInstructionsFi: "Tule perälle",
      pickupInstructionsEn: "Come to back",
      pickupTime: "20:00",
      contactPhone: "0401234567",
      contactEmail: "test@example.com",
      contactHours: "09-17",
    });
    await database.insert(products).values({
      id: foreignProductId,
      shopId: foreignShopId,
      code: `FOREIGN-${testSuffix}`,
      slug: `foreign-${testSuffix}`,
      nameFi: "Test product",
      nameEn: "Test product",
      availableFrom: "2026-07-01",
      availableThrough: "2026-08-31",
      active: true,
    });
    await database.insert(harvestSeasons).values({
      id: foreignSeasonId,
      shopId: foreignShopId,
      productId: foreignProductId,
      nameFi: "Kesä 2026",
      nameEn: "Summer 2026",
      startDate: "2026-07-01",
      endDate: "2026-08-31",
      status: "UPCOMING",
      createdAt: now,
      updatedAt: now,
    });
    const context = {
      actor: { id: "admin", role: "ADMIN" as const, shopId: SHOP_ID, email: "admin@metsanilo.fi" },
      shop: { id: SHOP_ID },
    };

    try {
      await expect(updateAdminSeason(database, context, foreignSeasonId, foreignProductId, { nameEn: "Changed" }))
        .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
      await expect(extendAdminSeason(database, context, foreignSeasonId, foreignProductId, 7))
        .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
      await expect(deleteAdminSeason(database, context, foreignSeasonId, foreignProductId))
        .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
      const untouched = await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, foreignSeasonId) });
      expect(untouched).toMatchObject({ nameEn: "Summer 2026", endDate: "2026-08-31" });
    } finally {
      await database.delete(harvestSeasons).where(eq(harvestSeasons.id, foreignSeasonId));
      await database.delete(products).where(eq(products.id, foreignProductId));
      await database.delete(shops).where(eq(shops.id, foreignShopId));
    }
  });

  it("clones a season and keeps availability reads isolated by season", async () => {
    const summer = await createHarvestSeason(db(), {
      productId: testProductId,
      nameFi: "Kesä 2026",
      nameEn: "Summer 2026",
      startDate: "2026-07-01",
      endDate: "2026-07-31",
    });
    const autumn = await cloneHarvestSeason(db(), summer.id, {
      nameFi: "Syksy 2026",
      nameEn: "Autumn 2026",
      startDate: "2026-09-01",
      endDate: "2026-09-30",
    });

    expect(autumn.productId).toBe(testProductId);
    expect(autumn.startDate).toBe("2026-09-01");

    const { SHOP_ID } = env();
    await db().insert(availability).values([
      { id: `availability-summer-${testSuffix}`, shopId: SHOP_ID, productId: testProductId, seasonId: summer.id, businessDate: "2026-07-10", capacityMl: 10000, reservedMl: 2000, updatedAt: new Date().toISOString() },
      { id: `availability-autumn-${testSuffix}`, shopId: SHOP_ID, productId: testProductId, seasonId: autumn.id, businessDate: "2026-09-10", capacityMl: 20000, reservedMl: 5000, updatedAt: new Date().toISOString() },
    ]);

    const workspace = await getAvailabilityWorkspace(db(), { startDate: "2026-07-01", days: 60, seasonId: summer.id });
    expect(workspace.rows).toHaveLength(1);
    expect(workspace.rows[0].availability.seasonId).toBe(summer.id);
  });
});
