import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, isNotNull, lt } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, fulfillmentLocations, notifications, orderPayments, orders, packages, products, shops } from "@/db/schema";
import { isSupportedCalendarDate } from "@/lib/calendar-date";
import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { assertOrderSource } from "./order-source";
import { DomainError } from "./errors";
import { asksToCancel } from "./order-transitions";
import { orderTotalCents, transitionOrder } from "./orders";
import { assertPaymentMethodEnabled } from "./payment-methods";
import { IDEMPOTENCY_KEY_MAX_LENGTH, normalizeEmail, normalizeMobile, normalizePostcode, PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH } from "./order-input";
import { withBusyRetry } from "./payment-retry";
import { realOrder } from "./test-orders";

const nowIso = () => new Date().toISOString();

import { comparableAnswers, takeOrderCustomer, type CustomerAnswer } from "./order-customer";
import { assertAsShown, intakeOrderCore, type ExternalOrderChannelInput } from "./order-intake";
import { countryOf, shopCountry } from "./shop-location";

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

/** A repeated `idempotencyKey` with the same content returns the order it already saved and writes nothing (#766). */
export async function createHistoricalOrder(database: Database, input: {
  idempotencyKey: string;
  productId: string; packageId: string; quantity: number; fulfillmentDate: string; fulfillmentMethod: "PICKUP" | "DELIVERY";
  customerId?: string; customerName: string; mobile?: string; email?: string; facebookProfile?: string; streetAddress?: string; postalCode?: string; city?: string;
  itemSubtotalCents?: number; deliveryFeeCents?: number; completedStatus: "PICKED_UP" | "DELIVERED";
  /** When the customer received the order, with an offset. An inline payment gets the same time (#765). */
  completedAt: string;
  /** The litres the form showed; other litres now refuse the order (#1367). */
  shownVolumeMl?: number;
  source: string; reason: string; paymentAmountCents?: number; paymentMethod?: "CASH" | "BANK_TRANSFER" | "MOBILEPAY" | "CARD" | "OTHER";
  /** What staff answered about who got the order (#1176). Without the one that is needed, nothing is saved. */
  customerAnswers?: CustomerAnswer[];
  /** Whether the actor may add a second name to a customer, and see a saved contact detail in a question; both fail closed. */
  canWriteCustomers?: boolean; canReadCustomers?: boolean;
}, actor = "system") {
  const shopId = env().SHOP_ID;
  const { idempotencyKey } = input;
  if (idempotencyKey.length < PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH || idempotencyKey.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
    throw new DomainError("VALIDATION_ERROR", "Nothing was saved, because this page is out of date. Reload it, check that the order is not in Orders yet, then try again.", 422, { idempotencyKey: "INVALID_IDEMPOTENCY_KEY" });
  }
  if (!isSupportedCalendarDate(input.fulfillmentDate)) throw new DomainError("VALIDATION_ERROR", "Enter a fulfillment date that exists.", 422, { fulfillmentDate: "INVALID_DATE" });
  const handover = new Date(input.completedAt);
  if (Number.isNaN(handover.getTime())) throw new DomainError("VALIDATION_ERROR", "Enter when the customer received the order.", 422, { completedAt: "INVALID_DATE" });
  if (handover > new Date()) throw new DomainError("VALIDATION_ERROR", "The handover can't be in the future.", 422, { completedAt: "IN_FUTURE" });
  const completedAt = handover.toISOString();
  if (input.reason.trim().length < 2 || input.quantity < 1) throw new DomainError("VALIDATION_ERROR", "Historical reason and quantity are required", 422);
  if ((input.completedStatus === "PICKED_UP" && input.fulfillmentMethod !== "PICKUP") || (input.completedStatus === "DELIVERED" && input.fulfillmentMethod !== "DELIVERY")) throw new DomainError("INVALID_ORDER", "Historical status does not match fulfillment method", 409);
  // The order is closed from the start, so a pending fee would leave it without a total (#717).
  const deliveryFee = input.fulfillmentMethod === "PICKUP" ? 0 : input.deliveryFeeCents;
  if (deliveryFee === undefined) throw new DomainError("VALIDATION_ERROR", "Enter the delivery fee of this historical delivery, or 0 for free delivery.", 422, { deliveryFeeCents: "REQUIRED" });
  const paymentCents = input.paymentAmountCents;
  if (paymentCents !== undefined && (!Number.isSafeInteger(paymentCents) || paymentCents <= 0)) throw new DomainError("VALIDATION_ERROR", "Payment amount must be positive cents", 422, { paymentAmountCents: "INVALID_AMOUNT" });
  const paymentMethod = input.paymentMethod ?? "OTHER";
  const normalizedEmail = normalizeEmail(input.email);
  const normalizedMobile = normalizeMobile(input.mobile, await shopCountry(database, shopId));
  const fbProfile = input.facebookProfile?.trim() || null;
  // Hashed, so the order keeps no second copy of the customer's details.
  const idempotencyFingerprint = createHash("sha256").update(JSON.stringify([
    "HISTORICAL", input.productId, input.packageId, input.quantity, input.fulfillmentDate, input.fulfillmentMethod,
    input.customerId ?? null, input.customerName.trim(), normalizedMobile, normalizedEmail, fbProfile, input.streetAddress || null, input.postalCode || null, input.city || null,
    input.itemSubtotalCents ?? null, deliveryFee, input.completedStatus, completedAt, input.source, input.reason.trim(), paymentCents === undefined ? null : [paymentCents, paymentMethod],
    ...(input.customerAnswers?.length ? [comparableAnswers(input.customerAnswers)] : []),
  ])).digest("hex");
  return withBusyRetry(() => database.transaction(async (tx) => {
    const saved = await tx.query.orders.findFirst({ where: and(eq(orders.shopId, shopId), eq(orders.idempotencyKey, idempotencyKey)) });
    if (saved) {
      if (saved.idempotencyFingerprint === idempotencyFingerprint) return saved;
      throw new DomainError("IDEMPOTENCY_CONFLICT", "This form already saved an order with other details. Find it in Orders and correct it there. To record another order, reload this page.", 409);
    }
    await assertOrderSource(tx, shopId, input.source);
    const row = (await tx.select({ product: products, package: packages, shop: shops }).from(products).innerJoin(packages, and(eq(packages.id, input.packageId), eq(packages.productId, products.id), eq(packages.shopId, shopId))).innerJoin(shops, eq(shops.id, shopId)).where(and(eq(products.id, input.productId), eq(products.shopId, shopId))).limit(1))[0];
    if (!row) throw new DomainError("NOT_FOUND", "Product or package not found", 404);
    // Nobody drives to a pickup, so it has no address (#741).
    const address = input.fulfillmentMethod === "PICKUP" ? { streetAddress: null, postalCode: null, city: null }
      : { streetAddress: input.streetAddress || null, postalCode: normalizePostcode(input.postalCode, countryOf(row.shop)), city: input.city || null };
    if (input.fulfillmentDate > todayInTimezone(row.shop.timezone)) throw new DomainError("VALIDATION_ERROR", "The fulfillment date of a historical order can't be after today.", 422, { fulfillmentDate: "IN_FUTURE" });
    if (row.package.volumeMl !== 10000 && input.quantity !== 1) throw new DomainError("INVALID_QUANTITY", "Only the 10 litre package supports quantity", 422);
    const volumeMl = row.package.volumeMl * input.quantity;
    const subtotal = input.itemSubtotalCents ?? row.package.priceCents * input.quantity;
    assertAsShown({ shownVolumeMl: input.shownVolumeMl }, { subtotalCents: subtotal, volumeMl });
    const totalCents = orderTotalCents(subtotal, deliveryFee)!;
    if (paymentCents !== undefined) {
      await assertPaymentMethodEnabled(tx, paymentMethod);
      if (paymentCents > totalCents) throw new DomainError("PAYMENT_EXCEEDS_TOTAL", "Payment exceeds order total", 409, { paymentAmountCents: "EXCEEDS_TOTAL" });
    }
    const configuredLocation = await tx.query.fulfillmentLocations.findFirst({ where: and(eq(fulfillmentLocations.shopId, shopId), eq(fulfillmentLocations.type, input.fulfillmentMethod === "PICKUP" ? "PICKUP" : "DELIVERY_ORIGIN"), eq(fulfillmentLocations.active, true), eq(fulfillmentLocations.isDefault, true)) });
    const locationSnapshot = configuredLocation ? JSON.stringify({ id: configuredLocation.id, type: configuredLocation.type, nameFi: configuredLocation.nameFi, nameEn: configuredLocation.nameEn, address: configuredLocation.address, instructionsFi: configuredLocation.instructionsFi, instructionsEn: configuredLocation.instructionsEn }) : null;
    const id = randomUUID(); const createdAt = nowIso();
    if (!normalizedMobile && !fbProfile && !input.email) {
      throw new DomainError("VALIDATION_ERROR", "Mobile phone or Facebook profile is required", 422);
    }
    const customer = await takeOrderCustomer(tx, {
      shopId, actor, name: input.customerName, mobile: normalizedMobile, email: normalizedEmail, facebookProfile: fbProfile, past: true,
      customerId: input.customerId, answers: input.customerAnswers, canWriteCustomers: input.canWriteCustomers === true, canReadCustomers: input.canReadCustomers,
    }, {});
    await tx.insert(orders).values({ id, shopId, publicReference: `H-${randomBytes(5).toString("hex").toUpperCase()}`, idempotencyKey, idempotencyFingerprint, productId: row.product.id, packageId: row.package.id, customerId: customer.customerId, seasonId: null, productNameFi: row.product.nameFi, productNameEn: row.product.nameEn, packageLabelFi: row.package.labelFi, packageLabelEn: row.package.labelEn, quantity: input.quantity, volumeMl, itemSubtotalCents: subtotal, deliveryFeeCents: deliveryFee, finalTotalCents: totalCents, fulfillmentDate: input.fulfillmentDate, fulfillmentMethod: input.fulfillmentMethod, customerName: input.customerName.trim(), mobile: normalizedMobile, email: normalizedEmail, ...address, pickupName: null, pickupAddress: null, pickupInstructions: null, pickupTime: null, pickupLocationSnapshotJson: input.fulfillmentMethod === "PICKUP" ? locationSnapshot : null, deliveryOriginSnapshotJson: input.fulfillmentMethod === "DELIVERY" ? locationSnapshot : null, notes: input.reason.trim(), facebookProfile: input.facebookProfile?.trim() || null, statusReason: input.reason.trim(), contactedAt: null, contactedBy: null, contactChannel: null, fulfillmentStartedAt: null, readyAt: null, dispatchedAt: input.completedStatus === "DELIVERED" ? completedAt : null, completedAt, pickupConfirmedAt: input.completedStatus === "PICKED_UP" ? completedAt : null, pickupConfirmedBy: input.completedStatus === "PICKED_UP" ? actor : null, locale: "fi", status: input.completedStatus, version: 1, orderSource: input.source, historicalEntry: true, createdAt, updatedAt: createdAt });
    if (paymentCents !== undefined) {
      const paymentId = randomUUID();
      await tx.insert(orderPayments).values({ id: paymentId, shopId, orderId: id, amountCents: paymentCents, kind: "PAYMENT", method: paymentMethod, reference: "historical entry", recordedAt: completedAt, actor });
      await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "order.payment_recorded", entityType: "order", entityId: id, detailsJson: JSON.stringify({ paymentId, amountCents: paymentCents, method: paymentMethod }), createdAt });
    }
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "order.historical_created", entityType: "order", entityId: id, detailsJson: JSON.stringify({ status: input.completedStatus, reason: input.reason, source: input.source, ...customer.audit }), createdAt });
    return (await tx.query.orders.findFirst({ where: and(eq(orders.shopId, shopId), eq(orders.id, id)) }))!;
  }));
}


async function notify(database: Database, eventKey: string, category: string, title: string, body: string, orderId?: string) {
  const shopId = env().SHOP_ID; const createdAt = nowIso();
  await database.insert(notifications).values({ id: randomUUID(), shopId, eventKey, category, title, body, orderId: orderId ?? null, createdAt }).onConflictDoNothing({ target: [notifications.shopId, notifications.eventKey] });
}

/** Who started an automation run. Transitions are always executed as `system`; a manual run also records its operator. */
export type AutomationTrigger = { kind: "SCHEDULED" } | { kind: "MANUAL"; initiatedBy: string };

/** An order the run could not move, with the code and message of the refusal. */
export type NotMovedOrder = { id: string; publicReference: string; code: string; reason: string };

/** Test orders are left alone (#1509). An order whose customer asked to cancel stays until staff cancel or keep it (#1505). An order that is refused, such as one somebody changed during the run, does not stop the others or the reminders. An unexpected failure stops the run. */
export async function runAutomation(database: Database, now = new Date(), trigger: AutomationTrigger = { kind: "SCHEDULED" }) {
  const shopId = env().SHOP_ID;
  const shop = await database.query.shops.findFirst({ where: eq(shops.id, shopId) });
  if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
  const date = todayInTimezone(shop.timezone, now);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: shop.timezone, hour: "2-digit", hour12: false }).format(now));
  const counts = { picking: 0, askedToCancel: 0, overdueReminders: 0, readyReminders: 0 };
  const notMoved: NotMovedOrder[] = [];
  const automationRun = { id: randomUUID(), trigger: trigger.kind, ...(trigger.kind === "MANUAL" ? { initiatedBy: trigger.initiatedBy } : {}) };
  // Recorded before any work so a run that fails part-way still names who started it.
  await database.insert(auditEntries).values({ id: randomUUID(), shopId, actor: trigger.kind === "MANUAL" ? trigger.initiatedBy : "system", action: "automation.run_started", entityType: "automation_run", entityId: automationRun.id, detailsJson: JSON.stringify({ trigger: trigger.kind, businessDate: date }), createdAt: nowIso() });
  if (hour >= 10) {
    const confirmed = await database.select().from(orders).where(and(eq(orders.shopId, shopId), realOrder, eq(orders.fulfillmentDate, date), eq(orders.status, "CONFIRMED")));
    for (const order of confirmed) {
      if (asksToCancel(order)) { counts.askedToCancel += 1; continue; }
      try {
        await withBusyRetry(() => transitionOrder(database, { orderId: order.id, status: "PICKING", expectedVersion: order.version, actor: "system", automationRun }));
        counts.picking += 1;
      } catch (error) {
        if (!(error instanceof DomainError) || error.status >= 500) throw error;
        // A request that came during the run raised the version, so the move was refused.
        const askedMeanwhile = await database.query.orders.findFirst({ columns: { id: true }, where: and(eq(orders.shopId, shopId), eq(orders.id, order.id), eq(orders.status, "CONFIRMED"), isNotNull(orders.cancelAskedAt)) });
        if (askedMeanwhile) counts.askedToCancel += 1;
        else notMoved.push({ id: order.id, publicReference: order.publicReference, code: error.code, reason: error.message });
      }
    }
  }
  const overdueAt = new Date(now.getTime() - 15 * 60 * 1000).toISOString();
  const overdue = await database.select().from(orders).where(and(eq(orders.shopId, shopId), realOrder, eq(orders.status, "NEW"), lt(orders.createdAt, overdueAt)));
  for (const order of overdue) { await notify(database, `order:${order.id}:new-overdue:v1`, "NEW_ORDER_OVERDUE", "New order overdue", `Order ${order.publicReference} has been NEW for at least 15 minutes.`, order.id); counts.overdueReminders += 1; }
  if (hour >= 19) {
    const picking = await database.select().from(orders).where(and(eq(orders.shopId, shopId), realOrder, eq(orders.fulfillmentDate, date), eq(orders.status, "PICKING")));
    for (const order of picking) { await notify(database, `order:${order.id}:ready-review:v1`, "READY_REVIEW", "Ready review required", `Order ${order.publicReference} is still PICKING after the ready-review time.`, order.id); counts.readyReminders += 1; }
  }
  return { runId: automationRun.id, date, hour, ...counts, notMoved };
}
