import { randomUUID } from "node:crypto";
import { and, eq, like, ne, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, fulfillmentLocations, orders } from "@/db/schema";
import { DomainError } from "./errors";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";

export type AdminFulfillmentLocationInput = { type: "PICKUP" | "DELIVERY_ORIGIN"; nameFi: string; nameEn: string; address: string; instructionsFi: string; instructionsEn: string; active: boolean; isDefault: boolean };

export async function listAdminFulfillmentLocations(database: Database, context: AdminActionContext) {
  assertAdminActionContext(context);
  return database.select().from(fulfillmentLocations).where(eq(fulfillmentLocations.shopId, context.shop.id));
}

function actorName(context: AdminActionContext) { assertAdminActionContext(context); return context.actor.email ?? context.actor.id; }

type FulfillmentLocationRow = typeof fulfillmentLocations.$inferSelect;
const AUDITED_FIELDS = ["type", "nameFi", "nameEn", "address", "instructionsFi", "instructionsEn", "active", "isDefault"] as const;
function auditedValues(row: FulfillmentLocationRow) { return Object.fromEntries(AUDITED_FIELDS.map((field) => [field, row[field]])); }
function auditEntry(context: AdminActionContext, action: string, entityId: string, details: Record<string, unknown>) {
  return { id: randomUUID(), shopId: context.shop.id, actor: actorName(context), action, entityType: "fulfillment_location", entityId, detailsJson: JSON.stringify(details), createdAt: new Date().toISOString() };
}
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** Clears the default flag from the shop's other locations of `type` and returns their ids. */
async function clearOtherDefaults(tx: Transaction, shopId: string, type: FulfillmentLocationRow["type"], exceptId: string) {
  const cleared = await tx.update(fulfillmentLocations).set({ isDefault: false }).where(and(eq(fulfillmentLocations.shopId, shopId), eq(fulfillmentLocations.type, type), eq(fulfillmentLocations.isDefault, true), ne(fulfillmentLocations.id, exceptId))).returning({ id: fulfillmentLocations.id });
  return cleared.map((row) => row.id);
}

export async function createAdminFulfillmentLocation(database: Database, context: AdminActionContext, input: AdminFulfillmentLocationInput) {
  const actor = actorName(context); const now = new Date().toISOString(); const id = randomUUID();
  const row = await database.transaction(async (tx) => {
    const clearedDefaultIds = input.isDefault ? await clearOtherDefaults(tx, context.shop.id, input.type, id) : [];
    const [created] = await tx.insert(fulfillmentLocations).values({ id, shopId: context.shop.id, ...input, createdAt: now, updatedAt: now }).returning();
    if (!created) throw new DomainError("CREATE_FAILED", "Fulfillment location could not be created", 500);
    await tx.insert(auditEntries).values(auditEntry(context, "settings.fulfillment_location.created", id, { after: auditedValues(created), ...(clearedDefaultIds.length ? { clearedDefaultIds } : {}) }));
    return created;
  });
  return { ...row, updatedBy: actor };
}

export type AdminFulfillmentLocationUpdate = { id: string; values: Partial<AdminFulfillmentLocationInput> };
/** Updates the given fields and audits the fields that changed in the same transaction; a no-op writes no audit. */
export async function updateAdminFulfillmentLocation(database: Database, context: AdminActionContext, input: AdminFulfillmentLocationUpdate) {
  const actor = actorName(context);
  const row = await database.transaction(async (tx) => {
    const where = and(eq(fulfillmentLocations.id, input.id), eq(fulfillmentLocations.shopId, context.shop.id));
    const before = await tx.query.fulfillmentLocations.findFirst({ where });
    if (!before) throw new DomainError("NOT_FOUND", "Fulfillment location not found", 404);
    const clearedDefaultIds = input.values.isDefault ? await clearOtherDefaults(tx, context.shop.id, input.values.type ?? before.type, input.id) : [];
    const [updated] = await tx.update(fulfillmentLocations).set({ ...input.values, updatedAt: new Date().toISOString() }).where(where).returning();
    if (!updated) throw new DomainError("NOT_FOUND", "Fulfillment location not found", 404);
    const changed = AUDITED_FIELDS.filter((field) => before[field] !== updated[field]);
    if (changed.length > 0 || clearedDefaultIds.length > 0) await tx.insert(auditEntries).values(auditEntry(context, "settings.fulfillment_location.updated", input.id, { before: Object.fromEntries(changed.map((field) => [field, before[field]])), after: Object.fromEntries(changed.map((field) => [field, updated[field]])), ...(clearedDefaultIds.length ? { clearedDefaultIds } : {}) }));
    return updated;
  });
  return { ...row, updatedBy: actor };
}

export async function deleteAdminFulfillmentLocation(database: Database, context: AdminActionContext, id: string) {
  const actor = actorName(context);
  await database.transaction(async (tx) => {
    const where = and(eq(fulfillmentLocations.id, id), eq(fulfillmentLocations.shopId, context.shop.id));
    const current = await tx.query.fulfillmentLocations.findFirst({ where });
    if (!current) throw new DomainError("NOT_FOUND", "Fulfillment location not found", 404);
    if (current.isDefault) throw new DomainError("FORBIDDEN", "Cannot delete system default location. Set another location as default first.", 409);
    const [{ count }] = await tx.select({ count: sql<number>`count(*)` }).from(orders).where(and(eq(orders.shopId, context.shop.id), or(eq(orders.pickupName, current.nameFi), eq(orders.pickupName, current.nameEn), like(orders.pickupLocationSnapshotJson, `%${id}%`))));
    if (Number(count) > 0) throw new DomainError("CONFLICT", `Cannot delete location: linked to ${count} historical orders. Deactivate it instead.`, 409);
    await tx.delete(fulfillmentLocations).where(where);
    await tx.insert(auditEntries).values(auditEntry(context, "settings.fulfillment_location.deleted", id, { before: auditedValues(current) }));
  });
  return { deleted: true, id, updatedBy: actor };
}
