import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNotNull, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customers, orderCustomerIdentityReviews, orders, products, reviews, shops, users } from "@/db/schema";
import { env } from "@/lib/env";
import { lookupCustomerIdentity, resolveCustomerIdentity, stableFacebookId } from "./customer-identity";
import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { DomainError } from "./errors";
import { normalizeEmail, normalizeMobile } from "./order-input";
import { loadOrderSeasons } from "./season-reporting";
import type { SettingsConflict } from "./settings-conflict";

const now = () => new Date().toISOString();
type ReviewDatabase = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

export async function recalculateReviewRollup(database: ReviewDatabase) {
  const { SHOP_ID } = env();
  const approved = await database
    .select({ rating: reviews.rating })
    .from(reviews)
    .where(and(eq(reviews.shopId, SHOP_ID), eq(reviews.status, "APPROVED")));

  const total = approved.length;
  const dist: Record<string, number> = { "5": 0, "4": 0, "3": 0, "2": 0, "1": 0 };
  let sum = 0;
  for (const r of approved) {
    sum += r.rating;
    const key = String(r.rating);
    if (dist[key] !== undefined) dist[key]++;
  }
  const avg = total > 0 ? Math.round((sum / total) * 100) / 100 : 0;

  await database
    .update(shops)
    .set({
      ratingAvg: avg,
      reviewCount: total,
      starDistributionJson: JSON.stringify(dist),
    })
    .where(eq(shops.id, SHOP_ID));

  return { ratingAvg: avg, reviewCount: total, starDistribution: dist };
}

export async function getReviewRollup(database: Database) {
  const { SHOP_ID } = env();
  const shop = await database.query.shops.findFirst({ where: eq(shops.id, SHOP_ID) });
  if (!shop) return { ratingAvg: 0, reviewCount: 0, starDistribution: { "5": 0, "4": 0, "3": 0, "2": 0, "1": 0 } };

  try {
    const dist = JSON.parse(shop.starDistributionJson || '{"5":0,"4":0,"3":0,"2":0,"1":0}') as Record<string, number>;
    return {
      ratingAvg: shop.reviewCount > 0 ? shop.ratingAvg : 0,
      reviewCount: shop.reviewCount ?? 0,
      starDistribution: dist,
    };
  } catch {
    return { ratingAvg: 0, reviewCount: 0, starDistribution: { "5": 0, "4": 0, "3": 0, "2": 0, "1": 0 } };
  }
}

export async function listPublishedReviews(
  database: Database,
  options?: { page?: number; limit?: number; locale?: "fi" | "en" },
) {
  const { SHOP_ID } = env();
  const all = await database
    .select()
    .from(reviews)
    .where(and(eq(reviews.shopId, SHOP_ID), eq(reviews.status, "APPROVED")))
    .orderBy(desc(reviews.featured), sql`COALESCE(${reviews.fulfillmentDate}, ${reviews.createdAt}) DESC`);

  const locale = options?.locale ?? "en";
  const publicRows = all.map((review) => toPublicReview(review, locale));

  if (!options?.page || !options?.limit) return publicRows;

  const page = Math.max(1, options.page);
  const limit = Math.max(1, options.limit);
  const startIndex = (page - 1) * limit;

  return {
    items: publicRows.slice(startIndex, startIndex + limit),
    total: publicRows.length,
    page,
    limit,
    totalPages: Math.ceil(publicRows.length / limit) || 1,
  };
}

function toPublicReview(review: typeof reviews.$inferSelect, locale: "fi" | "en") {
  const anonymousLabel = locale === "fi" ? "Anonyymi asiakas" : "Anonymous customer";
  const publicText = review.displayText || review.originalText;
  return {
    id: review.id,
    displayName: review.isAnonymous ? anonymousLabel : review.reviewerName || review.displayName,
    rating: review.rating,
    displayText: publicText,
    verifiedBuyer: review.verifiedBuyer,
    verificationType: review.verificationType,
    sellerReplyText: review.sellerReplyText,
    sellerRepliedAt: review.sellerRepliedAt,
    productId: review.productId,
    createdAt: review.createdAt,
  };
}

export async function listFeaturedReviews(database: Database, limit = 3, locale: "fi" | "en" = "en") {
  const { SHOP_ID } = env();
  const allFeatured = await database
    .select()
    .from(reviews)
    .where(
      and(
        eq(reviews.shopId, SHOP_ID),
        eq(reviews.status, "APPROVED"),
        eq(reviews.featured, true),
      ),
    )
    .orderBy(sql`RANDOM()`);

  if (allFeatured.length >= limit) {
    return allFeatured.slice(0, limit).map((review) => toPublicReview(review, locale));
  }

  const featuredIds = new Set(allFeatured.map((r) => r.id));
  const fallback = await database
    .select()
    .from(reviews)
    .where(and(eq(reviews.shopId, SHOP_ID), eq(reviews.status, "APPROVED")))
    .orderBy(sql`RANDOM()`)
    .limit(limit * 3);

  const combined = [...allFeatured];
  for (const item of fallback) {
    if (!featuredIds.has(item.id) && combined.length < limit) {
      combined.push(item);
    }
  }

  return combined.map((review) => toPublicReview(review, locale));
}

export async function createPublicReview(
  database: Database,
  input: {
    displayName?: string;
    isAnonymous?: boolean;
    crmConsent?: boolean;
    rating: number;
    originalText: string;
    publicationAcknowledgement: boolean;
    contact?: string;
    productId?: string;
    locale: "fi" | "en";
  },
) {
  if (!input.publicationAcknowledgement) {
    throw new DomainError("VALIDATION_ERROR", "Publication acknowledgement is required", 422, {
      publicationAcknowledgement: "REQUIRED",
    });
  }
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    throw new DomainError("VALIDATION_ERROR", "Rating must be 1–5", 422, { rating: "INVALID" });
  }

  const isAnonymous = Boolean(input.isAnonymous);
  const displayName = (input.displayName ?? "").trim();
  const reviewerName = displayName || null;
  const originalText = input.originalText.trim();
  if ((!isAnonymous && displayName.length < 2) || displayName.length > 80 || originalText.length < 10 || originalText.length > 2000) {
    throw new DomainError("VALIDATION_ERROR", "Review fields are invalid", 422);
  }

  const { SHOP_ID } = env();
  const contact = input.contact?.trim() || "";
  const timestamp = now();
  const id = randomUUID();
  let association: ReviewAssociation = NO_ASSOCIATION;
  let verificationType: ReviewVerificationType = "UNVERIFIED";

  if (contact.length > 2) {
    // The reviewer gets only the links staff could make: an exact order reference, or a contact
    // matching exactly one linkable order. Anything else (no order, several orders, an anonymized
    // profile, an order awaiting identity review) falls back to customer identity matching.
    const orderLink = await resolveReviewAssociation(database, NO_ASSOCIATION, { orderTerm: contact, matchOrderContact: true })
      .catch((error: unknown) => {
        if (error instanceof DomainError) return null;
        throw error;
      });
    const identity = orderLink ? null : reviewContactIdentity(contact);
    if (orderLink) {
      association = orderLink;
      verificationType = "DIGITAL_ORDER";
    } else if (identity) {
      const lookup = await lookupCustomerIdentity(database, { shopId: SHOP_ID, ...identity });
      // Creating a profile identifies the reviewer; it never proves a purchase.
      const result = lookup.kind === "NEW" && input.crmConsent
        ? await resolveCustomerIdentity(database, {
          shopId: SHOP_ID,
          name: displayName || "Anonymous customer",
          ...identity,
          preserveExistingProfile: true,
          actor: "public",
          notes: "Auto-created from storefront review submission.",
        })
        : lookup;
      // A conflict stays unlinked for staff to resolve with Link Identity.
      if (result.kind === "MATCH" || (result.kind === "NEW" && "customer" in result)) {
        association = { ...NO_ASSOCIATION, customerId: result.customer.id };
        if (result.kind === "MATCH" && await customerHasOrder(database, result.customer.id)) verificationType = "HISTORICAL_MATCH";
      }
    }
  }

  await database.insert(reviews).values({
    id,
    shopId: SHOP_ID,
    displayName: displayName || "Anonymous customer",
    reviewerName,
    isAnonymous,
    publicNameConsentAt: timestamp,
    publicNameConsentSource: "PUBLIC_FORM",
    publicNameConsentNote: isAnonymous ? "Anonymous publication selected." : "Named publication selected.",
    publicNameConsentBy: null,
    contact: input.contact?.trim() || null,
    rating: input.rating,
    originalText,
    displayText: null,
    source: "PUBLIC_FORM",
    status: "PENDING",
    publicationAcknowledgement: true,
    acknowledgementSource: "PUBLIC_FORM",
    acknowledgedAt: timestamp,
    verifiedBuyer: verificationType !== "UNVERIFIED",
    verificationType,
    featured: false,
    moderationReason: null,
    rejectionReason: null,
    moderatedBy: null,
    moderatedAt: null,
    sellerReplyText: null,
    sellerRepliedAt: null,
    sellerRepliedBy: null,
    productId: input.productId || null,
    ...association,
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  return { id, status: "PENDING" as const, verifiedBuyer: verificationType !== "UNVERIFIED", verificationType, isAnonymous };
}

export async function listManagerReviews(database: Database) {
  const { SHOP_ID } = env();
  return database
    .select()
    .from(reviews)
    .where(eq(reviews.shopId, SHOP_ID))
    .orderBy(sql`COALESCE(${reviews.fulfillmentDate}, ${reviews.createdAt}) DESC`);
}

/** What a review shows of its order, only to people who may read orders (#966). */
export const REVIEW_ORDER_COLUMNS = { id: true, publicReference: true, status: true, fulfillmentDate: true, productNameEn: true, volumeMl: true } as const;

/** The linked customer and order are `null` unless the caller may read them, and carry named fields only (#966). */
export async function getManagerReviewDetail(database: Database, reviewId: string, canRead: { customers: boolean; orders: boolean }) {
  const { SHOP_ID } = env();
  const review = await database.query.reviews.findFirst({
    where: and(eq(reviews.id, reviewId), eq(reviews.shopId, SHOP_ID)),
  });
  if (!review) throw new DomainError("NOT_FOUND", "Review not found", 404);

  const [customer, order, product, season] = await Promise.all([
    review.customerId && canRead.customers
      ? database.query.customers.findFirst({ where: and(eq(customers.id, review.customerId), eq(customers.shopId, SHOP_ID)), columns: { id: true, name: true } })
      : Promise.resolve(null),
    review.orderId && canRead.orders
      ? database.query.orders.findFirst({ where: and(eq(orders.id, review.orderId), eq(orders.shopId, SHOP_ID)), columns: REVIEW_ORDER_COLUMNS })
      : Promise.resolve(null),
    review.productId
      ? database.query.products.findFirst({ where: and(eq(products.id, review.productId), eq(products.shopId, SHOP_ID)) })
      : Promise.resolve(null),
    review.orderId ? loadOrderSeasons(database, [review.orderId]).then((byOrder) => byOrder.get(review.orderId!) ?? null) : null,
  ]);

  return { review, customer, order, product, season };
}

export async function createManualReview(
  database: Database,
  input: {
    displayName: string;
    isAnonymous?: boolean;
    reviewerName?: string;
    rating: number;
    originalText: string;
    orderId?: string;
    productId?: string;
    verifiedBuyer?: boolean;
    acknowledgementSource?: string;
    publicationConsentNote?: string;
    actor: string;
  },
) {
  const { SHOP_ID } = env();
  const timestamp = now();
  const id = randomUUID();
  const hasAck = Boolean(input.acknowledgementSource);
  const isAnonymous = Boolean(input.isAnonymous);
  const reviewerName = input.reviewerName?.trim() || input.displayName.trim();
  return database.transaction(async (tx) => {
    const orderTerm = input.orderId?.trim();
    const association = orderTerm
      ? await resolveReviewAssociation(tx, NO_ASSOCIATION, { orderTerm, matchOrderContact: true, matchCustomerContact: true })
      : NO_ASSOCIATION;
    // A customer matched by contact is the starting basis for the shared verification rule only
    // when the customer has an order; a profile alone does not prove a purchase.
    const historicalMatch = !association.orderId && association.customerId !== null && await customerHasOrder(tx, association.customerId);
    const { verifiedBuyer, verificationType } = reviewVerification(
      { verifiedBuyer: false, orderId: null, customerId: association.customerId, verificationType: historicalMatch ? "HISTORICAL_MATCH" : "UNVERIFIED" },
      { verified: input.verifiedBuyer ?? Boolean(association.orderId || historicalMatch), orderId: association.orderId, customerId: association.customerId },
    );

    await tx.insert(reviews).values({
      id,
      shopId: SHOP_ID,
      ...association,
      productId: input.productId || null,
      displayName: input.displayName.trim(),
      reviewerName: reviewerName || null,
      isAnonymous,
      publicNameConsentAt: hasAck ? timestamp : null,
      publicNameConsentSource: input.acknowledgementSource || null,
      publicNameConsentNote: hasAck ? input.publicationConsentNote?.trim() || "Recorded during manual import." : null,
      publicNameConsentBy: input.actor,
      contact: null,
      rating: input.rating,
      originalText: input.originalText.trim(),
      displayText: null,
      source: "MANUAL_IMPORT",
      status: hasAck ? "PENDING" : "PENDING_CONFIRMATION",
      publicationAcknowledgement: hasAck,
      acknowledgementSource: input.acknowledgementSource || null,
      acknowledgedAt: hasAck ? timestamp : null,
      verifiedBuyer,
      verificationType,
      featured: false,
      moderationReason: null,
      rejectionReason: null,
      moderatedBy: null,
      moderatedAt: null,
      sellerReplyText: null,
      sellerRepliedAt: null,
      sellerRepliedBy: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor: input.actor,
      action: "review.manual_created",
      entityType: "review",
      entityId: id,
      detailsJson: JSON.stringify({ orderId: association.orderId, customerId: association.customerId, acknowledgementSource: input.acknowledgementSource ?? null }),
      createdAt: timestamp,
    });

    return (await tx.query.reviews.findFirst({ where: and(eq(reviews.id, id), eq(reviews.shopId, SHOP_ID)) }))!;
  });
}

type ReviewRow = typeof reviews.$inferSelect;
/** The `updatedAt` of the copy the person decided on. Any other one refuses the change (#1112). Every API route requires it. */
type ReadReview = { expectedUpdatedAt?: string };

const CONFLICT_FIELDS = [
  "status", "rejectionReason", "featured", "displayText", "sellerReplyText", "rating", "isAnonymous", "reviewerName", "displayName",
  "orderId", "customerId", "verifiedBuyer", "source", "acknowledgementSource", "publicationAcknowledgement",
] as const satisfies ReadonlyArray<keyof ReviewRow>;
/** The names of the fields a change gives another value. Audit entries are never deleted, so they never hold the words themselves (#742). */
const changedReviewFields = (current: ReviewRow, changes: Partial<ReviewRow>) => CONFLICT_FIELDS.filter((field) => changes[field] !== undefined && changes[field] !== current[field]);

/** Reads the review inside the transaction that changes it, and refuses when it is not the copy the person saw. */
async function readReviewToChange(database: ReviewDatabase, id: string, expectedUpdatedAt?: string) {
  const { SHOP_ID } = env();
  const current = await database.query.reviews.findFirst({ where: and(eq(reviews.id, id), eq(reviews.shopId, SHOP_ID)) });
  if (!current) throw new DomainError("NOT_FOUND", "Review not found", 404);
  if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== current.updatedAt) throw await reviewConflict(database, id, expectedUpdatedAt);
  // Always later than the last change, so two changes in one millisecond still give two versions.
  const timestamp = new Date(Math.max(Date.now(), (Date.parse(current.updatedAt) || 0) + 1)).toISOString();
  return { current, timestamp };
}

/** Who changed what since the copy was read. An audit entry has the same time as the version it made. */
async function reviewConflict(database: ReviewDatabase, id: string, since: string) {
  const { SHOP_ID } = env();
  const entries = await database
    .select({ actor: auditEntries.actor, detailsJson: auditEntries.detailsJson, createdAt: auditEntries.createdAt })
    .from(auditEntries)
    .where(and(eq(auditEntries.shopId, SHOP_ID), eq(auditEntries.entityType, "review"), eq(auditEntries.entityId, id), gt(auditEntries.createdAt, since)))
    .orderBy(desc(auditEntries.createdAt));
  const latest = entries.at(0);
  const person = latest && await database.query.users.findFirst({ columns: { displayName: true }, where: and(eq(users.shopId, SHOP_ID), eq(users.id, latest.actor)) });
  const detail: SettingsConflict = {
    // Entries from before #1112 do not all name their fields.
    changedFields: [...new Set(entries.flatMap(({ detailsJson }) => (JSON.parse(detailsJson) as { changedFields?: string[] }).changedFields ?? []))],
    updatedBy: person?.displayName ?? null,
    updatedAt: latest?.createdAt ?? null,
  };
  return new DomainError("STALE_VERSION", "This review changed elsewhere. Load the latest version and try again.", 409, undefined, detail);
}

type ReviewModerationInput = ReadReview & {
  id: string;
  status?: "APPROVED" | "REJECTED" | "HIDDEN" | "ARCHIVED";
  displayText?: string;
  reason?: string;
  rejectionReason?: "SPAM" | "PROFANITY" | "UNRELATED" | "COMPETITOR" | "OTHER";
  featured?: boolean;
  verifiedBuyer?: boolean;
  actor: string;
};

/** Moderates one review; the review, its audit entry, and the rating rollup commit together. */
export async function moderateReview(database: Database, input: ReviewModerationInput) {
  return database.transaction((tx) => applyReviewModeration(tx, input));
}

async function applyReviewModeration(database: ReviewDatabase, input: ReviewModerationInput) {
  const { SHOP_ID } = env();
  const { current, timestamp } = await readReviewToChange(database, input.id, input.expectedUpdatedAt);

  const targetStatus = input.status ?? current.status;

  if (targetStatus === "APPROVED" && !current.publicationAcknowledgement) {
    throw new DomainError("VALIDATION_ERROR", "Publication acknowledgement is required before approving", 422);
  }

  if (input.featured && targetStatus !== "APPROVED") {
    throw new DomainError("VALIDATION_ERROR", "Only approved reviews can be featured on homepage", 422);
  }

  const verification = input.verifiedBuyer === undefined
    ? { verifiedBuyer: current.verifiedBuyer, verificationType: current.verificationType }
    : reviewVerification(current, { verified: input.verifiedBuyer, orderId: current.orderId, customerId: current.customerId });
  const rejectionReason = targetStatus === "REJECTED" ? input.rejectionReason ?? current.rejectionReason ?? "OTHER" : null;
  const isFeatured = targetStatus === "APPROVED" ? (input.featured !== undefined ? Boolean(input.featured) : current.featured) : false;

  const changes = {
    status: targetStatus,
    displayText: input.displayText !== undefined ? input.displayText.trim() : current.displayText,
    moderationReason: input.reason?.trim() || current.moderationReason,
    rejectionReason,
    ...verification,
    moderatedBy: input.actor,
    moderatedAt: timestamp,
    featured: isFeatured,
    updatedAt: timestamp,
  };
  await database
    .update(reviews)
    .set(changes)
    .where(and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)));

  await database.insert(auditEntries).values({
    id: randomUUID(),
    shopId: SHOP_ID,
    actor: input.actor,
    action: `review.${targetStatus.toLowerCase()}`,
    entityType: "review",
    entityId: input.id,
    detailsJson: JSON.stringify({
      reason: input.reason ?? null,
      rejectionReason,
      featured: isFeatured,
      changedFields: changedReviewFields(current, changes),
    }),
    createdAt: timestamp,
  });

  await recalculateReviewRollup(database);

  return (await database.query.reviews.findFirst({ where: and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)) }))!;
}

export async function bulkModerateReviews(
  database: Database,
  input: {
    reviews: Array<ReadReview & { id: string }>;
    status: "APPROVED" | "REJECTED" | "HIDDEN" | "ARCHIVED";
    reason?: string;
    rejectionReason?: "SPAM" | "PROFANITY" | "UNRELATED" | "COMPETITOR" | "OTHER";
    actor: string;
  },
) {
  const selected = [...new Map(input.reviews.map((review) => [review.id, review])).values()];
  if (!selected.length || selected.length > 100) throw new DomainError("VALIDATION_ERROR", "Select between 1 and 100 reviews", 422);

  const updated = await database.transaction(async (transaction) => {
    const results = [];
    for (const { id, expectedUpdatedAt } of selected) {
      results.push(await applyReviewModeration(transaction, {
        id,
        expectedUpdatedAt,
        status: input.status,
        reason: input.reason,
        rejectionReason: input.rejectionReason,
        actor: input.actor,
      }));
    }
    return results;
  });

  return { items: updated, count: updated.length };
}

export async function replyToReview(
  database: Database,
  input: ReadReview & {
    id: string;
    replyText: string;
    actor: string;
  },
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const { current, timestamp } = await readReviewToChange(tx, input.id, input.expectedUpdatedAt);
    const replyText = input.replyText.trim();

    await tx
      .update(reviews)
      .set({
        sellerReplyText: replyText || null,
        sellerRepliedAt: replyText ? timestamp : null,
        sellerRepliedBy: replyText ? input.actor : null,
        updatedAt: timestamp,
      })
      .where(and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)));

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor: input.actor,
      action: "review.seller_replied",
      entityType: "review",
      entityId: input.id,
      detailsJson: JSON.stringify({ replied: Boolean(replyText), changedFields: changedReviewFields(current, { sellerReplyText: replyText || null }) }),
      createdAt: timestamp,
    });

    return (await tx.query.reviews.findFirst({ where: and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)) }))!;
  });
}

export async function confirmManualReview(
  database: Database,
  input: ReadReview & {
    id: string;
    source: string;
    note?: string;
    actor: string;
  },
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const { current, timestamp } = await readReviewToChange(tx, input.id, input.expectedUpdatedAt);
    const changes = {
      publicationAcknowledgement: true,
      acknowledgementSource: input.source,
      acknowledgedAt: timestamp,
      status: current.status === "PENDING_CONFIRMATION" ? "PENDING" as const : current.status,
      moderationReason: input.note?.trim() || current.moderationReason,
      updatedAt: timestamp,
    };
    await tx
      .update(reviews)
      .set(changes)
      .where(and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)));

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor: input.actor,
      action: "review.publication_confirmed",
      entityType: "review",
      entityId: input.id,
      detailsJson: JSON.stringify({ source: input.source, note: input.note ?? null, changedFields: changedReviewFields(current, changes) }),
      createdAt: timestamp,
    });

    return (await tx.query.reviews.findFirst({ where: and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)) }))!;
  });
}

export async function getReviewsVisibility(database: Database) {
  const { SHOP_ID } = env();
  const shop = await database.query.shops.findFirst({ where: eq(shops.id, SHOP_ID) });
  return Boolean(shop?.reviewsVisible);
}

type ReviewAssociation = Pick<typeof reviews.$inferSelect, "orderId" | "customerId" | "fulfillmentDate">;
const NO_ASSOCIATION: ReviewAssociation = { orderId: null, customerId: null, fulfillmentDate: null };

/**
 * The strong identifier in a contact a reviewer or staff entered: a phone number, an email, or a
 * numeric Facebook account ID. Names and other Facebook values never match automatically.
 */
function reviewContactIdentity(term: string) {
  if (term.includes("@")) {
    const email = normalizeEmail(term);
    return email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? { mobile: null, email, facebookProfile: null } : null;
  }
  if (/^[+\d\s().-]+$/.test(term)) {
    try {
      return { mobile: normalizeMobile(term), email: null, facebookProfile: null };
    } catch {
      return null;
    }
  }
  return stableFacebookId(term) ? { mobile: null, email: null, facebookProfile: term } : null;
}

/**
 * Finds the order a term names. An exact order ID or reference resolves directly. A contact
 * resolves only when it matches exactly one order; several matches need staff to choose by
 * reference. Orders of anonymized profiles keep their snapshot but never match a contact.
 */
async function findReviewOrder(database: ReviewDatabase, term: string, matchContact: boolean) {
  const { SHOP_ID } = env();
  const exact = await database.query.orders.findFirst({
    where: and(
      eq(orders.shopId, SHOP_ID),
      or(eq(orders.id, term), eq(orders.publicReference, term), eq(orders.publicReference, term.replace(/^#/, ""))),
    ),
  });
  const identity = matchContact && !exact ? reviewContactIdentity(term) : null;
  if (!identity) return exact;

  const facebookId = stableFacebookId(identity.facebookProfile);
  const rows = await database
    .select({ order: orders, customerId: customers.id, customerMobile: customers.mobile })
    .from(orders)
    .leftJoin(customers, and(eq(customers.id, orders.customerId), eq(customers.shopId, orders.shopId)))
    .where(and(
      eq(orders.shopId, SHOP_ID),
      identity.mobile ? or(eq(orders.mobile, identity.mobile), eq(orders.mobile, term))
        : identity.email ? sql`lower(trim(${orders.email})) = ${identity.email}`
          : isNotNull(orders.facebookProfile),
    ));
  const candidates = rows.filter((row) =>
    (!facebookId || stableFacebookId(row.order.facebookProfile) === facebookId) &&
    (!row.order.customerId || isCustomerLinkEligible(row.customerId ? { mobile: row.customerMobile } : undefined)));
  if (candidates.length > 1) {
    throw new DomainError("REVIEW_ORDER_AMBIGUOUS", "Several orders match this contact. Enter the order reference to choose one.", 409, { orderId: "AMBIGUOUS" });
  }
  return candidates[0]?.order;
}

/** Whether the customer has an order in this shop, the evidence a contact match needs to verify a buyer. */
async function customerHasOrder(database: ReviewDatabase, customerId: string) {
  const { SHOP_ID } = env();
  return Boolean(await database.query.orders.findFirst({
    columns: { id: true },
    where: and(eq(orders.shopId, SHOP_ID), eq(orders.customerId, customerId)),
  }));
}

/**
 * Resolves the order and customer a review should reference. Creation, editing, and identity
 * linking share these rules: shop isolation, known orders, unambiguous contact matches, no order
 * awaiting customer identity resolution, eligible customers, and matching customer/order pairs.
 * With matchCustomerContact, a term that names no order may name one customer by a strong
 * identifier through the shared CRM identity lookup.
 */
async function resolveReviewAssociation(
  database: ReviewDatabase,
  review: ReviewAssociation,
  input: { orderTerm?: string; customerId?: string; matchOrderContact?: boolean; matchCustomerContact?: boolean },
): Promise<ReviewAssociation> {
  const { SHOP_ID } = env();
  const orderTerm = input.orderTerm?.trim();
  const order = orderTerm
    ? await findReviewOrder(database, orderTerm, Boolean(input.matchOrderContact))
    : input.orderTerm === undefined && review.orderId
      ? await database.query.orders.findFirst({ where: and(eq(orders.id, review.orderId), eq(orders.shopId, SHOP_ID)) })
      : undefined;
  let contactCustomerId: string | null = null;
  if (orderTerm && !order) {
    const identity = input.matchCustomerContact ? reviewContactIdentity(orderTerm) : null;
    const lookup = identity ? await lookupCustomerIdentity(database, { shopId: SHOP_ID, ...identity }) : null;
    if (lookup?.kind === "CONFLICT") {
      throw new DomainError("CUSTOMER_IDENTITY_AMBIGUOUS", "The contact matches more than one customer. Link the review to the right customer.", 409);
    }
    if (lookup?.kind !== "MATCH") {
      throw new DomainError("NOT_FOUND", input.matchCustomerContact
        ? "No order or customer matches this reference or contact. Check the order reference (e.g. H-A1B2C), phone number, email, or numeric Facebook profile URL, or leave it blank."
        : "Order not found", 404);
    }
    contactCustomerId = lookup.customer.id;
  }

  const orderChanged = Boolean(order) && order!.id !== review.orderId;
  // A newly linked order brings its own customer unless staff chose one explicitly.
  const explicitCustomerId = input.customerId?.trim() || contactCustomerId;
  const customerId = explicitCustomerId ?? ((orderChanged && order!.customerId) || review.customerId || order?.customerId || null);
  const associationChanged = Boolean(explicitCustomerId) || orderChanged || customerId !== review.customerId;
  // Either side of a link to an order awaiting identity resolution may change only after staff resolve it.
  // Unchanged historical links are preserved during unrelated edits.
  if (order && (orderChanged || customerId !== review.customerId)) {
    const pending = await database.query.orderCustomerIdentityReviews.findFirst({
      where: and(
        eq(orderCustomerIdentityReviews.shopId, SHOP_ID),
        eq(orderCustomerIdentityReviews.orderId, order!.id),
        eq(orderCustomerIdentityReviews.status, "PENDING"),
      ),
    });
    if (pending) {
      throw new DomainError("CUSTOMER_IDENTITY_PENDING", "Resolve the order's customer identity before linking a review to it.", 409);
    }
  }

  if (customerId && associationChanged) {
    const customer = await database.query.customers.findFirst({
      where: and(eq(customers.id, customerId), eq(customers.shopId, SHOP_ID)),
    });
    if (!isCustomerLinkEligible(customer)) throw new DomainError("NOT_FOUND", "Customer not found", 404);
    if (order?.customerId && order.customerId !== customerId) {
      throw new DomainError("VALIDATION_ERROR", "The order belongs to a different customer.", 422, { customerId: "The order belongs to a different customer." });
    }
  }

  // An order supplies the fulfillment date; removing that order removes its date, while a date
  // recorded without an order (historical import) stays.
  const fulfillmentDate = order ? order.fulfillmentDate : review.orderId ? null : review.fulfillmentDate;
  return { orderId: order?.id ?? null, customerId, fulfillmentDate };
}

type ReviewVerificationType = (typeof reviews.$inferSelect)["verificationType"];

/**
 * Buyer verification for every staff workflow (manual creation, editing, moderation, linking):
 * verification needs a linked order or customer as evidence; an order proves DIGITAL_ORDER;
 * verification without an order keeps an earlier non-order basis for the same customer or
 * becomes STAFF_MANUAL; an unverified review carries no verification basis. A review that was
 * verified without any link before this rule keeps that state through unrelated changes.
 */
function reviewVerification(
  current: { verifiedBuyer: boolean; orderId: string | null; customerId: string | null; verificationType: ReviewVerificationType },
  next: { verified: boolean; orderId: string | null; customerId: string | null },
): { verifiedBuyer: boolean; verificationType: ReviewVerificationType } {
  if (!next.verified) return { verifiedBuyer: false, verificationType: "UNVERIFIED" };
  if (next.orderId) return { verifiedBuyer: true, verificationType: "DIGITAL_ORDER" };
  if (!next.customerId) {
    const unchangedWithoutEvidence = current.verifiedBuyer && !current.orderId && !current.customerId;
    if (!unchangedWithoutEvidence) {
      throw new DomainError("VALIDATION_ERROR", "Link an order or customer before marking the review as a verified buyer.", 422, { verifiedBuyer: "EVIDENCE_REQUIRED" });
    }
    return { verifiedBuyer: true, verificationType: current.verificationType };
  }
  const basisUnchanged = !current.orderId && current.customerId === next.customerId
    && (current.verificationType === "HISTORICAL_MATCH" || current.verificationType === "STAFF_MANUAL");
  return { verifiedBuyer: true, verificationType: basisUnchanged ? current.verificationType : "STAFF_MANUAL" };
}

export async function linkReviewToCustomerOrOrder(
  database: Database,
  input: ReadReview & {
    reviewId: string;
    orderId?: string;
    customerId?: string;
    verifiedBuyer?: boolean;
    actor: string;
  },
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const { current: review, timestamp } = await readReviewToChange(tx, input.reviewId, input.expectedUpdatedAt);

    const { orderId: targetOrderId, customerId: targetCustomerId, fulfillmentDate } = await resolveReviewAssociation(tx, review, { orderTerm: input.orderId?.trim() || undefined, customerId: input.customerId });
    const { verifiedBuyer: verified, verificationType } = reviewVerification(review, {
      verified: input.verifiedBuyer ?? Boolean(targetOrderId || targetCustomerId), orderId: targetOrderId, customerId: targetCustomerId,
    });
    const changes = { orderId: targetOrderId, customerId: targetCustomerId, fulfillmentDate, verifiedBuyer: verified, verificationType, updatedAt: timestamp };

    // Linking changes only the review. Customer profile changes belong to the CRM workflows (#519).
    await tx
      .update(reviews)
      .set(changes)
      .where(and(eq(reviews.id, input.reviewId), eq(reviews.shopId, SHOP_ID)));

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor: input.actor,
      action: "review.identity_linked",
      entityType: "review",
      entityId: input.reviewId,
      detailsJson: JSON.stringify({ orderId: targetOrderId, customerId: targetCustomerId, verifiedBuyer: verified, verificationType, changedFields: changedReviewFields(review, changes) }),
      createdAt: timestamp,
    });

    return (await tx.query.reviews.findFirst({ where: and(eq(reviews.id, input.reviewId), eq(reviews.shopId, SHOP_ID)) }))!;
  });
}

type ReviewPublicationIdentityInput = { isAnonymous: boolean; reviewerName?: string; consentSource: string; consentNote: string };

/**
 * Edits a review's content and association, optionally together with its publication identity.
 * Everything, including moderation, consent, audits, and the rating rollup, commits in one
 * transaction, so a rejected order association leaves the review unchanged.
 */
export async function updateFullReview(
  database: Database,
  input: ReadReview & {
    id: string;
    displayName?: string;
    rating?: number;
    source?: "PUBLIC_FORM" | "MANUAL_IMPORT";
    acknowledgementSource?: string;
    displayText?: string;
    orderId?: string;
    verifiedBuyer?: boolean;
    publicationIdentity?: ReviewPublicationIdentityInput;
    actor: string;
  },
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const { publicationIdentity, actor, id, expectedUpdatedAt, ...fields } = input;
    if (publicationIdentity) {
      const identityResult = await applyReviewPublicationIdentity(tx, { id, actor, expectedUpdatedAt, ...publicationIdentity });
      if (Object.values(fields).every((value) => value === undefined)) return identityResult;
    }

    // The name was checked and changed above, so the copy the person saw is one version older by now.
    const { current, timestamp } = await readReviewToChange(tx, id, publicationIdentity ? undefined : expectedUpdatedAt);
    const payload: Partial<ReviewRow> = { updatedAt: timestamp };

    if (input.displayName && input.displayName.trim().length >= 2) {
      payload.displayName = input.displayName.trim();
    }
    if (input.rating && Number.isInteger(input.rating) && input.rating >= 1 && input.rating <= 5) {
      payload.rating = input.rating;
    }
    if (input.source) payload.source = input.source;
    if (input.acknowledgementSource !== undefined) payload.acknowledgementSource = input.acknowledgementSource?.trim() || null;
    if (input.displayText !== undefined) payload.displayText = input.displayText ? input.displayText.trim() : null;

    const association = input.orderId !== undefined
      ? await resolveReviewAssociation(tx, current, { orderTerm: input.orderId, matchOrderContact: true })
      : { orderId: current.orderId, customerId: current.customerId, fulfillmentDate: current.fulfillmentDate };
    const verification = reviewVerification(current, {
      verified: input.verifiedBuyer ?? current.verifiedBuyer, orderId: association.orderId, customerId: association.customerId,
    });
    Object.assign(payload, association, verification);

    await tx.update(reviews).set(payload).where(and(eq(reviews.id, id), eq(reviews.shopId, SHOP_ID)));

    // Without the name and the text: `changedFields` says that they changed.
    const details = Object.fromEntries(Object.entries(payload).filter(([field]) => field !== "displayName" && field !== "displayText"));
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor,
      action: "review.updated",
      entityType: "review",
      entityId: id,
      detailsJson: JSON.stringify({ ...details, changedFields: changedReviewFields(current, payload) }),
      createdAt: timestamp,
    });

    await recalculateReviewRollup(tx);

    return (await tx.query.reviews.findFirst({ where: and(eq(reviews.id, id), eq(reviews.shopId, SHOP_ID)) }))!;
  });
}

export async function deleteReview(
  database: Database,
  input: ReadReview & {
    id: string;
    actor: string;
  },
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const { current, timestamp } = await readReviewToChange(tx, input.id, input.expectedUpdatedAt);

    await tx.delete(reviews).where(and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)));

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor: input.actor,
      action: "review.deleted",
      entityType: "review",
      entityId: input.id,
      detailsJson: JSON.stringify({ rating: current.rating }),
      createdAt: timestamp,
    });

    await recalculateReviewRollup(tx);

    return { id: input.id, deleted: true };
  });
}

export async function updateReviewPublicationIdentity(
  database: Database,
  input: ReviewPublicationIdentityInput & ReadReview & { id: string; actor: string },
) {
  return database.transaction((tx) => applyReviewPublicationIdentity(tx, input));
}

async function applyReviewPublicationIdentity(
  database: ReviewDatabase,
  input: ReviewPublicationIdentityInput & ReadReview & { id: string; actor: string },
) {
  const { SHOP_ID } = env();
  const { current, timestamp } = await readReviewToChange(database, input.id, input.expectedUpdatedAt);

  const reviewerName = input.reviewerName?.trim() || "";
  if (!input.isAnonymous && reviewerName.length < 2) {
    throw new DomainError("VALIDATION_ERROR", "A public reviewer name is required", 422, { reviewerName: "REQUIRED" });
  }
  if (!input.consentSource.trim() || input.consentNote.trim().length < 2) {
    throw new DomainError("VALIDATION_ERROR", "Consent source and note are required", 422);
  }

  const currentReviewerName = current.reviewerName || current.displayName;
  const publicNameChanged = !input.isAnonymous && reviewerName !== currentReviewerName;
  const requiresRemoderation = (current.isAnonymous && !input.isAnonymous) || publicNameChanged;
  const nextStatus = requiresRemoderation ? "PENDING_CONFIRMATION" : current.status;
  const changes = {
    isAnonymous: input.isAnonymous,
    reviewerName: reviewerName || current.reviewerName || current.displayName,
    displayName: input.isAnonymous ? current.displayName : reviewerName,
    publicNameConsentAt: timestamp,
    publicNameConsentSource: input.consentSource.trim(),
    publicNameConsentNote: input.consentNote.trim(),
    publicNameConsentBy: input.actor,
    status: nextStatus,
    featured: nextStatus === "PENDING_CONFIRMATION" ? false : current.featured,
    updatedAt: timestamp,
  };
  await database.update(reviews).set(changes).where(and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)));

  await database.insert(auditEntries).values({
    id: randomUUID(), shopId: SHOP_ID, actor: input.actor, action: "review.publication_identity_changed",
    entityType: "review", entityId: input.id,
    detailsJson: JSON.stringify({ fromAnonymous: current.isAnonymous, toAnonymous: input.isAnonymous, status: nextStatus, changedFields: changedReviewFields(current, changes) }),
    createdAt: timestamp,
  });
  if (nextStatus !== current.status) await recalculateReviewRollup(database);
  return (await database.query.reviews.findFirst({ where: and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)) }))!;
}
