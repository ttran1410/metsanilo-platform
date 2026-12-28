import { resolveCustomerIdentity } from "./customer-identity";
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, fulfillmentLocations, notifications, orderPayments, orders, packages, products, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { DomainError } from "./errors";
import { orderTotalCents, transitionOrder } from "./orders";
import { assertPaymentMethodEnabled } from "./payment-methods";
import { normalizeEmail, normalizeMobile } from "./order-input";

const nowIso = () => new Date().toISOString();

import { intakeOrderCore, type ExternalOrderChannelInput } from "./order-intake";

export async function createExternalOrder(
  database: Database,
  input: Omit<ExternalOrderChannelInput, "channel">,
) {
  const result = await intakeOrderCore(database, {
    channel: "EXTERNAL",
    ...input,
  });
  return result.order;
}

export async function createHistoricalOrder(database: Database, input: {
  productId: string; packageId: string; quantity: number; fulfillmentDate: string; fulfillmentMethod: "PICKUP" | "DELIVERY";
  customerId?: string; customerName: string; mobile?: string; email?: string; facebookProfile?: string; streetAddress?: string; postalCode?: string; city?: string;
  itemSubtotalCents?: number; deliveryFeeCents?: number; completedStatus: "PICKED_UP" | "DELIVERED"; completedAt: string;
  source: "PHONE" | "SMS" | "WHATSAPP" | "FACEBOOK" | "WEBSITE" | "OTHER"; reason: string; paymentAmountCents?: number; paymentMethod?: "CASH" | "BANK_TRANSFER" | "MOBILEPAY" | "CARD" | "OTHER";
  /** The actor may settle conflicting identifiers by choosing `customerId`; historical entry has no later review step. */
  allowIdentityResolution?: boolean;
}, actor = "system") {
  const shopId = env().SHOP_ID;
  if (input.reason.trim().length < 2 || input.quantity < 1) throw new DomainError("VALIDATION_ERROR", "Historical reason and quantity are required", 422);
  if ((input.completedStatus === "PICKED_UP" && input.fulfillmentMethod !== "PICKUP") || (input.completedStatus === "DELIVERED" && input.fulfillmentMethod !== "DELIVERY")) throw new DomainError("INVALID_ORDER", "Historical status does not match fulfillment method", 409);
  // The order is closed from the start, so a pending fee would leave it without a total (#717).
  const deliveryFee = input.fulfillmentMethod === "PICKUP" ? 0 : input.deliveryFeeCents;
  if (deliveryFee === undefined) throw new DomainError("VALIDATION_ERROR", "Enter the delivery fee of this historical delivery, or 0 for free delivery.", 422, { deliveryFeeCents: "REQUIRED" });
  const paymentCents = input.paymentAmountCents;
  if (paymentCents !== undefined && (!Number.isSafeInteger(paymentCents) || paymentCents <= 0)) throw new DomainError("VALIDATION_ERROR", "Payment amount must be positive cents", 422, { paymentAmountCents: "INVALID_AMOUNT" });
  return database.transaction(async (tx) => {
    const row = (await tx.select({ product: products, package: packages, shop: shops }).from(products).innerJoin(packages, and(eq(packages.id, input.packageId), eq(packages.productId, products.id), eq(packages.shopId, shopId))).innerJoin(shops, eq(shops.id, shopId)).where(and(eq(products.id, input.productId), eq(products.shopId, shopId))).limit(1))[0];
    if (!row) throw new DomainError("NOT_FOUND", "Product or package not found", 404);
    if (row.package.volumeMl !== 10000 && input.quantity !== 1) throw new DomainError("INVALID_QUANTITY", "Only the 10 litre package supports quantity", 422);
    const volumeMl = row.package.volumeMl * input.quantity;
    const subtotal = input.itemSubtotalCents ?? row.package.priceCents * input.quantity;
    const totalCents = orderTotalCents(subtotal, deliveryFee)!;
    const paymentMethod = input.paymentMethod ?? "OTHER";
    if (paymentCents !== undefined) {
      await assertPaymentMethodEnabled(tx, paymentMethod);
      if (paymentCents > totalCents) throw new DomainError("PAYMENT_EXCEEDS_TOTAL", "Payment exceeds order total", 409, { paymentAmountCents: "EXCEEDS_TOTAL" });
    }
    const configuredLocation = await tx.query.fulfillmentLocations.findFirst({ where: and(eq(fulfillmentLocations.shopId, shopId), eq(fulfillmentLocations.type, input.fulfillmentMethod === "PICKUP" ? "PICKUP" : "DELIVERY_ORIGIN"), eq(fulfillmentLocations.active, true), eq(fulfillmentLocations.isDefault, true)) });
    const locationSnapshot = configuredLocation ? JSON.stringify({ id: configuredLocation.id, type: configuredLocation.type, nameFi: configuredLocation.nameFi, nameEn: configuredLocation.nameEn, address: configuredLocation.address, instructionsFi: configuredLocation.instructionsFi, instructionsEn: configuredLocation.instructionsEn }) : null;
    const id = randomUUID(); const createdAt = nowIso(); const normalizedEmail = normalizeEmail(input.email);
    let normalizedMobile: string | null = null;
    if (input.mobile && input.mobile.trim()) {
      try { normalizedMobile = normalizeMobile(input.mobile); } catch { throw new DomainError("VALIDATION_ERROR", "Invalid phone", 422, { mobile: "INVALID_PHONE" }); }
    }
    const fbProfile = input.facebookProfile?.trim() || null;
    if (!normalizedMobile && !fbProfile && !input.email) {
      throw new DomainError("VALIDATION_ERROR", "Mobile phone or Facebook profile is required", 422);
    }
    const identity = await resolveCustomerIdentity(tx, {
      shopId,
      customerId: input.customerId,
      preserveExistingProfile: true,
      name: input.customerName,
      mobile: normalizedMobile,
      email: normalizedEmail,
      facebookProfile: fbProfile,
      actor,
      allowIdentityResolution: Boolean(input.customerId && input.allowIdentityResolution),
    });
    if (identity.kind === "CONFLICT") {
      const message = !input.customerId
        ? "These contact details conflict with saved customer profiles. Choose the matching customer profile for this order."
        : identity.chosenProfileMatches && !input.allowIdentityResolution
          ? "These contact details conflict with saved customer profiles. Choosing a profile for this order requires identity-resolution permission."
          : "The chosen profile doesn't match these details. Choose one of the matching profiles.";
      throw new DomainError("CUSTOMER_IDENTITY_AMBIGUOUS", message, 409, undefined, { candidateIds: identity.candidateIds });
    }
    const identityResolution = identity.kind === "MATCH" && identity.selectionResolvedConflict
      ? { customerId: identity.customer.id, candidateIds: identity.candidateIds }
      : undefined;
    await tx.insert(orders).values({ id, shopId, publicReference: `H-${randomBytes(5).toString("hex").toUpperCase()}`, idempotencyKey: `historical-${id}`, productId: row.product.id, packageId: row.package.id, customerId: identity.customer.id, seasonId: null, productNameFi: row.product.nameFi, productNameEn: row.product.nameEn, packageLabelFi: row.package.labelFi, packageLabelEn: row.package.labelEn, quantity: input.quantity, volumeMl, itemSubtotalCents: subtotal, deliveryFeeCents: deliveryFee, finalTotalCents: totalCents, fulfillmentDate: input.fulfillmentDate, fulfillmentMethod: input.fulfillmentMethod, customerName: input.customerName.trim(), mobile: normalizedMobile, email: normalizedEmail, streetAddress: input.streetAddress || null, postalCode: input.postalCode || null, city: input.city || null, pickupName: null, pickupAddress: null, pickupInstructions: null, pickupTime: null, pickupLocationSnapshotJson: input.fulfillmentMethod === "PICKUP" ? locationSnapshot : null, deliveryOriginSnapshotJson: input.fulfillmentMethod === "DELIVERY" ? locationSnapshot : null, notes: input.reason.trim(), facebookProfile: input.facebookProfile?.trim() || null, statusReason: input.reason.trim(), contactedAt: null, contactedBy: null, contactChannel: null, fulfillmentStartedAt: null, readyAt: null, dispatchedAt: input.completedStatus === "DELIVERED" ? input.completedAt : null, completedAt: input.completedAt, pickupConfirmedAt: input.completedStatus === "PICKED_UP" ? input.completedAt : null, pickupConfirmedBy: input.completedStatus === "PICKED_UP" ? actor : null, locale: "fi", status: input.completedStatus, version: 1, orderSource: input.source, historicalEntry: true, createdAt, updatedAt: createdAt });
    if (paymentCents !== undefined) {
      const paymentId = randomUUID();
      await tx.insert(orderPayments).values({ id: paymentId, shopId, orderId: id, amountCents: paymentCents, kind: "PAYMENT", method: paymentMethod, reference: "historical entry", recordedAt: input.completedAt, actor });
      await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "order.payment_recorded", entityType: "order", entityId: id, detailsJson: JSON.stringify({ paymentId, amountCents: paymentCents, method: paymentMethod }), createdAt });
    }
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "order.historical_created", entityType: "order", entityId: id, detailsJson: JSON.stringify({ status: input.completedStatus, reason: input.reason, source: input.source, ...(identityResolution ? { identityResolution } : {}) }), createdAt });
    return (await tx.query.orders.findFirst({ where: and(eq(orders.shopId, shopId), eq(orders.id, id)) }))!;
  });
}


async function notify(database: Database, eventKey: string, category: string, title: string, body: string, orderId?: string) {
  const shopId = env().SHOP_ID; const createdAt = nowIso();
  await database.insert(notifications).values({ id: randomUUID(), shopId, eventKey, category, title, body, orderId: orderId ?? null, createdAt }).onConflictDoNothing({ target: [notifications.shopId, notifications.eventKey] });
}

/** Who started an automation run. Transitions are always executed as `system`; a manual run also records its operator. */
export type AutomationTrigger = { kind: "SCHEDULED" } | { kind: "MANUAL"; initiatedBy: string };

export async function runAutomation(database: Database, now = new Date(), trigger: AutomationTrigger = { kind: "SCHEDULED" }) {
  const shopId = env().SHOP_ID;
  const shop = await database.query.shops.findFirst({ where: eq(shops.id, shopId) });
  if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
  const date = todayInTimezone(shop.timezone, now);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: shop.timezone, hour: "2-digit", hour12: false }).format(now));
  const counts = { picking: 0, overdueReminders: 0, readyReminders: 0 };
  const automationRun = { id: randomUUID(), trigger: trigger.kind, ...(trigger.kind === "MANUAL" ? { initiatedBy: trigger.initiatedBy } : {}) };
  // Recorded before any work so a run that fails part-way still names who started it.
  await database.insert(auditEntries).values({ id: randomUUID(), shopId, actor: trigger.kind === "MANUAL" ? trigger.initiatedBy : "system", action: "automation.run_started", entityType: "automation_run", entityId: automationRun.id, detailsJson: JSON.stringify({ trigger: trigger.kind, businessDate: date }), createdAt: nowIso() });
  if (hour >= 10) {
    const confirmed = await database.select().from(orders).where(and(eq(orders.shopId, shopId), eq(orders.fulfillmentDate, date), eq(orders.status, "CONFIRMED")));
    for (const order of confirmed) { await transitionOrder(database, { orderId: order.id, status: "PICKING", expectedVersion: order.version, actor: "system", automationRun }); counts.picking += 1; }
  }
  const overdueAt = new Date(now.getTime() - 15 * 60 * 1000).toISOString();
  const overdue = await database.select().from(orders).where(and(eq(orders.shopId, shopId), eq(orders.status, "NEW"), lt(orders.createdAt, overdueAt)));
  for (const order of overdue) { await notify(database, `order:${order.id}:new-overdue:v1`, "NEW_ORDER_OVERDUE", "New order overdue", `Order ${order.publicReference} has been NEW for at least 15 minutes.`, order.id); counts.overdueReminders += 1; }
  if (hour >= 19) {
    const picking = await database.select().from(orders).where(and(eq(orders.shopId, shopId), eq(orders.fulfillmentDate, date), eq(orders.status, "PICKING")));
    for (const order of picking) { await notify(database, `order:${order.id}:ready-review:v1`, "READY_REVIEW", "Ready review required", `Order ${order.publicReference} is still PICKING after the ready-review time.`, order.id); counts.readyReminders += 1; }
  }
  return { runId: automationRun.id, date, hour, ...counts };
}
