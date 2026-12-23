import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { availability, orders } from "@/db/schema";
import { gte } from "drizzle-orm";
import { env } from "@/lib/env";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import type { AdminListQuery } from "@/lib/admin-list-query";
import { createPackage as createPackageDomain, createProduct as createProductDomain, deletePackage as deletePackageDomain, deleteProduct as deleteProductDomain, getProductReadiness, listManagerProducts, moveProduct as moveProductDomain, reorderPackages as reorderPackagesDomain, setDefaultPackage as setDefaultPackageDomain, setProductActive, updatePackage as updatePackageDomain, updateProduct as updateProductDomain, reorderProducts as reorderProductsDomain, type ProductInput } from "./products";
import { searchManagerProducts, type ProductStatusFilter } from "./admin-search";
import { shopToday } from "./product-sales";
type PackageInput = Parameters<typeof createPackageDomain>[2];

function actorName(context: AdminActionContext) {
  assertAdminActionContext(context);
  return context.actor.email ?? context.actor.id;
}

export async function getAdminProductDetail(database: Database, context: AdminActionContext, productId: string) {
  assertAdminActionContext(context);
  const all = await listManagerProducts(database, [productId], context.shop.id);
  const found = all.find((item) => item.product.id === productId);
  if (!found) return null;
  const [activeOrders, availabilityRows] = await Promise.all([
    database.select({ id: orders.id }).from(orders).where(and(eq(orders.productId, productId), eq(orders.shopId, context.shop.id))),
    database.select({ id: availability.id }).from(availability).where(and(eq(availability.productId, productId), eq(availability.shopId, context.shop.id))),
  ]);
  return { ...found, readiness: await getProductReadiness(database, productId), impact: { activeOrders: activeOrders.length, availabilityRows: availabilityRows.length } };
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

export async function getAdminProducts(database: Database, context: AdminActionContext, query: AdminListQuery, status?: ProductStatusFilter) {
  assertAdminActionContext(context);
  return searchManagerProducts(database, query, { status }, context.shop.id);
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

export async function updateProduct(database: Database, context: AdminActionContext, productId: string, input: ProductInput, access: { canEditCopy: boolean; canEditProduct: boolean }) {
  const actor = actorName(context);
  if (context.shop.id !== env().SHOP_ID) throw new Error("Admin action shop is not active");
  return updateProductDomain(database, productId, input, actor, access);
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

export async function updateAdminPackage(database: Database, context: AdminActionContext, packageId: string, input: PackageInput) {
  return updatePackageDomain(database, packageId, input, actorName(context));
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
