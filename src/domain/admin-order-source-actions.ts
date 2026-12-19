import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { orderSources, orders } from "@/db/schema";
import { DomainError } from "./errors";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { DEFAULT_ORDER_SOURCES as defaults } from "@/lib/order-sources";
function actorName(context: AdminActionContext) { assertAdminActionContext(context); return context.actor.email ?? context.actor.id; }
export async function listAdminOrderSources(database: Database, context: AdminActionContext) { assertAdminActionContext(context); let rows = await database.select().from(orderSources).where(eq(orderSources.shopId, context.shop.id)); if (!rows.length) { const now = new Date().toISOString(); await database.insert(orderSources).values(defaults.map((item, index) => ({ id: randomUUID(), shopId: context.shop.id, ...item, active: true, sortOrder: index, createdAt: now, updatedAt: now }))); rows = await database.select().from(orderSources).where(eq(orderSources.shopId, context.shop.id)); } return rows.sort((a, b) => a.sortOrder - b.sortOrder); }
const CORE_SOURCE_KEYS = ["WEBSITE", "MANUAL", "HISTORICAL"];
function duplicateKeyError() { return new DomainError("CONFLICT", "An order source with this key already exists", 409, { key: "Key is already in use" }); }
// Drizzle wraps driver errors, so the SQLite message can sit on `cause`.
function isDuplicateKeyViolation(error: unknown) { for (let current = error; current instanceof Error; current = current.cause) { if (current.message.includes("UNIQUE constraint failed: order_sources.shop_id, order_sources.key")) return true; } return false; }
async function assertKeyAvailable(database: Database, shopId: string, key: string, exceptId?: string) { const existing = await database.query.orderSources.findFirst({ where: and(eq(orderSources.shopId, shopId), eq(orderSources.key, key)) }); if (existing && existing.id !== exceptId) throw duplicateKeyError(); }
export async function createAdminOrderSource(database: Database, context: AdminActionContext, input: { key: string; labelFi: string; labelEn: string; active: boolean; sortOrder: number }) {
  assertAdminActionContext(context);
  await assertKeyAvailable(database, context.shop.id, input.key);
  const now = new Date().toISOString();
  const [row] = await database.insert(orderSources).values({ id: randomUUID(), shopId: context.shop.id, ...input, createdAt: now, updatedAt: now }).returning().catch((error: unknown) => { throw isDuplicateKeyViolation(error) ? duplicateKeyError() : error; });
  if (!row) throw new DomainError("CREATE_FAILED", "Order source could not be created", 500);
  return { ...row, updatedBy: actorName(context) };
}
export async function updateAdminOrderSource(database: Database, context: AdminActionContext, id: string, values: Partial<{ key: string; labelFi: string; labelEn: string; active: boolean; sortOrder: number }>) {
  assertAdminActionContext(context);
  if (values.key !== undefined) await assertKeyAvailable(database, context.shop.id, values.key, id);
  const [row] = await database.update(orderSources).set({ ...values, updatedAt: new Date().toISOString() }).where(and(eq(orderSources.id, id), eq(orderSources.shopId, context.shop.id))).returning().catch((error: unknown) => { throw isDuplicateKeyViolation(error) ? duplicateKeyError() : error; });
  if (!row) throw new DomainError("NOT_FOUND", "Order source not found", 404);
  return { ...row, updatedBy: actorName(context) };
}
export async function deleteAdminOrderSource(database: Database, context: AdminActionContext, id: string) { const current = await database.query.orderSources.findFirst({ where: and(eq(orderSources.id, id), eq(orderSources.shopId, context.shop.id)) }); if (!current) throw new DomainError("NOT_FOUND", "Order source not found", 404); if (CORE_SOURCE_KEYS.includes(current.key)) throw new DomainError("CONFLICT", "Cannot delete system core channel. Deactivate it instead.", 409); const [{ count }] = await database.select({ count: sql<number>`count(*)` }).from(orders).where(and(eq(orders.shopId, context.shop.id), eq(orders.orderSource, current.key))); if (Number(count) > 0) throw new DomainError("CONFLICT", `Cannot delete channel: used in ${count} historical orders. Deactivate it instead.`, 409); await database.delete(orderSources).where(and(eq(orderSources.id, id), eq(orderSources.shopId, context.shop.id))); return { deleted: true, id, updatedBy: actorName(context) }; }
