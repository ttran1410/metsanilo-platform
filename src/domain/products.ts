import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, mediaAttachments, mediaAssets, orders, packages, products, reviews } from "@/db/schema";
import { isSupportedCalendarDate } from "@/lib/calendar-date";
import { env } from "@/lib/env";
import { DomainError } from "./errors";
import { loadProductSales, shopToday } from "./product-sales";

const codePattern = /^[A-Z0-9][A-Z0-9_-]{1,39}$/;

export type ProductInput = {
  code: string;
  slug: string;
  nameFi: string;
  nameEn: string;
  descriptionFi: string;
  descriptionEn: string;
  /** Sale dates of a product without harvests, before the cutover. Leave out to keep them. */
  availableFrom?: string;
  availableThrough?: string;
  active: boolean;
  showOnHomepage?: boolean;
  showOnReserve?: boolean;
};

type ProductColor = NonNullable<typeof products.$inferSelect["color"]>;

/** Berries that keep one agreed colour. drizzle/0056 gave the products of that time the same colours. */
const BERRY_COLORS: Array<[RegExp, ProductColor]> = [
  [/blueberr|bilberr|mustik/i, "blue"],
  [/lingonberr|puoluk/i, "red"],
  [/raspberr|vadel/i, "pink"],
  [/cloudberr|lakka|hilla/i, "amber"],
];

/** The berry's own colour when no other product has it, otherwise the colour the fewest products use. */
export function pickProductColor(product: { nameFi: string; nameEn: string }, takenColors: Array<ProductColor | null>): ProductColor {
  const own = BERRY_COLORS.find(([names]) => names.test(`${product.nameFi} ${product.nameEn}`))?.[1];
  if (own && !takenColors.includes(own)) return own;
  const uses = (color: ProductColor) => takenColors.filter((taken) => taken === color).length;
  return products.color.enumValues.reduce((best, color) => uses(color) < uses(best) ? color : best);
}

type ProductWindowDatabase = Pick<Database, "query" | "select" | "update">;

type PackageInput = {
  labelFi: string;
  labelEn: string;
  volumeMl: number;
  priceCents: number;
  active: boolean;
  sortOrder?: number;
  isDefault?: boolean;
};

function cleanText(value: string, field: string, max: number, required = true) {
  const clean = value.trim();
  if (required && !clean) throw new DomainError("VALIDATION_ERROR", `${field} is required`, 422, { [field]: "Required" });
  if (clean.length > max) throw new DomainError("VALIDATION_ERROR", `${field} is too long`, 422, { [field]: `Maximum ${max} characters` });
  return clean;
}

function validateProduct(input: ProductInput, saleDates?: { availableFrom: string; availableThrough: string }) {
  const code = input.code.trim().toUpperCase();
  const slug = input.slug.trim().toLowerCase();
  if (!codePattern.test(code)) throw new DomainError("VALIDATION_ERROR", "Code must be 2–40 uppercase letters, numbers, hyphens, or underscores", 422, { code: "Invalid code" });
  if (!/^[a-z0-9][a-z0-9-]{1,79}$/.test(slug)) throw new DomainError("VALIDATION_ERROR", "Slug must use lowercase letters, numbers, and hyphens", 422, { slug: "Invalid slug" });
  const availableFrom = input.availableFrom ?? saleDates?.availableFrom ?? "";
  const availableThrough = input.availableThrough ?? saleDates?.availableThrough ?? "";
  // Kept dates are not checked: an impossible one from before #800 must not block edits by someone who cannot change it.
  const datesKept = availableFrom === saleDates?.availableFrom && availableThrough === saleDates.availableThrough;
  if (!datesKept && !(isSupportedCalendarDate(availableFrom) && isSupportedCalendarDate(availableThrough)) || availableFrom > availableThrough) {
    throw new DomainError("VALIDATION_ERROR", "Availability dates are invalid", 422, { availableFrom: "Invalid date window" });
  }
  return {
    code, slug,
    nameFi: cleanText(input.nameFi, "nameFi", 120), nameEn: cleanText(input.nameEn, "nameEn", 120),
    descriptionFi: cleanText(input.descriptionFi, "descriptionFi", 5000, false), descriptionEn: cleanText(input.descriptionEn, "descriptionEn", 5000, false),
    availableFrom, availableThrough, active: input.active,
    showOnHomepage: input.showOnHomepage ?? true, showOnReserve: input.showOnReserve ?? true,
  };
}

function validatePackage(input: PackageInput) {
  if (!Number.isSafeInteger(input.volumeMl) || input.volumeMl <= 0) throw new DomainError("VALIDATION_ERROR", "Package litres must be positive", 422, { volumeMl: "Must be positive" });
  if (!Number.isSafeInteger(input.priceCents) || input.priceCents < 0) throw new DomainError("VALIDATION_ERROR", "Package price must be non-negative cents", 422, { priceCents: "Must be non-negative" });
  return {
    labelFi: cleanText(input.labelFi, "labelFi", 120), labelEn: cleanText(input.labelEn, "labelEn", 120),
    volumeMl: input.volumeMl, priceCents: input.priceCents, active: input.active,
    sortOrder: input.sortOrder ?? 0, isDefault: input.isDefault ?? false,
  };
}

export async function listManagerProducts(database: Database, productIds?: string[], shopId: string = env().SHOP_ID) {
  const rows = await database.select({ product: products, package: packages }).from(products)
    .leftJoin(packages, and(eq(packages.productId, products.id), eq(packages.shopId, products.shopId)))
    .where(and(eq(products.shopId, shopId), productIds?.length ? inArray(products.id, productIds) : undefined)).orderBy(asc(products.sortOrder), asc(products.nameFi), asc(packages.sortOrder), asc(packages.volumeMl));
  const grouped = new Map<string, { product: typeof products.$inferSelect; packages: Array<typeof packages.$inferSelect> }>();
  for (const row of rows) {
    let group = grouped.get(row.product.id);
    if (!group) { group = { product: row.product, packages: [] }; grouped.set(row.product.id, group); }
    if (row.package) group.packages.push(row.package);
  }
  const media = await database.select({ attachment: mediaAttachments, asset: mediaAssets }).from(mediaAttachments)
    .innerJoin(mediaAssets, and(eq(mediaAssets.id, mediaAttachments.assetId), eq(mediaAssets.shopId, mediaAttachments.shopId)))
    .where(and(eq(mediaAttachments.shopId, shopId), productIds?.length ? inArray(mediaAttachments.productId, productIds) : undefined)).orderBy(asc(mediaAttachments.sortOrder));
  const sales = await loadProductSales(database, shopId, [...grouped.values()].map((item) => item.product));
  return [...grouped.values()].map((item) => ({ ...item, sales: sales.get(item.product.id)!, packages: [...item.packages].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.sortOrder - b.sortOrder || b.volumeMl - a.volumeMl), media: media.filter((row) => row.attachment.productId === item.product.id).map((row) => ({ ...row.asset, attachmentId: row.attachment.id, sortOrder: row.attachment.sortOrder, isPrimary: row.attachment.isPrimary })) }));
}

export async function getProductReadiness(database: Database, productId: string) {
  const shopId = env().SHOP_ID;
  const product = await database.query.products.findFirst({ where: and(eq(products.id, productId), eq(products.shopId, shopId)) });
  if (!product) throw new DomainError("NOT_FOUND", "Product not found", 404);

  const [packageRows, availabilityRows, sales, today] = await Promise.all([
    database.select().from(packages).where(and(eq(packages.productId, productId), eq(packages.shopId, shopId))),
    database.select({ seasonId: availability.seasonId, businessDate: availability.businessDate }).from(availability).where(and(eq(availability.productId, productId), eq(availability.shopId, shopId))),
    loadProductSales(database, shopId, [product]),
    shopToday(database, shopId),
  ]);
  // After the cutover only a harvest that is active together with its season can sell, and only from its own days.
  // Before it the product sells on its own sale dates, with or without a harvest.
  const enforced = env().SHARED_SEASONS_ENFORCED;
  const sellable = sales.get(productId)!.windows.filter((window) => !enforced || window.status === "ACTIVE");

  const checks = {
    active: product.active,
    bilingualName: Boolean(product.nameFi.trim() && product.nameEn.trim()),
    activePackage: packageRows.some((item) => item.active),
    defaultPackage: packageRows.some((item) => item.active && item.isDefault),
    harvestSeason: sellable.length > 0,
    availability: enforced
      ? availabilityRows.some((row) => row.businessDate >= today && sellable.some((window) => window.assignmentId === row.seasonId && window.startDate <= row.businessDate && row.businessDate <= window.endDate))
      : availabilityRows.length > 0,
  };
  const blockers = Object.entries(checks).filter(([, passed]) => !passed).map(([key]) => key);

  return {
    productId,
    ready: blockers.length === 0,
    checks,
    blockers,
    pricing: {
      model: "PACKAGE_CATALOG" as const,
      seasonAware: false,
      decision: "Package prices are global; season-specific pricing requires an explicit future pricing model.",
    },
  };
}

export async function createProduct(database: Database, input: ProductInput & { packages: PackageInput[] }, actor: string) {
  const shopId = env().SHOP_ID;
  // After the cutover harvests decide when a product sells; the stored sale dates are then unused, so one day is enough.
  const today = env().SHARED_SEASONS_ENFORCED ? await shopToday(database, shopId) : null;
  const product = validateProduct(today ? { ...input, availableFrom: today, availableThrough: today } : input);
  if (!input.packages.length) throw new DomainError("VALIDATION_ERROR", "At least one package is required", 422);
  const packageValues = input.packages.map(validatePackage);
  const id = randomUUID();
  await database.transaction(async (tx) => {
    try {
      const taken = await tx.select({ color: products.color }).from(products).where(eq(products.shopId, shopId));
      await tx.insert(products).values({ id, shopId, ...product, color: pickProductColor(product, taken.map((row) => row.color)) });
      const explicitDefaultIndex = packageValues.findIndex((item) => item.isDefault);
      const fallbackIndex = explicitDefaultIndex >= 0 ? explicitDefaultIndex : Math.max(0, packageValues.findIndex((item) => item.volumeMl === 10000) >= 0 ? packageValues.findIndex((item) => item.volumeMl === 10000) : packageValues.reduce((best, item, index, all) => item.volumeMl > all[best].volumeMl ? index : best, 0));
      await tx.insert(packages).values(packageValues.map((item, index) => ({ id: randomUUID(), shopId, productId: id, ...item, sortOrder: index, isDefault: index === fallbackIndex })));
    } catch (error) {
      const databaseError = error as { cause?: { message?: string; cause?: { message?: string } } };
      const message = `${String(error)} ${databaseError.cause?.message ?? ""} ${databaseError.cause?.cause?.message ?? ""}`.toLowerCase();
      if (message.includes("unique") || message.includes("constraint")) throw new DomainError("DUPLICATE_PRODUCT", "Product code or slug already exists", 409);
      throw error;
    }
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "product.created", entityType: "product", entityId: id, detailsJson: JSON.stringify({ code: product.code }), createdAt: new Date().toISOString() });
  });
  return (await listManagerProducts(database)).find((item) => item.product.id === id)!;
}

/**
 * Closes open days outside the sale dates and reopens the ones an earlier change closed. Orders and reserved litres
 * outside the dates refuse a change of dates, but not a save that keeps them: staff may have sold there (#725).
 */
export async function synchronizeProductAvailabilityWindow(
  transaction: ProductWindowDatabase,
  productId: string,
  availableFrom: string,
  availableThrough: string,
  { datesChanged = true }: { datesChanged?: boolean } = {},
) {
  const shopId = env().SHOP_ID;
  const activeOrders = await transaction.select({ id: orders.id, fulfillmentDate: orders.fulfillmentDate }).from(orders).where(and(
    eq(orders.productId, productId),
    eq(orders.shopId, shopId),
    inArray(orders.status, ["NEW", "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY"]),
  ));
  const conflictingOrder = activeOrders.find((order) => order.fulfillmentDate < availableFrom || order.fulfillmentDate > availableThrough);
  if (datesChanged && conflictingOrder) throw new DomainError("PRODUCT_WINDOW_CONFLICT", "Availability window would exclude an active order", 409, { orderId: conflictingOrder.id });

  // A finished order keeps its litres reserved, so sold days in the past would block every later date change (#706).
  const today = await shopToday(transaction, shopId);
  const conflictingAvailability = await transaction.select({ id: availability.id }).from(availability).where(and(
    eq(availability.productId, productId),
    eq(availability.shopId, shopId),
    or(lt(availability.businessDate, availableFrom), gt(availability.businessDate, availableThrough)),
    gt(availability.reservedMl, 0),
    gte(availability.businessDate, today),
  )).limit(1);
  if (datesChanged && conflictingAvailability.length) throw new DomainError("PRODUCT_WINDOW_CONFLICT", "Availability window would exclude reserved harvest capacity", 409, { availabilityId: conflictingAvailability[0].id });

  // Only reopen rows a previous product-window contraction closed, identified by the
  // persisted marker, never by reason text: staff may type the same reason (#492).
  const availabilityToReopen = await transaction.select({ id: availability.id }).from(availability).where(and(
    eq(availability.productId, productId),
    eq(availability.shopId, shopId),
    eq(availability.closedByProductWindow, true),
    gte(availability.businessDate, availableFrom),
    lte(availability.businessDate, availableThrough),
  ));
  const now = new Date().toISOString();
  await transaction.update(availability).set({
    acceptsOrders: false,
    manualSoldOut: true,
    manualSoldOutReason: "Outside product availability window",
    closedByProductWindow: true,
    version: sql`${availability.version} + 1`,
    updatedAt: now,
  }).where(and(
    eq(availability.productId, productId),
    eq(availability.shopId, shopId),
    or(lt(availability.businessDate, availableFrom), gt(availability.businessDate, availableThrough)),
    eq(availability.reservedMl, 0),
    or(eq(availability.acceptsOrders, true), eq(availability.manualSoldOut, false)),
  ));

  const newlyReservedAvailability = await transaction.select({ id: availability.id }).from(availability).where(and(
    eq(availability.productId, productId),
    eq(availability.shopId, shopId),
    or(lt(availability.businessDate, availableFrom), gt(availability.businessDate, availableThrough)),
    gt(availability.reservedMl, 0),
    gte(availability.businessDate, today),
  )).limit(1);
  if (datesChanged && newlyReservedAvailability.length) throw new DomainError("PRODUCT_WINDOW_CONFLICT", "Availability window would exclude reserved harvest capacity", 409, { availabilityId: newlyReservedAvailability[0].id });

  if (availabilityToReopen.length) {
    await transaction.update(availability).set({
      acceptsOrders: true,
      manualSoldOut: false,
      manualSoldOutReason: null,
      closedByProductWindow: false,
      version: sql`${availability.version} + 1`,
      updatedAt: now,
    }).where(and(
      eq(availability.productId, productId),
      eq(availability.shopId, shopId),
      eq(availability.closedByProductWindow, true),
      gte(availability.businessDate, availableFrom),
      lte(availability.businessDate, availableThrough),
    ));
  }

  return {
    activeOrdersChecked: activeOrders.length,
    reservedAvailabilityChecked: conflictingAvailability.length,
    systemClosedDatesReopened: availabilityToReopen.length,
  };
}

/** Once a product has harvest dates they decide when it sells, so its own sale dates are read-only (#485). */
async function assertSaleDatesEditable(transaction: ProductWindowDatabase, productId: string) {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  const [harvest] = SHARED_SEASONS_ENFORCED ? [] : await transaction.select({ id: harvestSeasons.id }).from(harvestSeasons)
    .where(and(eq(harvestSeasons.shopId, SHOP_ID), eq(harvestSeasons.productId, productId), isNull(harvestSeasons.archivedAt))).limit(1);
  if (!SHARED_SEASONS_ENFORCED && !harvest) return;
  throw new DomainError("PRODUCT_DATES_MANAGED", "This product sells on its harvest dates. Change the harvest instead.", 409, { availableFrom: "Set by the product's harvests" });
}

/** Product copy (names and descriptions) needs `catalog.product.copy`; codes, dates, and visibility need `catalog.product.write` (#603). */
const PRODUCT_COPY_FIELDS = ["nameFi", "nameEn", "descriptionFi", "descriptionEn"] as const;

export async function updateProduct(database: Database, id: string, input: ProductInput, actor: string, access: { canEditCopy: boolean; canEditProduct: boolean } = { canEditCopy: true, canEditProduct: true }) {
  const shopId = env().SHOP_ID;
  const current = await database.query.products.findFirst({ where: and(eq(products.id, id), eq(products.shopId, shopId)) });
  if (!current) throw new DomainError("NOT_FOUND", "Product not found", 404);
  const product = validateProduct(input, current);
  const saleDatesChanged = product.availableFrom !== current.availableFrom || product.availableThrough !== current.availableThrough;
  const changed = (Object.keys(product) as Array<keyof typeof product>).filter((field) => product[field] !== current[field]);
  const isCopy = (field: string) => (PRODUCT_COPY_FIELDS as readonly string[]).includes(field);
  if (changed.some(isCopy) && !access.canEditCopy) throw new DomainError("FORBIDDEN", "Permission required: catalog.product.copy", 403);
  if (changed.some((field) => !isCopy(field)) && !access.canEditProduct) throw new DomainError("FORBIDDEN", "Permission required: catalog.product.write", 403);
  await database.transaction(async (tx) => {
    if (saleDatesChanged) await assertSaleDatesEditable(tx, id);
    let rowsAffected: number;
    try {
      const updateResult = await tx.update(products).set(product).where(and(
        eq(products.id, id),
        eq(products.shopId, shopId),
        eq(products.code, current.code),
        eq(products.slug, current.slug),
        eq(products.nameFi, current.nameFi),
        eq(products.nameEn, current.nameEn),
        eq(products.descriptionFi, current.descriptionFi),
        eq(products.descriptionEn, current.descriptionEn),
        eq(products.availableFrom, current.availableFrom),
        eq(products.availableThrough, current.availableThrough),
        eq(products.active, current.active),
        eq(products.showOnHomepage, current.showOnHomepage),
        eq(products.showOnReserve, current.showOnReserve),
      )).run();
      rowsAffected = updateResult.rowsAffected;
    } catch (error) {
      if (String(error).toLowerCase().includes("unique")) throw new DomainError("DUPLICATE_PRODUCT", "Product code or slug already exists", 409);
      throw error;
    }

    if (rowsAffected !== 1) {
      const stillExists = await tx.query.products.findFirst({ where: and(eq(products.id, id), eq(products.shopId, shopId)) });
      if (!stillExists) throw new DomainError("NOT_FOUND", "Product not found", 404);
      throw new DomainError("STALE_VERSION", "Product changed", 409);
    }

    // Only a change of the sale dates may close or reopen days; any other edit leaves every harvest alone (#485).
    const windowImpact = saleDatesChanged ? await synchronizeProductAvailabilityWindow(tx, id, product.availableFrom, product.availableThrough) : null;
    const now = new Date().toISOString();

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId,
      actor,
      action: "product.updated",
      entityType: "product",
      entityId: id,
      detailsJson: JSON.stringify({
        changedFields: Object.keys(product).filter((field) => current[field as keyof typeof current] !== product[field as keyof typeof product]),
        from: { code: current.code, slug: current.slug, availableFrom: current.availableFrom, availableThrough: current.availableThrough, showOnHomepage: current.showOnHomepage, showOnReserve: current.showOnReserve },
        to: { code: product.code, slug: product.slug, availableFrom: product.availableFrom, availableThrough: product.availableThrough, showOnHomepage: product.showOnHomepage, showOnReserve: product.showOnReserve },
        impact: windowImpact,
      }),
      createdAt: now,
    });
  });
  return (await listManagerProducts(database)).find((item) => item.product.id === id)!;
}

export async function setProductActive(database: Database, id: string, active: boolean, actor: string) {
  const shopId = env().SHOP_ID;
  await database.transaction(async (tx) => {
    const result = await tx.update(products).set({ active }).where(and(eq(products.id, id), eq(products.shopId, shopId))).run();
    if (result.rowsAffected !== 1) throw new DomainError("NOT_FOUND", "Product not found", 404);
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: active ? "product.activated" : "product.archived", entityType: "product", entityId: id, detailsJson: JSON.stringify({ active }), createdAt: new Date().toISOString() });
  });
  return (await listManagerProducts(database)).find((item) => item.product.id === id)!;
}

export async function deleteProduct(database: Database, id: string, actor: string) {
  const shopId = env().SHOP_ID;
  await database.transaction(async (tx) => {
    // Every table that references a product, except its packages, which are deleted with it.
    for (const table of [availability, orders, harvestSeasons, reviews]) {
      const [reference] = await tx.select({ id: table.id }).from(table).where(and(eq(table.productId, id), eq(table.shopId, shopId))).limit(1);
      if (reference) throw new DomainError("PRODUCT_IN_USE", "Product is referenced and can only be archived", 409);
    }
    // Only an image whose asset is in this shop counts. Attachments to another shop's asset are hidden and cannot
    // be removed (#769), so they are deleted with the product instead of blocking it (#915).
    const productAttachments = and(eq(mediaAttachments.productId, id), eq(mediaAttachments.shopId, shopId));
    const [image] = await tx.select({ id: mediaAttachments.id }).from(mediaAttachments)
      .innerJoin(mediaAssets, and(eq(mediaAssets.id, mediaAttachments.assetId), eq(mediaAssets.shopId, mediaAttachments.shopId)))
      .where(productAttachments).limit(1);
    if (image) throw new DomainError("PRODUCT_IN_USE", "Product is referenced and can only be archived", 409);
    const brokenMedia = await tx.delete(mediaAttachments).where(productAttachments).run();
    await tx.delete(packages).where(and(eq(packages.productId, id), eq(packages.shopId, shopId)));
    const result = await tx.delete(products).where(and(eq(products.id, id), eq(products.shopId, shopId))).run();
    if (result.rowsAffected !== 1) throw new DomainError("NOT_FOUND", "Product not found", 404);
    const details = brokenMedia.rowsAffected ? { brokenMediaAttachmentsRemoved: brokenMedia.rowsAffected } : {};
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "product.deleted", entityType: "product", entityId: id, detailsJson: JSON.stringify(details), createdAt: new Date().toISOString() });
  });
  return { id, deleted: true };
}

export async function createPackage(database: Database, productId: string, input: PackageInput, actor: string) {
  const shopId = env().SHOP_ID;
  const product = await database.query.products.findFirst({ where: and(eq(products.id, productId), eq(products.shopId, shopId)) });
  if (!product) throw new DomainError("NOT_FOUND", "Product not found", 404);
  const item = validatePackage(input); const id = randomUUID();
  const existing = await database.select({ id: packages.id, volumeMl: packages.volumeMl, isDefault: packages.isDefault }).from(packages).where(and(eq(packages.productId, productId), eq(packages.shopId, shopId)));
  const makeDefault = item.isDefault === true || (!existing.some((row) => row.isDefault) && (item.volumeMl === 10000 || item.volumeMl >= Math.max(0, ...existing.map((row) => row.volumeMl))));
  await database.transaction(async (tx) => {
    if (makeDefault) await tx.update(packages).set({ isDefault: false }).where(and(eq(packages.productId, productId), eq(packages.shopId, shopId)));
    await tx.insert(packages).values({ id, shopId, productId, ...item, isDefault: makeDefault, sortOrder: existing.length });
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "package.created", entityType: "package", entityId: id, detailsJson: JSON.stringify({ productId }), createdAt: new Date().toISOString() });
  });
  return (await database.query.packages.findFirst({ where: and(eq(packages.id, id), eq(packages.shopId, shopId)) }))!;
}

export async function updatePackage(database: Database, id: string, input: PackageInput, actor: string) {
  const shopId = env().SHOP_ID; const item = validatePackage(input);
  await database.transaction(async (tx) => {
    const current = await tx.query.packages.findFirst({ where: and(eq(packages.id, id), eq(packages.shopId, shopId)) });
    if (!current) throw new DomainError("NOT_FOUND", "Package not found", 404);
    if (current.isDefault && !item.active) throw new DomainError("DEFAULT_PACKAGE_REQUIRED", "Choose another default package before deactivating this package", 409);
    const result = await tx.update(packages).set({ ...item, isDefault: current.isDefault }).where(and(eq(packages.id, id), eq(packages.shopId, shopId))).run();
    if (result.rowsAffected !== 1) throw new DomainError("NOT_FOUND", "Package not found", 404);
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "package.updated", entityType: "package", entityId: id, detailsJson: JSON.stringify({ productId: current.productId, changedFields: { labelFi: [current.labelFi, item.labelFi], labelEn: [current.labelEn, item.labelEn], volumeMl: [current.volumeMl, item.volumeMl], priceCents: [current.priceCents, item.priceCents], active: [current.active, item.active] }, priceImpact: current.priceCents !== item.priceCents ? "Existing orders retain their agreed price; future reservations use the new catalog price." : null }), createdAt: new Date().toISOString() });
  });
  return (await database.query.packages.findFirst({ where: and(eq(packages.id, id), eq(packages.shopId, shopId)) }))!;
}

export async function setDefaultPackage(database: Database, id: string, actor: string) {
  const shopId = env().SHOP_ID;
  await database.transaction(async (tx) => {
    const current = await tx.query.packages.findFirst({ where: and(eq(packages.id, id), eq(packages.shopId, shopId)) });
    if (!current) throw new DomainError("NOT_FOUND", "Package not found", 404);
    if (!current.active) throw new DomainError("DEFAULT_PACKAGE_REQUIRED", "Only active packages can be default", 409);
    await tx.update(packages).set({ isDefault: false }).where(and(eq(packages.productId, current.productId), eq(packages.shopId, shopId)));
    await tx.update(packages).set({ isDefault: true }).where(and(eq(packages.id, id), eq(packages.shopId, shopId)));
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "package.default_changed", entityType: "package", entityId: id, detailsJson: JSON.stringify({ productId: current.productId }), createdAt: new Date().toISOString() });
  });
  return (await database.query.packages.findFirst({ where: and(eq(packages.id, id), eq(packages.shopId, shopId)) }))!;
}

export async function reorderProducts(database: Database, productIds: string[], actor: string) {
  const shopId = env().SHOP_ID;
  const existing = await database.select({ id: products.id }).from(products).where(eq(products.shopId, shopId));
  if (existing.length !== productIds.length || existing.some((row) => !productIds.includes(row.id))) {
    throw new DomainError("VALIDATION_ERROR", "Product reorder must include every product", 422);
  }
  await database.transaction(async (tx) => {
    for (const [index, productId] of productIds.entries()) {
      await tx.update(products).set({ sortOrder: index }).where(and(eq(products.id, productId), eq(products.shopId, shopId)));
    }
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "product.reordered", entityType: "shop", entityId: shopId, detailsJson: JSON.stringify({ productIds }), createdAt: new Date().toISOString() });
  });
  return listManagerProducts(database);
}

export async function moveProduct(database: Database, productId: string, direction: "up" | "down", actor: string) {
  const shopId = env().SHOP_ID;
  return database.transaction(async (tx) => {
    const orderedProducts = await tx.select({ id: products.id }).from(products)
      .where(eq(products.shopId, shopId))
      .orderBy(asc(products.sortOrder), asc(products.nameFi));
    const fromIndex = orderedProducts.findIndex((product) => product.id === productId);
    if (fromIndex === -1) throw new DomainError("NOT_FOUND", "Product not found", 404);

    const toIndex = fromIndex + (direction === "up" ? -1 : 1);
    if (toIndex < 0 || toIndex >= orderedProducts.length) return { productId, moved: false };

    const nextOrder = [...orderedProducts];
    [nextOrder[fromIndex], nextOrder[toIndex]] = [nextOrder[toIndex], nextOrder[fromIndex]];
    for (const [index, product] of nextOrder.entries()) {
      await tx.update(products).set({ sortOrder: index }).where(and(eq(products.id, product.id), eq(products.shopId, shopId)));
    }
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId,
      actor,
      action: "product.reordered",
      entityType: "shop",
      entityId: shopId,
      detailsJson: JSON.stringify({ productId, direction, fromPosition: fromIndex, toPosition: toIndex }),
      createdAt: new Date().toISOString(),
    });
    return { productId, moved: true };
  });
}

export async function reorderPackages(database: Database, productId: string, packageIds: string[], actor: string) {
  const shopId = env().SHOP_ID;
  const existing = await database.select({ id: packages.id }).from(packages).where(and(eq(packages.productId, productId), eq(packages.shopId, shopId)));
  if (existing.length !== packageIds.length || existing.some((row) => !packageIds.includes(row.id))) throw new DomainError("VALIDATION_ERROR", "Package order must include every package for this product", 422);
  await database.transaction(async (tx) => {
    for (const [index, packageId] of packageIds.entries()) await tx.update(packages).set({ sortOrder: index }).where(and(eq(packages.id, packageId), eq(packages.shopId, shopId), eq(packages.productId, productId)));
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "package.reordered", entityType: "product", entityId: productId, detailsJson: JSON.stringify({ packageIds }), createdAt: new Date().toISOString() });
  });
  return listManagerProducts(database);
}

export async function deletePackage(database: Database, id: string, actor: string) {
  const shopId = env().SHOP_ID;
  await database.transaction(async (tx) => {
    const ordered = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.packageId, id), eq(orders.shopId, shopId))).limit(1);
    if (ordered.length) throw new DomainError("PACKAGE_IN_USE", "Package is referenced and can only be archived", 409);
    const current = await tx.query.packages.findFirst({ where: and(eq(packages.id, id), eq(packages.shopId, shopId)) });
    if (!current) throw new DomainError("NOT_FOUND", "Package not found", 404);
    if (current.isDefault) throw new DomainError("DEFAULT_PACKAGE_REQUIRED", "Choose another default package before deleting this package", 409);
    const result = await tx.delete(packages).where(and(eq(packages.id, id), eq(packages.shopId, shopId))).run();
    if (result.rowsAffected !== 1) throw new DomainError("NOT_FOUND", "Package not found", 404);
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "package.deleted", entityType: "package", entityId: id, detailsJson: "{}", createdAt: new Date().toISOString() });
  });
  return { id, deleted: true };
}

/** Every product's names and colour, for people who read orders but not the catalog. */
export function listProductLabels(database: Database, shopId: string) {
  return database.select({ id: products.id, nameFi: products.nameFi, nameEn: products.nameEn, color: products.color })
    .from(products).where(eq(products.shopId, shopId)).orderBy(asc(products.sortOrder), asc(products.nameFi));
}
