import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, shops } from "@/db/schema";
import { answerHoursOf, assertAnswerHours } from "./answer-hours";
import { DomainError } from "./errors";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { assertLevelRule, levelRuleOf } from "./customer-levels";
import { isPhoneCountry } from "./phone-number";
import { isRefundWindowDays } from "./refund-window";
import { settingsConflict } from "./settings-conflict";
import { countryOf, countryTimeZones } from "./shop-location";

type AdminSettingsField = "country" | "usualCity" | "timezone" | "contactPhone" | "contactEmail" | "contactHours" | "nameFi" | "nameEn" | "businessName" | "businessId" | "howItWorksVisible" | "aboutUsVisible" | "reviewsVisible" | "pickersVisible" | "waitingListVisible" | "orderPageVisible" | "visitCountingEnabled" | "chatEnabled" | "chatStaffEnabled" | "chatOrdersEnabled" | "chatPromiseFi" | "chatPromiseEn" | "chatAnswerDays" | "chatAnswerFrom" | "chatAnswerTo" | "active" | "sameDayCutoffEnabled" | "sameDayCutoffTime" | "refundWindowDays" | "customerLevelPeriodMonths" | "vipMinOrders" | "vipMinVolumeMl" | "regularMinOrders";
export type AdminSettingsUpdate = Partial<Pick<typeof shops.$inferInsert, AdminSettingsField>>;

/** The names the settings API uses where they differ from the columns. */
const API_NAMES: Record<string, string> = { contactPhone: "phone", contactEmail: "email", contactHours: "hours", customerLevelPeriodMonths: "customerLevels", vipMinOrders: "customerLevels", vipMinVolumeMl: "customerLevels", regularMinOrders: "customerLevels", chatAnswerDays: "answerHours", chatAnswerFrom: "answerHours", chatAnswerTo: "answerHours" };

function definedFields(values: AdminSettingsUpdate) {
  return Object.entries(values).filter(([, value]) => value !== undefined) as [AdminSettingsField, string | boolean | number | null][];
}

export async function getAdminSettings(database: Database, context: AdminActionContext) { assertAdminActionContext(context); const shop = await database.query.shops.findFirst({ where: eq(shops.id, context.shop.id) }); if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404); return shop; }

/**
 * Updates only the given fields and audits the fields that changed in the same transaction.
 * Each `expected` field must still hold that value (missing text counts as ""), otherwise
 * another session changed it and the update is refused, naming the fields, the person and the time.
 */
export async function updateAdminSettings(database: Database, context: AdminActionContext, input: AdminSettingsUpdate, options: { expected?: AdminSettingsUpdate; correlationId?: string } = {}) {
  assertAdminActionContext(context);
  if (input.refundWindowDays !== undefined && !isRefundWindowDays(input.refundWindowDays)) throw new DomainError("VALIDATION_ERROR", "Refund window must be off, 1, 3 or 7 days", 422);
  if (input.country !== undefined && !isPhoneCountry(input.country)) throw new DomainError("VALIDATION_ERROR", "Unknown country", 422, { country: "Choose a country from the list." });
  const changes = Object.fromEntries(definedFields(input));
  if (Object.keys(changes).length === 0) return getAdminSettings(database, context);
  const preconditions: SQL[] = definedFields(options.expected ?? {}).map(([field, value]) =>
    value === null ? isNull(shops[field]) : typeof value === "string" ? sql`coalesce(${shops[field]}, '') = ${value}` : eq(shops[field], value as boolean | number));
  return database.transaction(async (tx) => {
    const before = await tx.query.shops.findFirst({ where: eq(shops.id, context.shop.id) });
    if (!before) throw new DomainError("NOT_FOUND", "Shop not found", 404);
    const [shop] = await tx.update(shops).set(changes).where(and(eq(shops.id, context.shop.id), ...preconditions)).returning();
    if (!shop) {
      const changedFields = definedFields(options.expected ?? {}).filter(([field, value]) => (typeof value === "string" ? before[field] ?? "" : before[field]) !== value).map(([field]) => field);
      throw await settingsConflict(tx, { shopId: context.shop.id, entityType: "shop", entityId: context.shop.id, message: "Shop settings changed elsewhere. Reload and try again.", changedFields, apiNames: API_NAMES });
    }
    // The four numbers are one rule, also when only some of them are sent.
    assertLevelRule(levelRuleOf(shop));
    // So are the days and the two times.
    assertAnswerHours(answerHoursOf(shop));
    const changed = (Object.keys(changes) as AdminSettingsField[]).filter((field) => before[field] !== shop[field]);
    // The two are one rule as well. Every admin page needs a zone in which it can show a date.
    if ((changed.includes("country") || changed.includes("timezone")) && !countryTimeZones(countryOf(shop)).includes(shop.timezone)) throw new DomainError("VALIDATION_ERROR", "The time zone is not one of the country's", 422, { timezone: "Choose a time zone of the chosen country." });
    if (changed.length > 0) {
      await tx.insert(auditEntries).values({
        id: randomUUID(),
        shopId: context.shop.id,
        actor: context.actor.id,
        action: "shop.settings_updated",
        entityType: "shop",
        entityId: context.shop.id,
        detailsJson: JSON.stringify({
          summary: `Shop settings updated: ${changed.join(", ")}`,
          before: Object.fromEntries(changed.map((field) => [field, before[field]])),
          after: Object.fromEntries(changed.map((field) => [field, shop[field]])),
          ...(options.correlationId ? { correlationId: options.correlationId } : {}),
        }),
        createdAt: new Date().toISOString(),
      });
    }
    return shop;
  });
}
