import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { findDuplicateCustomers, forgetDistinctPairs, type DuplicateReason } from "./customer-duplicates";
import { distinctSecondNames, forgetSecondNames, loadSecondNames, saveSecondNames, secondNamesOf } from "./customer-second-names";
import { customerLevel, levelRuleOf, type CustomerLevelRule } from "./customer-levels";
import { canonicalMobile, resolveCustomerIdentity, lookupCustomerIdentity, updateCustomerIdentityClaims, profileInputValues, type CustomerProfileFields } from "./customer-identity";
import { randomUUID } from "node:crypto";
import { and, count, desc, eq, inArray, isNotNull, isNull, max, notInArray, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customerIdentityKeys, customers, harvestSeasons, orderCustomerIdentityReviews, orders, reviews, seasons, shops, users } from "@/db/schema";
import { env } from "@/lib/env";
import { dateKeyInTimezone, todayInTimezone } from "@/lib/format";
import { CONTACT_CONFIRMATION_MONTHS, customerDataEnd } from "./customer-data-periods";
import { DomainError } from "./errors";
import { settingsConflict } from "./settings-conflict";
import { normalizeEmail, normalizeMobile } from "./order-input";
import { CLOSED_ORDER_STATUSES, FULFILLED_STATUSES, isCapacityReleasingStatus } from "./order-transitions";
import { orderRevenueCentsSql } from "./order-payment-summary";
import { reportingHarvestId } from "./season-reporting";
import { customerIncludes, isSameName, matchCustomer, type CustomerSearchField } from "./customer-search";
import { shopCountry } from "./shop-location";
import { shopTimezone, shopToday } from "./shop-time";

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
  expires.setUTCMonth(expires.getUTCMonth() + CONTACT_CONFIRMATION_MONTHS);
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

/** Everybody whose personal data was kept until a day that is over, longest ago first. */
export async function findRetentionEligibleCustomers(database: Database, now = new Date()) {
  const { SHOP_ID } = env();
  const timezone = await shopTimezone(database, SHOP_ID);
  const today = todayInTimezone(timezone, now);
  const [people, lastOrders] = await Promise.all([
    database.select({
      id: customers.id, mobile: customers.mobile, createdAt: customers.createdAt,
      contactConfirmedAt: customers.contactConfirmedAt, contactConfirmationExpiresAt: customers.contactConfirmationExpiresAt, retentionHoldUntil: customers.retentionHoldUntil,
    }).from(customers).where(eq(customers.shopId, SHOP_ID)),
    database.select({ customerId: orders.customerId, status: orders.status, fulfillmentDate: max(orders.fulfillmentDate).mapWith(String) })
      .from(orders).where(and(eq(orders.shopId, SHOP_ID), isNotNull(orders.customerId))).groupBy(orders.customerId, orders.status),
  ]);
  const ordersOf = Map.groupBy(lastOrders, ({ customerId }) => customerId);
  return people.filter(isCustomerLinkEligible)
    .flatMap((customer) => {
      const dataEnd = customerDataEnd(customer, ordersOf.get(customer.id) ?? [], timezone);
      return dataEnd && dataEnd.on < today ? [{ customerId: customer.id, dataEnd }] : [];
    })
    .sort((one, other) => one.dataEnd.on.localeCompare(other.dataEnd.on) || one.customerId.localeCompare(other.customerId));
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

/** The customer's reviews. One linked only through an order has no customer of its own (#818). */
function reviewsOfCustomer(database: Pick<Database, "select">, shopId: string, customerId: string) {
  const customerOrderIds = database.select({ id: orders.id }).from(orders).where(and(eq(orders.shopId, shopId), eq(orders.customerId, customerId)));
  return and(eq(reviews.shopId, shopId), or(eq(reviews.customerId, customerId), and(isNull(reviews.customerId), inArray(reviews.orderId, customerOrderIds))));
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
    // Also for an erased profile: an earlier release may have erased it without these names (#1175).
    await forgetSecondNames(tx, SHOP_ID, customerId);
    // Retention batches may be retried; an already anonymized record is a no-op.
    if (current.mobile?.startsWith("ANONYMIZED-")) return { anonymized: false };
    // The hold lasts through the day staff chose, by the shop's date. The time saved with that day does not count (#1157).
    if (current.retentionHoldUntil && current.retentionHoldUntil > await shopToday(tx, SHOP_ID, now)) {
      throw new DomainError("CUSTOMER_RETENTION_HOLD_ACTIVE", `This customer has a retention hold until ${current.retentionHoldUntil.slice(0, 10)}. Release the hold before anonymizing.`, 409);
    }
    const openOrder = await tx.query.orders.findFirst({
      columns: { id: true },
      where: and(eq(orders.shopId, SHOP_ID), eq(orders.customerId, customerId), notInArray(orders.status, [...CLOSED_ORDER_STATUSES])),
    });
    if (openOrder) throw new DomainError("CUSTOMER_HAS_OPEN_ORDERS", "This customer has open orders. Complete or cancel them before anonymizing.", 409);

    const updated = await tx.update(customers).set({ name: "Anonymized customer", mobile: `ANONYMIZED-${customerId.slice(0, 8)}`, email: null, facebookProfile: null, marketingConsent: false, marketingConsentStatus: "REVOKED", marketingConsentAt: timestamp, marketingConsentSource: "ADMIN", marketingConsentUpdatedBy: actor, streetAddress: null, postalCode: null, city: null, preferredLanguage: null, preferredFulfillmentMethod: null, version: sql`${customers.version} + 1`, consentVersion: sql`${customers.consentVersion} + 1`, notes: "Personal data anonymized by authorized user.", contactConfirmationNote: null, retentionHoldReason: null, updatedAt: timestamp }).where(and(eq(customers.id, customerId), eq(customers.shopId, SHOP_ID))).run();
    if (updated.rowsAffected !== 1) throw new DomainError("NOT_FOUND", "Customer not found", 404);
    const clearedReviews = await tx.update(reviews).set({
      displayName: "Anonymous customer", reviewerName: null, isAnonymous: true, contact: null, publicNameConsentNote: null, updatedAt: timestamp,
    }).where(reviewsOfCustomer(tx, SHOP_ID, customerId)).run();
    await forgetDistinctPairs(tx, SHOP_ID, [customerId]);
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
  return {
    totalOrders: customerOrders.length,
    completedOrders: completed.length,
    noShowCount,
    lifetimeLitres,
    totalSpendCents: completed.reduce((sum, order) => sum + order.revenueCents, 0),
    /** The latest day, not the day of the newest order. */
    lastFulfillmentDate: completed.reduce<string | null>((latest, { fulfillmentDate }) => latest && latest > fulfillmentDate ? latest : fulfillmentDate, null),
    preferredMethod: deliveryCount > pickupCount ? "DELIVERY" : deliveryCount < pickupCount ? "PICKUP" : completed[0]?.fulfillmentMethod ?? "PICKUP",
  };
}

async function loadLevelShop(database: Database, shopId: string) {
  const shop = await database.query.shops.findFirst({
    where: eq(shops.id, shopId),
    columns: { timezone: true, customerLevelPeriodMonths: true, vipMinOrders: true, vipMinVolumeMl: true, regularMinOrders: true },
  });
  if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
  return { rule: levelRuleOf(shop), today: todayInTimezone(shop.timezone) };
}

/** How many customers each level would have with this rule. Erased profiles have no level and are not counted. */
export async function countCustomerLevels(database: Database, rule: CustomerLevelRule) {
  const { SHOP_ID } = env();
  const [{ today }, people, fulfilled] = await Promise.all([
    loadLevelShop(database, SHOP_ID),
    database.select({ id: customers.id, mobile: customers.mobile }).from(customers).where(eq(customers.shopId, SHOP_ID)),
    database.select({ customerId: orders.customerId, status: orders.status, fulfillmentDate: orders.fulfillmentDate, volumeMl: orders.volumeMl }).from(orders)
      .where(and(eq(orders.shopId, SHOP_ID), isNotNull(orders.customerId), inArray(orders.status, [...FULFILLED_STATUSES]))),
  ]);
  const byCustomer = Map.groupBy(fulfilled, (order) => order.customerId);
  const levels = people.filter(isCustomerLinkEligible).map(({ id }) => customerLevel(byCustomer.get(id) ?? [], rule, today));
  const vip = levels.filter((level) => level === "VIP").length;
  const regular = levels.filter((level) => level === "REGULAR").length;
  return { vip, regular, others: levels.length - vip - regular };
}

export type CustomerListView = "all" | "vip" | "regulars" | "duplicates" | "consent";

export async function listCustomers(
  database: Database,
  options?: {
    search?: string;
    /** The form field somebody searches from. The best match then comes first, whatever `sort` says, without erased customers and matches in a note (#1174). */
    field?: CustomerSearchField;
    view?: CustomerListView;
    /** Customers with an order of this product that was not cancelled or missed. */
    productId?: string;
    lastOrderFrom?: string;
    lastOrderTo?: string;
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
      productId: orders.productId,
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

  const [duplicates, { rule, today }, secondNames] = await Promise.all([findDuplicateCustomers(database, SHOP_ID), loadLevelShop(database, SHOP_ID), loadSecondNames(database, SHOP_ID)]);
  const ordersByCustomer = Map.groupBy(customerOrders, (order) => order.customerId);

  const allWithMetrics = rows.map((customer) => {
    const related = ordersByCustomer.get(customer.id) ?? [];
    const matches = duplicates.get(customer.id);
    const customerRev = allReviews.filter((r) => r.customerId === customer.id);
    const reviewCount = customerRev.length;
    const averageRating = reviewCount > 0
      ? Number((customerRev.reduce((sum, r) => sum + r.rating, 0) / reviewCount).toFixed(1))
      : null;

    return {
      ...customer,
      secondNames: secondNames.get(customer.id) ?? [],
      duplicate: matches ? { pairedWith: [...matches.keys()], reasons: [...new Set([...matches.values()].flat())] } : null,
      metrics: {
        ...orderTotals(related),
        level: isCustomerLinkEligible(customer) ? customerLevel(related, rule, today) : null,
        reviewCount,
        averageRating,
      },
    };
  });

  const summary = {
    totalCustomers: allWithMetrics.length,
    vipCount: allWithMetrics.filter((c) => c.metrics.level === "VIP").length,
    regularCount: allWithMetrics.filter((c) => c.metrics.level === "REGULAR").length,
    duplicateCount: duplicates.size,
    consentCount: allWithMetrics.filter((c) => c.marketingConsent).length,
  };

  let filtered = allWithMetrics;

  const search = options?.search?.trim();
  const field = search ? options?.field : undefined;
  if (search) {
    const country = await shopCountry(database, SHOP_ID);
    if (field) {
      const latest = (customer: (typeof allWithMetrics)[number]) => customer.metrics.lastFulfillmentDate ?? "";
      filtered = filtered.filter(isCustomerLinkEligible)
        .flatMap((customer) => { const match = matchCustomer(search, customer, country, field); return match ? [{ customer, score: match.score }] : []; })
        .sort((a, b) => b.score - a.score || compareText(latest(b.customer), latest(a.customer)))
        .map(({ customer }) => customer);
    } else {
      filtered = filtered.filter((customer) => customerIncludes(search, customer, country));
    }
  }

  if (options?.view === "vip") {
    filtered = filtered.filter((c) => c.metrics.level === "VIP");
  } else if (options?.view === "regulars") {
    filtered = filtered.filter((c) => c.metrics.level === "REGULAR");
  } else if (options?.view === "duplicates") {
    filtered = filtered.filter((c) => c.duplicate);
  } else if (options?.view === "consent") {
    filtered = filtered.filter((c) => c.marketingConsent);
  }
  const { productId, lastOrderFrom, lastOrderTo } = options ?? {};
  if (productId) {
    filtered = filtered.filter((c) => ordersByCustomer.get(c.id)?.some((order) => order.productId === productId && !isCapacityReleasingStatus(order.status)));
  }
  if (lastOrderFrom || lastOrderTo) {
    filtered = filtered.filter(({ metrics: { lastFulfillmentDate: day } }) => day !== null && (!lastOrderFrom || day >= lastOrderFrom) && (!lastOrderTo || day <= lastOrderTo));
  }

  const sortMode = options?.sort ?? "recent";
  if (field) {
    // The best match is first already.
  } else if (sortMode === "spend_desc") {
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
    /** For the badge's tooltip. */
    levelRule: rule,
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
        productNameEn: orders.productNameEn,
        packageLabelFi: orders.packageLabelFi,
        packageLabelEn: orders.packageLabelEn,
        status: orders.status,
        fulfillmentDate: orders.fulfillmentDate,
        fulfillmentMethod: orders.fulfillmentMethod,
        customerName: orders.customerName,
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
  const anonymized = !isCustomerLinkEligible(customer);
  // An order keeps its name and address; the page of an erased customer does not show them.
  if (anonymized) for (const { order } of orderRows) Object.assign(order, { customerName: "", streetAddress: null, postalCode: null, city: null });
  const customerOrders = orderRows.map((row) => row.order);

  const [duplicates, shop, [erasable], secondNames] = await Promise.all([
    findDuplicateCustomers(database, SHOP_ID),
    loadLevelShop(database, SHOP_ID),
    database.select({ count: count() }).from(reviews).where(reviewsOfCustomer(database, SHOP_ID, customerId)),
    secondNamesOf(database, SHOP_ID, customerId),
  ]);
  const matches = duplicates.get(customerId) ?? new Map<string, DuplicateReason[]>();
  const identityConflicts = matches.size === 0 ? [] : (await database
    .select({
      id: customers.id,
      name: customers.name,
      mobile: customers.mobile,
      email: customers.email,
      facebookProfile: customers.facebookProfile,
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
    .where(and(eq(customers.shopId, SHOP_ID), inArray(customers.id, [...matches.keys()].slice(0, 20)))))
    .map((other) => ({ ...other, reasons: matches.get(other.id)! }));

  const [auditRows, staff] = await Promise.all([database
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
    .limit(30),
  database.select({ id: users.id, email: users.email, displayName: users.displayName }).from(users).where(eq(users.shopId, SHOP_ID))]);
  // Entries hold the person's ID, and older ones their email. Automation and people who are gone have no name.
  const audit = auditRows.map((row) => ({ ...row, actorName: staff.find(({ id, email }) => email === row.actor || id === row.actor)?.displayName ?? null }));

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
    customer: { ...customer, secondNames },
    anonymized,
    levelRule: shop.rule,
    /** Reviews that lose their name when the customer is erased. */
    erasableReviewCount: erasable.count,
    /** Null for an erased customer, and while an order is open. */
    dataEnd: anonymized ? null : customerDataEnd(customer, customerOrders, await shopTimezone(database, SHOP_ID)),
    orders: customerOrders,
    reviews: customerReviews,
    timelineBySeason,
    audit,
    metrics: {
      ...orderTotals(orderRows.map(({ order, revenueCents }) => ({ ...order, revenueCents }))),
      level: anonymized ? null : customerLevel(customerOrders, shop.rule, shop.today),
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
      ...input, mobile: normalizeMobile(input.mobile, await shopCountry(tx, env().SHOP_ID)), shopId: env().SHOP_ID, actor, consentSource: "ADMIN",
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
    name?: string; /** All of them, as they should be. */ secondNames?: string[]; mobile?: string | null; email?: string | null; facebookProfile?: string | null; notes?: string | null;
    /** `expectedUpdatedAt` is the `updatedAt` loaded with that version; a conflict then names who changed what since. */
    expectedVersion?: number; expectedUpdatedAt?: string; expectedConsentVersion?: number; marketingConsent?: boolean;
  },
  actor = "ADMIN",
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const existing = await tx.query.customers.findFirst({
      where: and(eq(customers.id, customerId), eq(customers.shopId, SHOP_ID)),
    });
    if (!isCustomerLinkEligible(existing)) throw new DomainError("NOT_FOUND", "Customer not found", 404);
    if (existing.version !== input.expectedVersion) {
      throw await settingsConflict(tx, { shopId: SHOP_ID, entityType: "customer", entityId: customerId, message: "Customer profile changed. Reload and try again.", since: input.expectedUpdatedAt });
    }
    if (input.marketingConsent !== undefined && existing.consentVersion !== input.expectedConsentVersion) {
      throw new DomainError("STALE_CONSENT", "Customer consent changed. Reload and try again.", 409);
    }

    const now = new Date().toISOString();
    const normalizedMobile = input.mobile === undefined ? existing.mobile : normalizeMobile(input.mobile, await shopCountry(tx, SHOP_ID));
    const email = input.email !== undefined ? (input.email ? normalizeEmail(input.email) : null) : existing.email;
    const facebookProfile = input.facebookProfile !== undefined ? (input.facebookProfile ? input.facebookProfile.trim() : null) : existing.facebookProfile;

    // A number that moved to its new owner can leave a customer without any (#1176).
    const hadContact = Boolean(existing.mobile || existing.facebookProfile || existing.email);
    if (hadContact && !normalizedMobile && !facebookProfile && !email) {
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
    // A first name that was a second one until now is not kept twice.
    const secondNamesBefore = input.secondNames || nameChanged ? await secondNamesOf(tx, SHOP_ID, customerId) : [];
    const secondNames = distinctSecondNames(input.secondNames ?? secondNamesBefore, input.name ?? existing.name);
    const secondNamesChanged = secondNames.length !== secondNamesBefore.length || secondNames.some((name) => !secondNamesBefore.includes(name));
    const notesChanged = input.notes !== undefined && (input.notes?.trim() || null) !== existing.notes;
    if (!contactChanged && !profileChanged && !nameChanged && !secondNamesChanged && !notesChanged && !consentChanged) return existing;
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
        marketingConsentUpdatedBy: actor,
        consentVersion: existing.consentVersion + 1,
      } : {}),
      version: existing.version + 1,
      updatedAt: now,
    }).where(and(eq(customers.id, customerId), eq(customers.shopId, SHOP_ID), eq(customers.version, existing.version))).returning();
    if (!updated) throw new DomainError("STALE_VERSION", "Customer profile changed. Reload and try again.", 409);
    await saveSecondNames(tx, existing, secondNamesBefore, secondNames, now);

    await tx.insert(auditEntries).values({
      id: randomUUID(), shopId: SHOP_ID, actor,
      action: "customer.updated", entityType: "customer", entityId: customerId,
      detailsJson: JSON.stringify({ changedFields: [...changedProfileFields, ...(contactChanged ? ["contact"] : []), ...(nameChanged ? ["name"] : []), ...(secondNamesChanged ? ["secondNames"] : []), ...(notesChanged ? ["notes"] : [])] }), createdAt: now,
    });
    if (consentChanged) await tx.insert(auditEntries).values({
      id: randomUUID(), shopId: SHOP_ID, actor,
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
  options: { /** Two people share the profile, so the name of the one that goes away becomes a second name. Required when nothing else says it. */ keepOtherName?: boolean; requireMatchingMobile?: boolean; confirmProfilePrecedence?: boolean; primaryVersion?: number; primaryUpdatedAt?: string; duplicateVersion?: number; duplicateUpdatedAt?: string } = {},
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
      const [changed, since] = options.primaryVersion !== primary.version ? [primary, options.primaryUpdatedAt] : [duplicate, options.duplicateUpdatedAt];
      throw await settingsConflict(tx, { shopId: SHOP_ID, entityType: "customer", entityId: changed.id, message: "Reload both customer profiles before merging.", since });
    }
    if (competingFields.length && !options.confirmProfilePrecedence) {
      throw new DomainError("CUSTOMER_MERGE_REVIEW_REQUIRED", "Review the saved defaults and consent before keeping the primary profile values.", 409);
    }
    const secondNamesBefore = await secondNamesOf(tx, SHOP_ID, primaryId);
    const otherNameIsNew = ![primary.name, ...secondNamesBefore].some((name) => isSameName(name, duplicate.name));
    if (otherNameIsNew && options.keepOtherName === undefined) {
      throw new DomainError("VALIDATION_ERROR", "Say whether the other name stays on the profile.", 422, { keepOtherName: "REQUIRED" });
    }
    const secondNames = distinctSecondNames([...secondNamesBefore, ...(options.keepOtherName ? [duplicate.name] : []), ...await secondNamesOf(tx, SHOP_ID, duplicateId)], primary.name);

    const now = new Date().toISOString();

    const contactFields = ["mobile", "email", "facebookProfile"] as const;
    const filledContactFields = contactFields.filter((field) => !primary[field]?.trim() && duplicate[field]?.trim());
    const filledContacts = Object.fromEntries(filledContactFields.map((field) => [field, duplicate[field]]));

    // A merge never shortens a protection against anonymization: the later active one of each kind stays.
    const laterActive = (field: "retentionHoldUntil" | "contactConfirmationExpiresAt", from: string) => {
      const [kept, removed] = [primary[field] ?? "", duplicate[field] ?? ""];
      if (removed > from && removed > kept) return "DUPLICATE";
      return kept > from ? "PRIMARY" : null;
    };
    const retainedProtections = {
      retentionHold: laterActive("retentionHoldUntil", await shopToday(tx, SHOP_ID)),
      contactConfirmation: laterActive("contactConfirmationExpiresAt", now),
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
        // Without an order the data is kept from this day, so the later one counts (#1224).
        createdAt: duplicate.createdAt > primary.createdAt ? duplicate.createdAt : primary.createdAt,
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

    await forgetDistinctPairs(tx, SHOP_ID, [primaryId, duplicateId]);
    await forgetSecondNames(tx, SHOP_ID, duplicateId);
    await saveSecondNames(tx, primary, secondNamesBefore, secondNames, now);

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
        addedSecondNames: secondNames.length - secondNamesBefore.length,
        retainedProtections,
        reassignedIdentityKeys: reassignedIdentityKeys.length,
        reason: normalizedReason,
      }),
      createdAt: now,
    });

    return (await tx.query.customers.findFirst({ where: and(eq(customers.id, primaryId), eq(customers.shopId, SHOP_ID)) }))!;
  });
}
