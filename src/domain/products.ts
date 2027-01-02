import { randomUUID } from "node:crypto";
import { and, asc, count, eq, gt, gte, inArray, isNull, lt, lte, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, availability, berryPurchases, harvestSeasons, mediaAttachments, mediaAssets, orders, packages, pickerPrices, pickingTrips, products, reviews, waitingListEntries } from "@/db/schema";
import { addCalendarDays, isSupportedCalendarDate } from "@/lib/calendar-date";
import { env } from "@/lib/env";
import { DomainError } from "./errors";
import { CLOSED_ORDER_STATUSES } from "./order-transitions";
import { loadProductSales, productGaps } from "./product-sales";
import { shopToday } from "./shop-time";
import { settingsConflict } from "./settings-conflict";
import { realOrder } from "./test-orders";
import { noteFreedLitres } from "./waiting-list";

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
  offSeasonDisplay?: typeof products.$inferSelect["offSeasonDisplay"];
};

/** The choices a product form may send. Routes validate with these, so they need no table. */
export const OFF_SEASON_DISPLAYS = products.offSeasonDisplay.enumValues;
export const PRODUCT_COLORS = products.color.enumValues;

type ProductColor = NonNullable<typeof products.$inferSelect["color"]>;

/** Fields left out keep their value. */
export type ProductUpdate = Partial<ProductInput> & { color?: ProductColor | null };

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
  return PRODUCT_COLORS.reduce((best, color) => uses(color) < uses(best) ? color : best);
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

const definedFields = <T extends object>(values: T) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as T;

/** The fields of `after` that differ, with their values before and after, as the audit log shows them. */
function changesOf<T extends object>(before: T, after: Partial<T>) {
  const changedFields = (Object.keys(after) as Array<keyof T & string>).filter((field) => before[field] !== after[field]);
  const pick = (row: Partial<T>) => Object.fromEntries(changedFields.map((field) => [field, row[field]]));
  return { changedFields, before: pick(before), after: pick(after) };
}

/** Refuses a save when a field in `expected`, the values the form loaded, was changed by someone else (#726, #812). */
async function assertUnchanged<T extends object>(transaction: Pick<Database, "select" | "query">, entityType: "product" | "package", current: T & { id: string }, expected: Partial<T>) {
  const { changedFields } = changesOf(current, definedFields(expected));
  if (changedFields.length) throw await settingsConflict(transaction, { shopId: env().SHOP_ID, entityType, entityId: current.id, message: `This ${entityType} changed elsewhere. Load the latest version and try again.`, changedFields });
}

/** The refusal for a used code or slug, or undefined for any other database error (#799). */
function duplicateProduct(error: unknown): DomainError | undefined {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    const field = /unique constraint failed:.*products\.(code|slug)/i.exec(cause.message)?.[1];
    if (field) return new DomainError("DUPLICATE_PRODUCT", "Product code or slug already exists", 409, { [field]: "Already used by another product" });
  }
}

/** A code or slug from the English name, with a number when it is taken: "wild-blueberry-2". */
function freeName(nameEn: string, taken: string[], maxLength: number) {
  const plain = nameEn.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const base = plain.length > 1 ? plain : "product";
  for (let number = 1; ; number += 1) {
    const suffix = number === 1 ? "" : `-${number}`;
    const name = base.slice(0, maxLength - suffix.length) + suffix;
    if (!taken.some((other) => other.toLowerCase() === name)) return name;
  }
}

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
    showOnHomepage: input.showOnHomepage ?? true, showOnReserve: input.showOnReserve ?? true, offSeasonDisplay: input.offSeasonDisplay ?? "SHOW",
  };
}

/** `savedPriceCents`: what the size costs now. One saved at 0 € before the rule keeps its price, so it can still be renamed or hidden (#1504). */
function validatePackage(input: PackageInput, savedPriceCents?: number) {
  if (!Number.isSafeInteger(input.volumeMl) || input.volumeMl <= 0) throw new DomainError("VALIDATION_ERROR", "Package litres must be positive", 422, { volumeMl: "Must be positive" });
  if (!Number.isSafeInteger(input.priceCents) || input.priceCents < 0 || (input.priceCents === 0 && savedPriceCents !== 0)) throw new DomainError("VALIDATION_ERROR", "Package price must be more than 0 €", 422, { priceCents: "The price must be more than 0 €." });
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
  const today = await shopToday(database, shopId);
  const [sales, plannedDays] = await Promise.all([
    loadProductSales(database, shopId, [...grouped.values()].map((item) => item.product)),
    database.select({ productId: availability.productId, seasonId: availability.seasonId, businessDate: availability.businessDate }).from(availability)
      .where(and(eq(availability.shopId, shopId), productIds?.length ? inArray(availability.productId, productIds) : undefined, gte(availability.businessDate, today), gt(availability.capacityMl, 0))),
  ]);
  return [...grouped.values()].map((item) => ({ ...item, sales: sales.get(item.product.id)!, packages: [...item.packages].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.sortOrder - b.sortOrder || b.volumeMl - a.volumeMl), media: media.filter((row) => row.attachment.productId === item.product.id).map((row) => ({ ...row.asset, attachmentId: row.attachment.id, sortOrder: row.attachment.sortOrder, isPrimary: row.attachment.isPrimary })) }))
    .map((item) => ({ ...item, ...productGaps(item, plannedDays.filter((day) => day.productId === item.product.id), today) }));
}

/** Everything that refers to a product and so stops its deletion; `openOrders` are the ones not finished yet. */
export async function getProductUsage(database: Pick<Database, "select">, productId: string, shopId: string) {
  const countIn = async (table: typeof availability | typeof harvestSeasons | typeof orders | typeof reviews | typeof waitingListEntries | typeof pickingTrips | typeof berryPurchases, open?: SQL) => {
    const [row] = await database.select({ value: count() }).from(table).where(and(eq(table.productId, productId), eq(table.shopId, shopId), open));
    return row.value;
  };
  // Only an image whose asset is in this shop counts: one that points at another shop's asset is hidden (#769, #915).
  const countPhotos = async () => {
    const [row] = await database.select({ value: count() }).from(mediaAttachments)
      .innerJoin(mediaAssets, and(eq(mediaAssets.id, mediaAttachments.assetId), eq(mediaAssets.shopId, mediaAttachments.shopId)))
      .where(and(eq(mediaAttachments.productId, productId), eq(mediaAttachments.shopId, shopId)));
    return row.value;
  };
  return {
    // Staff read this one. `orders` counts test orders too: they keep the product from being deleted (#1509).
    openOrders: await countIn(orders, and(realOrder, notInArray(orders.status, [...CLOSED_ORDER_STATUSES]))),
    orders: await countIn(orders),
    harvests: await countIn(harvestSeasons),
    plannedDays: await countIn(availability),
    photos: await countPhotos(),
    reviews: await countIn(reviews),
    // Also archived ones, until the cleanup deletes them: the database refuses to delete what a place uses (#1195).
    waitingPlaces: await countIn(waitingListEntries),
    // Cancelled ones too: a trip keeps its berry (#1189).
    pickingTrips: await countIn(pickingTrips),
    // Cancelled ones too: a record is never deleted (#1191).
    berryPurchases: await countIn(berryPurchases),
  };
}

/** Code and slug are made from the English name when left out. */
export async function createProduct(database: Database, input: Omit<ProductInput, "code" | "slug"> & { code?: string; slug?: string; packages: PackageInput[] }, actor: string) {
  const shopId = env().SHOP_ID;
  // Harvests decide when a product sells after the cutover, and before it for a product added without sale dates.
  // The stored dates are then a day that has passed, so it cannot sell before it has a harvest or dates of its own.
  const dateless = env().SHARED_SEASONS_ENFORCED || (input.availableFrom === undefined && input.availableThrough === undefined);
  const past = dateless ? addCalendarDays(await shopToday(database, shopId), -1) : null;
  if (!input.packages.length) throw new DomainError("VALIDATION_ERROR", "At least one package is required", 422);
  const packageValues = input.packages.map((item) => validatePackage(item));
  const defaultIndex = pickDefaultPackage(packageValues);
  const id = randomUUID();
  await database.transaction(async (tx) => {
    const taken = await tx.select({ code: products.code, slug: products.slug, color: products.color }).from(products).where(eq(products.shopId, shopId));
    const product = validateProduct({
      ...input, ...(past && { availableFrom: past, availableThrough: past }),
      code: input.code ?? freeName(input.nameEn, taken.map((row) => row.code), 40),
      slug: input.slug ?? freeName(input.nameEn, taken.map((row) => row.slug), 80),
    });
    try {
      await tx.insert(products).values({ id, shopId, ...product, color: pickProductColor(product, taken.map((row) => row.color)) });
    } catch (error) {
      throw duplicateProduct(error) ?? error;
    }
    await tx.insert(packages).values(packageValues.map((item, index) => ({ id: randomUUID(), shopId, productId: id, ...item, sortOrder: index, isDefault: index === defaultIndex })));
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "product.created", entityType: "product", entityId: id, detailsJson: JSON.stringify({ code: product.code }), createdAt: new Date().toISOString() });
  });
  return (await listManagerProducts(database, [id]))[0];
}

/** The package marked as default, else the 10-litre one, else the largest; always an active one (#735). */
function pickDefaultPackage(items: ReturnType<typeof validatePackage>[]) {
  const active = items.filter((item) => item.active);
  const chosen = items.find((item) => item.isDefault) ?? active.find((item) => item.volumeMl === 10000)
    ?? active.reduce<typeof active[number] | undefined>((best, item) => best && best.volumeMl >= item.volumeMl ? best : item, undefined);
  if (!chosen?.active) throw inactiveDefault();
  return items.indexOf(chosen);
}
const inactiveDefault = () => new DomainError("DEFAULT_PACKAGE_REQUIRED", "The default package must be active", 409);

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
    realOrder,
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

/**
 * Changes the given fields. `expected` holds the values the form loaded for them, compared per field as for shop
 * settings (ADR-0020): two people may save different fields, and an old value never overwrites a newer one.
 */
export async function updateProduct(database: Database, id: string, input: ProductUpdate, actor: string, access: { canEditCopy: boolean; canEditProduct: boolean } = { canEditCopy: true, canEditProduct: true }, expected: ProductUpdate = {}) {
  const shopId = env().SHOP_ID;
  await database.transaction(async (tx) => {
    const current = await tx.query.products.findFirst({ where: and(eq(products.id, id), eq(products.shopId, shopId)) });
    if (!current) throw new DomainError("NOT_FOUND", "Product not found", 404);
    const product = { ...validateProduct({ ...current, ...definedFields(input) }, current), color: input.color ?? current.color };
    const changes = changesOf(current, product);
    const isCopy = (field: string) => (PRODUCT_COPY_FIELDS as readonly string[]).includes(field);
    if (changes.changedFields.some(isCopy) && !access.canEditCopy) throw new DomainError("FORBIDDEN", "Permission required: catalog.product.copy", 403);
    if (changes.changedFields.some((field) => !isCopy(field)) && !access.canEditProduct) throw new DomainError("FORBIDDEN", "Permission required: catalog.product.write", 403);
    await assertUnchanged(tx, "product", current, expected);
    const saleDatesChanged = product.availableFrom !== current.availableFrom || product.availableThrough !== current.availableThrough;
    if (saleDatesChanged) await assertSaleDatesEditable(tx, id);
    try {
      await tx.update(products).set(product).where(and(eq(products.id, id), eq(products.shopId, shopId)));
    } catch (error) {
      throw duplicateProduct(error) ?? error;
    }

    // Only a change of the sale dates may close or reopen days; any other edit leaves every harvest alone (#485).
    const impact = saleDatesChanged ? await synchronizeProductAvailabilityWindow(tx, id, product.availableFrom, product.availableThrough) : null;
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "product.updated", entityType: "product", entityId: id, detailsJson: JSON.stringify({ ...changes, impact }), createdAt: new Date().toISOString() });
  });
  return (await listManagerProducts(database, [id]))[0];
}

export async function setProductActive(database: Database, id: string, active: boolean, actor: string) {
  const shopId = env().SHOP_ID;
  await database.transaction(async (tx) => {
    const current = await tx.query.products.findFirst({ columns: { active: true }, where: and(eq(products.id, id), eq(products.shopId, shopId)) });
    if (!current) throw new DomainError("NOT_FOUND", "Product not found", 404);
    await tx.update(products).set({ active }).where(and(eq(products.id, id), eq(products.shopId, shopId)));
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: active ? "product.activated" : "product.archived", entityType: "product", entityId: id, detailsJson: JSON.stringify({ before: { active: current.active }, after: { active } }), createdAt: new Date().toISOString() });
  });
  return (await listManagerProducts(database)).find((item) => item.product.id === id)!;
}

export async function deleteProduct(database: Database, id: string, actor: string) {
  const shopId = env().SHOP_ID;
  await database.transaction(async (tx) => {
    const { openOrders, ...usage } = await getProductUsage(tx, id, shopId);
    if (Object.values(usage).some(Boolean)) throw new DomainError("PRODUCT_IN_USE", "Product is referenced and can only be archived", 409, undefined, { openOrders, ...usage });
    // What is left points at another shop's asset. It is hidden and cannot be removed, so it goes with the product (#915).
    const productAttachments = and(eq(mediaAttachments.productId, id), eq(mediaAttachments.shopId, shopId));
    const brokenMedia = await tx.delete(mediaAttachments).where(productAttachments).run();
    await tx.delete(packages).where(and(eq(packages.productId, id), eq(packages.shopId, shopId)));
    // The usual picker price goes with the berry; it does not stop the delete (#1188).
    await tx.delete(pickerPrices).where(and(eq(pickerPrices.productId, id), eq(pickerPrices.shopId, shopId)));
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
  if (item.isDefault && !item.active) throw inactiveDefault();
  const existing = await database.select({ id: packages.id, volumeMl: packages.volumeMl, isDefault: packages.isDefault }).from(packages).where(and(eq(packages.productId, productId), eq(packages.shopId, shopId)));
  const makeDefault = item.isDefault || (item.active && !existing.some((row) => row.isDefault) && (item.volumeMl === 10000 || item.volumeMl >= Math.max(0, ...existing.map((row) => row.volumeMl))));
  await database.transaction(async (tx) => {
    if (makeDefault) await tx.update(packages).set({ isDefault: false }).where(and(eq(packages.productId, productId), eq(packages.shopId, shopId)));
    await tx.insert(packages).values({ id, shopId, productId, ...item, isDefault: makeDefault, sortOrder: existing.length });
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "package.created", entityType: "package", entityId: id, detailsJson: JSON.stringify({ productId }), createdAt: new Date().toISOString() });
  });
  return (await database.query.packages.findFirst({ where: and(eq(packages.id, id), eq(packages.shopId, shopId)) }))!;
}

/** Changes the given fields; `expected` as in `updateProduct`. The default is chosen with `setDefaultPackage` only. */
export async function updatePackage(database: Database, id: string, input: Partial<PackageInput>, actor: string, expected: Partial<PackageInput> = {}) {
  const shopId = env().SHOP_ID;
  await database.transaction(async (tx) => {
    const current = await tx.query.packages.findFirst({ where: and(eq(packages.id, id), eq(packages.shopId, shopId)) });
    if (!current) throw new DomainError("NOT_FOUND", "Package not found", 404);
    const item = { ...validatePackage({ ...current, ...definedFields(input) }, current.priceCents), isDefault: current.isDefault };
    await assertUnchanged(tx, "package", current, expected);
    if (current.isDefault && !item.active) throw new DomainError("DEFAULT_PACKAGE_REQUIRED", "Choose another default package before deactivating this package", 409);
    await tx.update(packages).set(item).where(and(eq(packages.id, id), eq(packages.shopId, shopId)));
    // Other litres can let somebody in line fit a day: a smaller size themselves, a larger one by passing the person ahead (#1369).
    if (item.volumeMl !== current.volumeMl) {
      const days = await tx.select({ date: availability.businessDate }).from(availability)
        .where(and(eq(availability.shopId, shopId), eq(availability.productId, current.productId), gte(availability.businessDate, await shopToday(tx, shopId)), gt(availability.capacityMl, availability.reservedMl)));
      await noteFreedLitres(tx, shopId, [{ productId: current.productId, dates: days.map(({ date }) => date) }]);
    }
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "package.updated", entityType: "package", entityId: id, detailsJson: JSON.stringify({ productId: current.productId, ...changesOf(current, item), priceImpact: current.priceCents !== item.priceCents ? "Existing orders retain their agreed price; future reservations use the new catalog price." : null }), createdAt: new Date().toISOString() });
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
    const waiting = await tx.select({ id: waitingListEntries.id }).from(waitingListEntries).where(and(eq(waitingListEntries.packageId, id), eq(waitingListEntries.shopId, shopId))).limit(1);
    if (ordered.length || waiting.length) throw new DomainError("PACKAGE_IN_USE", "Package is referenced and can only be archived", 409);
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
