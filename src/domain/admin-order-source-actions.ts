import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, orderSources, orders } from "@/db/schema";
import { DomainError } from "./errors";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { settingsConflict } from "./settings-conflict";
import { CORE_ORDER_SOURCE_KEY, DEFAULT_ORDER_SOURCES } from "@/lib/order-sources";
function actorName(context: AdminActionContext) { assertAdminActionContext(context); return context.actor.email ?? context.actor.id; }
/**
 * A shop with no sources gets the defaults; any other shop gets WEBSITE back when it is missing, so other defaults
 * that staff deleted stay deleted (#666). Concurrent callers are safe: the (shop, key) unique index drops duplicates.
 */
async function ensureOrderSources(database: Pick<Database, "select" | "insert">, shopId: string) {
  const existing = new Set((await database.select({ key: orderSources.key }).from(orderSources).where(eq(orderSources.shopId, shopId))).map((row) => row.key));
  const missing = DEFAULT_ORDER_SOURCES.map((source, index) => ({ ...source, sortOrder: index })).filter((source) => (existing.size === 0 || source.key === CORE_ORDER_SOURCE_KEY) && !existing.has(source.key));
  if (!missing.length) return;
  const now = new Date().toISOString();
  await database.insert(orderSources).values(missing.map((source) => ({ id: randomUUID(), shopId, ...source, active: true, createdAt: now, updatedAt: now }))).onConflictDoNothing({ target: [orderSources.shopId, orderSources.key] });
}
export async function listAdminOrderSources(database: Database, context: AdminActionContext) {
  assertAdminActionContext(context);
  await ensureOrderSources(database, context.shop.id);
  const rows = await database.select().from(orderSources).where(eq(orderSources.shopId, context.shop.id));
  return rows.sort((a, b) => a.sortOrder - b.sortOrder);
}
function duplicateKeyError() { return new DomainError("CONFLICT", "An order source with this key already exists", 409, { key: "This code is already in use." }); }
// Drizzle wraps driver errors, so the SQLite message can sit on `cause`.
function isDuplicateKeyViolation(error: unknown) { for (let current = error; current instanceof Error; current = current.cause) { if (current.message.includes("UNIQUE constraint failed: order_sources.shop_id, order_sources.key")) return true; } return false; }
async function assertKeyAvailable(database: Pick<Database, "query">, shopId: string, key: string, exceptId?: string) { const existing = await database.query.orderSources.findFirst({ where: and(eq(orderSources.shopId, shopId), eq(orderSources.key, key)) }); if (existing && existing.id !== exceptId) throw duplicateKeyError(); }
type OrderSourceRow = typeof orderSources.$inferSelect;
const AUDITED_FIELDS = ["key", "labelFi", "labelEn", "active", "sortOrder"] as const;
function auditedValues(row: OrderSourceRow) { return Object.fromEntries(AUDITED_FIELDS.map((field) => [field, row[field]])); }
function auditEntry(context: AdminActionContext, action: string, entityId: string, details: Record<string, unknown>, createdAt = new Date().toISOString()) {
  return { id: randomUUID(), shopId: context.shop.id, actor: actorName(context), action, entityType: "order_source", entityId, detailsJson: JSON.stringify(details), createdAt };
}
export async function createAdminOrderSource(database: Database, context: AdminActionContext, input: { key: string; labelFi: string; labelEn: string; active: boolean; sortOrder: number }) {
  assertAdminActionContext(context);
  const row = await database.transaction(async (tx) => {
    await ensureOrderSources(tx, context.shop.id);
    await assertKeyAvailable(tx, context.shop.id, input.key);
    const now = new Date().toISOString();
    const [created] = await tx.insert(orderSources).values({ id: randomUUID(), shopId: context.shop.id, ...input, createdAt: now, updatedAt: now }).returning().catch((error: unknown) => { throw isDuplicateKeyViolation(error) ? duplicateKeyError() : error; });
    if (!created) throw new DomainError("CREATE_FAILED", "Order source could not be created", 500);
    await tx.insert(auditEntries).values(auditEntry(context, "settings.order_source.created", created.id, { after: auditedValues(created) }));
    return created;
  });
  return { ...row, updatedBy: actorName(context) };
}
/**
 * Updates the given fields and audits the fields that changed in the same transaction; a no-op writes nothing.
 * `expectedUpdatedAt` is the `updatedAt` the client loaded; a newer one refuses the update.
 */
export async function updateAdminOrderSource(database: Database, context: AdminActionContext, id: string, values: Partial<{ key: string; labelFi: string; labelEn: string; active: boolean; sortOrder: number }>, expectedUpdatedAt?: string) {
  assertAdminActionContext(context);
  const row = await database.transaction(async (tx) => {
    const where = and(eq(orderSources.id, id), eq(orderSources.shopId, context.shop.id));
    const before = await tx.query.orderSources.findFirst({ where });
    if (!before) throw new DomainError("NOT_FOUND", "Order source not found", 404);
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== before.updatedAt) throw await settingsConflict(tx, { shopId: context.shop.id, entityType: "order_source", entityId: id, message: "This order source changed elsewhere. Reload and try again.", since: expectedUpdatedAt });
    if (AUDITED_FIELDS.every((field) => values[field] === undefined || values[field] === before[field])) return before;
    const now = new Date().toISOString();
    if (values.key !== undefined) await assertKeyAvailable(tx, context.shop.id, values.key, id);
    const [updated] = await tx.update(orderSources).set({ ...values, updatedAt: now }).where(where).returning().catch((error: unknown) => { throw isDuplicateKeyViolation(error) ? duplicateKeyError() : error; });
    if (!updated) throw new DomainError("NOT_FOUND", "Order source not found", 404);
    const changed = AUDITED_FIELDS.filter((field) => before[field] !== updated[field]);
    await tx.insert(auditEntries).values(auditEntry(context, "settings.order_source.updated", id, { before: Object.fromEntries(changed.map((field) => [field, before[field]])), after: Object.fromEntries(changed.map((field) => [field, updated[field]])) }, now));
    return updated;
  });
  return { ...row, updatedBy: actorName(context) };
}
export async function deleteAdminOrderSource(database: Database, context: AdminActionContext, id: string) {
  assertAdminActionContext(context);
  await database.transaction(async (tx) => {
    const where = and(eq(orderSources.id, id), eq(orderSources.shopId, context.shop.id));
    const current = await tx.query.orderSources.findFirst({ where });
    if (!current) throw new DomainError("NOT_FOUND", "Order source not found", 404);
    if (current.key === CORE_ORDER_SOURCE_KEY) throw new DomainError("CONFLICT", "Cannot delete system core channel. Deactivate it instead.", 409);
    const [{ count }] = await tx.select({ count: sql<number>`count(*)` }).from(orders).where(and(eq(orders.shopId, context.shop.id), eq(orders.orderSource, current.key)));
    if (Number(count) > 0) throw new DomainError("CONFLICT", `Cannot delete channel: used in ${count} historical orders. Deactivate it instead.`, 409);
    await tx.delete(orderSources).where(where);
    await tx.insert(auditEntries).values(auditEntry(context, "settings.order_source.deleted", id, { before: auditedValues(current) }));
  });
  return { deleted: true, id, updatedBy: actorName(context) };
}
