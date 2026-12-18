import { and, eq, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { shops } from "@/db/schema";
import { DomainError } from "./errors";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";

type AdminSettingsField = "contactPhone" | "contactEmail" | "contactHours" | "nameFi" | "nameEn" | "businessName" | "businessId" | "howItWorksVisible" | "aboutUsVisible" | "reviewsVisible" | "active" | "sameDayCutoffEnabled" | "sameDayCutoffTime";
export type AdminSettingsUpdate = Partial<Pick<typeof shops.$inferInsert, AdminSettingsField>>;

function definedFields(values: AdminSettingsUpdate) {
  return Object.entries(values).filter(([, value]) => value !== undefined) as [AdminSettingsField, string | boolean | null][];
}

export async function getAdminSettings(database: Database, context: AdminActionContext) { assertAdminActionContext(context); const shop = await database.query.shops.findFirst({ where: eq(shops.id, context.shop.id) }); if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404); return shop; }

/**
 * Updates only the given fields. Each `expected` field must still hold that value
 * (missing text counts as ""), otherwise another session changed it and the update is refused.
 */
export async function updateAdminSettings(database: Database, context: AdminActionContext, input: AdminSettingsUpdate, expected: AdminSettingsUpdate = {}) {
  assertAdminActionContext(context);
  const changes = Object.fromEntries(definedFields(input));
  if (Object.keys(changes).length === 0) return getAdminSettings(database, context);
  const preconditions: SQL[] = definedFields(expected).map(([field, value]) =>
    typeof value === "string" ? sql`coalesce(${shops[field]}, '') = ${value}` : eq(shops[field], value as boolean));
  const [shop] = await database.update(shops).set(changes).where(and(eq(shops.id, context.shop.id), ...preconditions)).returning();
  if (shop) return shop;
  await getAdminSettings(database, context);
  throw new DomainError("STALE_VERSION", "Shop settings changed elsewhere. Reload and try again.", 409);
}
