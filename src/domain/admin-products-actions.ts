import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { availability } from "@/db/schema";
import { gte } from "drizzle-orm";
import { env } from "@/lib/env";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import type { AdminListQuery } from "@/lib/admin-list-query";
import { createPackage as createPackageDomain, createProduct as createProductDomain, deletePackage as deletePackageDomain, deleteProduct as deleteProductDomain, getProductUsage, listManagerProducts, moveProduct as moveProductDomain, reorderPackages as reorderPackagesDomain, setDefaultPackage as setDefaultPackageDomain, setProductActive, updatePackage as updatePackageDomain, updateProduct as updateProductDomain, reorderProducts as reorderProductsDomain, type ProductUpdate } from "./products";
import { searchManagerProducts, type ProductListFilters } from "./admin-search";
import { loadDailyStock } from "./daily-stock";
import { shopToday } from "./product-sales";
import { addCalendarDays } from "@/lib/calendar-date";
type PackageInput = Parameters<typeof createPackageDomain>[2];

function actorName(context: AdminActionContext) {
  assertAdminActionContext(context);
  return context.actor.email ?? context.actor.id;
}

export async function getAdminProductDetail(database: Database, context: AdminActionContext, productId: string) {
  assertAdminActionContext(context);
  const [found] = await listManagerProducts(database, [productId], context.shop.id);
  if (!found) return null;
  // Seven days from today, as on the dashboard: what is left on a day that has passed can no longer be sold.
  const from = await shopToday(database, context.shop.id);
  const to = addCalendarDays(from, 6);
  const [impact, stock] = await Promise.all([getProductUsage(database, productId, context.shop.id), loadDailyStock(database, { from, to, productId })]);
  const total = (litres: "reservedMl" | "remainingMl") => stock.reduce((sum, day) => sum + day[litres], 0);
  return { ...found, impact, week: { from, to, reservedMl: total("reservedMl"), leftMl: total("remainingMl") } };
}

export async function getAdminProductDetailWithAvailability(database: Database, context: AdminActionContext, productId: string) {
  const detail = await getAdminProductDetail(database, context, productId);
  if (!detail) return null;
  const from = env().SHARED_SEASONS_ENFORCED ? await shopToday(database, context.shop.id) : detail.product.availableFrom;
  const rows = await database.select().from(availability).where(and(eq(availability.productId, productId), eq(availability.shopId, context.shop.id), gte(availability.businessDate, from)));
  return { ...detail, availabilityRows: rows };
}

export function listAdminProducts(database: Database, context: AdminActionContext) {
  assertAdminActionContext(context);
  return listManagerProducts(database, undefined, context.shop.id);
}

export async function getAdminProducts(database: Database, context: AdminActionContext, query: AdminListQuery, filters: ProductListFilters = {}) {
  assertAdminActionContext(context);
  return searchManagerProducts(database, query, filters, context.shop.id);
}

export function createAdminProduct(database: Database, context: AdminActionContext, input: Parameters<typeof createProductDomain>[1]) {
  return createProductDomain(database, input, actorName(context));
}

export async function archiveProduct(database: Database, context: AdminActionContext, productId: string) {
  const actor = actorName(context);
  if (context.shop.id !== env().SHOP_ID) throw new Error("Admin action shop is not active");
  return setProductActive(database, productId, false, actor);
}

export async function restoreProduct(database: Database, context: AdminActionContext, productId: string) {
  const actor = actorName(context);
  if (context.shop.id !== env().SHOP_ID) throw new Error("Admin action shop is not active");
  return setProductActive(database, productId, true, actor);
}

export async function deleteProduct(database: Database, context: AdminActionContext, productId: string) {
  const actor = actorName(context);
  if (context.shop.id !== env().SHOP_ID) throw new Error("Admin action shop is not active");
  return deleteProductDomain(database, productId, actor);
}

export async function updateProduct(database: Database, context: AdminActionContext, productId: string, input: ProductUpdate, access: { canEditCopy: boolean; canEditProduct: boolean }, expected?: ProductUpdate) {
  const actor = actorName(context);
  if (context.shop.id !== env().SHOP_ID) throw new Error("Admin action shop is not active");
  return updateProductDomain(database, productId, input, actor, access, expected);
}

export async function reorderProducts(database: Database, context: AdminActionContext, productIds: string[]) {
  const actor = actorName(context);
  if (context.shop.id !== env().SHOP_ID) throw new Error("Admin action shop is not active");
  return reorderProductsDomain(database, productIds, actor);
}

export async function moveAdminProduct(database: Database, context: AdminActionContext, productId: string, direction: "up" | "down") {
  const actor = actorName(context);
  if (context.shop.id !== env().SHOP_ID) throw new Error("Admin action shop is not active");
  return moveProductDomain(database, productId, direction, actor);
}

export async function createAdminPackage(database: Database, context: AdminActionContext, productId: string, input: PackageInput) {
  return createPackageDomain(database, productId, input, actorName(context));
}

export async function updateAdminPackage(database: Database, context: AdminActionContext, packageId: string, input: Partial<PackageInput>, expected?: Partial<PackageInput>) {
  return updatePackageDomain(database, packageId, input, actorName(context), expected);
}

export async function setAdminDefaultPackage(database: Database, context: AdminActionContext, packageId: string) {
  return setDefaultPackageDomain(database, packageId, actorName(context));
}

export async function deleteAdminPackage(database: Database, context: AdminActionContext, packageId: string) {
  return deletePackageDomain(database, packageId, actorName(context));
}

export async function reorderAdminPackages(database: Database, context: AdminActionContext, productId: string, packageIds: string[]) {
  return reorderPackagesDomain(database, productId, packageIds, actorName(context));
}
