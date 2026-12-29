import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, shopPaymentMethods } from "@/db/schema";
import { env } from "@/lib/env";
import { DomainError } from "./errors";
import { settingsConflict } from "./settings-conflict";

export const PAYMENT_METHODS = ["CASH", "BANK_TRANSFER", "MOBILEPAY", "CARD", "OTHER"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export async function listPaymentMethods(database: Pick<Database, "select">) {
  const rows = await database.select().from(shopPaymentMethods).where(eq(shopPaymentMethods.shopId, env().SHOP_ID));
  return PAYMENT_METHODS.map(
    (method) =>
      rows.find((row) => row.method === method) ?? {
        id: `default-${method}`,
        shopId: env().SHOP_ID,
        method,
        enabled: true,
        instructionsFi: null,
        instructionsEn: null,
        merchantDetailsJson: null,
        updatedAt: "default",
      },
  );
}

export async function assertPaymentMethodEnabled(database: { query: Database["query"] }, method: PaymentMethod) {
  const row = await database.query.shopPaymentMethods.findFirst({
    where: and(eq(shopPaymentMethods.shopId, env().SHOP_ID), eq(shopPaymentMethods.method, method)),
  });
  if (row && !row.enabled) throw new DomainError("PAYMENT_METHOD_DISABLED", "Payment method is disabled", 409);
}

type PaymentMethodDetails = { instructionsFi?: string | null; instructionsEn?: string | null; merchantDetailsJson?: string | null };

/**
 * Saves the method and audits the fields that changed in the same transaction; a no-op writes nothing.
 * `expectedUpdatedAt` is the `updatedAt` the client loaded (`"default"` before the first save); a newer one refuses the save.
 */
export async function setPaymentMethod(database: Database, method: PaymentMethod, enabled: boolean, actor: string, details: PaymentMethodDetails = {}, expectedUpdatedAt?: string) {
  const shopId = env().SHOP_ID;
  return database.transaction(async (tx) => {
    const methods = await listPaymentMethods(tx);
    const before = methods.find((row) => row.method === method)!;
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== before.updatedAt) throw await settingsConflict(tx, { shopId, entityType: "shop_payment_method", entityId: method, message: "This payment method changed elsewhere. Reload and try again.", since: expectedUpdatedAt });
    if (!enabled && !methods.some((row) => row.enabled && row.method !== method)) throw new DomainError("VALIDATION_ERROR", "At least one payment method must remain enabled", 422);
    const after = {
      enabled,
      instructionsFi: details.instructionsFi === undefined ? before.instructionsFi : details.instructionsFi,
      instructionsEn: details.instructionsEn === undefined ? before.instructionsEn : details.instructionsEn,
      merchantDetailsJson: details.merchantDetailsJson === undefined ? before.merchantDetailsJson : details.merchantDetailsJson,
    };
    const changed = (Object.keys(after) as (keyof typeof after)[]).filter((field) => before[field] !== after[field]);
    if (!changed.length) return before;
    const updatedAt = new Date().toISOString();
    const [saved] = await tx
      .insert(shopPaymentMethods)
      .values({ id: randomUUID(), shopId, method, ...after, updatedAt })
      .onConflictDoUpdate({ target: [shopPaymentMethods.shopId, shopPaymentMethods.method], set: { ...after, updatedAt } })
      .returning();
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId,
      actor,
      action: enabled ? "payment_method.enabled" : "payment_method.disabled",
      entityType: "shop_payment_method",
      entityId: method,
      detailsJson: JSON.stringify({ method, enabled, before: Object.fromEntries(changed.map((field) => [field, before[field]])), after: Object.fromEntries(changed.map((field) => [field, after[field]])) }),
      createdAt: updatedAt,
    });
    return saved!;
  });
}
