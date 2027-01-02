import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, availability, conversationOrders, customers, harvestSeasons, orderNotes, orderCustomerIdentityReviews, orderPayments, orders, packages, products, reviews, shops, users } from "@/db/schema";
import { env } from "@/lib/env";
import { asksToCancel, type ContactChannel, FULFILLED_STATUSES, getLegalOrderTransitions, isCapacityReleasingStatus, isClosedOrderStatus, isDeliveryFeeCorrectionOpen, isMissingFeeOpen, isOrderOwed, releasesCapacity, holdsLitres, takesLitres } from "./order-transitions";
import { todayInTimezone } from "@/lib/format";
import { DomainError } from "./errors";
import { isWithinRefundWindow, refundWindowClosesAt, refundWindowDaysFor } from "./refund-window";
import { normalizeMobile, normalizePostcode, readEmail, orderInputSchema, type OrderInput } from "./order-input";
import { assertPaymentMethodEnabled, type PaymentMethod } from "./payment-methods";
import { assertPaymentRetryKey, findRecordedPayment, withBusyRetry } from "./payment-retry";
import { isOrderNumber, requireDeletionReason, type OrderDeletion } from "./order-deletion";
import { CUTOVER_CLOSE_REASON, requireSaleAssignment, requireUnpausedForMoreLitres, resolveSeasonForAvailability } from "./availability-resolver";
import { resolveCustomerIdentity } from "./customer-identity";
import type { CustomerAnswer } from "./order-customer";
import { moveOrder, takeEditedCustomer } from "./order-customer-change";
import { findDefaultLocation, pickupDetails, pickupPlaceIn } from "./pickup-details";
import { orderScopeFilter } from "./season-reporting";
import { forgetOrderLink, readLinkPath } from "./order-links";
import { summarizeOrderPayments, withPaymentStatus } from "./order-payment-summary";
import { countryOf } from "./shop-location";

type OrderTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type OrderAvailabilityDatabase = Database | OrderTransaction;

async function findOrderReservation(database: OrderAvailabilityDatabase, input: {
  shopId: string; productId: string; businessDate: string; seasonId: string | null;
}) {
  return database.query.availability.findFirst({
    where: and(
      eq(availability.shopId, input.shopId),
      eq(availability.productId, input.productId),
      eq(availability.businessDate, input.businessDate),
      input.seasonId ? eq(availability.seasonId, input.seasonId) : isNull(availability.seasonId),
    ),
  });
}

/**
 * Where an edited order's reservation lands. An order keeps its reservation context for life (ADR-0021, #760): an
 * order in a harvest window moves only inside that window, and an order without one only to a date that has a
 * season-less row. To change window, staff cancel the order and create a new one. After the shared-seasons cutover
 * the window's state counts too: staff may use UPCOMING or PAUSED dates, never COMPLETED or archived ones.
 * Historical entries and test orders reserve no capacity.
 */
async function resolveEditedReservationSeason(
  database: OrderAvailabilityDatabase,
  current: { productId: string; fulfillmentDate: string; seasonId: string | null; historicalEntry: boolean; isTest: boolean },
  input: { productId: string; fulfillmentDate: string },
): Promise<string | null> {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  if (!takesLitres(current) || (current.productId === input.productId && current.fulfillmentDate === input.fulfillmentDate)) return current.seasonId;
  const target = { shopId: SHOP_ID, productId: input.productId, businessDate: input.fulfillmentDate };
  if (!current.seasonId) {
    const hasOwnRow = Boolean(await findOrderReservation(database, { ...target, seasonId: null }));
    // Before the cutover a date with no harvest and no row stays the caller's NO_AVAILABILITY.
    if (!hasOwnRow && (SHARED_SEASONS_ENFORCED || await resolveSeasonForAvailability(database, target))) {
      throw new DomainError("DATE_CLOSED", "This order was made without a harvest, so it can move only to a date that has capacity without one. Cancel it and create a new order instead.", 409, undefined, { reason: "NO_LEGACY_AVAILABILITY" });
    }
    return null;
  }
  const assignment = SHARED_SEASONS_ENFORCED
    ? await requireSaleAssignment(database, { ...target, exception: "EXISTING_ORDER" })
    : await resolveSeasonForAvailability(database, target);
  if (assignment?.id !== current.seasonId) {
    throw new DomainError("SEASON_MISMATCH", "An order can move only to dates in its own harvest window. Cancel it and create a new order instead.", 409, undefined, { reason: "DIFFERENT_ASSIGNMENT" });
  }
  return assignment.id;
}

/** What the edit form may offer for a move, mirroring `resolveEditedReservationSeason`; null leaves the choice to the server. */
export async function getOrderMoveScope(database: Database, order: { seasonId: string | null; historicalEntry: boolean; isTest: boolean }) {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  if (!takesLitres(order)) return null;
  if (!order.seasonId) return SHARED_SEASONS_ENFORCED ? { kind: "LEGACY" as const } : null;
  const window = await database.query.harvestSeasons.findFirst({ where: and(eq(harvestSeasons.id, order.seasonId), eq(harvestSeasons.shopId, SHOP_ID)), columns: { nameFi: true, startDate: true, endDate: true } });
  return window ? { kind: "WINDOW" as const, ...window } : null;
}

/** A season-less day closed for the cutover keeps its orders' quantities; with the switch on, every closed one counts. */
function isClosedForCutover(row: typeof availability.$inferSelect | undefined) {
  if (!row || row.seasonId || !row.manualSoldOut || row.closedByProductWindow) return false;
  return env().SHARED_SEASONS_ENFORCED || row.manualSoldOutReason === CUTOVER_CLOSE_REASON;
}

const nowIso = () => new Date().toISOString();
import { assertAsShown, closedByStaff, intakeOrderCore, type OrderReceipt, toReceipt } from "./order-intake";
import { noteFreedLitres } from "./waiting-list";

export { type OrderReceipt, toReceipt };

/** `linkPath` is private: never log it. Missing while the page is off, and when staff turned the link off (#1220). */
export type SentOrder = OrderReceipt & { linkPath?: string };

/** The order as the customer sent it, or a refusal that names each wrong field. */
export function readOrderInput(unknownInput: unknown): OrderInput {
  const parsed = orderInputSchema.safeParse(unknownInput);
  if (!parsed.success) {
    const fieldErrors = Object.fromEntries(
      parsed.error.issues.map((issue) => [String(issue.path[0] ?? "form"), issue.message]),
    );
    throw new DomainError("VALIDATION_ERROR", "Invalid order request", 422, fieldErrors);
  }
  return parsed.data;
}

/** `entryPoint` is the server's own word for where the order was made; the request can't set it (#1210). */
export async function submitOrder(database: Database, unknownInput: unknown, { entryPoint }: { entryPoint?: "CHAT" } = {}, busyRetry = 0): Promise<SentOrder> {
  const input = readOrderInput(unknownInput);
  const { SHOP_ID } = env();

  try {
    const result = await intakeOrderCore(database, {
      channel: "PUBLIC",
      shopId: SHOP_ID,
      locale: input.locale,
      productId: input.productId,
      packageId: input.packageId,
      quantity: input.quantity,
      fulfillmentDate: input.fulfillmentDate,
      fulfillmentMethod: input.fulfillmentMethod,
      customerName: input.customerName,
      mobile: input.mobile,
      email: input.email,
      facebookProfile: input.facebookProfile,
      streetAddress: input.streetAddress,
      postalCode: input.postalCode,
      city: input.city,
      notes: input.notes,
      marketingConsent: input.marketingConsent,
      shownSubtotalCents: input.shownSubtotalCents,
      shownVolumeMl: input.shownVolumeMl,
      entryPoint,
      idempotencyKey: input.idempotencyKey,
    });
    const linkPath = await readLinkPath(database, result.order.id);
    return linkPath ? { ...result.receipt, linkPath } : result.receipt;
  } catch (error) {
    if (error instanceof DomainError) throw error;
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "SQLITE_BUSY"
    ) {
      if (busyRetry >= 4) throw new DomainError("CAPACITY_CHANGED", "Capacity changed", 409);
      await new Promise((resolve) => setTimeout(resolve, 15 * (busyRetry + 1)));
      return submitOrder(database, unknownInput, { entryPoint }, busyRetry + 1);
    }
    const replay = await database.query.orders.findFirst({
      where: and(eq(orders.shopId, SHOP_ID), eq(orders.idempotencyKey, input.idempotencyKey)),
    });
    if (replay) return toReceipt(replay);
    throw error;
  }
}

export async function listManagerOrders(database: Database, filter?: SQL) {
  const { SHOP_ID } = env();
  return database.select().from(orders).where(and(eq(orders.shopId, SHOP_ID), filter)).orderBy(desc(orders.createdAt));
}

export async function listManagerOrdersWithPaymentSummary(database: Database, filter?: SQL) {
  const rows = await listManagerOrders(database, filter);
  const shopId = env().SHOP_ID;
  const [payments, identityReviews] = await Promise.all([
    database.select().from(orderPayments).where(eq(orderPayments.shopId, shopId)),
    database.select({ orderId: orderCustomerIdentityReviews.orderId }).from(orderCustomerIdentityReviews)
      .where(and(eq(orderCustomerIdentityReviews.shopId, shopId), eq(orderCustomerIdentityReviews.status, "PENDING"))),
  ]);
  const pendingIdentity = new Set(identityReviews.map((review) => review.orderId));
  return withPaymentStatus(rows, payments).map((order) => ({ ...order, pendingIdentityReview: pendingIdentity.has(order.id) }));
}

export async function getManagerOrder(database: Database, orderId: string) {
  const { SHOP_ID } = env();
  const order = await database.query.orders.findFirst({ where: and(eq(orders.id, orderId), eq(orders.shopId, SHOP_ID)) });
  if (!order) throw new DomainError("NOT_FOUND", "Order not found", 404);
  const [notes, payments, audit, identityReview, shop, staff] = await Promise.all([
    database.select().from(orderNotes).where(and(eq(orderNotes.orderId, orderId), eq(orderNotes.shopId, SHOP_ID))).orderBy(desc(orderNotes.createdAt)),
    database.select().from(orderPayments).where(and(eq(orderPayments.orderId, orderId), eq(orderPayments.shopId, SHOP_ID))).orderBy(desc(orderPayments.recordedAt)),
    database.select().from(auditEntries).where(and(eq(auditEntries.entityType, "order"), eq(auditEntries.entityId, orderId), eq(auditEntries.shopId, SHOP_ID))).orderBy(desc(auditEntries.createdAt)),
    database.query.orderCustomerIdentityReviews.findFirst({
      where: and(eq(orderCustomerIdentityReviews.shopId, SHOP_ID), eq(orderCustomerIdentityReviews.orderId, orderId), eq(orderCustomerIdentityReviews.status, "PENDING")),
      columns: { reason: true, candidateIdsJson: true },
    }),
    database.query.shops.findFirst({ where: eq(shops.id, SHOP_ID), columns: { refundWindowDays: true } }),
    database.select({ id: users.id, email: users.email, displayName: users.displayName }).from(users).where(eq(users.shopId, SHOP_ID)),
  ]);
  // Entries store the person's email, else their ID. Automation and people who are gone have no name.
  const named = <T extends { actor: string }>(rows: T[]) => rows.map((row) => ({ ...row, actorName: staff.find(({ id, email }) => email === row.actor || id === row.actor)?.displayName ?? null }));
  const summary = summarizeOrderPayments(order, payments);
  // The detail applies the refund window with `isWithinRefundWindow`, the rule `recordRefund` enforces (#654).
  return { order, notes: named(notes), payments: named(payments), audit: named(audit), identityReview, refundWindowDays: shop?.refundWindowDays ?? 0, paymentSummary: { ...summary, outstandingCents: summary.outstandingCents ?? 0 } };
}

/** What the orders list says about an order staff just created; undefined when this shop has no such order. */
export function findCreatedOrder(database: Database, orderId: string) {
  return database.query.orders.findFirst({ columns: { id: true, publicReference: true, fulfillmentDate: true }, where: and(eq(orders.id, orderId), eq(orders.shopId, env().SHOP_ID)) });
}

export async function getOrderQueue(database: Database, options?: { productId?: string; seasonId?: string; sharedSeasonId?: string; from?: string; to?: string }) {
  const shopId = env().SHOP_ID;
  const rows = await database.select().from(orders).where(and(
    eq(orders.shopId, shopId),
    inArray(orders.status, ["CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY"]),
    orderScopeFilter(options),
    options?.from ? gte(orders.fulfillmentDate, options.from) : undefined,
    options?.to ? lte(orders.fulfillmentDate, options.to) : undefined,
  )).orderBy(asc(orders.fulfillmentDate), asc(orders.createdAt));

  const item = (order: typeof rows[number]) => ({
    id: order.id,
    publicReference: order.publicReference,
    customerName: order.customerName,
    productId: order.productId,
    productNameFi: order.productNameFi,
    packageLabelFi: order.packageLabelFi,
    fulfillmentDate: order.fulfillmentDate,
    fulfillmentMethod: order.fulfillmentMethod,
    status: order.status,
    quantity: order.quantity,
    volumeMl: order.volumeMl,
    seasonId: order.seasonId,
    isTest: order.isTest,
    version: order.version,
  });

  return {
    asOf: nowIso(),
    /** Without the test orders, which the lists do show. */
    total: rows.filter((order) => !order.isTest).length,
    picking: rows.filter((order) => order.status === "CONFIRMED" || order.status === "PICKING").map(item),
    pickup: rows.filter((order) => order.status === "READY" && order.fulfillmentMethod === "PICKUP").map(item),
    delivery: rows.filter((order) => (order.status === "READY" || order.status === "OUT_FOR_DELIVERY") && order.fulfillmentMethod === "DELIVERY").map(item),
  };
}

/** Validates an item subtotal and delivery fee as safe cent amounts and returns their total; a pending fee (null) leaves the total pending. */
export function orderTotalCents(itemSubtotalCents: number, deliveryFeeCents: number | null) {
  if (!Number.isSafeInteger(itemSubtotalCents) || itemSubtotalCents < 0) throw new DomainError("VALIDATION_ERROR", "Items price must be a non-negative amount", 422);
  if (deliveryFeeCents === null) return null;
  if (!Number.isSafeInteger(deliveryFeeCents) || deliveryFeeCents < 0) throw new DomainError("VALIDATION_ERROR", "Delivery fee must be non-negative", 422);
  const total = itemSubtotalCents + deliveryFeeCents;
  if (!Number.isSafeInteger(total)) throw new DomainError("VALIDATION_ERROR", "Order total is too large", 422);
  return total;
}

/**
 * Delivery-fee permission rule (#455, #603). Setting a pending fee needs only the caller's `orders.update`.
 * Changing or clearing a set fee also needs only `orders.update` until dispatch or the first recorded
 * payment, whichever comes first; after that it needs `delivery.override`. A pickup order's 0 is not a
 * delivery fee, so switching to delivery sets a new fee, and switching to pickup removes the agreed one,
 * which is a change like any other (#767). Leaving the fee unchanged needs nothing extra. After dispatch a
 * set fee can be changed but not cleared, whatever the permission, because delivery needs a total (#794).
 */
export async function assertDeliveryFeeChangeAllowed(
  database: { query: Database["query"] },
  current: { id: string; shopId: string; status: string; fulfillmentMethod: string; deliveryFeeCents: number | null },
  next: { fulfillmentMethod: string; deliveryFeeCents: number | null },
  canOverrideDeliveryFee: boolean,
) {
  const previous = current.fulfillmentMethod === "DELIVERY" ? current.deliveryFeeCents : null;
  if (previous === null || previous === next.deliveryFeeCents) return;
  if (next.deliveryFeeCents === null && current.status === "OUT_FOR_DELIVERY") throw new DomainError("INVALID_ORDER", "This order is out for delivery, so its delivery fee can't be cleared. Enter the agreed fee, or 0 for free delivery.", 409);
  if (canOverrideDeliveryFee) return;
  const payment = await database.query.orderPayments.findFirst({ where: and(eq(orderPayments.shopId, current.shopId), eq(orderPayments.orderId, current.id), eq(orderPayments.kind, "PAYMENT")) });
  if (isDeliveryFeeCorrectionOpen(current, Boolean(payment))) return;
  throw new DomainError("FORBIDDEN", next.fulfillmentMethod === "PICKUP"
    ? "This order has a recorded payment, and changing it to pickup would remove its agreed delivery fee. Permission required: delivery.override"
    : "Permission required: delivery.override", 403);
}

export function assertOrderNotLocked(order: { status: string }, changed: boolean) {
  if (changed && isClosedOrderStatus(order.status)) {
    throw new DomainError(
      "ORDER_LOCKED",
      "Items, quantity, date, method, and pricing are locked on completed orders. Only metadata (Source, Facebook profile, Contact details) can be updated.",
      409,
    );
  }
}

export type ManagerOrderUpdate = {
  orderId: string;
  expectedVersion: number;
  /** The signed-in user (email or id) recorded as the audit actor. */
  actor: string;
  /** Whether the caller holds `delivery.override`; fails closed. */
  canOverrideDeliveryFee?: boolean;
  /** Whether the caller holds `orders.pricing`, needed for a price other than the catalog or current one; fails closed (#603). */
  canChangeItemPrice?: boolean;
  productId?: string;
  packageId?: string;
  quantity?: number;
  fulfillmentDate?: string;
  fulfillmentMethod?: "PICKUP" | "DELIVERY";
  orderSource?: string;
  facebookProfile?: string | null;
  customerName?: string;
  mobile?: string | null;
  email?: string | null;
  streetAddress?: string | null;
  postalCode?: string | null;
  city?: string | null;
  deliveryFeeCents?: number | null;
  agreedItemSubtotalCents?: number;
  adjustmentReason?: string;
  /** The price and litres of changed berries as the form showed them (#1367). */
  shownSubtotalCents?: number;
  shownVolumeMl?: number;
  locale?: "fi" | "en";
  /** `SAVE` also writes the address, handover method and language to the customer's profile. */
  profileSaveIntent?: "SAVE" | "ORDER_ONLY";
  /** The profile version the person saw; `SAVE` needs it. */
  expectedCustomerVersion?: number;
  /** Whether the caller holds `customers.write`, needed for `SAVE` and for answers that change a customer; fails closed. */
  canWriteCustomers?: boolean;
  canReadCustomers?: boolean;
  /** Another customer (#1178), or null for somebody else than the order's customer. Left out, the order keeps its customer. */
  customerId?: string | null;
  /** What somebody answered about a name or contact detail that does not fit the customer. */
  customerAnswers?: CustomerAnswer[];
};

/** The contact details an edit leaves on the order. It may not take away the last one (#805); an old order without any stays editable. */
export function editedContacts(current: Pick<typeof orders.$inferSelect, "customerName" | "mobile" | "email" | "facebookProfile">, input: Pick<ManagerOrderUpdate, "customerName" | "mobile" | "email" | "facebookProfile">, country: ReturnType<typeof countryOf>) {
  const contacts = {
    customerName: input.customerName?.trim() || current.customerName,
    mobile: input.mobile === undefined ? current.mobile : normalizeMobile(input.mobile, country),
    email: input.email === undefined ? current.email : readEmail(input.email),
    facebookProfile: input.facebookProfile === undefined ? current.facebookProfile : (input.facebookProfile?.trim() || null),
  };
  const reachable = (of: Pick<typeof current, "mobile" | "email" | "facebookProfile">) => Boolean(of.mobile || of.email || of.facebookProfile);
  if (reachable(current) && !reachable(contacts)) throw new DomainError("VALIDATION_ERROR", "Keep a phone number, an email or a Facebook name on the order.", 422, { [current.mobile ? "mobile" : current.email ? "email" : "facebookProfile"]: "REQUIRED" });
  return contacts;
}

export type OrderChange = { productId: string; packageId: string; quantity: number; fulfillmentDate: string };

/**
 * What an order would become with these berries on this day; throws the reason when the order, product or day does not
 * allow it. Together with `planReservation` these are the rules of saving an edit. The check before it
 * (`order-day-check.ts`, #920) uses both, so the form never promises a day that saving refuses.
 */
export async function planOrderChange(database: OrderAvailabilityDatabase, current: typeof orders.$inferSelect, next: OrderChange) {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  const { productId, packageId, quantity, fulfillmentDate } = next;
  const catalog = await database.select({ product: products, package: packages, shop: shops }).from(products)
    .innerJoin(packages, and(eq(packages.id, packageId), eq(packages.productId, products.id), eq(packages.shopId, SHOP_ID)))
    .innerJoin(shops, and(eq(shops.id, SHOP_ID), eq(shops.id, products.shopId)))
    .where(and(eq(products.id, productId), eq(products.shopId, SHOP_ID))).limit(1);
  const row = catalog[0];
  const pricingBasisChanged = productId !== current.productId || packageId !== current.packageId || quantity !== current.quantity;
  const sameReservation = productId === current.productId && fulfillmentDate === current.fulfillmentDate;
  assertOrderNotLocked(current, pricingBasisChanged || !sameReservation);
  if (!row || (pricingBasisChanged && (!row.product.active || !row.package.active))) throw new DomainError("NOT_AVAILABLE", "Product or package is unavailable", 409);
  // After the cutover the harvest window decides the date (below), not the product's single window.
  const outsideProductWindow = !current.isTest && !SHARED_SEASONS_ENFORCED && (fulfillmentDate < row.product.availableFrom || fulfillmentDate > row.product.availableThrough);
  // Only a change to the reservation (date, product, package or quantity) is checked, so details stay editable on
  // an order whose date has passed or left the product window (#688); a past date's capacity is never rewritten.
  const sold = pricingBasisChanged
    ? { productNameFi: row.product.nameFi, productNameEn: row.product.nameEn, packageLabelFi: row.package.labelFi, packageLabelEn: row.package.labelEn, volumeMl: row.package.volumeMl * quantity }
    : { productNameFi: current.productNameFi, productNameEn: current.productNameEn, packageLabelFi: current.packageLabelFi, packageLabelEn: current.packageLabelEn, volumeMl: current.volumeMl };
  // Fewer or equal litres on the same day take no new capacity, so a closed day allows them (#787).
  const needsOpenDay = !sameReservation || sold.volumeMl > current.volumeMl;
  if ((pricingBasisChanged || !sameReservation) && ((outsideProductWindow && needsOpenDay) || fulfillmentDate < todayInTimezone(row.shop.timezone))) throw new DomainError("DATE_CLOSED", "Fulfillment date is outside the product window", 409);
  if (pricingBasisChanged && row.package.volumeMl !== 10000 && quantity !== 1) throw new DomainError("INVALID_QUANTITY", "Only the 10 litre package supports multiple quantity", 422);
  return { ...next, row, sold, pricingBasisChanged, sameReservation, needsOpenDay };
}

/** Where a changed order's litres come from and go to, its own counted as free; throws when they do not fit. `from` and `to` are set when the litres move. */
export async function planReservation(database: OrderAvailabilityDatabase, current: typeof orders.$inferSelect, change: Awaited<ReturnType<typeof planOrderChange>>) {
  const { SHOP_ID } = env();
  const { productId, fulfillmentDate, sold, pricingBasisChanged, sameReservation, needsOpenDay } = change;
  const capacityChanged = takesLitres(current) && (!sameReservation || current.volumeMl !== sold.volumeMl);
  const seasonId = await resolveEditedReservationSeason(database, current, { productId, fulfillmentDate });
  const from = capacityChanged || pricingBasisChanged
    ? await findOrderReservation(database, { shopId: SHOP_ID, productId: current.productId, businessDate: current.fulfillmentDate, seasonId: current.seasonId })
    : undefined;
  if (pricingBasisChanged && sameReservation && takesLitres(current) && isClosedForCutover(from)) {
    throw new DomainError("DATE_CLOSED", "This day was closed when seasons took over, so its orders keep their package and quantity. Cancel the order and create a new one on a harvest day instead.", 409, undefined, { reason: "CLOSED_AT_CUTOVER" });
  }
  let to: typeof from;
  if (capacityChanged) {
    if (sold.volumeMl > current.volumeMl) await requireUnpausedForMoreLitres(database, { shopId: SHOP_ID, seasonId, productId, businessDate: fulfillmentDate });
    if (!from || from.reservedMl < current.volumeMl) throw new DomainError("CAPACITY_CHANGED", "The original capacity reservation is no longer available", 409);
    to = await findOrderReservation(database, { shopId: SHOP_ID, productId, businessDate: fulfillmentDate, seasonId });
    if (!to) throw new DomainError("NO_AVAILABILITY", "No availability is configured for the selected fulfillment date", 409);
    if (needsOpenDay && to.manualSoldOut) throw closedByStaff(to.manualSoldOutReason);
    if (needsOpenDay && !to.acceptsOrders) throw new DomainError("DATE_CLOSED", "The selected fulfillment date is closed for orders", 409);
    if (to.capacityMl - to.reservedMl + (to.id === from.id ? current.volumeMl : 0) < sold.volumeMl) throw new DomainError("CAPACITY_CHANGED", "Not enough capacity for the selected date", 409);
  }
  return { capacityChanged, seasonId, from, to };
}

/**
 * Update an order. Its litres, names, labels and location are what was sold, so only a changed product, package or
 * quantity takes them from today's catalog, and only a changed method takes today's location (#713, #720).
 */
export async function updateManagerOrder(database: Database, input: ManagerOrderUpdate) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const current = await tx.query.orders.findFirst({ where: and(eq(orders.id, input.orderId), eq(orders.shopId, SHOP_ID)) });
    if (!current) throw new DomainError("NOT_FOUND", "Order not found", 404);
    if (current.version !== input.expectedVersion) throw new DomainError("STALE_VERSION", "Order changed", 409);
    if (input.profileSaveIntent === "SAVE" && !input.canWriteCustomers) throw new DomainError("FORBIDDEN", "Permission required: customers.write", 403);
    const isClosed = isClosedOrderStatus(current.status);
    if (isClosed) {
      const coreChanged =
        (input.productId !== undefined && input.productId !== current.productId) ||
        (input.packageId !== undefined && input.packageId !== current.packageId) ||
        (input.quantity !== undefined && input.quantity !== current.quantity) ||
        (input.fulfillmentDate !== undefined && input.fulfillmentDate !== current.fulfillmentDate) ||
        (input.fulfillmentMethod !== undefined && input.fulfillmentMethod !== current.fulfillmentMethod) ||
        (input.agreedItemSubtotalCents !== undefined && input.agreedItemSubtotalCents !== current.itemSubtotalCents) ||
        (input.deliveryFeeCents !== undefined && input.deliveryFeeCents !== current.deliveryFeeCents);

      assertOrderNotLocked(current, coreChanged);
    }

    const productId = input.productId ?? current.productId;
    const packageId = input.packageId ?? current.packageId;
    const quantity = input.quantity ?? current.quantity;
    const fulfillmentDate = input.fulfillmentDate ?? current.fulfillmentDate;
    const fulfillmentMethod = input.fulfillmentMethod ?? current.fulfillmentMethod;
    const orderSource = input.orderSource ?? current.orderSource;
    const locale = input.locale ?? current.locale;

    if (current.status === "OUT_FOR_DELIVERY" && current.fulfillmentMethod === "DELIVERY" && fulfillmentMethod === "PICKUP") throw new DomainError("INVALID_ORDER", "This order is out for delivery, so it can't become a pickup. Finish or cancel the delivery instead.", 409);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new DomainError("VALIDATION_ERROR", "Quantity must be between 1 and 100", 422);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fulfillmentDate)) throw new DomainError("VALIDATION_ERROR", "Fulfillment date is invalid", 422);
    const change = await planOrderChange(tx, current, { productId, packageId, quantity, fulfillmentDate });
    const { row, sold, pricingBasisChanged, sameReservation } = change;
    const itemSubtotalCents = row.package.priceCents * quantity;
    const agreed = input.agreedItemSubtotalCents;
    // Unchanged berries keep the price and litres they were sold with (#713), so only changed ones are compared (#1367).
    if (pricingBasisChanged) assertAsShown({ shownSubtotalCents: agreed === undefined ? input.shownSubtotalCents : undefined, shownVolumeMl: input.shownVolumeMl }, { subtotalCents: itemSubtotalCents, volumeMl: sold.volumeMl });
    if (agreed !== undefined && (!Number.isSafeInteger(agreed) || agreed < 0)) throw new DomainError("VALIDATION_ERROR", "Items price must be a non-negative amount", 422);
    const finalItemSubtotal = agreed ?? (pricingBasisChanged ? itemSubtotalCents : current.itemSubtotalCents);
    const preservesExistingAgreedPrice = !pricingBasisChanged && finalItemSubtotal === current.itemSubtotalCents;
    const requiresAdjustmentReason = finalItemSubtotal !== itemSubtotalCents && !preservesExistingAgreedPrice;
    if (requiresAdjustmentReason && !input.canChangeItemPrice) throw new DomainError("FORBIDDEN", "Permission required: orders.pricing", 403);
    if (requiresAdjustmentReason && (input.adjustmentReason ?? "").trim().length < 2) throw new DomainError("VALIDATION_ERROR", "Adjustment reason is required when changing the catalog price", 422);
    // A pickup order's 0 is not a delivery fee, so switching to delivery without a fee leaves it pending.
    const deliveryFeeCents = fulfillmentMethod === "PICKUP" ? 0 : input.deliveryFeeCents !== undefined ? input.deliveryFeeCents : current.fulfillmentMethod === "PICKUP" ? null : current.deliveryFeeCents;
    await assertDeliveryFeeChangeAllowed(tx, current, { fulfillmentMethod, deliveryFeeCents }, input.canOverrideDeliveryFee ?? false);
    const finalTotalCents = orderTotalCents(finalItemSubtotal, deliveryFeeCents);
    const { capacityChanged, seasonId: targetSeasonId, from, to } = await planReservation(tx, current, change);
    // A reviewed season link was made for the old product and date, so a move removes it and the order is reviewed again (#486).
    const removedSeasonLink = !sameReservation ? current.reportingAssignmentId : null;
    const reportingAssignmentId = removedSeasonLink ? null : current.reportingAssignmentId;
    const now = nowIso();
    if (capacityChanged) {
      const released = await tx.update(availability).set({ reservedMl: sql`${availability.reservedMl} - ${current.volumeMl}`, version: sql`${availability.version} + 1`, updatedAt: now }).where(and(eq(availability.id, from!.id), gte(availability.reservedMl, current.volumeMl))).run();
      if (released.rowsAffected !== 1) throw new DomainError("CAPACITY_CHANGED", "The original capacity reservation is no longer available", 409);
      const reserved = await tx.update(availability).set({ reservedMl: sql`${availability.reservedMl} + ${sold.volumeMl}`, version: sql`${availability.version} + 1`, updatedAt: now }).where(and(eq(availability.id, to!.id), gte(sql`${availability.capacityMl} - ${availability.reservedMl}`, sold.volumeMl))).run();
      if (reserved.rowsAffected !== 1) throw new DomainError("CAPACITY_CHANGED", "Capacity changed while saving", 409);
      await noteFreedLitres(tx, SHOP_ID, [{ productId: current.productId, dates: [current.fulfillmentDate] }]);
    }
    let location: Partial<Pick<typeof current, "pickupName" | "pickupAddress" | "pickupInstructions" | "pickupTime" | "pickupLocationSnapshotJson" | "deliveryOriginSnapshotJson">> = {};
    if (fulfillmentMethod !== current.fulfillmentMethod) {
      const configuredLocation = await findDefaultLocation(tx, SHOP_ID, fulfillmentMethod === "PICKUP" ? "PICKUP" : "DELIVERY_ORIGIN");
      const locationSnapshot = configuredLocation ? JSON.stringify({ id: configuredLocation.id, type: configuredLocation.type, nameFi: configuredLocation.nameFi, nameEn: configuredLocation.nameEn, address: configuredLocation.address, instructionsFi: configuredLocation.instructionsFi, instructionsEn: configuredLocation.instructionsEn }) : null;
      const pickupPlace = fulfillmentMethod === "PICKUP" ? pickupDetails(row.shop, configuredLocation, locale) : null;
      location = {
        pickupName: pickupPlace?.name ?? null, pickupAddress: pickupPlace?.address ?? null, pickupInstructions: pickupPlace?.instructions ?? null, pickupTime: pickupPlace?.time ?? null,
        pickupLocationSnapshotJson: pickupPlace ? locationSnapshot : null, deliveryOriginSnapshotJson: pickupPlace ? null : locationSnapshot,
      };
    }
    if (fulfillmentMethod === current.fulfillmentMethod && fulfillmentMethod === "PICKUP" && locale !== current.locale) location = pickupPlaceIn(locale, current, row.shop);
    const contacts = editedContacts(current, input, countryOf(row.shop));
    // A pickup needs no address, so one from when it was a delivery goes too (#1282).
    const address = fulfillmentMethod === "PICKUP" ? { streetAddress: null, postalCode: null, city: null } : {
      streetAddress: input.streetAddress === undefined ? current.streetAddress : input.streetAddress?.trim() || null,
      // One that is saved already is not checked again: it can be from before the shop moved (#1172).
      postalCode: input.postalCode === undefined || input.postalCode?.trim() === current.postalCode ? current.postalCode : normalizePostcode(input.postalCode, countryOf(row.shop)),
      city: input.city === undefined ? current.city : input.city?.trim() || null,
    };
    const edited = {
      productId, seasonId: targetSeasonId, reportingAssignmentId, packageId, ...sold, quantity, itemSubtotalCents: finalItemSubtotal, deliveryFeeCents, finalTotalCents,
      fulfillmentDate, fulfillmentMethod, orderSource, ...contacts, locale,
      ...address,
      ...location, updatedAt: now,
    };
    const { customerId, answers } = await takeEditedCustomer(tx, current, { ...contacts, customerId: input.customerId, answers: input.customerAnswers }, {
      actor: input.actor, canWriteCustomers: input.canWriteCustomers === true, canReadCustomers: input.canReadCustomers === true, profile: profileOf({ ...current, ...edited }),
      saveProfile: input.profileSaveIntent === "SAVE" ? (id) => saveOrderToProfile(tx, { ...current, ...edited, customerId: id }, input) : undefined,
    });
    const next = { ...edited, customerId };
    const changed = await tx.update(orders).set({ ...next, version: sql`${orders.version} + 1` }).where(and(eq(orders.id, current.id), eq(orders.version, input.expectedVersion))).run();
    if (changed.rowsAffected !== 1) throw new DomainError("STALE_VERSION", "Order changed", 409);
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId: SHOP_ID, actor: input.actor, action: "order.updated", entityType: "order", entityId: current.id, detailsJson: JSON.stringify({ before: { productId: current.productId, packageId: current.packageId, productNameFi: current.productNameFi, productNameEn: current.productNameEn, packageLabelFi: current.packageLabelFi, packageLabelEn: current.packageLabelEn, volumeMl: current.volumeMl, quantity: current.quantity, fulfillmentDate: current.fulfillmentDate, fulfillmentMethod: current.fulfillmentMethod, itemSubtotalCents: current.itemSubtotalCents, deliveryFeeCents: current.deliveryFeeCents, locale: current.locale }, after: { productId, packageId, ...sold, quantity, fulfillmentDate, fulfillmentMethod, itemSubtotalCents: finalItemSubtotal, deliveryFeeCents, locale }, adjustmentReason: input.adjustmentReason?.trim() || null, capacityChanged, ...(answers.length > 0 && { customerAnswers: answers }), ...(removedSeasonLink ? { removedReportingAssignmentId: removedSeasonLink } : {}) }), createdAt: now });
    if (customerId && customerId !== current.customerId) await moveOrder(tx, current, customerId, input.actor, now);
    return { ...current, ...next, version: current.version + 1 };
  });
}

const profileOf = (order: typeof orders.$inferSelect) => ({
  ...(order.fulfillmentMethod === "PICKUP" ? {} : { streetAddress: order.streetAddress, postalCode: order.postalCode, city: order.city }), preferredFulfillmentMethod: order.fulfillmentMethod, preferredLanguage: order.locale,
});

/** The same rules as "Save to customer profile" on a new order. The order and the profile are saved together or not at all. */
async function saveOrderToProfile(tx: OrderTransaction, order: typeof orders.$inferSelect, input: Pick<ManagerOrderUpdate, "actor" | "expectedCustomerVersion">) {
  if (!order.customerId) throw new DomainError("CUSTOMER_IDENTITY_AMBIGUOUS", "This order has no customer profile yet. Save the order without the profile.", 409);
  const saved = await resolveCustomerIdentity(tx, {
    shopId: order.shopId, customerId: order.customerId, expectedVersion: input.expectedCustomerVersion, profileSaveIntent: "SAVE", consentSource: "ADMIN", actor: input.actor,
    name: order.customerName, mobile: order.mobile, email: order.email, facebookProfile: order.facebookProfile,
    // Whose order it is was decided before this, also when a detail on it is somebody else's.
    profile: profileOf(order), settled: true,
  });
  if (saved.kind === "CONFLICT") throw new DomainError("CUSTOMER_IDENTITY_AMBIGUOUS", "These contact details also match another customer. Save the order without the profile.", 409);
}

export async function addOrderNote(database: Database, input: { orderId: string; body: string; actor: string }) {
  const { SHOP_ID } = env();
  const body = input.body.trim();
  if (body.length < 1 || body.length > 2000) throw new DomainError("VALIDATION_ERROR", "Note must be 1–2000 characters", 422);
  const order = await database.query.orders.findFirst({ where: and(eq(orders.id, input.orderId), eq(orders.shopId, SHOP_ID)) });
  if (!order) throw new DomainError("NOT_FOUND", "Order not found", 404);
  const id = randomUUID(); const createdAt = nowIso();
  await database.transaction(async (tx) => {
    await tx.insert(orderNotes).values({ id, shopId: SHOP_ID, orderId: input.orderId, body, actor: input.actor, createdAt });
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId: SHOP_ID, actor: input.actor, action: "order.note_added", entityType: "order", entityId: input.orderId, detailsJson: JSON.stringify({ noteId: id }), createdAt });
  });
  return (await database.query.orderNotes.findFirst({ where: eq(orderNotes.id, id) }))!;
}

export async function addDeliveryException(database: Database, input: { orderId: string; type: string; nextAction: string; note?: string; rescheduledDate?: string; actor: string }) {
  const { SHOP_ID } = env();
  const allowed = ["CUSTOMER_UNAVAILABLE", "ADDRESS_ISSUE", "DELIVERY_DELAYED", "DELIVERY_FAILED", "RESCHEDULED"];
  if (!allowed.includes(input.type) || input.nextAction.trim().length < 1 || input.nextAction.length > 120) throw new DomainError("VALIDATION_ERROR", "Invalid delivery exception", 422);
  const order = await database.query.orders.findFirst({ where: and(eq(orders.id, input.orderId), eq(orders.shopId, SHOP_ID)) });
  if (!order || order.fulfillmentMethod !== "DELIVERY") throw new DomainError("NOT_FOUND", "Delivery order not found", 404);
  const createdAt = nowIso();
  await database.insert(auditEntries).values({ id: randomUUID(), shopId: SHOP_ID, actor: input.actor, action: `order.delivery_exception.${input.type.toLowerCase()}`, entityType: "order", entityId: order.id, detailsJson: JSON.stringify({ type: input.type, nextAction: input.nextAction.trim(), note: input.note?.trim() || null, rescheduledDate: input.rescheduledDate || null }), createdAt });
  return { createdAt, type: input.type, nextAction: input.nextAction.trim(), note: input.note?.trim() || null, rescheduledDate: input.rescheduledDate || null };
}

export async function setDeliveryFee(database: Database, input: { orderId: string; expectedVersion: number; deliveryFeeCents: number; actor: string; canOverrideDeliveryFee?: boolean }) {
  const { SHOP_ID } = env();
  if (!Number.isSafeInteger(input.deliveryFeeCents) || input.deliveryFeeCents < 0) throw new DomainError("VALIDATION_ERROR", "Delivery fee must be non-negative cents", 422);
  return database.transaction(async (tx) => {
    const order = await tx.query.orders.findFirst({ where: and(eq(orders.id, input.orderId), eq(orders.shopId, SHOP_ID)) });
    if (!order) throw new DomainError("NOT_FOUND", "Order not found", 404);
    if (order.fulfillmentMethod !== "DELIVERY") throw new DomainError("INVALID_ORDER", "Delivery fee applies only to delivery orders", 409);
    if (order.version !== input.expectedVersion) throw new DomainError("STALE_VERSION", "Order changed", 409);
    const missingFee = isMissingFeeOpen(order);
    if (!missingFee) assertOrderNotLocked(order, true);
    await assertDeliveryFeeChangeAllowed(tx, order, { fulfillmentMethod: order.fulfillmentMethod, deliveryFeeCents: input.deliveryFeeCents }, input.canOverrideDeliveryFee ?? false);
    const finalTotalCents = order.itemSubtotalCents + input.deliveryFeeCents;
    if (missingFee) {
      const payments = await tx.select().from(orderPayments).where(and(eq(orderPayments.orderId, order.id), eq(orderPayments.shopId, SHOP_ID)));
      const heldCents = payments.reduce((sum, payment) => sum + (payment.kind === "PAYMENT" ? payment.amountCents : -payment.amountCents), 0);
      if (heldCents > finalTotalCents) throw new DomainError("PAYMENT_EXCEEDS_TOTAL", `This order holds ${(heldCents / 100).toFixed(2)} €, more than its total of ${(finalTotalCents / 100).toFixed(2)} € with this fee. Check the fee, or refund the difference first.`, 409);
    }
    const updatedAt = nowIso();
    const changed = await tx.update(orders).set({ deliveryFeeCents: input.deliveryFeeCents, finalTotalCents, version: sql`${orders.version} + 1`, updatedAt }).where(and(eq(orders.id, order.id), eq(orders.version, input.expectedVersion))).run();
    if (changed.rowsAffected !== 1) throw new DomainError("STALE_VERSION", "Order changed", 409);
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId: SHOP_ID, actor: input.actor, action: "order.delivery_fee_set", entityType: "order", entityId: order.id, detailsJson: JSON.stringify({ fromCents: order.deliveryFeeCents, toCents: input.deliveryFeeCents, finalTotalCents }), createdAt: updatedAt });
    return { ...order, deliveryFeeCents: input.deliveryFeeCents, finalTotalCents, version: order.version + 1, updatedAt };
  });
}

type PaymentInput = { orderId: string; amountCents: number; method: PaymentMethod; reference?: string; idempotencyKey: string; actor: string };

/** A repeated `idempotencyKey` with the same content returns the row it already recorded and writes nothing (#791). */
export async function recordPayment(database: Database, input: PaymentInput) {
  return withBusyRetry(() => database.transaction((tx) => recordPaymentIn(tx, input)));
}

async function recordPaymentIn(tx: OrderTransaction, input: PaymentInput) {
  const { SHOP_ID } = env();
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) throw new DomainError("VALIDATION_ERROR", "Payment amount must be positive cents", 422);
  assertPaymentRetryKey(input.idempotencyKey);
  const reference = input.reference?.trim() || null;
  const recorded = await findRecordedPayment(tx, { ...input, shopId: SHOP_ID, kind: "PAYMENT", reference });
  if (recorded) return recorded;
  await assertPaymentMethodEnabled(tx, input.method);
  const order = await tx.query.orders.findFirst({ where: and(eq(orders.id, input.orderId), eq(orders.shopId, SHOP_ID)) });
  if (!order) throw new DomainError("NOT_FOUND", "Order not found", 404);
  if (isCapacityReleasingStatus(order.status)) throw new DomainError("INVALID_ORDER", "This order was cancelled, declined, rejected or a no-show, so nothing is owed and it takes no payment", 409);
  if (order.finalTotalCents === null) throw new DomainError("DELIVERY_FEE_PENDING", "Set the delivery fee before recording payment", 409);
  let effectiveTotalCents = order.finalTotalCents;
  if (order.historicalEntry && effectiveTotalCents === 0) {
    const packageRow = await tx.query.packages.findFirst({ where: and(eq(packages.id, order.packageId), eq(packages.shopId, SHOP_ID)) });
    if (packageRow) {
      effectiveTotalCents = packageRow.priceCents * order.quantity;
      await tx.update(orders).set({ itemSubtotalCents: effectiveTotalCents, finalTotalCents: effectiveTotalCents, updatedAt: nowIso() }).where(eq(orders.id, order.id));
    }
  }
  const previous = await tx.select().from(orderPayments).where(and(eq(orderPayments.orderId, order.id), eq(orderPayments.shopId, SHOP_ID)));
  const { outstandingCents } = summarizeOrderPayments({ ...order, finalTotalCents: effectiveTotalCents }, previous);
  if (input.amountCents > outstandingCents!) throw new DomainError("PAYMENT_EXCEEDS_TOTAL", "Payment exceeds order total", 409);
  const id = randomUUID(); const recordedAt = nowIso();
  await tx.insert(orderPayments).values({ id, shopId: SHOP_ID, orderId: order.id, amountCents: input.amountCents, kind: "PAYMENT", method: input.method, reference, recordedAt, actor: input.actor, idempotencyKey: input.idempotencyKey });
  await tx.insert(auditEntries).values({ id: randomUUID(), shopId: SHOP_ID, actor: input.actor, action: "order.payment_recorded", entityType: "order", entityId: order.id, detailsJson: JSON.stringify({ paymentId: id, amountCents: input.amountCents, method: input.method }), createdAt: recordedAt });
  return (await tx.query.orderPayments.findFirst({ where: eq(orderPayments.id, id) }))!;
}

/**
 * Before the handover, only money that was paid too much goes back (#600).
 * Money on an order that ended without a handover can be refunded at any time and the order keeps its status (#716).
 * On a completed order, after the shop's refund window closes, only `canOverrideRefundWindow` (`orders.refund.override`) records a refund (#654).
 * A repeated `idempotencyKey` works as in `recordPayment`.
 */
export async function recordRefund(database: Database, input: { orderId: string; amountCents: number; method: PaymentMethod; reason: string; idempotencyKey: string; actor: string; canOverrideRefundWindow?: boolean }) {
  const { SHOP_ID } = env();
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 || input.reason.trim().length < 2) throw new DomainError("VALIDATION_ERROR", "Refund amount and reason are required", 422);
  assertPaymentRetryKey(input.idempotencyKey);
  return withBusyRetry(() => database.transaction(async (tx) => {
    const recorded = await findRecordedPayment(tx, { ...input, shopId: SHOP_ID, kind: "REFUND", reference: input.reason.trim() });
    if (recorded) return recorded;
    await assertPaymentMethodEnabled(tx, input.method);
    const order = await tx.query.orders.findFirst({ where: and(eq(orders.id, input.orderId), eq(orders.shopId, SHOP_ID)) });
    if (!order) throw new DomainError("NOT_FOUND", "Order not found", 404);
    const payments = await tx.select().from(orderPayments).where(and(eq(orderPayments.orderId, order.id), eq(orderPayments.shopId, SHOP_ID)));
    const { paidCents, refundedCents, toReturnCents } = summarizeOrderPayments(order, payments);
    // Before the handover only what was paid too much goes back (#600). For more, the order is changed or cancelled first.
    const open = !isClosedOrderStatus(order.status);
    if (open && toReturnCents === 0) throw new DomainError("INVALID_ORDER", "Complete or cancel the order before refunding it", 409);
    if (open && input.amountCents > toReturnCents) throw new DomainError("REFUND_EXCEEDS_PAID", "That is more than was paid too much. To return more, change or cancel the order first.", 409);
    const endedWithoutHandover = isCapacityReleasingStatus(order.status);
    const shop = await tx.query.shops.findFirst({ where: eq(shops.id, SHOP_ID), columns: { refundWindowDays: true, timezone: true } });
    if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
    const refundWindowDays = refundWindowDaysFor(order.status, shop.refundWindowDays);
    const outsideWindow = !open && !isWithinRefundWindow(order.completedAt, refundWindowDays, shop.timezone, new Date());
    if (outsideWindow && !input.canOverrideRefundWindow) throw new DomainError("REFUND_WINDOW_CLOSED", "The refund window for this order has closed", 409);
    const lateRefund = outsideWindow ? { outsideWindow: true, windowClosedAt: refundWindowClosesAt(order.completedAt, refundWindowDays, shop.timezone)?.toISOString() ?? null } : {};
    if (refundedCents + input.amountCents > paidCents) throw new DomainError("REFUND_EXCEEDS_PAID", "Refund exceeds paid amount", 409);
    const id = randomUUID(); const recordedAt = nowIso();
    await tx.insert(orderPayments).values({ id, shopId: SHOP_ID, orderId: order.id, amountCents: input.amountCents, kind: "REFUND", method: input.method, reference: input.reason.trim(), recordedAt, actor: input.actor, idempotencyKey: input.idempotencyKey });
    const fullyRefunded = refundedCents + input.amountCents >= paidCents;
    if (fullyRefunded && !open && !endedWithoutHandover && order.status !== "REFUNDED") await tx.update(orders).set({ status: "REFUNDED", statusReason: input.reason.trim(), version: sql`${orders.version} + 1`, updatedAt: recordedAt }).where(eq(orders.id, order.id));
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId: SHOP_ID, actor: input.actor, action: "order.refund_recorded", entityType: "order", entityId: order.id, detailsJson: JSON.stringify({ amountCents: input.amountCents, reason: input.reason.trim(), fullyRefunded, ...(open && { beforeHandover: true }), ...lateRefund }), createdAt: recordedAt });
    return (await tx.query.orderPayments.findFirst({ where: eq(orderPayments.id, id) }))!;
  }));
}

type TransitionInput = {
  orderId: string;
  status: "CONFIRMED" | "PICKING" | "READY" | "OUT_FOR_DELIVERY" | "PICKED_UP" | "DELIVERED" | "CUSTOMER_DECLINED" | "CANCELLED" | "CANCELLED_BY_CUSTOMER" | "REJECTED" | "NO_SHOW" | "REFUNDED";
  expectedVersion: number;
  reason?: string;
  /** Required to confirm, and stored only then. */
  contactChannel?: ContactChannel;
  /** The signed-in user (email or id), or "system" for automation. */
  actor: string;
  /** Links a system transition to the automation run, and its initiating operator, that caused it. */
  automationRun?: { id: string; trigger: "SCHEDULED" | "MANUAL"; initiatedBy?: string };
};

export async function transitionOrder(database: Database, input: TransitionInput) {
  return database.transaction((tx) => transitionOrderIn(tx, input));
}

async function transitionOrderIn(tx: OrderTransaction, input: TransitionInput, handover?: { key: string; /** Taken in the same transaction, after this. */ paymentCents: number }) {
  const { SHOP_ID } = env();
  const current = await tx.query.orders.findFirst({
    where: and(eq(orders.id, input.orderId), eq(orders.shopId, SHOP_ID)),
  });
  if (!current) throw new DomainError("NOT_FOUND", "Order not found", 404);
  if (current.version !== input.expectedVersion) throw new DomainError("STALE_VERSION", "Order changed", 409);
  if (!current.customerId && input.status === "CONFIRMED") {
    const review = await tx.query.orderCustomerIdentityReviews.findFirst({
      where: and(eq(orderCustomerIdentityReviews.shopId, SHOP_ID), eq(orderCustomerIdentityReviews.orderId, current.id), eq(orderCustomerIdentityReviews.status, "PENDING")),
    });
    if (review) throw new DomainError("CUSTOMER_IDENTITY_AMBIGUOUS", "Answer who is ordering before you confirm this order.", 409);
  }
  // Only `recordRefund` sets REFUNDED, together with the ledger row that proves it (#768).
  if (input.status === "REFUNDED") throw new DomainError("INVALID_TRANSITION", "A status change can't mark an order as refunded. Use Record Refund on the order; a full refund sets the status.", 409);
  const legalTransition = getLegalOrderTransitions(current).find((transition) => transition.status === input.status);
  if (!legalTransition) throw new DomainError("INVALID_TRANSITION", `${current.status} cannot transition to ${input.status}`, 409);
  if (!legalTransition.available) throw new DomainError("DELIVERY_FEE_PENDING", legalTransition.blockedReason ?? "Order is not ready for handover", 409);
  const reason = input.reason?.trim() || "";
  if (legalTransition.requiresReason && reason.length < 2) throw new DomainError("VALIDATION_ERROR", "A reason is required for this transition", 422);
  // Staff contact the customer first, and say how. The code never guesses it (#925).
  const contactChannel = input.status === "CONFIRMED" ? input.contactChannel : undefined;
  if (input.status === "CONFIRMED" && !contactChannel) throw new DomainError("CONTACT_REQUIRED", "Say how you contacted the customer before you confirm the order. If you are not asked, reload the page.", 422);
  const actor = input.actor;
  if (input.status === "PICKED_UP" && current.fulfillmentMethod !== "PICKUP") throw new DomainError("INVALID_TRANSITION", "Only pickup orders can be picked up", 409);
  if (input.status === "OUT_FOR_DELIVERY" && current.fulfillmentMethod !== "DELIVERY") throw new DomainError("INVALID_TRANSITION", "Only delivery orders can be dispatched", 409);
  if (input.status === "DELIVERED" && current.fulfillmentMethod !== "DELIVERY") throw new DomainError("INVALID_TRANSITION", "Only delivery orders can be delivered", 409);

  const now = nowIso();
  const releaseCapacity = takesLitres(current) && releasesCapacity(current.status, input.status);
  const currentSeasonId = current.seasonId;
  const completedAt = ["PICKED_UP", "DELIVERED"].includes(input.status) ? now : current.completedAt;
  const changed = await tx
    .update(orders)
    .set({
      status: input.status,
      statusReason: reason || null,
      contactedAt: input.status === "CONFIRMED" ? now : current.contactedAt,
      contactedBy: input.status === "CONFIRMED" ? actor : current.contactedBy,
      contactChannel: contactChannel ?? current.contactChannel,
      fulfillmentStartedAt: input.status === "PICKING" ? now : current.fulfillmentStartedAt,
      readyAt: input.status === "READY" ? now : current.readyAt,
      dispatchedAt: input.status === "OUT_FOR_DELIVERY" ? now : current.dispatchedAt,
      completedAt,
      pickupConfirmedAt: input.status === "PICKED_UP" ? now : current.pickupConfirmedAt,
      pickupConfirmedBy: input.status === "PICKED_UP" ? actor : current.pickupConfirmedBy,
      version: sql`${orders.version} + 1`, updatedAt: now,
    })
    .where(
      and(
        eq(orders.id, current.id),
        eq(orders.shopId, SHOP_ID),
        eq(orders.status, current.status),
        eq(orders.version, input.expectedVersion),
      ),
    )
    .run();
  if (changed.rowsAffected !== 1) throw new DomainError("STALE_VERSION", "Order changed", 409);

  if (releaseCapacity) {
    const released = await tx
      .update(availability)
      .set({
        reservedMl: sql`${availability.reservedMl} - ${current.volumeMl}`,
        version: sql`${availability.version} + 1`,
        updatedAt: nowIso(),
      })
      .where(
        and(
          eq(availability.shopId, SHOP_ID),
          eq(availability.productId, current.productId),
          currentSeasonId ? eq(availability.seasonId, currentSeasonId) : isNull(availability.seasonId),
          eq(availability.businessDate, current.fulfillmentDate),
          gte(availability.reservedMl, current.volumeMl),
        ),
      )
      .run();
    if (released.rowsAffected !== 1) throw new DomainError("CAPACITY_CHANGED", "The original capacity reservation is no longer available", 409);
    await tx.insert(auditEntries).values({
      id: randomUUID(), shopId: SHOP_ID, actor, action: "capacity.released",
      entityType: "order", entityId: current.id,
      detailsJson: JSON.stringify({ volumeMl: current.volumeMl, reason }), createdAt: now,
    });
    await noteFreedLitres(tx, SHOP_ID, [{ productId: current.productId, dates: [current.fulfillmentDate] }]);
  }
  let handedOverUnpaid = false;
  if (input.status === "PICKED_UP" || input.status === "DELIVERED") {
    const payments = await tx.select().from(orderPayments).where(and(eq(orderPayments.orderId, current.id), eq(orderPayments.shopId, SHOP_ID)));
    handedOverUnpaid = (summarizeOrderPayments(current, payments).outstandingCents ?? 0) > (handover?.paymentCents ?? 0);
  }
  await tx.insert(auditEntries).values({
    id: randomUUID(), shopId: SHOP_ID, actor, action: "order.status_changed",
    entityType: "order", entityId: current.id,
    detailsJson: JSON.stringify({ from: current.status, to: input.status, reason, contactChannel, ...(input.automationRun ? { automationRun: input.automationRun } : {}), ...(handover ? { handoverKey: handover.key } : {}), ...(handedOverUnpaid ? { handedOverUnpaid } : {}) }), createdAt: now,
  });
  return { ...current, status: input.status, statusReason: reason || null, contactedAt: input.status === "CONFIRMED" ? now : current.contactedAt, contactedBy: input.status === "CONFIRMED" ? actor : current.contactedBy, contactChannel: contactChannel ?? current.contactChannel, fulfillmentStartedAt: input.status === "PICKING" ? now : current.fulfillmentStartedAt, readyAt: input.status === "READY" ? now : current.readyAt, dispatchedAt: input.status === "OUT_FOR_DELIVERY" ? now : current.dispatchedAt, completedAt, pickupConfirmedAt: input.status === "PICKED_UP" ? now : current.pickupConfirmedAt, pickupConfirmedBy: input.status === "PICKED_UP" ? actor : current.pickupConfirmedBy, version: current.version + 1, updatedAt: now };
}

/** Staff keep an order that the customer asked to cancel (#1221), after they contacted the customer. The customer can ask again. */
export async function keepOrder(database: Database, { orderId, expectedVersion, contactChannel, actor }: { orderId: string; expectedVersion: number; contactChannel?: ContactChannel; actor: string }) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const current = await tx.query.orders.findFirst({ where: and(eq(orders.id, orderId), eq(orders.shopId, SHOP_ID)) });
    if (!current) throw new DomainError("NOT_FOUND", "Order not found", 404);
    if (current.version !== expectedVersion) throw new DomainError("STALE_VERSION", "Order changed", 409);
    if (!asksToCancel(current)) throw new DomainError("CANCEL_REQUEST_CLOSED", "No request to cancel waits on this order.", 409);
    if (!contactChannel) throw new DomainError("CONTACT_REQUIRED", "Say how you contacted the customer before you keep the order.", 422);
    const now = nowIso();
    const kept = { cancelAskedAt: null, version: expectedVersion + 1, updatedAt: now };
    const changed = await tx.update(orders).set(kept).where(and(eq(orders.id, orderId), eq(orders.shopId, SHOP_ID), eq(orders.version, expectedVersion))).run();
    if (changed.rowsAffected !== 1) throw new DomainError("STALE_VERSION", "Order changed", 409);
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId: SHOP_ID, actor, action: "order.cancel_request_kept", entityType: "order", entityId: orderId, detailsJson: JSON.stringify({ contactChannel }), createdAt: now });
    return { ...current, ...kept };
  });
}

/**
 * Takes the payment, when there is one, and hands the order over: both or neither (#948). Without a payment the order
 * stays unpaid. The audit entry keeps the retry key, so a repeated request returns what the first one did.
 */
export async function handOverOrder(database: Database, input: { orderId: string; expectedVersion: number; idempotencyKey: string; payment?: Pick<PaymentInput, "amountCents" | "method" | "reference">; actor: string }) {
  const { SHOP_ID } = env();
  const { orderId, expectedVersion, idempotencyKey, actor } = input;
  assertPaymentRetryKey(idempotencyKey);
  const payment = input.payment && { ...input.payment, orderId, idempotencyKey, actor };
  return withBusyRetry(() => database.transaction(async (tx) => {
    const order = await tx.query.orders.findFirst({ where: and(eq(orders.id, orderId), eq(orders.shopId, SHOP_ID)) });
    if (!order) throw new DomainError("NOT_FOUND", "Order not found", 404);
    const repeated = (FULFILLED_STATUSES as readonly string[]).includes(order.status) && await tx.query.auditEntries.findFirst({
      where: and(eq(auditEntries.shopId, SHOP_ID), eq(auditEntries.entityId, orderId), eq(auditEntries.action, "order.status_changed"), sql`json_extract(${auditEntries.detailsJson}, '$.handoverKey') = ${idempotencyKey}`),
    });
    if (repeated) {
      const recorded = await tx.query.orderPayments.findFirst({ where: and(eq(orderPayments.shopId, SHOP_ID), eq(orderPayments.idempotencyKey, idempotencyKey)) });
      if (Boolean(recorded) !== Boolean(payment)) throw new DomainError("IDEMPOTENCY_CONFLICT", "This dialog already handed the order over with other payment details. Close it, reload the order and check its payments.", 409);
      return { order, payment: payment ? await recordPaymentIn(tx, payment) : null };
    }
    // The handover first: when someone else changed the order, that is the reason to show.
    const handedOver = await transitionOrderIn(tx, { orderId, expectedVersion, actor, status: order.fulfillmentMethod === "PICKUP" ? "PICKED_UP" : "DELIVERED" }, { key: idempotencyKey, paymentCents: payment?.amountCents ?? 0 });
    return { order: handedOver, payment: payment ? await recordPaymentIn(tx, payment) : null };
  }));
}

/**
 * Deletes an order for good (ADR-0016): a test order always, a real one only when nobody ever paid for it. Its litres go
 * back to the day, also after the handover. The history keeps who made it, who deleted it and its amount.
 */
export async function deleteManagerOrder(database: Database, { orderId, actor, ...deletion }: OrderDeletion & { orderId: string; actor: string }) {
  const { SHOP_ID } = env();
  const reason = requireDeletionReason(deletion.reason);
  return database.transaction(async (tx) => {
    const current = await tx.query.orders.findFirst({
      where: and(eq(orders.id, orderId), eq(orders.shopId, SHOP_ID)),
    });
    if (!current) throw new DomainError("NOT_FOUND", "Order not found", 404);

    if (!isOrderNumber(deletion.publicReference, current.publicReference)) throw new DomainError("VALIDATION_ERROR", "The order number does not match this order.", 422, { publicReference: "Write the number of this order." });

    // REFUNDED says it was paid, also on an old order without its payments.
    const paid = current.status === "REFUNDED" || await tx.query.orderPayments.findFirst({ columns: { id: true }, where: and(eq(orderPayments.shopId, SHOP_ID), eq(orderPayments.orderId, orderId)) });
    if (paid && !current.isTest) {
      throw new DomainError("PAYMENT_EXISTS", `Order ${current.publicReference} was paid, so it stays in the sales, also when the money was returned. ${isClosedOrderStatus(current.status) ? "Archive it instead." : "Cancel it instead, and archive it later."}`, 400);
    }

    let returnedMl = 0;
    if (holdsLitres(current)) {
      const currentSeasonId = current.seasonId;
      const released = await tx
        .update(availability)
        .set({
          reservedMl: sql`${availability.reservedMl} - ${current.volumeMl}`,
          version: sql`${availability.version} + 1`,
          updatedAt: nowIso(),
        })
        .where(
          and(
            eq(availability.shopId, SHOP_ID),
            eq(availability.productId, current.productId),
            currentSeasonId ? eq(availability.seasonId, currentSeasonId) : isNull(availability.seasonId),
            eq(availability.businessDate, current.fulfillmentDate),
            gte(availability.reservedMl, current.volumeMl),
          ),
        )
        .run();
      if (released.rowsAffected === 1) {
        returnedMl = current.volumeMl;
        await noteFreedLitres(tx, SHOP_ID, [{ productId: current.productId, dates: [current.fulfillmentDate] }]);
      } else if (!isClosedOrderStatus(current.status)) {
        throw new DomainError("CAPACITY_CHANGED", "The original capacity reservation is no longer available", 409);
      }
      // The day of an order that was handed over can be gone or changed since. Then there is nothing to give back.
    }

    if (current.customerId) {
      await tx
        .update(customers)
        .set({
          updatedAt: nowIso(),
        })
        .where(and(eq(customers.shopId, SHOP_ID), eq(customers.id, current.customerId)))
        .run();
    }

    // The review stays, without its order and that order's day (#738). It takes over the customer it knew only through
    // the order, so erasing the customer still finds it (#818).
    const now = nowIso();
    const unlinked = await tx.update(reviews)
      .set({ orderId: null, fulfillmentDate: null, customerId: sql`coalesce(${reviews.customerId}, ${current.customerId})`, updatedAt: now })
      .where(and(eq(reviews.shopId, SHOP_ID), eq(reviews.orderId, orderId))).run();
    await tx.delete(orderNotes).where(and(eq(orderNotes.shopId, SHOP_ID), eq(orderNotes.orderId, orderId))).run();
    await tx.delete(orderPayments).where(and(eq(orderPayments.shopId, SHOP_ID), eq(orderPayments.orderId, orderId))).run();
    await forgetOrderLink(tx, SHOP_ID, orderId);
    // The conversation stays without the link (#1201).
    const unlinkedConversations = await tx.delete(conversationOrders).where(and(eq(conversationOrders.shopId, SHOP_ID), eq(conversationOrders.orderId, orderId))).run();
    await tx.delete(orders).where(and(eq(orders.id, orderId), eq(orders.shopId, SHOP_ID))).run();

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor,
      action: "order.permanently_deleted",
      entityType: "order",
      entityId: orderId,
      detailsJson: JSON.stringify({ publicReference: current.publicReference, totalCents: current.finalTotalCents ?? current.itemSubtotalCents, reason, ...(current.isTest && { isTest: true }), ...(returnedMl > 0 && { returnedMl }), ...(unlinked.rowsAffected > 0 && { unlinkedReviews: unlinked.rowsAffected }), ...(unlinkedConversations.rowsAffected > 0 && { unlinkedConversations: unlinkedConversations.rowsAffected }) }),
      createdAt: now,
    });

    return { success: true, id: orderId, publicReference: current.publicReference };
  });
}

export async function archiveManagerOrder(database: Database, orderId: string, actor: string) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const current = await tx.query.orders.findFirst({
      where: and(eq(orders.id, orderId), eq(orders.shopId, SHOP_ID)),
    });
    if (!current) throw new DomainError("NOT_FOUND", "Order not found", 404);

    if (current.archived) {
      return { success: true, id: orderId, publicReference: current.publicReference, archived: true, alreadyInRequestedState: true };
    }

    if (["NEW", "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY"].includes(current.status)) {
      throw new DomainError(
        "INVALID_TRANSITION",
        `Order ${current.publicReference} is currently active in status ${current.status}. Complete or cancel the order before archiving.`,
        400
      );
    }
    // Unpaid leaves archived orders out, so the money would be forgotten (#1169).
    const payments = await tx.select().from(orderPayments).where(and(eq(orderPayments.orderId, orderId), eq(orderPayments.shopId, SHOP_ID)));
    const { status: paymentStatus, toReturnCents } = summarizeOrderPayments(current, payments);
    if (isOrderOwed({ status: current.status, paymentStatus })) {
      throw new DomainError("PAYMENT_DUE", `Order ${current.publicReference} still has money owed. Take the payment before archiving.`, 409);
    }
    // Needs attention leaves them out too (#600).
    if (toReturnCents > 0) throw new DomainError("MONEY_TO_RETURN", `The customer paid too much for order ${current.publicReference}. Return the extra money before archiving.`, 409);

    const now = nowIso();
    await tx
      .update(orders)
      .set({
        archived: true,
        archivedAt: now,
        archivedBy: actor,
        updatedAt: now,
      })
      .where(and(eq(orders.id, orderId), eq(orders.shopId, SHOP_ID)))
      .run();

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor,
      action: "order.archived",
      entityType: "order",
      entityId: orderId,
      detailsJson: JSON.stringify({ publicReference: current.publicReference, status: current.status }),
      createdAt: now,
    });

    return { success: true, id: orderId, publicReference: current.publicReference, archived: true };
  });
}

export async function unarchiveManagerOrder(database: Database, orderId: string, actor: string) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const current = await tx.query.orders.findFirst({
      where: and(eq(orders.id, orderId), eq(orders.shopId, SHOP_ID)),
    });
    if (!current) throw new DomainError("NOT_FOUND", "Order not found", 404);

    if (!current.archived) {
      return { success: true, id: orderId, publicReference: current.publicReference, archived: false, alreadyInRequestedState: true };
    }

    const now = nowIso();
    await tx
      .update(orders)
      .set({
        archived: false,
        archivedAt: null,
        archivedBy: null,
        updatedAt: now,
      })
      .where(and(eq(orders.id, orderId), eq(orders.shopId, SHOP_ID)))
      .run();

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor,
      action: "order.unarchived",
      entityType: "order",
      entityId: orderId,
      detailsJson: JSON.stringify({ publicReference: current.publicReference, status: current.status }),
      createdAt: now,
    });

    return { success: true, id: orderId, publicReference: current.publicReference, archived: false };
  });
}
