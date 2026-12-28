import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq } from "drizzle-orm";
import { createClient } from "@libsql/client";
import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, orders, packages, products, shops } from "@/db/schema";
import { createHarvestSeason, deleteHarvestSeason, updateHarvestSeason } from "@/domain/seasons";
import { pickProductColor, createPackage as createPackageDomain, createProduct as createProductDomain, deletePackage, getProductReadiness, listManagerProducts, moveProduct as moveProductDomain, reorderPackages, reorderProducts as reorderProductsDomain, setDefaultPackage, setProductActive as setProductActiveDomain, updatePackage, updateProduct as updateProductDomain } from "@/domain/products";
import { archiveProduct, createAdminProduct } from "@/domain/admin-products-actions";
import { searchManagerProducts } from "@/domain/admin-search";
import { getPublicCatalog, planAvailability, updateAvailability } from "@/domain/availability";
import { resetEnvForTests } from "@/lib/env";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-product-catalog-test-"));
let databaseUrl = "";
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;
const TEST_ACTOR = "catalog-test@example.fi";
const createProduct = (database: Database, input: Parameters<typeof createProductDomain>[1]) => createProductDomain(database, input, TEST_ACTOR);
const updateProduct = (database: Database, id: string, input: Parameters<typeof updateProductDomain>[2]) => updateProductDomain(database, id, input, TEST_ACTOR);
const setProductActive = (database: Database, id: string, active: boolean) => setProductActiveDomain(database, id, active, TEST_ACTOR);
const reorderProducts = (database: Database, productIds: string[]) => reorderProductsDomain(database, productIds, TEST_ACTOR);

async function insertActiveOrder(
  database: Database,
  orderId: string,
  productId: string,
  packageRow: typeof packages.$inferSelect,
  fulfillmentDate: string,
  seasonId: string | null = null,
) {
  const now = new Date().toISOString();
  await database.insert(orders).values({
    id: orderId,
    shopId: "shop-default",
    publicReference: orderId,
    idempotencyKey: orderId,
    productId,
    packageId: packageRow.id,
    seasonId,
    productNameFi: "Marja",
    productNameEn: "Berry",
    packageLabelFi: packageRow.labelFi,
    packageLabelEn: packageRow.labelEn,
    quantity: 1,
    volumeMl: packageRow.volumeMl,
    itemSubtotalCents: packageRow.priceCents,
    finalTotalCents: packageRow.priceCents,
    fulfillmentDate,
    fulfillmentMethod: "PICKUP",
    customerName: "Customer",
    locale: "fi",
    status: "NEW",
    createdAt: now,
    updatedAt: now,
  });
}

afterEach(() => {
  vi.useRealTimers();
});

function dateOffset(days: number) {
  const value = new Date();
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

beforeEach(async () => {
  testNumber += 1;
  databaseUrl = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-default";
  process.env.ADMIN_AUTH_TOKEN = "secret-token";
  resetEnvForTests();

  const conn = createDatabaseConnection(databaseUrl);
  database = conn.database;
  closeDatabase = conn.close;

  await migrate(database, { migrationsFolder: "./drizzle" });

  await database.insert(shops).values({
    id: "shop-default",
    slug: "main",
    nameFi: "Metsänilö Test",
    nameEn: "Metsanilo Test",
    timezone: "Europe/Helsinki",
    pickupAddress: "Torikatu 1",
    pickupInstructionsFi: "Nouto torilta",
    pickupInstructionsEn: "Pickup at market",
    pickupNameFi: "Pori Tori",
    pickupNameEn: "Pori Market",
    pickupTime: "10:00 - 14:00",
  });
});

afterAll(() => {
  if (closeDatabase) closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

describe("Product Catalog Reordering & Archiving", () => {
  const productInput = (code: string, from: string, through: string) => ({
    code,
    slug: code.toLowerCase().replaceAll("_", "-"),
    nameFi: "Marja",
    nameEn: "Berry",
    descriptionFi: "",
    descriptionEn: "",
    availableFrom: from,
    availableThrough: through,
    active: true,
    showOnHomepage: true,
    showOnReserve: true,
  });

  it("gives a new product its berry's colour, or a free one, per shop (#941)", async () => {
    await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other", timezone: "Europe/Helsinki", pickupAddress: "", pickupInstructionsFi: "", pickupInstructionsEn: "", pickupNameFi: "", pickupNameEn: "", pickupTime: "" });
    await database.insert(products).values({ id: "other-blue", shopId: "shop-other", code: "OTHER", slug: "other", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2099-07-01", availableThrough: "2099-08-31", color: "blue" });
    const create = async (code: string, nameFi: string, nameEn: string) => (await createProduct(database, {
      code, slug: code.toLowerCase(), nameFi, nameEn, descriptionFi: "", descriptionEn: "", availableFrom: "2099-07-01", availableThrough: "2099-08-31", active: true,
      packages: [{ labelFi: "5 L", labelEn: "5 L", volumeMl: 5000, priceCents: 4000, active: true }],
    })).product.color;

    expect(await create("STRAW", "Mansikka", "Strawberry")).toBe("teal");
    expect(await create("WILD", "Metsämustikka", "Wild blueberry")).toBe("blue");
    expect(await create("BUSH", "Pensasmustikka", "Highbush blueberry")).toBe("green");
    expect(await create("CLOUD", "Lakka", "Cloudberry")).toBe("amber");
    expect(pickProductColor({ nameFi: "Omena", nameEn: "Apple" }, ["teal", "green", "brown", "slate", "amber", "pink", "red", "blue", "teal"])).toBe("green");
  });

  it("lets copy editors change names and descriptions only, and product writers change the rest only (#603)", async () => {
    const created = await createProduct(database, {
      ...productInput("COPY_SPLIT", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const base = productInput("COPY_SPLIT", "2099-06-01", "2099-08-31");
    const copyOnly = { canEditCopy: true, canEditProduct: false };
    const writeOnly = { canEditCopy: false, canEditProduct: true };

    const renamed = await updateProductDomain(database, created.product.id, { ...base, nameEn: "Wild berry", descriptionFi: "Metsästä." }, "creator", copyOnly);
    expect(renamed.product).toMatchObject({ nameEn: "Wild berry", descriptionFi: "Metsästä." });
    await expect(updateProductDomain(database, created.product.id, { ...base, nameEn: "Wild berry", descriptionFi: "Metsästä.", availableThrough: "2099-09-30" }, "creator", copyOnly))
      .rejects.toMatchObject({ code: "FORBIDDEN", message: "Permission required: catalog.product.write" });
    await expect(updateProductDomain(database, created.product.id, { ...base, nameEn: "Berry again", descriptionFi: "Metsästä." }, "staff", writeOnly))
      .rejects.toMatchObject({ code: "FORBIDDEN", message: "Permission required: catalog.product.copy" });
    // Whitespace and case that normalize to the stored value are not changes.
    expect((await updateProductDomain(database, created.product.id, { ...base, code: " copy_split ", nameEn: "Wild berry ", descriptionFi: "Metsästä.", showOnReserve: false }, "staff", writeOnly)).product)
      .toMatchObject({ showOnReserve: false, nameEn: "Wild berry" });
  });

  it("accepts only sale dates that exist, and changes no day when it refuses one (#800)", async () => {
    const berries = { code: "REAL", slug: "real", nameFi: "Mustikka", nameEn: "Blueberry", descriptionFi: "", descriptionEn: "", availableFrom: "2099-06-01", availableThrough: "2099-08-31", active: true };
    const refused = { code: "VALIDATION_ERROR", status: 422 };
    const packageInput = [{ labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 4000, active: true }];
    for (const date of ["2099-02-31", "2099-13-01", "2099-00-10", "2099-02-29"]) {
      await expect(createProduct(database, { ...berries, availableFrom: "2099-01-01", availableThrough: date, packages: packageInput })).rejects.toMatchObject(refused);
      await expect(createProduct(database, { ...berries, availableFrom: date, availableThrough: "2100-01-01", packages: packageInput })).rejects.toMatchObject(refused);
    }
    const { product } = await createProduct(database, { ...berries, packages: packageInput });
    await database.insert(availability).values({ id: "open-day", shopId: "shop-default", productId: product.id, businessDate: "2099-07-01", capacityMl: 5000, updatedAt: new Date().toISOString() });
    const before = await database.select().from(availability);
    // As text, 2099-06-31 sorts before the open day and would close it.
    await expect(updateProduct(database, product.id, { ...berries, availableThrough: "2099-06-31" })).rejects.toMatchObject(refused);
    await expect(updateProduct(database, product.id, { ...berries, availableFrom: "2099-00-10" })).rejects.toMatchObject(refused);
    await expect(updateProduct(database, product.id, { ...berries, availableFrom: "2099-09-01" })).rejects.toMatchObject(refused);
    expect(await database.select().from(availability)).toEqual(before);

    const leap = await updateProduct(database, product.id, { ...berries, availableFrom: "2096-02-29" });
    expect(leap.product.availableFrom).toBe("2096-02-29");
  });

  it("keeps a product saved with an impossible date editable, so it can be corrected (#800)", async () => {
    const berries = { code: "OLD", slug: "old", nameFi: "Mustikka", nameEn: "Blueberry", descriptionFi: "", descriptionEn: "", availableFrom: "2099-06-01", availableThrough: "2099-08-31", active: true };
    const { product } = await createProduct(database, { ...berries, packages: [{ labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 4000, active: true }] });
    await database.update(products).set({ availableThrough: "2099-13-45" }).where(eq(products.id, product.id));
    // The form sends the stored dates with every edit, and a copy editor or a shop after the cutover cannot change them.
    expect((await updateProduct(database, product.id, { ...berries, nameEn: "Wild blueberry", availableThrough: "2099-13-45" })).product.nameEn).toBe("Wild blueberry");
    expect((await updateProduct(database, product.id, { ...berries, nameEn: "Bilberry", availableFrom: undefined, availableThrough: undefined })).product.nameEn).toBe("Bilberry");
    // Changing one date checks both, because the days are then closed and reopened by them.
    await expect(updateProduct(database, product.id, { ...berries, availableFrom: "2099-07-01", availableThrough: "2099-13-45" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    expect((await updateProduct(database, product.id, berries)).product.availableThrough).toBe("2099-08-31");
  });

  it("records the authenticated admin identity instead of a generic manager", async () => {
    const firstContext = { actor: { id: "operator-1", role: "ADMIN" as const, shopId: "shop-default", email: "first@example.fi" }, shop: { id: "shop-default" } };
    const secondContext = { actor: { id: "operator-2", role: "MANAGER" as const, shopId: "shop-default" }, shop: { id: "shop-default" } };
    const created = await createAdminProduct(database, firstContext, {
      ...productInput("AUDIT_ACTORS", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });

    await archiveProduct(database, secondContext, created.product.id);

    const audits = await database.select().from(auditEntries).where(eq(auditEntries.entityId, created.product.id));
    expect(audits.map(({ action, actor }) => ({ action, actor }))).toEqual([
      { action: "product.created", actor: "first@example.fi" },
      { action: "product.archived", actor: "operator-2" },
    ]);
  });

  it.each([
    "product.archived",
    "product.reordered",
    "package.created",
    "package.updated",
    "package.default_changed",
    "package.reordered",
    "package.deleted",
  ])("rolls back catalog mutation when the %s audit insert fails", async (action) => {
    const first = await createProduct(database, {
      ...productInput("AUDIT_FAILURE_A", "2099-06-01", "2099-08-31"),
      packages: [
        { labelFi: "One", labelEn: "One", volumeMl: 1000, priceCents: 1000, active: true },
        { labelFi: "Two", labelEn: "Two", volumeMl: 2000, priceCents: 2000, active: true },
      ],
    });
    await createProduct(database, {
      ...productInput("AUDIT_FAILURE_B", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "One", labelEn: "One", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const [one, two] = first.packages;
    const faultClient = createClient({ url: databaseUrl });
    try {
      await faultClient.execute(`CREATE TRIGGER fail_catalog_audit BEFORE INSERT ON audit_entries
        WHEN NEW.action = '${action}'
        BEGIN SELECT RAISE(ABORT, 'catalog audit failure'); END`);

      const operations: Record<string, () => Promise<unknown>> = {
        "product.archived": () => setProductActive(database, first.product.id, false),
        "product.reordered": async () => {
          const orderedProducts = await listManagerProducts(database);
          return moveProductDomain(database, orderedProducts[1].product.id, "up", TEST_ACTOR);
        },
        "package.created": () => createPackageDomain(database, first.product.id, {
          labelFi: "Three", labelEn: "Three", volumeMl: 3000, priceCents: 3000, active: true, isDefault: true,
        }, TEST_ACTOR),
        "package.updated": () => updatePackage(database, one.id, {
          labelFi: "Updated", labelEn: "Updated", volumeMl: one.volumeMl, priceCents: one.priceCents, active: one.active,
        }, TEST_ACTOR),
        "package.default_changed": () => setDefaultPackage(database, two.id, TEST_ACTOR),
        "package.reordered": () => reorderPackages(database, first.product.id, [two.id, one.id], TEST_ACTOR),
        "package.deleted": () => deletePackage(database, one.id, TEST_ACTOR),
      };

      const productsBefore = await database.select().from(products);
      const packagesBefore = await database.select().from(packages);
      const auditsBefore = await database.select().from(auditEntries);
      await expect(operations[action]()).rejects.toThrow();

      expect(await database.select().from(products)).toEqual(productsBefore);
      expect(await database.select().from(packages)).toEqual(packagesBefore);
      expect(await database.select().from(auditEntries)).toEqual(auditsBefore);
    } finally {
      await faultClient.close();
    }
  });

  it("requires another package to become default before deleting the current default", async () => {
    const created = await createProduct(database, {
      ...productInput("DEFAULT_PACKAGE_DELETE", "2099-06-01", "2099-08-31"),
      packages: [
        { labelFi: "One", labelEn: "One", volumeMl: 1000, priceCents: 1000, active: true },
        { labelFi: "Two", labelEn: "Two", volumeMl: 2000, priceCents: 2000, active: true },
      ],
    });
    const currentDefault = created.packages.find((item) => item.isDefault)!;
    const replacement = created.packages.find((item) => !item.isDefault)!;
    const packagesBefore = await database.select().from(packages);
    const auditsBefore = await database.select().from(auditEntries);

    await expect(deletePackage(database, currentDefault.id, TEST_ACTOR)).rejects.toMatchObject({
      code: "DEFAULT_PACKAGE_REQUIRED",
      status: 409,
    });
    expect(await database.select().from(packages)).toEqual(packagesBefore);
    expect(await database.select().from(auditEntries)).toEqual(auditsBefore);

    await setDefaultPackage(database, replacement.id, TEST_ACTOR);
    await deletePackage(database, currentDefault.id, TEST_ACTOR);

    expect(await database.select().from(packages)).toEqual([
      expect.objectContaining({ id: replacement.id, isDefault: true }),
    ]);
  });

  it("does not allow deleting a product's sole default package", async () => {
    const created = await createProduct(database, {
      ...productInput("SOLE_DEFAULT_PACKAGE", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "One", labelEn: "One", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const onlyPackage = created.packages[0];

    await expect(deletePackage(database, onlyPackage.id, TEST_ACTOR)).rejects.toMatchObject({
      code: "DEFAULT_PACKAGE_REQUIRED",
      status: 409,
    });
    expect(await database.query.packages.findFirst({ where: eq(packages.id, onlyPackage.id) })).toMatchObject({
      id: onlyPackage.id,
      isDefault: true,
    });
  });

  it("continues to block deleting packages referenced by orders", async () => {
    const created = await createProduct(database, {
      ...productInput("ORDER_REFERENCED_PACKAGE", "2099-06-01", "2099-08-31"),
      packages: [
        { labelFi: "One", labelEn: "One", volumeMl: 1000, priceCents: 1000, active: true },
        { labelFi: "Two", labelEn: "Two", volumeMl: 2000, priceCents: 2000, active: true },
      ],
    });
    const referencedPackage = created.packages.find((item) => !item.isDefault)!;
    const now = new Date().toISOString();
    await database.insert(orders).values({
      id: "order-references-package",
      shopId: "shop-default",
      publicReference: "R-PACKAGE",
      idempotencyKey: "package-reference",
      productId: created.product.id,
      packageId: referencedPackage.id,
      productNameFi: "Berry",
      productNameEn: "Berry",
      packageLabelFi: referencedPackage.labelFi,
      packageLabelEn: referencedPackage.labelEn,
      quantity: 1,
      volumeMl: referencedPackage.volumeMl,
      itemSubtotalCents: referencedPackage.priceCents,
      finalTotalCents: referencedPackage.priceCents,
      fulfillmentDate: "2099-06-15",
      fulfillmentMethod: "PICKUP",
      customerName: "Customer",
      locale: "fi",
      status: "NEW",
      createdAt: now,
      updatedAt: now,
    });

    await expect(deletePackage(database, referencedPackage.id, TEST_ACTOR)).rejects.toMatchObject({
      code: "PACKAGE_IN_USE",
      status: 409,
    });
    expect(await database.query.packages.findFirst({ where: eq(packages.id, referencedPackage.id) })).toBeDefined();
  });

  it("rolls back the product and availability updates when the audit insert fails", async () => {
    const created = await createProduct(database, {
      ...productInput("ATOMIC_ROLLBACK", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const now = new Date().toISOString();
    await database.insert(availability).values({
      id: "rollback-date",
      shopId: "shop-default",
      productId: created.product.id,
      businessDate: "2099-06-15",
      capacityMl: 5000,
      reservedMl: 0,
      acceptsOrders: true,
      manualSoldOut: false,
      manualSoldOutReason: null,
      version: 1,
      updatedAt: now,
    });

    const faultClient = createClient({ url: databaseUrl });
    try {
      await faultClient.execute(`CREATE TRIGGER fail_product_update_audit BEFORE INSERT ON audit_entries
        WHEN NEW.action = 'product.updated'
        BEGIN SELECT RAISE(ABORT, 'product update audit failure'); END`);

      await expect(updateProduct(database, created.product.id, {
        ...productInput("ATOMIC_ROLLBACK", "2099-07-01", "2099-08-31"),
      })).rejects.toThrow();
    } finally {
      await faultClient.close();
    }

    const unchanged = await database.query.products.findFirst({ where: eq(products.id, created.product.id) });
    const [row] = await database.select().from(availability).where(eq(availability.id, "rollback-date"));
    const audits = await database.select().from(auditEntries).where(eq(auditEntries.entityId, created.product.id));
    expect(unchanged).toMatchObject({ availableFrom: "2099-06-01", availableThrough: "2099-08-31" });
    expect(row).toMatchObject({ acceptsOrders: true, manualSoldOut: false, version: 1 });
    expect(audits.map((entry) => entry.action)).toEqual(["product.created"]);
  });

  it("rejects a window contraction that excludes reserved availability without changing state", async () => {
    const created = await createProduct(database, {
      ...productInput("RESERVED_WINDOW", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const now = new Date().toISOString();
    await database.insert(availability).values({
      id: "reserved-date",
      shopId: "shop-default",
      productId: created.product.id,
      businessDate: "2099-06-15",
      capacityMl: 5000,
      reservedMl: 1000,
      acceptsOrders: true,
      manualSoldOut: false,
      manualSoldOutReason: null,
      version: 1,
      updatedAt: now,
    });

    await expect(updateProduct(database, created.product.id, {
      ...productInput("RESERVED_WINDOW", "2099-07-01", "2099-08-31"),
    })).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", status: 409 });

    const unchanged = await database.query.products.findFirst({ where: eq(products.id, created.product.id) });
    const [row] = await database.select().from(availability).where(eq(availability.id, "reserved-date"));
    const audits = await database.select().from(auditEntries).where(eq(auditEntries.entityId, created.product.id));
    expect(unchanged).toMatchObject({ availableFrom: "2099-06-01", availableThrough: "2099-08-31" });
    expect(row).toMatchObject({ reservedMl: 1000, acceptsOrders: true, version: 1 });
    expect(audits.map((entry) => entry.action)).toEqual(["product.created"]);
  });

  it("rejects a season window that excludes an active order and rolls back the season and product", async () => {
    const created = await createProduct(database, {
      ...productInput("SEASON_ORDER_WINDOW", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const season = await createHarvestSeason(database, {
      productId: created.product.id,
      nameFi: "Kesä",
      nameEn: "Summer",
      startDate: "2099-06-01",
      endDate: "2099-08-31",
    }, TEST_ACTOR);
    await insertActiveOrder(database, "season-window-order", created.product.id, created.packages[0], "2099-06-15", season.id);

    await expect(updateHarvestSeason(database, season.id, created.product.id, {
      startDate: "2099-07-01",
    }, TEST_ACTOR)).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", status: 409 });

    expect(await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, season.id) }))
      .toMatchObject({ startDate: "2099-06-01", endDate: "2099-08-31" });
    expect(await database.query.products.findFirst({ where: eq(products.id, created.product.id) }))
      .toMatchObject({ availableFrom: "2099-06-01", availableThrough: "2099-08-31" });
    expect((await database.select().from(auditEntries).where(eq(auditEntries.entityId, season.id)))
      .map((entry) => entry.action)).toEqual(["harvest_season.created"]);
  });

  it("rolls back season creation when its synchronized window would exclude an active order", async () => {
    const created = await createProduct(database, {
      ...productInput("SEASON_CREATE_ORDER_WINDOW", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    await insertActiveOrder(database, "season-create-window-order", created.product.id, created.packages[0], "2099-06-15");

    await expect(createHarvestSeason(database, {
      productId: created.product.id,
      nameFi: "Kesä",
      nameEn: "Summer",
      startDate: "2099-07-01",
      endDate: "2099-08-31",
    }, TEST_ACTOR)).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", status: 409 });

    expect(await database.select().from(harvestSeasons)).toHaveLength(0);
    expect(await database.query.products.findFirst({ where: eq(products.id, created.product.id) }))
      .toMatchObject({ availableFrom: "2099-06-01", availableThrough: "2099-08-31" });
    expect((await database.select().from(auditEntries)).map((entry) => entry.action))
      .toEqual(["product.created"]);
  });

  it("rejects a season window that excludes reserved availability and rolls back", async () => {
    const created = await createProduct(database, {
      ...productInput("SEASON_RESERVED_WINDOW", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const season = await createHarvestSeason(database, {
      productId: created.product.id,
      nameFi: "Kesä",
      nameEn: "Summer",
      startDate: "2099-06-01",
      endDate: "2099-08-31",
    }, TEST_ACTOR);
    await database.insert(availability).values({
      id: "season-window-reserved-date",
      shopId: "shop-default",
      productId: created.product.id,
      seasonId: season.id,
      businessDate: "2099-06-15",
      capacityMl: 5000,
      reservedMl: 1000,
      acceptsOrders: true,
      manualSoldOut: false,
      version: 1,
      updatedAt: new Date().toISOString(),
    });

    await expect(updateHarvestSeason(database, season.id, created.product.id, {
      startDate: "2099-07-01",
    }, TEST_ACTOR)).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", status: 409 });

    expect(await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, season.id) }))
      .toMatchObject({ startDate: "2099-06-01", endDate: "2099-08-31" });
    expect(await database.query.products.findFirst({ where: eq(products.id, created.product.id) }))
      .toMatchObject({ availableFrom: "2099-06-01", availableThrough: "2099-08-31" });
    expect(await database.query.availability.findFirst({ where: eq(availability.id, "season-window-reserved-date") }))
      .toMatchObject({ reservedMl: 1000, version: 1 });
    expect((await database.select().from(auditEntries).where(eq(auditEntries.entityId, season.id)))
      .map((entry) => entry.action)).toEqual(["harvest_season.created"]);
  });

  it("synchronizes season windows with availability closures and reopens only system closures", async () => {
    const created = await createProduct(database, {
      ...productInput("SEASON_WINDOW_SYNC", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const season = await createHarvestSeason(database, {
      productId: created.product.id,
      nameFi: "Kesä",
      nameEn: "Summer",
      startDate: "2099-06-01",
      endDate: "2099-08-31",
    }, TEST_ACTOR);
    await database.insert(availability).values([
      {
        id: "season-window-system-date",
        shopId: "shop-default",
        productId: created.product.id,
        seasonId: season.id,
        businessDate: "2099-06-15",
        capacityMl: 5000,
        reservedMl: 0,
        acceptsOrders: true,
        manualSoldOut: false,
        version: 1,
        updatedAt: new Date().toISOString(),
      },
      {
        id: "season-window-staff-date",
        shopId: "shop-default",
        productId: created.product.id,
        seasonId: season.id,
        businessDate: "2099-06-16",
        capacityMl: 5000,
        reservedMl: 0,
        acceptsOrders: false,
        manualSoldOut: true,
        manualSoldOutReason: "Staff closure",
        version: 1,
        updatedAt: new Date().toISOString(),
      },
    ]);

    await updateHarvestSeason(database, season.id, created.product.id, { startDate: "2099-07-01" }, TEST_ACTOR);
    expect(await database.query.products.findFirst({ where: eq(products.id, created.product.id) }))
      .toMatchObject({ availableFrom: "2099-07-01", availableThrough: "2099-08-31" });
    expect(await database.query.availability.findFirst({ where: eq(availability.id, "season-window-system-date") }))
      .toMatchObject({ acceptsOrders: false, manualSoldOut: true, manualSoldOutReason: "Outside product availability window", version: 2 });
    expect(await database.query.availability.findFirst({ where: eq(availability.id, "season-window-staff-date") }))
      .toMatchObject({ manualSoldOutReason: "Staff closure", version: 1 });

    await updateHarvestSeason(database, season.id, created.product.id, { startDate: "2099-06-01" }, TEST_ACTOR);
    expect(await database.query.availability.findFirst({ where: eq(availability.id, "season-window-system-date") }))
      .toMatchObject({ acceptsOrders: true, manualSoldOut: false, manualSoldOutReason: null, version: 3 });
    expect(await database.query.availability.findFirst({ where: eq(availability.id, "season-window-staff-date") }))
      .toMatchObject({ acceptsOrders: false, manualSoldOut: true, manualSoldOutReason: "Staff closure", version: 1 });
  });

  it("rolls back season, product, and availability changes when the season audit fails", async () => {
    const created = await createProduct(database, {
      ...productInput("SEASON_AUDIT_ROLLBACK", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const season = await createHarvestSeason(database, {
      productId: created.product.id,
      nameFi: "Kesä",
      nameEn: "Summer",
      startDate: "2099-06-01",
      endDate: "2099-08-31",
    }, TEST_ACTOR);
    await database.insert(availability).values({
      id: "season-audit-rollback-date",
      shopId: "shop-default",
      productId: created.product.id,
      seasonId: season.id,
      businessDate: "2099-06-15",
      capacityMl: 5000,
      reservedMl: 0,
      acceptsOrders: true,
      manualSoldOut: false,
      version: 1,
      updatedAt: new Date().toISOString(),
    });
    const faultClient = createClient({ url: databaseUrl });
    try {
      await faultClient.execute(`CREATE TRIGGER fail_season_update_audit BEFORE INSERT ON audit_entries
        WHEN NEW.action = 'harvest_season.updated'
        BEGIN SELECT RAISE(ABORT, 'season audit failure'); END`);

      await expect(updateHarvestSeason(database, season.id, created.product.id, {
        startDate: "2099-07-01",
      }, TEST_ACTOR)).rejects.toThrow();
    } finally {
      await faultClient.close();
    }

    expect(await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, season.id) }))
      .toMatchObject({ startDate: "2099-06-01", endDate: "2099-08-31" });
    expect(await database.query.products.findFirst({ where: eq(products.id, created.product.id) }))
      .toMatchObject({ availableFrom: "2099-06-01", availableThrough: "2099-08-31" });
    expect(await database.query.availability.findFirst({ where: eq(availability.id, "season-audit-rollback-date") }))
      .toMatchObject({ acceptsOrders: true, manualSoldOut: false, version: 1 });
    expect((await database.select().from(auditEntries).where(eq(auditEntries.entityId, season.id)))
      .map((entry) => entry.action)).toEqual(["harvest_season.created"]);
  });

  it("rolls back season deletion when the next selected season would exclude an active order", async () => {
    const created = await createProduct(database, {
      ...productInput("SEASON_DELETE_ORDER_WINDOW", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const activeSeason = await createHarvestSeason(database, {
      productId: created.product.id,
      nameFi: "Kesä",
      nameEn: "Summer",
      startDate: "2099-06-01",
      endDate: "2099-06-30",
      status: "ACTIVE",
    }, TEST_ACTOR);
    await createHarvestSeason(database, {
      productId: created.product.id,
      nameFi: "Myöhäinen kesä",
      nameEn: "Late summer",
      startDate: "2099-07-01",
      endDate: "2099-08-31",
      status: "UPCOMING",
    }, TEST_ACTOR);
    await insertActiveOrder(database, "season-delete-window-order", created.product.id, created.packages[0], "2099-06-15");

    await expect(deleteHarvestSeason(database, activeSeason.id, created.product.id, TEST_ACTOR))
      .rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", status: 409 });

    expect(await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, activeSeason.id) })).toBeDefined();
    expect(await database.query.products.findFirst({ where: eq(products.id, created.product.id) }))
      .toMatchObject({ availableFrom: "2099-06-01", availableThrough: "2099-06-30" });
    expect((await database.select().from(auditEntries)).filter((entry) => entry.entityType === "harvest_season").map((entry) => entry.action))
      .toEqual(["harvest_season.created", "harvest_season.created"]);
  });

  it("closes and reopens only product-window dates while preserving staff closures and auditing each update", async () => {
    const created = await createProduct(database, {
      ...productInput("WINDOW_EXPANSION", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const now = "2000-01-01T00:00:00.000Z";
    await database.insert(availability).values([
      {
        id: "system-window-date",
        shopId: "shop-default",
        productId: created.product.id,
        businessDate: "2099-06-15",
        capacityMl: 5000,
        reservedMl: 0,
        acceptsOrders: true,
        manualSoldOut: false,
        manualSoldOutReason: null,
        version: 1,
        updatedAt: now,
      },
      {
        id: "staff-closed-date",
        shopId: "shop-default",
        productId: created.product.id,
        businessDate: "2099-08-15",
        capacityMl: 5000,
        reservedMl: 0,
        acceptsOrders: false,
        manualSoldOut: true,
        manualSoldOutReason: "Staff closure",
        version: 1,
        updatedAt: now,
      },
    ]);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    await updateProduct(database, created.product.id, {
      ...productInput("WINDOW_EXPANSION", "2099-07-01", "2099-08-31"),
    });
    const contractedRows = await database.select().from(availability).where(eq(availability.productId, created.product.id));
    const contractedSystemClosedDate = contractedRows.find((row) => row.id === "system-window-date");
    expect(contractedSystemClosedDate).toMatchObject({
      acceptsOrders: false,
      manualSoldOut: true,
      manualSoldOutReason: "Outside product availability window",
      closedByProductWindow: true,
      version: 2,
    });
    expect(contractedSystemClosedDate?.updatedAt).not.toBe(now);
    expect(contractedRows.find((row) => row.id === "staff-closed-date")).toMatchObject({
      acceptsOrders: false,
      manualSoldOut: true,
      manualSoldOutReason: "Staff closure",
      version: 1,
      updatedAt: now,
    });
    await expect(updateAvailability(database, {
      id: "system-window-date",
      expectedVersion: 1,
      operation: "SOLD_OUT",
      manualSoldOut: true,
      soldOutReason: "Stale client update",
    })).rejects.toMatchObject({ code: "STALE_VERSION", status: 409 });

    vi.setSystemTime(new Date("2026-01-01T00:00:01.000Z"));
    await updateProduct(database, created.product.id, {
      ...productInput("WINDOW_EXPANSION", "2099-06-01", "2099-09-30"),
    });
    const expandedRows = await database.select().from(availability).where(eq(availability.productId, created.product.id));
    const systemClosedDate = expandedRows.find((row) => row.id === "system-window-date");
    const staffClosedDate = expandedRows.find((row) => row.id === "staff-closed-date");
    const audits = await database.select().from(auditEntries).where(eq(auditEntries.entityId, created.product.id));

    expect(systemClosedDate).toMatchObject({ acceptsOrders: true, manualSoldOut: false, manualSoldOutReason: null, closedByProductWindow: false, version: 3 });
    expect(systemClosedDate?.updatedAt).not.toBe(contractedSystemClosedDate?.updatedAt);
    expect(staffClosedDate).toMatchObject({ acceptsOrders: false, manualSoldOut: true, manualSoldOutReason: "Staff closure", version: 1 });
    await expect(updateAvailability(database, {
      id: "system-window-date",
      expectedVersion: 2,
      operation: "SOLD_OUT",
      manualSoldOut: true,
      soldOutReason: "Stale client update",
    })).rejects.toMatchObject({ code: "STALE_VERSION", status: 409 });
    expect(audits.map((entry) => entry.action)).toEqual(["product.created", "product.updated", "product.updated"]);
    expect(audits.slice(1).map((entry) => JSON.parse(entry.detailsJson).impact.systemClosedDatesReopened)).toEqual([0, 1]);
  });

  it("keeps a staff closure that uses the product-window reason text closed across product edits (#492)", async () => {
    const created = await createProduct(database, {
      ...productInput("WINDOW_REASON_COLLISION", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const row = (id: string, businessDate: string) => ({
      id, shopId: "shop-default", productId: created.product.id, businessDate, capacityMl: 5000, reservedMl: 0,
      acceptsOrders: true, manualSoldOut: false, version: 1, updatedAt: new Date().toISOString(),
    });
    await database.insert(availability).values([row("staff-system-reason-date", "2099-07-15"), row("contracted-date", "2099-06-15")]);
    await updateAvailability(database, {
      id: "staff-system-reason-date",
      expectedVersion: 1,
      operation: "SOLD_OUT",
      manualSoldOut: true,
      soldOutReason: "Outside product availability window",
    });
    const staffClosed = { acceptsOrders: false, manualSoldOut: true, manualSoldOutReason: "Outside product availability window", closedByProductWindow: false, version: 2 };
    const reload = (id: string) => database.query.availability.findFirst({ where: eq(availability.id, id) });

    await updateProduct(database, created.product.id, { ...productInput("WINDOW_REASON_COLLISION", "2099-06-01", "2099-08-31"), nameEn: "Renamed berry" });
    expect(await reload("staff-system-reason-date")).toMatchObject(staffClosed);

    await updateProduct(database, created.product.id, productInput("WINDOW_REASON_COLLISION", "2099-07-01", "2099-08-31"));
    expect(await reload("contracted-date")).toMatchObject({ acceptsOrders: false, manualSoldOut: true, closedByProductWindow: true, version: 2 });

    await updateProduct(database, created.product.id, productInput("WINDOW_REASON_COLLISION", "2099-06-01", "2099-09-30"));
    expect(await reload("staff-system-reason-date")).toMatchObject(staffClosed);
    expect(await reload("contracted-date")).toMatchObject({ acceptsOrders: true, manualSoldOut: false, manualSoldOutReason: null, closedByProductWindow: false, version: 3 });
    const audits = await database.select().from(auditEntries).where(eq(auditEntries.entityId, created.product.id));
    expect(audits.map((entry) => entry.action)).toEqual(["product.created", "product.updated", "product.updated", "product.updated"]);
    expect(audits.slice(1).map((entry) => JSON.parse(entry.detailsJson).impact?.systemClosedDatesReopened ?? null)).toEqual([null, 0, 1]);
  });

  it("keeps the product-window marker through capacity and cutoff edits and clears it on explicit staff sold-out changes", async () => {
    const created = await createProduct(database, {
      ...productInput("WINDOW_MARKER_LIFECYCLE", "2099-06-01", "2099-08-31"),
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    // Seeded directly: staff commands reject dates outside the window, so this is the only way to reach a marked row with them.
    const markedRow = (id: string, businessDate: string) => ({
      id, shopId: "shop-default", productId: created.product.id, businessDate, capacityMl: 5000, reservedMl: 0,
      acceptsOrders: false, manualSoldOut: true, manualSoldOutReason: "Outside product availability window", closedByProductWindow: true,
      version: 1, updatedAt: new Date().toISOString(),
    });
    await database.insert(availability).values([
      markedRow("marker-command-date", "2099-07-10"),
      markedRow("marker-plan-date", "2099-07-11"),
      markedRow("marker-plan-capacity-date", "2099-07-12"),
      markedRow("marker-plan-close-date", "2099-07-13"),
    ]);
    const reload = (id: string) => database.query.availability.findFirst({ where: eq(availability.id, id) });

    await updateAvailability(database, { id: "marker-command-date", expectedVersion: 1, operation: "CAPACITY", capacityMl: 6000 });
    await updateAvailability(database, { id: "marker-command-date", expectedVersion: 2, operation: "CUTOFF", cutoffOverride: "OPEN" });
    expect(await reload("marker-command-date")).toMatchObject({ capacityMl: 6000, cutoffOverride: "OPEN", closedByProductWindow: true, version: 3 });
    await updateAvailability(database, { id: "marker-command-date", expectedVersion: 3, operation: "SOLD_OUT", manualSoldOut: true, soldOutReason: "Hail damage" });
    expect(await reload("marker-command-date")).toMatchObject({ manualSoldOut: true, manualSoldOutReason: "Hail damage", closedByProductWindow: false, version: 4 });

    const plan = (date: string, availabilityId: string, manualSoldOut?: boolean) => planAvailability(database, {
      productId: created.product.id, frequency: "CUSTOM", startDate: date, endDate: date, dates: [date], capacityMl: 7000,
      ...(manualSoldOut === undefined ? {} : { manualSoldOut, soldOutReason: manualSoldOut ? "Picker unavailable" : undefined }),
      expectedRows: [{ date, availabilityId, version: 1 }],
    });
    await plan("2099-07-12", "marker-plan-capacity-date");
    expect(await reload("marker-plan-capacity-date")).toMatchObject({ capacityMl: 7000, manualSoldOut: true, closedByProductWindow: true, version: 2 });
    await plan("2099-07-11", "marker-plan-date", false);
    expect(await reload("marker-plan-date")).toMatchObject({ acceptsOrders: true, manualSoldOut: false, closedByProductWindow: false, version: 2 });
    await plan("2099-07-13", "marker-plan-close-date", true);
    expect(await reload("marker-plan-close-date")).toMatchObject({ manualSoldOut: true, manualSoldOutReason: "Picker unavailable", closedByProductWindow: false, version: 2 });

    await updateProduct(database, created.product.id, { ...productInput("WINDOW_MARKER_LIFECYCLE", "2099-06-01", "2099-08-31"), nameEn: "Renamed berry" });
    expect(await reload("marker-command-date")).toMatchObject({ manualSoldOut: true, manualSoldOutReason: "Hail damage", version: 4 });
    expect(await reload("marker-plan-close-date")).toMatchObject({ manualSoldOut: true, manualSoldOutReason: "Picker unavailable", version: 2 });
  });

  it("filters products by status and search with pagination metadata", async () => {
    const create = (code: string, name: string, from: string, through: string, active = true) => createProduct(database, {
      code, slug: code.toLowerCase(), nameFi: name, nameEn: name, descriptionFi: "", descriptionEn: "", availableFrom: from, availableThrough: through,
      active, showOnHomepage: true, showOnReserve: true, packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    await create("INSEASON", "In season", dateOffset(-1), dateOffset(1));
    await create("UPCOMING", "Upcoming", dateOffset(2), dateOffset(4));
    await create("ARCHIVED", "Archived", dateOffset(-4), dateOffset(-2));

    const query = { q: "", page: 1, pageSize: 10, offset: 0 };
    const inSeason = await searchManagerProducts(database, query, { status: "in_season" });
    const upcoming = await searchManagerProducts(database, query, { status: "upcoming" });
    const ended = await searchManagerProducts(database, query, { status: "no_harvest" });
    const search = await searchManagerProducts(database, { ...query, q: "Upcoming" });
    expect(inSeason.items).toHaveLength(1);
    expect(upcoming.items).toHaveLength(1);
    expect(ended.items.map((item) => item.product.code)).toEqual(["ARCHIVED"]);
    expect(search.items[0]?.product.code).toBe("UPCOMING");
    expect(upcoming.totalPages).toBe(1);
    expect(inSeason.statusCounts).toEqual({ total: 3, inSeason: 1, paused: 0, upcoming: 1, noHarvest: 1, archived: 0 });
    expect(search.statusCounts).toEqual(inSeason.statusCounts);
  });

  it("calculates shop-wide status counts using the shop timezone, regardless of search and pagination", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T22:30:00.000Z"));
    const create = (code: string, from: string, through: string, active = true) => createProduct(database, {
      code, slug: code.toLowerCase(), nameFi: code, nameEn: code, descriptionFi: "", descriptionEn: "", availableFrom: from, availableThrough: through,
      active, showOnHomepage: true, showOnReserve: true, packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    await create("TODAY", "2026-01-02", "2026-01-02");
    await create("UPCOMING", "2026-01-03", "2026-01-04");
    await create("EXPIRED", "2025-12-30", "2026-01-01");
    await create("INACTIVE", "2026-01-03", "2026-01-04", false);

    await database.insert(shops).values({
      id: "shop-other",
      slug: "other",
      nameFi: "Other",
      nameEn: "Other",
      timezone: "Europe/Helsinki",
      pickupAddress: "Other address",
      pickupInstructionsFi: "",
      pickupInstructionsEn: "",
      pickupNameFi: "Other",
      pickupNameEn: "Other",
      pickupTime: "10:00 - 14:00",
    });
    await database.insert(products).values({
      id: "other-shop-product",
      shopId: "shop-other",
      code: "OTHER",
      slug: "other",
      nameFi: "Other",
      nameEn: "Other",
      descriptionFi: "",
      descriptionEn: "",
      availableFrom: "2026-01-02",
      availableThrough: "2026-01-02",
      active: true,
      showOnHomepage: true,
      showOnReserve: true,
      sortOrder: 0,
    });

    const result = await searchManagerProducts(database, { q: "no match", page: 2, pageSize: 1, offset: 1 }, { status: "archived" });
    const otherShopResult = await searchManagerProducts(database, { q: "", page: 1, pageSize: 10, offset: 0 }, undefined, "shop-other");
    expect(result.items).toHaveLength(0);
    expect(result.total).toBe(0);
    expect(result.statusCounts).toEqual({ total: 4, inSeason: 1, paused: 0, upcoming: 1, noHarvest: 1, archived: 1 });
    expect(otherShopResult.total).toBe(1);
    expect(otherShopResult.items[0]?.product.id).toBe("other-shop-product");
  });

  it("creates products, reorders them, and reflects reorder on manager & public catalog", async () => {
    const p1 = await createProduct(database, {
      code: "STRAWBERRY",
      slug: "strawberry",
      nameFi: "Mansikka",
      nameEn: "Strawberry",
      descriptionFi: "Tuore",
      descriptionEn: "Fresh",
      availableFrom: "2099-06-01",
      availableThrough: "2099-08-31",
      active: true,
      showOnHomepage: true,
      showOnReserve: true,
      packages: [{ labelFi: "5L Laatikko", labelEn: "5L Box", volumeMl: 5000, priceCents: 4000, active: true }],
    });

    const p2 = await createProduct(database, {
      code: "RASPBERRY",
      slug: "raspberry",
      nameFi: "Vadelma",
      nameEn: "Raspberry",
      descriptionFi: "Makea",
      descriptionEn: "Sweet",
      availableFrom: "2099-06-01",
      availableThrough: "2099-08-31",
      active: true,
      showOnHomepage: true,
      showOnReserve: true,
      packages: [{ labelFi: "3L Laatikko", labelEn: "3L Box", volumeMl: 3000, priceCents: 3500, active: true }],
    });

    // Reorder: Raspberry first, Strawberry second
    await reorderProducts(database, [p2.product.id, p1.product.id]);

    const managerList = await listManagerProducts(database);
    expect(managerList[0].product.id).toBe(p2.product.id);
    expect(managerList[1].product.id).toBe(p1.product.id);

    const publicCatalog = await getPublicCatalog(database);
    expect(publicCatalog).not.toBeNull();
    const publicProducts = publicCatalog!.rows.map((r) => r.product.id);
    expect(publicProducts[0]).toBe(p2.product.id);
  });

  it("moves a product within the complete shop order and treats the boundaries as no-ops", async () => {
    const create = (code: string, nameFi: string) => createProduct(database, {
      ...productInput(code, "2099-06-01", "2099-08-31"),
      nameFi,
      nameEn: nameFi,
      packages: [{ labelFi: "Box", labelEn: "Box", volumeMl: 1000, priceCents: 1000, active: true }],
    });
    const alpha = await create("MOVE_ALPHA", "Alpha");
    const bravo = await create("MOVE_BRAVO", "Bravo");
    const charlie = await create("MOVE_CHARLIE", "Charlie");
    const delta = await create("MOVE_DELTA", "Delta");

    const moveResult = await moveProductDomain(database, charlie.product.id, "up", TEST_ACTOR);

    expect(moveResult).toEqual({ productId: charlie.product.id, moved: true });
    expect((await listManagerProducts(database)).map((row) => row.product.id)).toEqual([
      alpha.product.id,
      charlie.product.id,
      bravo.product.id,
      delta.product.id,
    ]);

    const boundaryResult = await moveProductDomain(database, alpha.product.id, "up", TEST_ACTOR);
    expect(boundaryResult).toEqual({ productId: alpha.product.id, moved: false });
    await expect(moveProductDomain(database, "missing-product", "down", TEST_ACTOR)).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });

    const reorderAudit = (await database.select().from(auditEntries).where(eq(auditEntries.action, "product.reordered")))[0];
    expect(JSON.parse(reorderAudit.detailsJson)).toEqual({
      productId: charlie.product.id,
      direction: "up",
      fromPosition: 2,
      toPosition: 1,
    });
  });

  it("archives and un-archives products correctly", async () => {
    const p = await createProduct(database, {
      code: "BLUEBERRY",
      slug: "blueberry",
      nameFi: "Mustikka",
      nameEn: "Blueberry",
      descriptionFi: "Metsä",
      descriptionEn: "Wild",
      availableFrom: "2099-06-01",
      availableThrough: "2099-08-31",
      active: true,
      showOnHomepage: true,
      showOnReserve: true,
      packages: [{ labelFi: "5L Laatikko", labelEn: "5L Box", volumeMl: 5000, priceCents: 4500, active: true }],
    });

    // Archive
    const archived = await setProductActive(database, p.product.id, false);
    expect(archived.product.active).toBe(false);

    // Un-archive
    const unarchived = await setProductActive(database, p.product.id, true);
    expect(unarchived.product.active).toBe(true);
  });

  it("creates upcoming product Puolukka and verifies getPublicCatalog returns seasonal dates", async () => {
    const puolukka = await createProduct(database, {
      code: "PUOLUKKA",
      slug: "puolukka",
      nameFi: "Puolukka",
      nameEn: "Lingonberry",
      descriptionFi: "Tuoretta puolukkaa",
      descriptionEn: "Fresh lingonberries",
      availableFrom: "2099-08-24",
      availableThrough: "2099-10-16",
      active: true,
      showOnHomepage: true,
      showOnReserve: true,
      packages: [{ labelFi: "10L Sanko", labelEn: "10L Bucket", volumeMl: 10000, priceCents: 5000, active: true }],
    });

    const publicCatalog = await getPublicCatalog(database);
    expect(publicCatalog).not.toBeNull();
    const item = publicCatalog!.rows.find((r) => r.product.id === puolukka.product.id);
    expect(item).toBeDefined();
    expect(item!.product.availableFrom).toBe("2099-08-24");
    expect(item!.product.availableThrough).toBe("2099-10-16");
  });

  it.each([
    ["legacy row inserted first", false],
    ["seasonal row inserted first", true],
  ] as const)("prefers the resolved seasonal availability row over a legacy row on the same date (%s)", async (_label, seasonalFirst) => {
    const product = await createProduct(database, {
      code: "SEASONAL_PREFERENCE",
      slug: "seasonal-preference",
      nameFi: "Kausi",
      nameEn: "Seasonal",
      descriptionFi: "",
      descriptionEn: "",
      availableFrom: "2099-06-01",
      availableThrough: "2099-08-31",
      active: true,
      showOnHomepage: true,
      showOnReserve: true,
      packages: [{ labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 4000, active: true }],
    });
    const seasonId = "preference-season";
    const now = new Date().toISOString();
    await database.insert(harvestSeasons).values({
      id: seasonId,
      shopId: "shop-default",
      productId: product.product.id,
      nameFi: "Kesä",
      nameEn: "Summer",
      startDate: "2099-06-01",
      endDate: "2099-08-31",
      status: "UPCOMING",
      targetVolumeMl: 10000,
      notes: null,
      createdAt: now,
      updatedAt: now,
    });
    const legacyRow = {
      id: "legacy-preference-row",
      shopId: "shop-default",
      productId: product.product.id,
      seasonId: null,
      businessDate: "2099-06-15",
      capacityMl: 5000,
      reservedMl: 5000,
      acceptsOrders: true,
      manualSoldOut: true,
      manualSoldOutReason: "Legacy closed",
      version: 1,
      updatedAt: now,
    };
    const seasonalRow = {
      ...legacyRow,
      id: "seasonal-preference-row",
      seasonId,
      capacityMl: 20000,
      reservedMl: 3000,
      manualSoldOut: false,
      manualSoldOutReason: null,
    };
    await database.insert(availability).values(seasonalFirst ? [seasonalRow, legacyRow] : [legacyRow, seasonalRow]);

    const publicCatalog = await getPublicCatalog(database);
    const dateRows = publicCatalog!.rows.filter(
      (row) => row.product.id === product.product.id && row.availability?.businessDate === "2099-06-15",
    );
    expect(dateRows).toHaveLength(1);
    expect(dateRows[0].availability).toMatchObject({
      id: "seasonal-preference-row",
      seasonId,
      capacityMl: 20000,
      reservedMl: 3000,
      manualSoldOut: false,
    });
  });

  it("keeps a product listed without dates when its sale dates ended before its later rows (#744)", async () => {
    const { product } = await createProduct(database, { code: "ENDED", slug: "ended", nameFi: "Mustikka", nameEn: "Blueberry", descriptionFi: "", descriptionEn: "", availableFrom: dateOffset(-20), availableThrough: dateOffset(3), active: true, showOnHomepage: true, showOnReserve: true, packages: [{ labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 4000, active: true }] });
    const updatedAt = new Date().toISOString();
    await database.insert(availability).values([2, 5].map((days) => ({ id: `ended-${days}`, shopId: "shop-default", productId: product.id, businessDate: dateOffset(days), capacityMl: 10000, updatedAt })));
    const listed = async () => (await getPublicCatalog(database))!.rows.filter((row) => row.product.id === product.id).map((row) => row.availability?.id ?? null);

    expect(await listed()).toEqual(["ended-2"]);
    await database.update(products).set({ availableThrough: dateOffset(-1) }).where(eq(products.id, product.id));
    expect(await listed()).toEqual([null]);
  });

  it("hides legacy availability when a covering season has no seasonal row", async () => {
    const product = await createProduct(database, {
      code: "LEGACY_FALLBACK",
      slug: "legacy-fallback",
      nameFi: "Perintö",
      nameEn: "Legacy fallback",
      descriptionFi: "",
      descriptionEn: "",
      availableFrom: "2099-06-01",
      availableThrough: "2099-08-31",
      active: true,
      showOnHomepage: true,
      showOnReserve: true,
      packages: [{ labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 4000, active: true }],
    });
    const now = new Date().toISOString();
    await database.insert(harvestSeasons).values({
      id: "fallback-season",
      shopId: "shop-default",
      productId: product.product.id,
      nameFi: "Kesä",
      nameEn: "Summer",
      startDate: "2099-06-01",
      endDate: "2099-08-31",
      status: "UPCOMING",
      targetVolumeMl: 10000,
      notes: null,
      createdAt: now,
      updatedAt: now,
    });
    await database.insert(availability).values({
      id: "fallback-legacy-row",
      shopId: "shop-default",
      productId: product.product.id,
      seasonId: null,
      businessDate: "2099-06-15",
      capacityMl: 8000,
      reservedMl: 1000,
      acceptsOrders: true,
      manualSoldOut: false,
      version: 1,
      updatedAt: now,
    });

    const publicCatalog = await getPublicCatalog(database);
    const dateRows = publicCatalog!.rows.filter(
      (row) => row.product.id === product.product.id && row.availability?.businessDate === "2099-06-15",
    );
    expect(dateRows).toHaveLength(0);
    const productRows = publicCatalog!.rows.filter((row) => row.product.id === product.product.id);
    expect(productRows).toHaveLength(1);
    expect(productRows[0].availability).toBeNull();
  });

  it("omits ambiguous overlapping-season dates without failing the public catalog", async () => {
    const product = await createProduct(database, {
      code: "OVERLAPPING_SEASONS",
      slug: "overlapping-seasons",
      nameFi: "Päällekkäinen",
      nameEn: "Overlapping",
      descriptionFi: "",
      descriptionEn: "",
      availableFrom: "2099-06-01",
      availableThrough: "2099-08-31",
      active: true,
      showOnHomepage: true,
      showOnReserve: true,
      packages: [{ labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 4000, active: true }],
    });
    const other = await createProduct(database, {
      code: "OTHER_AVAILABILITY",
      slug: "other-availability",
      nameFi: "Muu",
      nameEn: "Other",
      descriptionFi: "",
      descriptionEn: "",
      availableFrom: "2099-06-01",
      availableThrough: "2099-08-31",
      active: true,
      showOnHomepage: true,
      showOnReserve: true,
      packages: [{ labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 4000, active: true }],
    });
    const now = new Date().toISOString();
    await database.insert(harvestSeasons).values([
      {
        id: "overlap-season-one",
        shopId: "shop-default",
        productId: product.product.id,
        nameFi: "Kesä 1",
        nameEn: "Summer 1",
        startDate: "2099-06-01",
        endDate: "2099-08-31",
        status: "UPCOMING",
        targetVolumeMl: 10000,
        notes: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "overlap-season-two",
        shopId: "shop-default",
        productId: product.product.id,
        nameFi: "Kesä 2",
        nameEn: "Summer 2",
        startDate: "2099-06-01",
        endDate: "2099-08-31",
        status: "ACTIVE",
        targetVolumeMl: 10000,
        notes: null,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await database.insert(availability).values([
      {
        id: "overlap-row",
        shopId: "shop-default",
        productId: product.product.id,
        seasonId: "overlap-season-one",
        businessDate: "2099-06-15",
        capacityMl: 10000,
        reservedMl: 0,
        acceptsOrders: true,
        manualSoldOut: false,
        version: 1,
        updatedAt: now,
      },
      {
        id: "other-row",
        shopId: "shop-default",
        productId: other.product.id,
        seasonId: null,
        businessDate: "2099-06-16",
        capacityMl: 7000,
        reservedMl: 0,
        acceptsOrders: true,
        manualSoldOut: false,
        version: 1,
        updatedAt: now,
      },
    ]);

    const publicCatalog = await getPublicCatalog(database);
    expect(publicCatalog).not.toBeNull();
    const ambiguousRows = publicCatalog!.rows.filter(
      (row) => row.product.id === product.product.id && row.availability?.businessDate === "2099-06-15",
    );
    expect(ambiguousRows).toHaveLength(0);
    const productRows = publicCatalog!.rows.filter((row) => row.product.id === product.product.id);
    expect(productRows).toHaveLength(1);
    expect(productRows[0].availability).toBeNull();
    const otherRow = publicCatalog!.rows.find(
      (row) => row.product.id === other.product.id && row.availability?.businessDate === "2099-06-16",
    );
    expect(otherRow?.availability).toMatchObject({ id: "other-row", capacityMl: 7000 });
  });

  it("hides seasonal availability that no longer falls inside its season window", async () => {
    const product = await createProduct(database, {
      code: "EXPIRED_SEASON_WINDOW",
      slug: "expired-season-window",
      nameFi: "Vanhentunut",
      nameEn: "Expired window",
      descriptionFi: "",
      descriptionEn: "",
      availableFrom: "2099-06-01",
      availableThrough: "2099-08-31",
      active: true,
      showOnHomepage: true,
      showOnReserve: true,
      packages: [{ labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 4000, active: true }],
    });
    const now = new Date().toISOString();
    await database.insert(harvestSeasons).values({
      id: "shortened-season",
      shopId: "shop-default",
      productId: product.product.id,
      nameFi: "Lyhennetty",
      nameEn: "Shortened",
      startDate: "2099-06-01",
      endDate: "2099-08-31",
      status: "UPCOMING",
      targetVolumeMl: 10000,
      notes: null,
      createdAt: now,
      updatedAt: now,
    });
    await database.insert(availability).values({
      id: "outside-season-row",
      shopId: "shop-default",
      productId: product.product.id,
      seasonId: "shortened-season",
      businessDate: "2099-07-15",
      capacityMl: 12000,
      reservedMl: 0,
      acceptsOrders: true,
      manualSoldOut: false,
      version: 1,
      updatedAt: now,
    });
    await database
      .update(harvestSeasons)
      .set({ endDate: "2099-06-30" })
      .where(eq(harvestSeasons.id, "shortened-season"));

    const publicCatalog = await getPublicCatalog(database);
    expect(publicCatalog).not.toBeNull();
    const dateRows = publicCatalog!.rows.filter(
      (row) => row.product.id === product.product.id && row.availability?.businessDate === "2099-07-15",
    );
    expect(dateRows).toHaveLength(0);
    const productRows = publicCatalog!.rows.filter((row) => row.product.id === product.product.id);
    expect(productRows).toHaveLength(1);
    expect(productRows[0].availability).toBeNull();
  });

  it("reports product readiness blockers and becomes ready with season capacity", async () => {
    const product = await createProduct(database, {
      code: "READINESS",
      slug: "readiness",
      nameFi: "Valmius",
      nameEn: "Readiness",
      descriptionFi: "",
      descriptionEn: "",
      availableFrom: "2099-06-01",
      availableThrough: "2099-08-31",
      active: true,
      packages: [{ labelFi: "5L", labelEn: "5L", volumeMl: 5000, priceCents: 4000, active: true }],
    });

    const before = await getProductReadiness(database, product.product.id);
    expect(before.ready).toBe(false);
    // Before the cutover the product sells on its own sale dates, so a missing harvest does not block it (#485).
    expect(before.blockers).toEqual(["availability"]);
    expect(before.pricing.seasonAware).toBe(false);

    const seasonId = "readiness-season";
    await database.insert(harvestSeasons).values({ id: seasonId, shopId: "shop-default", productId: product.product.id, nameFi: "Kesä", nameEn: "Summer", startDate: "2099-06-01", endDate: "2099-08-31", status: "UPCOMING", targetVolumeMl: 10000, notes: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    await database.insert(availability).values({ id: "readiness-availability", shopId: "shop-default", productId: product.product.id, seasonId, businessDate: "2099-06-01", capacityMl: 10000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, version: 1, updatedAt: new Date().toISOString() });

    const after = await getProductReadiness(database, product.product.id);
    expect(after.ready).toBe(true);
    expect(after.blockers).toEqual([]);
  });
});
