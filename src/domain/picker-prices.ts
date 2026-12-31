import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, pickerPrices, products, shops } from "@/db/schema";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { DomainError } from "./errors";
import { PICKER_LEVEL_FIELDS, pickerLevelProblem, pickerPriceProblems, type PickerLevels, type PickerPriceInput } from "./picker-price-values";
import { settingsConflict } from "./settings-conflict";

/**
 * What the shop usually pays a picker for one litre, by berry and quality level, and what the two levels mean (#1188).
 * These are only starting values: a trip copies them (#1189), so changing one never touches a trip or a purchase.
 */

export type PickerPrice = {
  productId: string; nameFi: string; nameEn: string; color: (typeof products.$inferSelect)["color"];
  cleanCents: number | null; needsCleaningCents: number | null;
  /** 0 while the berry has no usual price saved. */
  version: number; updatedAt: string | null;
};
type Expected = { expectedVersion: number; /** The `updatedAt` read with that version, so a conflict names who changed what. */ expectedUpdatedAt?: string };

const LEVEL_COLUMNS = { cleanFi: "pickerCleanFi", cleanEn: "pickerCleanEn", needsCleaningFi: "pickerNeedsCleaningFi", needsCleaningEn: "pickerNeedsCleaningEn" } as const satisfies Record<keyof PickerLevels, keyof typeof shops.$inferSelect>;

const priceColumns = { cleanCents: pickerPrices.cleanCents, needsCleaningCents: pickerPrices.needsCleaningCents, version: pickerPrices.version, updatedAt: pickerPrices.updatedAt };
const productColumns = { productId: products.id, nameFi: products.nameFi, nameEn: products.nameEn, color: products.color };

function shown(row: { productId: string; nameFi: string; nameEn: string; color: PickerPrice["color"]; cleanCents: number | null; needsCleaningCents: number | null; version: number | null; updatedAt: string | null }): PickerPrice {
  return { ...row, version: row.version ?? 0 };
}

/** Every berry that is not archived, hidden ones too, in the products' order. */
export async function listPickerPrices(database: Pick<Database, "select">, context: AdminActionContext): Promise<PickerPrice[]> {
  assertAdminActionContext(context);
  const rows = await database.select({ ...productColumns, ...priceColumns }).from(products)
    .leftJoin(pickerPrices, and(eq(pickerPrices.productId, products.id), eq(pickerPrices.shopId, products.shopId)))
    .where(and(eq(products.shopId, context.shop.id), eq(products.active, true)))
    .orderBy(asc(products.sortOrder), asc(products.nameEn));
  return rows.map(shown);
}

/**
 * Saves the usual prices of one berry. `expectedVersion` 0 means the person saw no saved price. Emptying both keeps the
 * row and its version, so the next change still finds who changed it. Every change is audited with the old and new cents.
 */
export async function savePickerPrice(database: Database, context: AdminActionContext, productId: string, input: PickerPriceInput & Expected): Promise<PickerPrice> {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const problems = pickerPriceProblems(input);
  if (Object.keys(problems).length > 0) throw new DomainError("VALIDATION_ERROR", "Invalid picker price", 422, problems);
  const conflict = (tx: Pick<Database, "select" | "query">) => settingsConflict(tx, { shopId, entityType: "picker_price", entityId: productId, message: "This price changed. Reload and try again.", since: input.expectedUpdatedAt });
  return database.transaction(async (tx) => {
    const [row] = await tx.select({ ...productColumns, ...priceColumns, id: pickerPrices.id }).from(products)
      .leftJoin(pickerPrices, and(eq(pickerPrices.productId, products.id), eq(pickerPrices.shopId, products.shopId)))
      .where(and(eq(products.id, productId), eq(products.shopId, shopId), eq(products.active, true)));
    if (!row) throw new DomainError("NOT_FOUND", "This berry is archived or deleted.", 404);
    if ((row.version ?? 0) !== input.expectedVersion) throw await conflict(tx);
    const values = { cleanCents: input.cleanCents, needsCleaningCents: input.needsCleaningCents };
    const changed = (Object.keys(values) as Array<keyof typeof values>).filter((field) => row[field] !== values[field]);
    if (changed.length === 0) return shown(row);
    const now = new Date().toISOString();
    const saved = row.id
      ? (await tx.update(pickerPrices).set({ ...values, version: row.version! + 1, updatedAt: now })
        .where(and(eq(pickerPrices.id, row.id), eq(pickerPrices.shopId, shopId), eq(pickerPrices.version, row.version!))).returning())[0]
      : (await tx.insert(pickerPrices).values({ id: randomUUID(), shopId, productId, ...values, createdAt: now, updatedAt: now }).onConflictDoNothing().returning())[0];
    if (!saved) throw await conflict(tx);
    await tx.insert(auditEntries).values({
      id: randomUUID(), shopId, actor: context.actor.id, action: "picker_price.changed", entityType: "picker_price", entityId: productId, createdAt: now,
      detailsJson: JSON.stringify({ nameEn: row.nameEn, before: Object.fromEntries(changed.map((field) => [field, row[field]])), after: Object.fromEntries(changed.map((field) => [field, values[field]])) }),
    });
    return shown({ ...row, ...saved });
  });
}

function levelsOf(shop: Pick<typeof shops.$inferSelect, (typeof LEVEL_COLUMNS)[keyof PickerLevels]>): PickerLevels {
  return Object.fromEntries(PICKER_LEVEL_FIELDS.map((field) => [field, shop[LEVEL_COLUMNS[field]]])) as PickerLevels;
}

export async function getPickerLevels(database: Pick<Database, "query">, context: AdminActionContext): Promise<PickerLevels> {
  assertAdminActionContext(context);
  const shop = await database.query.shops.findFirst({ where: eq(shops.id, context.shop.id) });
  if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
  return levelsOf(shop);
}

/**
 * Saves the given texts. Each `expected` text must still be what the person loaded, as in the shop settings, so a
 * conflict names exactly the texts somebody else changed.
 */
export async function savePickerLevels(database: Database, context: AdminActionContext, input: Partial<PickerLevels>, expected: Partial<PickerLevels> = {}): Promise<PickerLevels> {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const fields = PICKER_LEVEL_FIELDS.filter((field) => input[field] !== undefined);
  const problems = Object.fromEntries(fields.flatMap((field) => { const problem = pickerLevelProblem(input[field]!); return problem ? [[field, problem]] : []; }));
  if (Object.keys(problems).length > 0) throw new DomainError("VALIDATION_ERROR", "Invalid picker level texts", 422, problems);
  return database.transaction(async (tx) => {
    const before = await tx.query.shops.findFirst({ where: eq(shops.id, shopId) });
    if (!before) throw new DomainError("NOT_FOUND", "Shop not found", 404);
    const old = levelsOf(before);
    const stale = PICKER_LEVEL_FIELDS.filter((field) => expected[field] !== undefined && expected[field] !== old[field]);
    if (stale.length > 0) throw await settingsConflict(tx, { shopId, entityType: "picker_levels", entityId: shopId, message: "These texts changed. Reload and try again.", changedFields: stale });
    const next = { ...old, ...Object.fromEntries(fields.map((field) => [field, input[field]!.trim()])) };
    const changed = PICKER_LEVEL_FIELDS.filter((field) => next[field] !== old[field]);
    if (changed.length === 0) return old;
    const updated = await tx.update(shops).set(Object.fromEntries(changed.map((field) => [LEVEL_COLUMNS[field], next[field]])))
      .where(and(eq(shops.id, shopId), ...changed.map((field) => sql`${shops[LEVEL_COLUMNS[field]]} = ${old[field]}`))).returning({ id: shops.id });
    if (!updated.length) throw await settingsConflict(tx, { shopId, entityType: "picker_levels", entityId: shopId, message: "These texts changed. Reload and try again.", changedFields: changed });
    await tx.insert(auditEntries).values({
      id: randomUUID(), shopId, actor: context.actor.id, action: "picker_levels.changed", entityType: "picker_levels", entityId: shopId, createdAt: new Date().toISOString(),
      detailsJson: JSON.stringify({ before: Object.fromEntries(changed.map((field) => [field, old[field]])), after: Object.fromEntries(changed.map((field) => [field, next[field]])) }),
    });
    return next;
  });
}
