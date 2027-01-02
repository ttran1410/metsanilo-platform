import { isBusyDatabaseError } from "@/db/busy-error";
import { resolveCustomerIdentity } from "./customer-identity";
import { askWhoOrdered } from "./order-customer-identity-review";
import { comparableAnswers, takeOrderCustomer, type CustomerAnswer } from "./order-customer";
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, availability, orderCustomerIdentityReviews, notifications, orders, packages, products, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { localTimeInTimezone, todayInTimezone } from "@/lib/format";
import { DomainError } from "./errors";
import { EXTERNAL_IDEMPOTENCY_KEY_MIN_LENGTH, IDEMPOTENCY_KEY_MAX_LENGTH, normalizeEmail, normalizeMobile, normalizePostcode, PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH } from "./order-input";
import { requireSaleAssignment, requireUnpausedAssignment, resolveSeasonForAvailability } from "./availability-resolver";
import { findDefaultLocation, pickupDetails } from "./pickup-details";
import type { AdminActionActor } from "./admin-action-context";
import { shopCountry } from "./shop-location";
import { linkNewOrder } from "./inbox/conversation-orders";
import { closePlacesOfOwnOrder, closeWaitingPlace } from "./waiting-list";
import { createOrderLink } from "./order-links";
import { assertOrderSource, isBuiltInSource } from "./order-source";

export const nowIso = () => new Date().toISOString();
export const publicReference = () => `R-${randomBytes(5).toString("hex").toUpperCase()}`;

export type OrderReceipt = {
  publicReference: string;
  status: typeof orders.$inferSelect.status;
  locale: "fi" | "en";
  productName: string;
  packageLabel: string;
  volumeMl: number;
  itemSubtotalCents: number;
  deliveryFeeCents: number | null;
  finalTotalCents: number | null;
  fulfillmentDate: string;
  fulfillmentMethod: "PICKUP" | "DELIVERY";
  pickup?: { name: string; address: string; instructions: string; time: string };
  delivery?: { streetAddress: string; postalCode: string; city: string };
};

export function toReceipt(order: typeof orders.$inferSelect): OrderReceipt {
  const locale = order.locale;
  return {
    publicReference: order.publicReference,
    status: order.status,
    locale,
    productName: locale === "fi" ? order.productNameFi : order.productNameEn,
    packageLabel: locale === "fi" ? order.packageLabelFi : order.packageLabelEn,
    volumeMl: order.volumeMl,
    itemSubtotalCents: order.itemSubtotalCents,
    deliveryFeeCents: order.deliveryFeeCents,
    finalTotalCents: order.finalTotalCents,
    fulfillmentDate: order.fulfillmentDate,
    fulfillmentMethod: order.fulfillmentMethod,
    ...(order.fulfillmentMethod === "PICKUP"
      ? {
          pickup: {
            name: order.pickupName!,
            address: order.pickupAddress!,
            instructions: order.pickupInstructions!,
            time: order.pickupTime!,
          },
        }
      : {
          delivery: {
            streetAddress: order.streetAddress!,
            postalCode: order.postalCode!,
            city: order.city!,
          },
        }),
  };
}

export type PublicOrderChannelInput = {
  channel: "PUBLIC";
  shopId: string;
  locale: "fi" | "en";
  productId: string;
  packageId: string;
  quantity: number;
  fulfillmentDate: string;
  fulfillmentMethod: "PICKUP" | "DELIVERY";
  customerName: string;
  mobile?: string;
  email?: string;
  facebookProfile?: string;
  streetAddress?: string;
  postalCode?: string;
  city?: string;
  notes?: string;
  marketingConsent?: boolean;
  /** The price and litres of the whole order as the customer saw them. Another one now refuses the order (#1365, #1366). */
  shownSubtotalCents?: number;
  shownVolumeMl?: number;
  /** Set by the server, never from the request (#1210). */
  entryPoint?: "CHAT";
  idempotencyKey: string;
};

export type ExternalOrderChannelInput = {
  channel: "EXTERNAL";
  shopId: string;
  actor: AdminActionActor;
  locale?: "fi" | "en";
  productId: string;
  packageId: string;
  quantity: number;
  fulfillmentDate: string;
  fulfillmentMethod: "PICKUP" | "DELIVERY";
  customerName: string;
  mobile?: string;
  email?: string;
  facebookProfile?: string;
  streetAddress?: string;
  postalCode?: string;
  city?: string;
  notes?: string;
  /** A key of the shop's order sources. */
  source: string;
  status: "NEW" | "CONFIRMED";
  deliveryFeeCents?: number | null;
  /** The price agreed for the berries. Another price than the catalog's needs `canChangeItemPrice` and a reason. */
  agreedItemSubtotalCents?: number;
  adjustmentReason?: string;
  /** Whether the caller holds `orders.pricing`; fails closed. */
  canChangeItemPrice?: boolean;
  /** Staff chose "Take this order anyway" for a closed day; the caller has checked `orders.override_closed_date` (#712). */
  allowDateOverride?: boolean;
  customerId?: string;
  allowCustomerProfileWrite?: boolean;
  profileSaveIntent?: "SAVE" | "ORDER_ONLY";
  expectedCustomerVersion?: number;
  /** What staff answered about who orders (#1176). Without the one that is needed, nothing is saved. */
  customerAnswers?: CustomerAnswer[];
  /** Whether a question may show a saved contact detail; fails closed. */
  canReadCustomers?: boolean;
  /** The price and litres of the whole order as the form showed them (#1367). Another one now refuses the order. With an agreed price the price is not compared. */
  shownSubtotalCents?: number;
  shownVolumeMl?: number;
  /** The place in line this order answers; it closes in the same transaction (#1195). The caller has checked `waiting_list.write`. */
  waitingEntry?: { id: string; expectedVersion: number };
  /** The conversation this order was agreed in; it is linked in the same transaction (#1204). The caller has checked `inbox.reply`. */
  conversationId?: string;
  /** An order to try the shop (#1509). Only an admin makes one; it takes no litres, saves no customer and counts nowhere. */
  isTest?: boolean;
  idempotencyKey: string;
};

export type OrderIntakeChannelInput = PublicOrderChannelInput | ExternalOrderChannelInput;

export type OrderIntakeResult = {
  receipt: OrderReceipt;
  order: typeof orders.$inferSelect;
};

export const NOT_ENOUGH_LITRES = "Not enough litres left on this day. Add capacity in Availability first.";

type SaleReader = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];
export type SaleRequest = { shopId: string; productId: string; packageId: string; quantity: number; fulfillmentDate: string; /** Staff take a closed, unplanned or past day for this one order. */ allowOverride: boolean; /** Staff may order while the web shop is paused (#928), and a refusal may tell them why a day is closed; a customer never sees the reason (#934). */ forStaff: boolean };

/** What staff read when they closed the day themselves. No order can take it, so the message says what does help. */
export const closedByStaff = (reason: string | null) => new DomainError("DATE_CLOSED", `This day is closed${reason ? `: ${reason.replace(/\.$/, "")}` : ""}. Reopen it in Availability to take orders.`, 409);

/**
 * Whether an order may take this day, and the daily row it reserves from; throws the reason when it may not. Saving an
 * order and the check before it (`checkOrderDay`, #825) share these rules. The caller compares the row's litres.
 * `current` is undefined only for an override on a day without a plan.
 */
export async function resolveSale(reader: SaleReader, input: SaleRequest) {
  const sale = await resolveSaleDay(reader, input);
  const { current } = sale;
  if (!input.allowOverride && current && (current.manualSoldOut || current.capacityMl - current.reservedMl === 0)) {
    throw new DomainError("SOLD_OUT", "Product is sold out", 409);
  }
  return sale;
}

/** The package somebody orders and its litres; throws when the shop does not sell it or the quantity is wrong. */
async function findSaleItem(reader: SaleReader, input: Omit<SaleRequest, "allowOverride" | "fulfillmentDate">) {
  const catalog = await reader
    .select({ product: products, package: packages, shop: shops })
    .from(products)
    .innerJoin(
      packages,
      and(
        eq(packages.productId, products.id),
        eq(packages.shopId, products.shopId),
        eq(packages.id, input.packageId),
      ),
    )
    .innerJoin(shops, and(eq(shops.id, products.shopId), eq(shops.id, input.shopId)))
    .where(
      and(
        eq(products.id, input.productId),
        eq(products.shopId, input.shopId),
        eq(products.active, true),
        eq(packages.active, true),
        // Customers order only what the reservation page offers; staff also what is hidden from it (#745).
        input.forStaff ? undefined : eq(products.showOnReserve, true),
      ),
    )
    .limit(1);

  const row = catalog[0];
  if (!row) throw new DomainError("NOT_AVAILABLE", "Product is unavailable", 404);

  if (row.package.volumeMl !== 10000 && input.quantity !== 1) {
    throw new DomainError("INVALID_QUANTITY", "Only the 10 litre package supports a selectable quantity", 422);
  }
  return { row, totalVolumeMl: row.package.volumeMl * input.quantity };
}

/** What a test order needs: something the shop sells, on today or a later day. It takes no litres, so a full, closed or unplanned day does not matter (#1509). */
async function resolveTestSale(reader: SaleReader, input: SaleRequest) {
  const sale = await findSaleItem(reader, input);
  if (input.fulfillmentDate < todayInTimezone(sale.row.shop.timezone)) throw new DomainError("DATE_CLOSED", "Date is not orderable", 409);
  return { ...sale, season: null, current: undefined };
}

/**
 * `resolveSale` without its last check, that litres are left: the waiting list takes a day that is full (#1195).
 * Without an override, `current` is always a day that takes orders.
 */
export async function resolveSaleDay(reader: SaleReader, input: SaleRequest) {
  if (!input.forStaff) {
    // Before the product: during a pause no berry can be reserved, also when this one was hidden too (#917).
    const shop = await reader.query.shops.findFirst({ where: eq(shops.id, input.shopId), columns: { active: true } });
    if (shop && !shop.active) throw new DomainError("SHOP_PAUSED", "The web shop is paused", 409);
  }

  const { row, totalVolumeMl } = await findSaleItem(reader, input);

  // After cutover (#481) a sale needs one ACTIVE window in an ACTIVE season and that window's own daily row;
  // before it, the legacy resolver may fall back to the season-less row.
  const sharedSeasonsEnforced = env().SHARED_SEASONS_ENFORCED;
  const season = sharedSeasonsEnforced
    ? await requireSaleAssignment(reader, { shopId: input.shopId, productId: row.product.id, businessDate: input.fulfillmentDate, exception: input.allowOverride ? "STAFF_OVERRIDE" : undefined })
    : await resolveSeasonForAvailability(reader, {
      shopId: input.shopId,
      productId: row.product.id,
      businessDate: input.fulfillmentDate,
    });

  if (season && !sharedSeasonsEnforced) await requireUnpausedAssignment(reader, input.shopId, season);

  const current = await reader.query.availability.findFirst({
    where: and(
      eq(availability.shopId, input.shopId),
      eq(availability.productId, input.productId),
      season ? eq(availability.seasonId, season.id) : isNull(availability.seasonId),
      eq(availability.businessDate, input.fulfillmentDate),
    ),
  });

  if (!input.allowOverride) {
    const today = todayInTimezone(row.shop.timezone);
    // The legacy product window is not kept in sync after cutover; the harvest window already covers the date.
    const outsideProductWindow = !sharedSeasonsEnforced && (
      input.fulfillmentDate < row.product.availableFrom ||
      input.fulfillmentDate > row.product.availableThrough
    );
    if (input.fulfillmentDate < today || outsideProductWindow) {
      throw new DomainError("DATE_CLOSED", "Date is not orderable", 409);
    }
    if (input.forStaff && current?.manualSoldOut) throw closedByStaff(current.manualSoldOutReason);

    if (
      input.fulfillmentDate === today &&
      row.shop.sameDayCutoffEnabled &&
      current?.cutoffOverride !== "OPEN" &&
      localTimeInTimezone(row.shop.timezone) >= row.shop.sameDayCutoffTime
    ) {
      throw new DomainError("SAME_DAY_CUTOFF", "Same-day reservations are closed. Please choose another date.", 409);
    }

    // A day without litres is closed to customers, not sold out; staff can still save a wait for it (#1521).
    if (!current || !current.acceptsOrders || (!input.forStaff && current.capacityMl === 0)) {
      throw new DomainError("DATE_CLOSED", "Date is closed", 409);
    }
  } else if (current?.manualSoldOut) {
    throw closedByStaff(current.manualSoldOutReason);
  }

  return { row, season, current, totalVolumeMl };
}

type Shown = { shownSubtotalCents?: number; shownVolumeMl?: number };

/** No order is saved at a price or with litres that the screen did not show (#1365, #1366, #1367). What was not sent is not compared. */
export function assertAsShown({ shownSubtotalCents, shownVolumeMl }: Shown, { subtotalCents, volumeMl }: { subtotalCents: number; volumeMl: number }) {
  if ((shownSubtotalCents ?? subtotalCents) !== subtotalCents || (shownVolumeMl ?? volumeMl) !== volumeMl) throw new DomainError("PACKAGE_CHANGED", "The price or the litres of this size have changed", 409);
}

export type IntakeTestHooks = {
  afterReservation?: (tx: Parameters<Parameters<Database["transaction"]>[0]>[0]) => Promise<void> | void;
};

function isIdempotencyUniqueViolation(error: unknown) {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return message.includes("orders_shop_idempotency_unique") ||
    (message.includes("unique constraint") && message.includes("idempotency_key"));
}

function normalizeCustomerFields(input: {
  mobile?: string;
  email?: string;
  facebookProfile?: string;
}) {
  const normalizedMobile = normalizeMobile(input.mobile, "FI"); // It has its code: `intakeOrder` read it with the shop's country.
  const normalizedEmail = normalizeEmail(input.email);
  const fbProfile = input.facebookProfile?.trim() || null;

  return {
    normalizedMobile,
    normalizedEmail,
    fbProfile,
  };
}

function checkPayloadEquivalence(existing: typeof orders.$inferSelect, input: OrderIntakeChannelInput): boolean {
  const fingerprint = idempotencyFingerprint(input);
  if (existing.isTest !== isTestOrder(input)) return false;
  if (existing.idempotencyFingerprint) return existing.idempotencyFingerprint === fingerprint;
  const { normalizedMobile, normalizedEmail, fbProfile } = normalizeCustomerFields(input);
  if (existing.productId !== input.productId) return false;
  if (existing.packageId !== input.packageId) return false;
  if (existing.quantity !== input.quantity) return false;
  if (existing.fulfillmentDate !== input.fulfillmentDate) return false;
  if (existing.fulfillmentMethod !== input.fulfillmentMethod) return false;
  if (existing.customerName !== input.customerName.trim()) return false;
  if (existing.locale !== (input.locale || "fi")) return false;
  if ((existing.mobile || null) !== normalizedMobile) return false;
  if ((existing.email || null) !== normalizedEmail) return false;
  if ((existing.facebookProfile || null) !== fbProfile) return false;
  if ((existing.streetAddress || null) !== (input.fulfillmentMethod === "PICKUP" ? null : input.streetAddress?.trim() || null)) return false;
  if ((existing.postalCode || null) !== (input.fulfillmentMethod === "PICKUP" ? null : input.postalCode?.trim() || null)) return false;
  if ((existing.city || null) !== (input.fulfillmentMethod === "PICKUP" ? null : input.city?.trim() || null)) return false;
  if ((existing.notes || null) !== (input.notes?.trim() || null)) return false;
  if (existing.status !== (input.channel === "PUBLIC" ? "NEW" : input.status)) return false;

  if (input.channel === "PUBLIC") {
    if (existing.orderSource !== "WEBSITE") return false;
  } else {
    if (existing.orderSource !== input.source) return false;
    const expectedDeliveryFee = input.fulfillmentMethod === "PICKUP" ? 0 : (input.deliveryFeeCents ?? null);
    if (existing.deliveryFeeCents !== expectedDeliveryFee) return false;
  }

  return true;
}

const isTestOrder = (input: OrderIntakeChannelInput) => input.channel === "EXTERNAL" && input.isTest === true;

function idempotencyFingerprint(input: OrderIntakeChannelInput) {
  const customer = normalizeCustomerFields(input);
  return JSON.stringify({
    channel: input.channel,
    ...(isTestOrder(input) ? { isTest: true } : {}),
    ...(input.channel === "EXTERNAL" && input.customerId ? { customerId: input.customerId } : {}),
    ...(input.channel === "EXTERNAL" && input.profileSaveIntent === "SAVE" ? { profileSaveIntent: "SAVE" } : {}),
    ...(input.channel === "EXTERNAL" && input.customerAnswers?.length ? { customerAnswers: comparableAnswers(input.customerAnswers) } : {}),
    ...(input.channel === "EXTERNAL" && input.agreedItemSubtotalCents !== undefined ? { agreedItemSubtotalCents: input.agreedItemSubtotalCents, adjustmentReason: input.adjustmentReason?.trim() || null } : {}),
    shopId: input.shopId,
    locale: input.locale || "fi",
    productId: input.productId,
    packageId: input.packageId,
    quantity: input.quantity,
    fulfillmentDate: input.fulfillmentDate,
    fulfillmentMethod: input.fulfillmentMethod,
    customerName: input.customerName.trim(),
    mobile: customer.normalizedMobile,
    email: customer.normalizedEmail,
    facebookProfile: customer.fbProfile,
    streetAddress: input.fulfillmentMethod === "PICKUP" ? null : input.streetAddress?.trim() || null,
    postalCode: input.fulfillmentMethod === "PICKUP" ? null : input.postalCode?.trim() || null,
    city: input.fulfillmentMethod === "PICKUP" ? null : input.city?.trim() || null,
    notes: input.notes?.trim() || null,
    marketingConsent: input.channel === "PUBLIC" ? input.marketingConsent === true : null,
    source: input.channel === "EXTERNAL" ? input.source : "WEBSITE",
    status: input.channel === "EXTERNAL" ? input.status : "NEW",
    deliveryFeeCents: input.channel === "EXTERNAL" && input.fulfillmentMethod === "DELIVERY" ? input.deliveryFeeCents ?? null : input.fulfillmentMethod === "PICKUP" ? 0 : null,
  });
}

const localIntakeTransactions = new Map<string, Promise<unknown>>();

export async function intakeOrderCore(
  database: Database,
  input: OrderIntakeChannelInput,
  hooks?: IntakeTestHooks,
): Promise<OrderIntakeResult> {
  const databaseUrl = env().TURSO_DATABASE_URL;
  if (!databaseUrl.startsWith("file:")) return intakeOrder(database, input, hooks);

  // The local libSQL driver waits synchronously for SQLite's write lock.
  const previous = localIntakeTransactions.get(databaseUrl) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(() => intakeOrder(database, input, hooks));
  localIntakeTransactions.set(databaseUrl, current);
  try {
    return await current;
  } finally {
    if (localIntakeTransactions.get(databaseUrl) === current) localIntakeTransactions.delete(databaseUrl);
  }
}

async function intakeOrder(
  database: Database,
  input: OrderIntakeChannelInput,
  hooks?: IntakeTestHooks,
  busyRetry = 0,
): Promise<OrderIntakeResult> {
  const expectedShopId = env().SHOP_ID;
  if (input.shopId !== expectedShopId) {
    throw new DomainError("FORBIDDEN", "Shop mismatch", 403);
  }

  if (input.channel === "EXTERNAL") {
    if (input.profileSaveIntent === "SAVE" && !input.allowCustomerProfileWrite) {
      throw new DomainError("FORBIDDEN", "Permission required: customers.write", 403);
    }
    if (!input.actor || typeof input.actor !== "object") {
      throw new DomainError("UNAUTHORIZED", "Authenticated actor is required", 401);
    }
    if (input.actor.shopId !== input.shopId) {
      throw new DomainError("FORBIDDEN", "Actor shop mismatch", 403);
    }
    if (input.isTest && input.actor.role !== "ADMIN") throw new DomainError("FORBIDDEN", "Only an admin can make a test order", 403);
    if (input.isTest && (input.waitingEntry || input.conversationId)) throw new DomainError("VALIDATION_ERROR", "A test order cannot answer somebody on the waiting list or in the inbox.", 422, { isTest: "REAL_CUSTOMER" });
  }

  const key = input.idempotencyKey?.trim();
  const minKeyLength = input.channel === "PUBLIC" ? PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH : EXTERNAL_IDEMPOTENCY_KEY_MIN_LENGTH;
  if (!key || key.length < minKeyLength || key.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
    throw new DomainError("VALIDATION_ERROR", `Idempotency key must be between ${minKeyLength} and ${IDEMPOTENCY_KEY_MAX_LENGTH} characters`, 422, {
      idempotencyKey: "INVALID_IDEMPOTENCY_KEY",
    });
  }

  const country = await shopCountry(database, input.shopId);
  const normalizedInput = {
    ...input,
    idempotencyKey: key,
    mobile: normalizeMobile(input.mobile, country) ?? undefined,
    postalCode: input.postalCode?.trim(),
  };
  const fingerprint = idempotencyFingerprint(normalizedInput);

  const prior = await database.query.orders.findFirst({
    where: and(eq(orders.shopId, normalizedInput.shopId), eq(orders.idempotencyKey, normalizedInput.idempotencyKey)),
  });

  if (prior) {
    if (!checkPayloadEquivalence(prior, normalizedInput)) {
      throw new DomainError("IDEMPOTENCY_CONFLICT", "Idempotency key already used with different payload", 409);
    }
    return { receipt: toReceipt(prior), order: prior };
  }
  // After the replay: an order that was accepted stays accepted when the shop has moved since.
  if (input.fulfillmentMethod === "DELIVERY") normalizePostcode(input.postalCode, country);

  return database.transaction(async (tx) => {
    const replay = await tx.query.orders.findFirst({
      where: and(eq(orders.shopId, normalizedInput.shopId), eq(orders.idempotencyKey, normalizedInput.idempotencyKey)),
    });
    if (replay) {
      if (!checkPayloadEquivalence(replay, normalizedInput)) {
        throw new DomainError("IDEMPOTENCY_CONFLICT", "Idempotency key already used with different payload", 409);
      }
      return { receipt: toReceipt(replay), order: replay };
    }
    if (normalizedInput.channel === "EXTERNAL") await assertOrderSource(tx, normalizedInput.shopId, normalizedInput.source);

    const allowOverride = normalizedInput.channel === "EXTERNAL" && Boolean(normalizedInput.allowDateOverride);
    const isTest = isTestOrder(normalizedInput);
    const sale = await (isTest ? resolveTestSale : resolveSale)(tx, { ...normalizedInput, allowOverride, forStaff: normalizedInput.channel === "EXTERNAL" });
    const { row, season, totalVolumeMl } = sale;
    let { current } = sale;
    const catalogSubtotalCents = row.package.priceCents * normalizedInput.quantity;
    const agreedCents = normalizedInput.channel === "EXTERNAL" ? normalizedInput.agreedItemSubtotalCents : undefined;
    // After the replay, which answers a saved order whatever has changed since, and before any litres are held. Not in the
    // fingerprint, so the same key can be sent again. An agreed price is saved as it is, whatever the normal one is now.
    assertAsShown({ shownSubtotalCents: agreedCents === undefined ? normalizedInput.shownSubtotalCents : undefined, shownVolumeMl: normalizedInput.shownVolumeMl }, { subtotalCents: catalogSubtotalCents, volumeMl: totalVolumeMl });
    const itemSubtotalCents = agreedCents ?? catalogSubtotalCents;
    const adjustmentReason = normalizedInput.channel === "EXTERNAL" ? normalizedInput.adjustmentReason?.trim() ?? "" : "";
    const priceAgreed = itemSubtotalCents !== catalogSubtotalCents;
    if (normalizedInput.channel === "EXTERNAL" && priceAgreed) {
      if (!Number.isSafeInteger(itemSubtotalCents) || itemSubtotalCents < 0) throw new DomainError("VALIDATION_ERROR", "Items price must be a non-negative amount", 422);
      if (!normalizedInput.canChangeItemPrice) throw new DomainError("FORBIDDEN", "Permission required: orders.pricing", 403);
      if (adjustmentReason.length < 2) throw new DomainError("VALIDATION_ERROR", "Adjustment reason is required when changing the catalog price", 422, { adjustmentReason: "REQUIRED" });
    }

    if (!isTest) {
      if (!current) {
        // An unplanned day gets exactly this order's litres and stays closed to the public, also after a cancellation (#712).
        const availId = randomUUID();
        const now = nowIso();
        await tx
          .insert(availability)
          .values({
            id: availId,
            shopId: normalizedInput.shopId,
            productId: normalizedInput.productId,
            seasonId: season?.id ?? null,
            businessDate: normalizedInput.fulfillmentDate,
            capacityMl: totalVolumeMl,
            reservedMl: 0,
            acceptsOrders: false,
            manualSoldOut: false,
            updatedAt: now,
          })
          .onConflictDoNothing();
        current = (await tx.query.availability.findFirst({
          where: and(
            eq(availability.shopId, normalizedInput.shopId),
            eq(availability.productId, normalizedInput.productId),
            season ? eq(availability.seasonId, season.id) : isNull(availability.seasonId),
            eq(availability.businessDate, normalizedInput.fulfillmentDate),
          ),
        }))!;
      }

      const reserved = await tx
        .update(availability)
        .set({
          reservedMl: sql`${availability.reservedMl} + ${totalVolumeMl}`,
          version: sql`${availability.version} + 1`,
          updatedAt: nowIso(),
        })
        .where(
          and(
            eq(availability.id, current.id),
            eq(availability.shopId, normalizedInput.shopId),
            eq(availability.manualSoldOut, false),
            gte(sql`${availability.capacityMl} - ${availability.reservedMl}`, totalVolumeMl),
          ),
        )
        .run();

      if (reserved.rowsAffected !== 1) {
        throw new DomainError("CAPACITY_CHANGED", allowOverride ? NOT_ENOUGH_LITRES : "Capacity changed", 409);
      }

      if (hooks?.afterReservation) {
        await hooks.afterReservation(tx);
      }
    }

    const pickup = normalizedInput.fulfillmentMethod === "PICKUP";
    const configuredLocation = await findDefaultLocation(tx, normalizedInput.shopId, pickup ? "PICKUP" : "DELIVERY_ORIGIN");
    const locationSnapshot = configuredLocation
      ? JSON.stringify({
          id: configuredLocation.id,
          type: configuredLocation.type,
          nameFi: configuredLocation.nameFi,
          nameEn: configuredLocation.nameEn,
          address: configuredLocation.address,
          instructionsFi: configuredLocation.instructionsFi,
          instructionsEn: configuredLocation.instructionsEn,
        })
      : null;

    const { normalizedMobile, normalizedEmail, fbProfile } = normalizeCustomerFields(normalizedInput);

    const createdAt = nowIso();
    const isPublic = normalizedInput.channel === "PUBLIC";
    const person = { shopId: normalizedInput.shopId, name: normalizedInput.customerName, mobile: normalizedMobile, email: normalizedEmail, facebookProfile: fbProfile };
    const profile = {
      ...(pickup ? {} : {
        streetAddress: normalizedInput.streetAddress,
        postalCode: normalizedInput.postalCode,
        city: normalizedInput.city,
      }),
      preferredFulfillmentMethod: normalizedInput.fulfillmentMethod,
      preferredLanguage: normalizedInput.locale || (isPublic ? "fi" as const : undefined),
    };
    // Staff are asked who it is. A customer on the website is not, so an unclear one waits for staff.
    const staffCustomer = normalizedInput.channel === "EXTERNAL" && !isTest ? await takeOrderCustomer(tx, {
      ...person, customerId: normalizedInput.customerId, answers: normalizedInput.customerAnswers, past: false,
      actor: normalizedInput.actor.id, canWriteCustomers: normalizedInput.allowCustomerProfileWrite === true, canReadCustomers: normalizedInput.canReadCustomers,
    }, { profile, profileSaveIntent: normalizedInput.profileSaveIntent, expectedVersion: normalizedInput.expectedCustomerVersion, consentSource: "ADMIN" }) : null;
    const waiting = staffCustomer || isTest ? null : await askWhoOrdered(tx, person);
    const fits = waiting?.question.kind === "FITS";
    const identity = waiting && (fits || waiting.question.kind === "NEW") ? await resolveCustomerIdentity(tx, {
      ...person, profile, customerId: fits ? waiting.holders[0].id : null, settled: true, actor: "public", consentSource: "ORDER_FORM",
      consentChangeIntent: normalizedInput.channel === "PUBLIC" && normalizedInput.marketingConsent === true ? "GRANT" : "UNCHANGED",
    }) : null;
    const customerId = staffCustomer?.customerId ?? (identity && identity.kind !== "CONFLICT" ? identity.customer.id : null);

    let deliveryFeeCents: number | null = null;
    let finalTotalCents: number | null = null;

    if (pickup) {
      deliveryFeeCents = 0;
      finalTotalCents = itemSubtotalCents;
    } else {
      if (
        normalizedInput.channel === "EXTERNAL" &&
        normalizedInput.deliveryFeeCents !== undefined &&
        normalizedInput.deliveryFeeCents !== null
      ) {
        if (!Number.isSafeInteger(normalizedInput.deliveryFeeCents) || normalizedInput.deliveryFeeCents < 0) {
          throw new DomainError("VALIDATION_ERROR", "Delivery fee must be non-negative integer cents", 422, {
            deliveryFeeCents: "INVALID_DELIVERY_FEE",
          });
        }
        deliveryFeeCents = normalizedInput.deliveryFeeCents;
        finalTotalCents = itemSubtotalCents + deliveryFeeCents;
      } else {
        deliveryFeeCents = null;
        finalTotalCents = null;
      }
    }

    const orderId = randomUUID();
    const reference = publicReference();
    const isExternal = normalizedInput.channel === "EXTERNAL";
    const status = isExternal ? normalizedInput.status : "NEW";
    const orderSource = isExternal ? normalizedInput.source : "WEBSITE";
    const locale = normalizedInput.locale || "fi";
    const pickupPlace = pickup ? pickupDetails(row.shop, configuredLocation, locale) : null;
    const canonicalActor = isExternal
      ? normalizedInput.actor.id
      : "public";

    const isConfirmed = status === "CONFIRMED";
    const contactedAt = isConfirmed ? createdAt : null;
    const contactedBy = isConfirmed ? canonicalActor : null;
    const contactChannel = isConfirmed ? (isExternal && isBuiltInSource(normalizedInput.source) ? normalizedInput.source : "OTHER") : null;

    const createdOrder = {
      id: orderId,
      shopId: normalizedInput.shopId,
      publicReference: reference,
      idempotencyKey: normalizedInput.idempotencyKey,
      idempotencyFingerprint: fingerprint,
      productId: row.product.id,
      customerId,
      seasonId: season?.id ?? null,
      reportingAssignmentId: null,
      packageId: row.package.id,
      productNameFi: row.product.nameFi,
      productNameEn: row.product.nameEn,
      packageLabelFi: row.package.labelFi,
      packageLabelEn: row.package.labelEn,
      quantity: normalizedInput.quantity,
      volumeMl: totalVolumeMl,
      itemSubtotalCents,
      deliveryFeeCents,
      finalTotalCents,
      fulfillmentDate: normalizedInput.fulfillmentDate,
      fulfillmentMethod: normalizedInput.fulfillmentMethod,
      customerName: normalizedInput.customerName.trim(),
      mobile: normalizedMobile,
      email: normalizedEmail,
      streetAddress: pickup ? null : normalizedInput.streetAddress || null,
      postalCode: pickup ? null : normalizedInput.postalCode || null,
      city: pickup ? null : normalizedInput.city || null,
      pickupName: pickupPlace?.name ?? null,
      pickupAddress: pickupPlace?.address ?? null,
      pickupInstructions: pickupPlace?.instructions ?? null,
      pickupTime: pickupPlace?.time ?? null,
      pickupLocationSnapshotJson: pickup ? locationSnapshot : null,
      deliveryOriginSnapshotJson: pickup ? null : locationSnapshot,
      notes: normalizedInput.notes?.trim() || null,
      facebookProfile: fbProfile,
      orderSource,
      entryPoint: normalizedInput.channel === "PUBLIC" ? normalizedInput.entryPoint ?? null : null,
      historicalEntry: false,
      isTest,
      statusReason: isConfirmed ? "External intake confirmation" : null,
      contactedAt,
      contactedBy,
      contactChannel,
      cancelAskedAt: null,
      fulfillmentStartedAt: null,
      readyAt: null,
      dispatchedAt: null,
      completedAt: null,
      pickupConfirmedAt: null,
      pickupConfirmedBy: null,
      locale,
      status,
      archived: false,
      archivedAt: null,
      archivedBy: null,
      version: 1,
      createdAt,
      updatedAt: createdAt,
    };

    await tx.insert(orders).values(createdOrder);
    if (waiting && customerId === null) {
      await tx.insert(orderCustomerIdentityReviews).values({
        id: randomUUID(),
        shopId: normalizedInput.shopId,
        orderId,
        reason: waiting.question.kind === "OWNER" ? "ANOTHER_NAME" : "AMBIGUOUS_IDENTIFIERS",
        candidateIdsJson: JSON.stringify(identity?.kind === "CONFLICT" ? identity.candidateIds : waiting.holders.map(({ id }) => id).sort()),
        createdAt,
      });
    }


    // A test order adds nothing to the numbers in the menu (#1509).
    if (status === "NEW" && !isTest) {
      await tx
        .insert(notifications)
        .values({
          id: randomUUID(),
          shopId: normalizedInput.shopId,
          eventKey: `order:${orderId}:new:v1`,
          category: "NEW_ORDER",
          title: "New order",
          body: `Order ${reference} is waiting for review.`,
          orderId,
          createdAt,
        })
        .onConflictDoNothing({ target: [notifications.shopId, notifications.eventKey] });
    }

    const auditList: Array<typeof auditEntries.$inferInsert> = [
      {
        id: randomUUID(),
        shopId: normalizedInput.shopId,
        actor: canonicalActor,
        action: "order.created",
        entityType: "order",
        entityId: orderId,
        detailsJson: JSON.stringify({
          reference,
          status,
          quantity: normalizedInput.quantity,
          volumeMl: totalVolumeMl,
          channel: normalizedInput.channel,
          source: orderSource,
          ...(normalizedInput.channel === "PUBLIC" && normalizedInput.marketingConsent === true ? { wantsOffers: true } : {}),
          ...staffCustomer?.audit,
          // Its amount too: after it is deleted, only the history says what it was.
          ...(isTest ? { isTest: true, totalCents: finalTotalCents ?? itemSubtotalCents } : {}),
          ...(allowOverride && !isTest ? { closedDateOverride: true } : {}),
          ...(priceAgreed ? { catalogItemSubtotalCents: catalogSubtotalCents, itemSubtotalCents, adjustmentReason } : {}),
        }),
        createdAt,
      },
      ...(current ? [{
        id: randomUUID(),
        shopId: normalizedInput.shopId,
        actor: canonicalActor,
        action: "capacity.reserved",
        entityType: "availability",
        entityId: current.id,
        detailsJson: JSON.stringify({ orderId, quantity: normalizedInput.quantity, volumeMl: totalVolumeMl }),
        createdAt,
      }] : []),
    ];

    if (isConfirmed) {
      auditList.push({
        id: randomUUID(),
        shopId: normalizedInput.shopId,
        actor: canonicalActor,
        action: "order.status_changed",
        entityType: "order",
        entityId: orderId,
        detailsJson: JSON.stringify({
          from: "NEW",
          to: "CONFIRMED",
          reason: "External order intake confirmation",
          contactChannel,
        }),
        createdAt,
      });
    }

    await tx.insert(auditEntries).values(auditList);
    if (normalizedInput.channel === "EXTERNAL" && normalizedInput.waitingEntry) {
      await closeWaitingPlace(tx, { ...normalizedInput.waitingEntry, conversationId: normalizedInput.conversationId, shopId: normalizedInput.shopId, actor: canonicalActor, orderId, now: createdAt });
    }
    if (normalizedInput.channel === "PUBLIC" && createdOrder.mobile) {
      await closePlacesOfOwnOrder(tx, { shopId: normalizedInput.shopId, orderId, phone: createdOrder.mobile, productId: createdOrder.productId, harvestId: createdOrder.seasonId, date: createdOrder.fulfillmentDate, volumeMl: totalVolumeMl, now: createdAt });
    }
    if (normalizedInput.channel === "EXTERNAL" && normalizedInput.conversationId) {
      await linkNewOrder(tx, { shopId: normalizedInput.shopId, conversationId: normalizedInput.conversationId, orderId, customerId, actor: canonicalActor, now: createdAt });
    }

    // Every new order gets its private link at once, whoever makes it (#1220, #1415).
    if (row.shop.orderPageVisible) await createOrderLink(tx, { orderId, publicReference: reference, actor: canonicalActor, now: new Date(createdAt) });

    return {
      receipt: toReceipt(createdOrder),
      order: createdOrder,
    };
  }).catch(async (error: unknown) => {
    if (isBusyDatabaseError(error) && busyRetry < 10) {
      await new Promise((resolve) => setTimeout(resolve, 10 * (busyRetry + 1)));
      return intakeOrder(database, normalizedInput, hooks, busyRetry + 1);
    }
    // A concurrent request may win the unique idempotency insert after both
    // transactions pass their initial reads. Resolve that race as replay or
    // conflict instead of leaking a driver-specific constraint error.
    if (!isIdempotencyUniqueViolation(error)) throw error;
    const concurrent = await database.query.orders.findFirst({
      where: and(eq(orders.shopId, normalizedInput.shopId), eq(orders.idempotencyKey, normalizedInput.idempotencyKey)),
    });
    if (!concurrent) throw error;
    if (!checkPayloadEquivalence(concurrent, normalizedInput)) {
      throw new DomainError("IDEMPOTENCY_CONFLICT", "Idempotency key already used with different payload", 409);
    }
    return { receipt: toReceipt(concurrent), order: concurrent };
  });
}
