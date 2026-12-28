import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { canonicalMobile, resolveCustomerIdentity, lookupCustomerIdentity, updateCustomerIdentityClaims, profileInputValues, type CustomerProfileFields } from "./customer-identity";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, like, ne, notInArray, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customerIdentityKeys, customers, harvestSeasons, orderCustomerIdentityReviews, orders, reviews, seasons } from "@/db/schema";
import { env } from "@/lib/env";
import { DomainError } from "./errors";
import { normalizeEmail, normalizeMobile } from "./order-input";
import { CLOSED_ORDER_STATUSES, FULFILLED_STATUSES, isCapacityReleasingStatus } from "./order-transitions";
import { orderRevenueCentsSql } from "./order-payment-summary";
import { reportingHarvestId } from "./season-reporting";

export async function searchCustomers(database: Database, query: string) {
  const value = query.trim();
  if (value.length < 2) return [];
  let normalizedMobile = value;
  try {
    normalizedMobile = normalizeMobile(value);
  } catch {
    /* Search may be a name or email. */
  }
  return database
    .select()
    .from(customers)
    .where(
      and(
        eq(customers.shopId, env().SHOP_ID),
        or(
          like(customers.mobile, `%${normalizedMobile}%`),
          like(customers.mobile, `%${value}%`),
          like(customers.email, `%${value.toLowerCase()}%`),
          like(customers.name, `%${value}%`)
        )
      )
    )
    .limit(25);
}

export type ContactConfirmationChannel = "WHATSAPP" | "SMS" | "PHONE" | "OTHER" | "MIGRATION";

export async function confirmCustomerContact(
  database: Database,
  customerId: string,
  actor: string,
  channel: ContactConfirmationChannel,
  note?: string | null,
  now = new Date(),
) {
  const confirmedAt = now.toISOString();
  const expires = new Date(now);
  expires.setUTCFullYear(expires.getUTCFullYear() + 1);
  return database.transaction(async (tx) => {
    const updated = await tx.update(customers).set({
      contactConfirmedAt: confirmedAt,
      contactConfirmedBy: actor,
      contactConfirmationChannel: channel,
      contactConfirmationNote: note?.trim() || null,
      contactConfirmationExpiresAt: expires.toISOString(),
      updatedAt: confirmedAt,
    }).where(and(eq(customers.id, customerId), eq(customers.shopId, env().SHOP_ID))).run();
    if (updated.rowsAffected !== 1) throw new DomainError("NOT_FOUND", "Customer not found", 404);
    await tx.insert(auditEntries).values({
      id: randomUUID(), shopId: env().SHOP_ID, actor, action: "customer.contact_confirmed",
      entityType: "customer", entityId: customerId,
      detailsJson: JSON.stringify({ channel, expiresAt: expires.toISOString() }),
      createdAt: confirmedAt,
    });
    return { confirmedAt, expiresAt: expires.toISOString() };
  });
}

export async function renewCustomerContact(database: Database, customerId: string, actor: string, now = new Date()) {
  const current = await database.query.customers.findFirst({ where: and(eq(customers.id, customerId), eq(customers.shopId, env().SHOP_ID)) });
  if (!current) throw new DomainError("NOT_FOUND", "Customer not found", 404);
  if (!current.contactConfirmationChannel || current.contactConfirmationChannel === "MIGRATION") throw new DomainError("VALIDATION_ERROR", "A verified contact channel is required before renewal", 422);
  return confirmCustomerContact(database, customerId, actor, current.contactConfirmationChannel as ContactConfirmationChannel, current.contactConfirmationNote, now);
}

export async function findRetentionEligibleCustomers(database: Database, now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 2);
  return database.all<{ customerId: string; lastOrderDate: string }>(sql`
    SELECT c.id as customerId,
      MAX(CASE WHEN o.status IN ('PICKED_UP', 'DELIVERED') THEN o.fulfillment_date ELSE substr(o.updated_at, 1, 10) END) as lastOrderDate
    FROM customers c
    JOIN orders o ON o.customer_id = c.id AND o.shop_id = c.shop_id
    WHERE c.shop_id = ${env().SHOP_ID}
      AND o.status IN ('PICKED_UP', 'DELIVERED', 'CANCELLED', 'CANCELLED_BY_CUSTOMER', 'REJECTED', 'NO_SHOW', 'CUSTOMER_DECLINED', 'REFUNDED')
      AND (c.mobile IS NULL OR c.mobile NOT LIKE 'ANONYMIZED-%')
      AND (c.contact_confirmation_expires_at IS NULL OR c.contact_confirmation_expires_at <= ${now.toISOString()})
      AND (c.retention_hold_until IS NULL OR c.retention_hold_until <= ${now.toISOString()})
      AND NOT EXISTS (
        SELECT 1 FROM orders open_order
        WHERE open_order.customer_id = c.id AND open_order.shop_id = c.shop_id
          AND open_order.status NOT IN ('PICKED_UP', 'DELIVERED', 'CANCELLED', 'CANCELLED_BY_CUSTOMER', 'REJECTED', 'NO_SHOW', 'CUSTOMER_DECLINED', 'REFUNDED')
      )
    GROUP BY c.id
    HAVING MAX(CASE WHEN o.status IN ('PICKED_UP', 'DELIVERED') THEN o.fulfillment_date ELSE substr(o.updated_at, 1, 10) END) <= ${cutoff.toISOString().slice(0, 10)}
    ORDER BY lastOrderDate ASC, c.id ASC
  `);
}

export async function setCustomerRetentionHold(database: Database, customerId: string, actor: string, until: string, reason: string) {
  const now = new Date().toISOString();
  await database.transaction(async (tx) => {
    const updated = await tx.update(customers).set({ retentionHoldUntil: until, retentionHoldReason: reason.trim(), retentionHoldSetBy: actor, updatedAt: now }).where(and(eq(customers.id, customerId), eq(customers.shopId, env().SHOP_ID))).run();
    if (updated.rowsAffected !== 1) throw new DomainError("NOT_FOUND", "Customer not found", 404);
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId: env().SHOP_ID, actor, action: "customer.retention_hold_created", entityType: "customer", entityId: customerId, detailsJson: JSON.stringify({ until }), createdAt: now });
  });
}

export async function clearCustomerRetentionHold(database: Database, customerId: string, actor: string) {
  const now = new Date().toISOString();
  await database.transaction(async (tx) => {
    const updated = await tx.update(customers).set({ retentionHoldUntil: null, retentionHoldReason: null, retentionHoldSetBy: null, updatedAt: now }).where(and(eq(customers.id, customerId), eq(customers.shopId, env().SHOP_ID))).run();
    if (updated.rowsAffected !== 1) throw new DomainError("NOT_FOUND", "Customer not found", 404);
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId: env().SHOP_ID, actor, action: "customer.retention_hold_released", entityType: "customer", entityId: customerId, detailsJson: "{}", createdAt: now });
  });
}

/** Erases the personal data on a profile and its reviews. Refused while a retention hold is active or an order is open (#819). */
export async function anonymizeCustomer(database: Database, customerId: string, actor: string, now = new Date()) {
  const { SHOP_ID } = env();
  const timestamp = now.toISOString();
  return database.transaction(async (tx) => {
    const current = await tx.query.customers.findFirst({
      where: and(eq(customers.id, customerId), eq(customers.shopId, SHOP_ID)),
      columns: { mobile: true, retentionHoldUntil: true },
    });
    if (!current) throw new DomainError("NOT_FOUND", "Customer not found", 404);
    // Retention batches may be retried; an already anonymized record is a no-op.
    if (current.mobile?.startsWith("ANONYMIZED-")) return { anonymized: false };
    if (current.retentionHoldUntil && current.retentionHoldUntil > timestamp) {
      throw new DomainError("CUSTOMER_RETENTION_HOLD_ACTIVE", `This customer has a retention hold until ${current.retentionHoldUntil.slice(0, 10)}. Release the hold before anonymizing.`, 409);
    }
    const openOrder = await tx.query.orders.findFirst({
      columns: { id: true },
      where: and(eq(orders.shopId, SHOP_ID), eq(orders.customerId, customerId), notInArray(orders.status, [...CLOSED_ORDER_STATUSES])),
    });
    if (openOrder) throw new DomainError("CUSTOMER_HAS_OPEN_ORDERS", "This customer has open orders. Complete or cancel them before anonymizing.", 409);

    const updated = await tx.update(customers).set({ name: "Anonymized customer", mobile: `ANONYMIZED-${customerId.slice(0, 8)}`, email: null, facebookProfile: null, marketingConsent: false, marketingConsentStatus: "REVOKED", marketingConsentAt: timestamp, marketingConsentSource: "ADMIN", marketingConsentUpdatedBy: actor, streetAddress: null, postalCode: null, city: null, preferredLanguage: null, preferredFulfillmentMethod: null, version: sql`${customers.version} + 1`, consentVersion: sql`${customers.consentVersion} + 1`, notes: "Personal data anonymized by authorized user.", contactConfirmationNote: null, retentionHoldReason: null, updatedAt: timestamp }).where(and(eq(customers.id, customerId), eq(customers.shopId, SHOP_ID))).run();
    if (updated.rowsAffected !== 1) throw new DomainError("NOT_FOUND", "Customer not found", 404);
    // A review linked only through an order has no customer of its own (#818).
    const customerOrderIds = tx.select({ id: orders.id }).from(orders).where(and(eq(orders.shopId, SHOP_ID), eq(orders.customerId, customerId)));
    const clearedReviews = await tx.update(reviews).set({
      displayName: "Anonymous customer", reviewerName: null, isAnonymous: true, contact: null, publicNameConsentNote: null, updatedAt: timestamp,
    }).where(and(
      eq(reviews.shopId, SHOP_ID),
      or(eq(reviews.customerId, customerId), and(isNull(reviews.customerId), inArray(reviews.orderId, customerOrderIds))),
    )).run();
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId: SHOP_ID, actor, action: "customer.anonymized", entityType: "customer", entityId: customerId, detailsJson: JSON.stringify({ reason: "customer request or retention policy", marketingConsent: false, marketingConsentStatus: "REVOKED", anonymizedReviews: clearedReviews.rowsAffected }), createdAt: timestamp });
    await tx.delete(customerIdentityKeys).where(and(eq(customerIdentityKeys.shopId, SHOP_ID), eq(customerIdentityKeys.customerId, customerId)));
    await tx.update(orderCustomerIdentityReviews).set({
      candidateIdsJson: sql`(select json_group_array(value) from json_each(${orderCustomerIdentityReviews.candidateIdsJson}) where value != ${customerId})`,
    }).where(and(
      eq(orderCustomerIdentityReviews.shopId, SHOP_ID),
      sql`exists (select 1 from json_each(${orderCustomerIdentityReviews.candidateIdsJson}) where value = ${customerId})`,
    ));

    return { anonymized: true };
  });
}

/** A customer's lifetime figures: every order except cancelled, declined, rejected and missed ones (#719). Orders are newest first. */
function orderTotals(customerOrders: Array<Pick<typeof orders.$inferSelect, "status" | "volumeMl" | "fulfillmentDate" | "fulfillmentMethod"> & { revenueCents: number }>) {
  const completed = customerOrders.filter((order) => !isCapacityReleasingStatus(order.status));
  const noShowCount = customerOrders.filter((order) => order.status === "NO_SHOW").length;
  const pickupCount = completed.filter((order) => order.fulfillmentMethod === "PICKUP").length;
  const deliveryCount = completed.filter((order) => order.fulfillmentMethod === "DELIVERY").length;
  const lifetimeLitres = completed.reduce((sum, order) => sum + order.volumeMl, 0);
  const totalFinished = completed.length + noShowCount;
  return {
    totalOrders: customerOrders.length,
    completedOrders: completed.length,
    noShowCount,
    reliabilityRatePercent: totalFinished > 0 ? Math.round((completed.length / totalFinished) * 100) : 100,
    lifetimeLitres,
    totalSpendCents: completed.reduce((sum, order) => sum + order.revenueCents, 0),
    lastFulfillmentDate: completed[0]?.fulfillmentDate ?? null,
    isVip: lifetimeLitres >= 20000, // >= 20 Litres
    preferredMethod: deliveryCount > pickupCount ? "DELIVERY" : deliveryCount < pickupCount ? "PICKUP" : completed[0]?.fulfillmentMethod ?? "PICKUP",
  };
}

export async function listCustomers(
  database: Database,
  options?: {
    search?: string;
    filter?: "all" | "vip" | "conflicts" | "consent";
    sort?: "spend_desc" | "litres_desc" | "recent" | "name_asc";
    page?: number;
    limit?: number;
  },
) {
  const { SHOP_ID } = env();
  const rows = await database
    .select()
    .from(customers)
    .where(eq(customers.shopId, SHOP_ID))
    .orderBy(desc(customers.updatedAt));

  const customerOrders = await database
    .select({
      id: orders.id,
      customerId: orders.customerId,
      status: orders.status,
      volumeMl: orders.volumeMl,
      revenueCents: orderRevenueCentsSql,
      fulfillmentDate: orders.fulfillmentDate,
      fulfillmentMethod: orders.fulfillmentMethod,
    })
    .from(orders)
    .where(eq(orders.shopId, SHOP_ID))
    .orderBy(desc(orders.createdAt), desc(orders.id));

  const allReviews = await database
    .select({
      id: reviews.id,
      customerId: reviews.customerId,
      rating: reviews.rating,
    })
    .from(reviews)
    .where(eq(reviews.shopId, SHOP_ID));

  const allWithMetrics = rows.map((customer) => {
    const related = customerOrders.filter((order) => order.customerId === customer.id);
    const customerRev = allReviews.filter((r) => r.customerId === customer.id);
    const reviewCount = customerRev.length;
    const averageRating = reviewCount > 0
      ? Number((customerRev.reduce((sum, r) => sum + r.rating, 0) / reviewCount).toFixed(1))
      : null;

    return {
      ...customer,
      metrics: {
        ...orderTotals(related),
        reviewCount,
        averageRating,
      },
    };
  });

  const summary = {
    totalCustomers: allWithMetrics.length,
    vipCount: allWithMetrics.filter((c) => c.metrics.isVip).length,
    conflictCount: allWithMetrics.filter((c) => c.matchStatus === "CONFLICT_REVIEW").length,
    totalLitres: allWithMetrics.reduce((acc, c) => acc + c.metrics.lifetimeLitres, 0),
    consentCount: allWithMetrics.filter((c) => c.marketingConsent).length,
  };

  let filtered = allWithMetrics;

  if (options?.search && options.search.trim()) {
    const q = options.search.trim().toLowerCase();
    filtered = filtered.filter((c) => {
      const text = `${c.name} ${c.mobile ?? ""} ${c.email ?? ""} ${c.facebookProfile ?? ""} ${c.notes ?? ""}`.toLowerCase();
      return text.includes(q);
    });
  }

  if (options?.filter === "vip") {
    filtered = filtered.filter((c) => c.metrics.isVip);
  } else if (options?.filter === "conflicts") {
    filtered = filtered.filter((c) => c.matchStatus === "CONFLICT_REVIEW");
  } else if (options?.filter === "consent") {
    filtered = filtered.filter((c) => c.marketingConsent);
  }

  const sortMode = options?.sort ?? "recent";
  if (sortMode === "spend_desc") {
    filtered.sort((a, b) => b.metrics.totalSpendCents - a.metrics.totalSpendCents);
  } else if (sortMode === "litres_desc") {
    filtered.sort((a, b) => b.metrics.lifetimeLitres - a.metrics.lifetimeLitres);
  } else if (sortMode === "name_asc") {
    filtered.sort((a, b) => a.name.localeCompare(b.name));
  } else {
    filtered.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  const page = options?.page ?? 1;
  const limit = options?.limit ?? 150;
  const startIndex = (page - 1) * limit;
  const paginatedItems = filtered.slice(startIndex, startIndex + limit);

  return {
    items: paginatedItems,
    total: filtered.length,
    page,
    limit,
    totalPages: Math.ceil(filtered.length / limit) || 1,
    summary,
  };
}

type TimelineSeason = Pick<typeof seasons.$inferSelect, "id" | "nameFi" | "nameEn" | "startDate" | "endDate" | "archivedAt">;

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** One group per shared season, latest first, and last the orders without one (`sharedSeasonId: null`). Orders are newest first. */
function groupOrdersBySeason<T extends { id: string; status: string; fulfillmentDate: string; createdAt: string; volumeMl: number }>(rows: Array<{ order: T; season: TimelineSeason | null }>) {
  const groups = new Map<string | null, { season: TimelineSeason | null; members: T[] }>();
  for (const { order, season } of rows) {
    const key = season?.id ?? null;
    const group = groups.get(key) ?? { season, members: [] };
    group.members.push(order);
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => (a.season && b.season
      ? compareText(b.season.startDate, a.season.startDate) || compareText(a.season.id, b.season.id)
      : Number(!a.season) - Number(!b.season)))
    .map(({ season, members }) => ({
      sharedSeasonId: season?.id ?? null,
      nameFi: season?.nameFi ?? null,
      nameEn: season?.nameEn ?? null,
      startDate: season?.startDate ?? null,
      endDate: season?.endDate ?? null,
      archivedAt: season?.archivedAt ?? null,
      orderCount: members.length,
      fulfilledMl: members.reduce((sum, order) => ((FULFILLED_STATUSES as readonly string[]).includes(order.status) ? sum + order.volumeMl : sum), 0),
      orders: members.sort((a, b) => compareText(b.fulfillmentDate, a.fulfillmentDate) || compareText(b.createdAt, a.createdAt) || compareText(a.id, b.id)),
    }));
}

export async function getCustomerProfile(database: Database, customerId: string) {
  const { SHOP_ID } = env();
  const customer = await database.query.customers.findFirst({
    where: and(eq(customers.id, customerId), eq(customers.shopId, SHOP_ID)),
  });
  if (!customer) return null;

  // The whole history, so season totals match Reports and lifetime figures are complete (#756).
  const orderRows = await database
    .select({
      order: {
        id: orders.id,
        publicReference: orders.publicReference,
        productId: orders.productId,
        productNameFi: orders.productNameFi,
        packageLabelFi: orders.packageLabelFi,
        status: orders.status,
        fulfillmentDate: orders.fulfillmentDate,
        fulfillmentMethod: orders.fulfillmentMethod,
        streetAddress: orders.streetAddress,
        postalCode: orders.postalCode,
        city: orders.city,
        volumeMl: orders.volumeMl,
        finalTotalCents: orders.finalTotalCents,
        itemSubtotalCents: orders.itemSubtotalCents,
        createdAt: orders.createdAt,
      },
      revenueCents: orderRevenueCentsSql,
      season: { id: seasons.id, nameFi: seasons.nameFi, nameEn: seasons.nameEn, startDate: seasons.startDate, endDate: seasons.endDate, archivedAt: seasons.archivedAt },
    })
    .from(orders)
    .leftJoin(harvestSeasons, and(eq(harvestSeasons.id, reportingHarvestId), eq(harvestSeasons.shopId, orders.shopId)))
    .leftJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, orders.shopId)))
    .where(and(eq(orders.shopId, SHOP_ID), eq(orders.customerId, customerId)))
    .orderBy(desc(orders.createdAt), desc(orders.id));
  const customerOrders = orderRows.map((row) => row.order);

  // Find potential identity conflicts / duplicate records matching phone, email, or facebookProfile
  const hasMobile = Boolean(customer.mobile && customer.mobile.trim());
  const hasEmail = Boolean(customer.email && customer.email.trim());
  const hasFb = Boolean(customer.facebookProfile && customer.facebookProfile.trim());

  let identityConflicts: Array<{
    id: string;
    name: string;
    mobile: string | null;
    email: string | null;
    notes: string | null;
    createdAt: string;
  } & CustomerProfileFields & { version: number; marketingConsentStatus: string }> = [];

  if (hasMobile || hasEmail || hasFb) {
    const conditions = [];
    if (hasMobile) conditions.push(eq(customers.mobile, customer.mobile!));
    if (hasEmail) conditions.push(eq(customers.email, customer.email!));
    if (hasFb) conditions.push(eq(customers.facebookProfile, customer.facebookProfile!));

    identityConflicts = await database
      .select({
        id: customers.id,
        name: customers.name,
        mobile: customers.mobile,
        email: customers.email,
        notes: customers.notes,
        createdAt: customers.createdAt,
        streetAddress: customers.streetAddress,
        postalCode: customers.postalCode,
        city: customers.city,
        preferredLanguage: customers.preferredLanguage,
        preferredFulfillmentMethod: customers.preferredFulfillmentMethod,
        version: customers.version,
        marketingConsentStatus: customers.marketingConsentStatus,
      })
      .from(customers)
      .where(
        and(
          eq(customers.shopId, SHOP_ID),
          ne(customers.id, customerId),
          or(...conditions)
        )
      )
      .limit(20);
  }

  const audit = await database
    .select({
      id: auditEntries.id,
      action: auditEntries.action,
      actor: auditEntries.actor,
      detailsJson: auditEntries.detailsJson,
      createdAt: auditEntries.createdAt,
    })
    .from(auditEntries)
    .where(
      and(
        eq(auditEntries.shopId, SHOP_ID),
        eq(auditEntries.entityType, "customer"),
        eq(auditEntries.entityId, customerId)
      )
    )
    .orderBy(desc(auditEntries.createdAt))
    .limit(30);

  const timelineBySeason = groupOrdersBySeason(orderRows);

  const customerReviews = await database
    .select({
      id: reviews.id,
      rating: reviews.rating,
      originalText: reviews.originalText,
      displayText: reviews.displayText,
      status: reviews.status,
      featured: reviews.featured,
      verifiedBuyer: reviews.verifiedBuyer,
      orderId: reviews.orderId,
      sellerReplyText: reviews.sellerReplyText,
      sellerRepliedAt: reviews.sellerRepliedAt,
      createdAt: reviews.createdAt,
    })
    .from(reviews)
    .where(and(eq(reviews.shopId, SHOP_ID), eq(reviews.customerId, customerId)))
    .orderBy(desc(reviews.createdAt));

  const reviewCount = customerReviews.length;
  const averageRating = reviewCount > 0
    ? Number((customerReviews.reduce((sum, r) => sum + r.rating, 0) / reviewCount).toFixed(1))
    : null;

  const primaryAddressOrder = customerOrders.find((o) => Boolean(o.streetAddress && o.streetAddress.trim()));
  const primaryAddress = primaryAddressOrder
    ? `${primaryAddressOrder.streetAddress}${primaryAddressOrder.postalCode ? `, ${primaryAddressOrder.postalCode}` : ""}${primaryAddressOrder.city ? ` ${primaryAddressOrder.city}` : ""}`
    : null;

  return {
    customer,
    orders: customerOrders,
    reviews: customerReviews,
    timelineBySeason,
    audit,
    metrics: {
      ...orderTotals(orderRows.map(({ order, revenueCents }) => ({ ...order, revenueCents }))),
      reviewCount,
      averageRating,
      primaryAddress,
    },
    identityConflicts,
  };
}

export async function createCustomer(
  database: Database,
  input: Partial<CustomerProfileFields> & { name: string; mobile?: string | null; email?: string | null; facebookProfile?: string | null; notes?: string | null; marketingConsent?: boolean },
  actor = "ADMIN",
) {
  return database.transaction(async (tx) => {
    const identity = await resolveCustomerIdentity(tx, {
      ...input, shopId: env().SHOP_ID, actor, consentSource: "ADMIN",
      consentChangeIntent: input.marketingConsent ? "GRANT" : "UNCHANGED",
      profile: input, createOnly: true,
    });
    if (identity.kind === "CONFLICT") {
      throw new DomainError("CUSTOMER_IDENTITY_AMBIGUOUS", "Customer identifiers match multiple profiles.", 409);
    }
    return identity.customer;
  });
}

export async function updateCustomer(
  database: Database,
  customerId: string,
  input: Partial<CustomerProfileFields> & {
    name?: string; mobile?: string | null; email?: string | null; facebookProfile?: string | null; notes?: string | null;
    expectedVersion?: number; expectedConsentVersion?: number; marketingConsent?: boolean;
  },
  actorEmail?: string
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const existing = await tx.query.customers.findFirst({
      where: and(eq(customers.id, customerId), eq(customers.shopId, SHOP_ID)),
    });
    if (!isCustomerLinkEligible(existing)) throw new DomainError("NOT_FOUND", "Customer not found", 404);
    if (existing.version !== input.expectedVersion) {
      throw new DomainError("STALE_VERSION", "Customer profile changed. Reload and try again.", 409);
    }
    if (input.marketingConsent !== undefined && existing.consentVersion !== input.expectedConsentVersion) {
      throw new DomainError("STALE_CONSENT", "Customer consent changed. Reload and try again.", 409);
    }

    const now = new Date().toISOString();
    let normalizedMobile = existing.mobile;
    if (input.mobile !== undefined) {
      if (input.mobile && input.mobile.trim()) {
        try {
          normalizedMobile = normalizeMobile(input.mobile);
        } catch {
          throw new DomainError("VALIDATION_ERROR", "Invalid phone number", 422);
        }
      } else {
        normalizedMobile = null;
      }
    }

    const email = input.email !== undefined ? (input.email ? normalizeEmail(input.email) : null) : existing.email;
    const facebookProfile = input.facebookProfile !== undefined ? (input.facebookProfile ? input.facebookProfile.trim() : null) : existing.facebookProfile;

    if (!normalizedMobile && !facebookProfile && !email) {
      throw new DomainError("VALIDATION_ERROR", "At least one contact method (Mobile Phone, Facebook, or Email) is required", 422);
    }

    const contactChanged = normalizedMobile !== existing.mobile || email !== existing.email || facebookProfile !== existing.facebookProfile;
    if (contactChanged) {
      const identity = { shopId: SHOP_ID, mobile: normalizedMobile, email, facebookProfile };
      const match = await lookupCustomerIdentity(tx, identity);
      if ((match.kind === "CONFLICT" && match.candidateIds.some((id) => id !== customerId)) || (match.kind === "MATCH" && match.customer.id !== customerId)) {
        throw new DomainError("CUSTOMER_IDENTITY_AMBIGUOUS", "Customer identifiers belong to another profile.", 409);
      }
      await updateCustomerIdentityClaims(tx, SHOP_ID, { id: customerId, ...identity }, existing);
    }
    const profile = profileInputValues(input, existing);
    const consentChanged = input.marketingConsent !== undefined && input.marketingConsent !== existing.marketingConsent;
    const changedProfileFields = Object.keys(profile).filter((field) => existing[field as keyof CustomerProfileFields] !== profile[field as keyof CustomerProfileFields]);
    const profileChanged = changedProfileFields.length > 0;
    const nameChanged = input.name !== undefined && input.name.trim() !== existing.name;
    const notesChanged = input.notes !== undefined && (input.notes?.trim() || null) !== existing.notes;
    if (!contactChanged && !profileChanged && !nameChanged && !notesChanged && !consentChanged) return existing;
    const [updated] = await tx.update(customers).set({
      name: input.name?.trim(),
      mobile: normalizedMobile,
      email,
      facebookProfile,
      notes: input.notes === undefined ? undefined : input.notes?.trim() || null,
      ...profile,
      ...(consentChanged ? {
        marketingConsent: input.marketingConsent,
        marketingConsentStatus: input.marketingConsent ? "CONSENTED" as const : "REVOKED" as const,
        marketingConsentAt: now,
        marketingConsentSource: "ADMIN" as const,
        marketingConsentUpdatedBy: actorEmail || "ADMIN",
        consentVersion: existing.consentVersion + 1,
      } : {}),
      version: existing.version + 1,
      updatedAt: now,
    }).where(and(eq(customers.id, customerId), eq(customers.shopId, SHOP_ID), eq(customers.version, existing.version))).returning();
    if (!updated) throw new DomainError("STALE_VERSION", "Customer profile changed. Reload and try again.", 409);

    await tx.insert(auditEntries).values({
      id: randomUUID(), shopId: SHOP_ID, actor: actorEmail || "ADMIN",
      action: "customer.updated", entityType: "customer", entityId: customerId,
      detailsJson: JSON.stringify({ changedFields: [...changedProfileFields, ...(contactChanged ? ["contact"] : []), ...(nameChanged ? ["name"] : []), ...(notesChanged ? ["notes"] : [])] }), createdAt: now,
    });
    if (consentChanged) await tx.insert(auditEntries).values({
      id: randomUUID(), shopId: SHOP_ID, actor: actorEmail || "ADMIN",
      action: "customer.marketing_consent_updated", entityType: "customer", entityId: customerId,
      detailsJson: JSON.stringify({ from: existing.marketingConsentStatus, to: updated.marketingConsentStatus, source: "ADMIN" }), createdAt: now,
    });
    return updated;
  });
}

type CustomerRecord = typeof customers.$inferSelect;

/** Whether the contact that the duplicate's confirmation verified is still on the merged profile. */
function keepsConfirmedContact(merged: Pick<CustomerRecord, "mobile" | "email" | "facebookProfile">, duplicate: CustomerRecord) {
  const mobileKept = (canonicalMobile(merged.mobile) ?? merged.mobile) === (canonicalMobile(duplicate.mobile) ?? duplicate.mobile);
  if (duplicate.mobile && ["WHATSAPP", "SMS", "PHONE"].includes(duplicate.contactConfirmationChannel ?? "")) return mobileKept;
  // Other channels don't say which contact was verified, so every contact of the duplicate must be kept.
  return (!duplicate.mobile || mobileKept)
    && (!duplicate.email || normalizeEmail(merged.email) === normalizeEmail(duplicate.email))
    && (!duplicate.facebookProfile || merged.facebookProfile === duplicate.facebookProfile);
}

export async function mergeCustomers(
  database: Database,
  primaryId: string,
  duplicateId: string,
  actor: string,
  reason: string,
  options: { requireMatchingMobile?: boolean; confirmProfilePrecedence?: boolean; primaryVersion?: number; duplicateVersion?: number } = {},
) {
  if (primaryId === duplicateId) {
    throw new DomainError("VALIDATION_ERROR", "A customer cannot be merged into itself", 422);
  }
  const normalizedReason = reason.trim();
  if (!normalizedReason) {
    throw new DomainError("VALIDATION_ERROR", "A reason is required to merge customers", 422);
  }

  const { SHOP_ID } = env();

  return database.transaction(async (tx) => {
    const primary = await tx.query.customers.findFirst({
      where: and(eq(customers.id, primaryId), eq(customers.shopId, SHOP_ID)),
    });
    const duplicate = await tx.query.customers.findFirst({
      where: and(eq(customers.id, duplicateId), eq(customers.shopId, SHOP_ID)),
    });

    if (!isCustomerLinkEligible(primary) || !isCustomerLinkEligible(duplicate)) {
      throw new DomainError("NOT_FOUND", "One or both customer profiles not found", 404);
    }
    const primaryMobile = canonicalMobile(primary.mobile);
    if (options.requireMatchingMobile && (!primaryMobile || primaryMobile !== canonicalMobile(duplicate.mobile))) {
      throw new DomainError("CONFLICT_REVIEW", "The selected record is not a matching identity", 409);
    }

    const profileFields = ["streetAddress", "postalCode", "city", "preferredFulfillmentMethod", "preferredLanguage"] as const;
    const competingFields: string[] = profileFields.filter((field) => primary[field] && duplicate[field] && primary[field] !== duplicate[field]);
    if (primary.marketingConsentStatus !== duplicate.marketingConsentStatus) competingFields.push("marketingConsent");
    if (options.primaryVersion === undefined || options.duplicateVersion === undefined) {
      throw new DomainError("VALIDATION_ERROR", "Both reviewed customer profile versions are required to merge.", 422, {
        ...(options.primaryVersion === undefined ? { primaryVersion: "REQUIRED" } : {}),
        ...(options.duplicateVersion === undefined ? { duplicateVersion: "REQUIRED" } : {}),
      });
    }
    if (options.primaryVersion !== primary.version || options.duplicateVersion !== duplicate.version) {
      throw new DomainError("STALE_VERSION", "Reload both customer profiles before merging.", 409);
    }
    if (competingFields.length && !options.confirmProfilePrecedence) {
      throw new DomainError("CUSTOMER_MERGE_REVIEW_REQUIRED", "Review the saved defaults and consent before keeping the primary profile values.", 409);
    }

    const now = new Date().toISOString();

    const contactFields = ["mobile", "email", "facebookProfile"] as const;
    const filledContactFields = contactFields.filter((field) => !primary[field]?.trim() && duplicate[field]?.trim());
    const filledContacts = Object.fromEntries(filledContactFields.map((field) => [field, duplicate[field]]));

    // A merge never shortens a protection against anonymization: the later active one of each kind stays.
    const laterActive = (field: "retentionHoldUntil" | "contactConfirmationExpiresAt") => {
      const [kept, removed] = [primary[field] ?? "", duplicate[field] ?? ""];
      if (removed > now && removed > kept) return "DUPLICATE";
      return kept > now ? "PRIMARY" : null;
    };
    const retainedProtections = {
      retentionHold: laterActive("retentionHoldUntil"),
      contactConfirmation: laterActive("contactConfirmationExpiresAt"),
    };
    if (retainedProtections.contactConfirmation === "DUPLICATE" && !keepsConfirmedContact({ ...primary, ...filledContacts }, duplicate)) {
      throw new DomainError("CONFLICT_REVIEW", "The duplicate's contact confirmation is for contact details this profile would not keep. Open the other profile and merge this one into it instead.", 409);
    }

    // Combine notes
    const combinedNotes = [primary.notes, duplicate.notes]
      .filter(Boolean)
      .join("\n---\nMerged Note: ");

    // Reassign duplicate orders to primary customer
    await tx
      .update(orders)
      .set({ customerId: primaryId })
      .where(and(eq(orders.shopId, SHOP_ID), eq(orders.customerId, duplicateId)))
      .run();

    // Update primary customer notes, matchStatus, empty contacts and retention protections
    await tx
      .update(customers)
      .set({
        ...filledContacts,
        ...(retainedProtections.retentionHold === "DUPLICATE" ? {
          retentionHoldUntil: duplicate.retentionHoldUntil,
          retentionHoldReason: duplicate.retentionHoldReason,
          retentionHoldSetBy: duplicate.retentionHoldSetBy,
        } : {}),
        ...(retainedProtections.contactConfirmation === "DUPLICATE" ? {
          contactConfirmedAt: duplicate.contactConfirmedAt,
          contactConfirmedBy: duplicate.contactConfirmedBy,
          contactConfirmationChannel: duplicate.contactConfirmationChannel,
          contactConfirmationNote: duplicate.contactConfirmationNote,
          contactConfirmationExpiresAt: duplicate.contactConfirmationExpiresAt,
        } : {}),
        notes: combinedNotes || null,
        matchStatus: "ACTIVE",
        version: primary.version + 1,
        updatedAt: now,
      })
      .where(and(eq(customers.id, primaryId), eq(customers.shopId, SHOP_ID)))
      .run();

    await tx.update(orderCustomerIdentityReviews).set({
      candidateIdsJson: sql`(select json_group_array(candidate) from (
        select distinct case when value = ${duplicateId} then ${primaryId} else value end as candidate
        from json_each(${orderCustomerIdentityReviews.candidateIdsJson})
      ))`,
    }).where(and(
      eq(orderCustomerIdentityReviews.shopId, SHOP_ID),
      eq(orderCustomerIdentityReviews.status, "PENDING"),
      sql`exists (select 1 from json_each(${orderCustomerIdentityReviews.candidateIdsJson}) where value = ${duplicateId})`,
    ));

    await tx.update(reviews).set({ customerId: primaryId }).where(and(
      eq(reviews.shopId, SHOP_ID), eq(reviews.customerId, duplicateId),
    ));

    // The duplicate's identity claims follow the surviving customer, so an order
    // placed later with one of its identifiers resolves to the primary instead of
    // recreating the duplicate. Deleting the duplicate would otherwise cascade the
    // claims away. The shop-wide unique claim index guarantees none of them is
    // already owned by the primary.
    const reassignedIdentityKeys = await tx
      .update(customerIdentityKeys)
      .set({ customerId: primaryId })
      .where(and(eq(customerIdentityKeys.shopId, SHOP_ID), eq(customerIdentityKeys.customerId, duplicateId)))
      .returning({ id: customerIdentityKeys.id });

    // Delete duplicate customer record
    await tx
      .delete(customers)
      .where(and(eq(customers.id, duplicateId), eq(customers.shopId, SHOP_ID)))
      .run();

    // Audit log
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor,
      action: "customer.merged",
      entityType: "customer",
      entityId: primaryId,
      detailsJson: JSON.stringify({
        primaryId,
        mergedDuplicateId: duplicateId,
        profilePrecedence: "PRIMARY",
        reviewedFields: competingFields,
        retainedConsentStatus: primary.marketingConsentStatus,
        retainedProfileFields: profileFields.filter((field) => primary[field] !== null),
        filledContactFields,
        retainedProtections,
        reassignedIdentityKeys: reassignedIdentityKeys.length,
        reason: normalizedReason,
      }),
      createdAt: now,
    });

    return (await tx.query.customers.findFirst({ where: and(eq(customers.id, primaryId), eq(customers.shopId, SHOP_ID)) }))!;
  });
}
