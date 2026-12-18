import { randomUUID } from "node:crypto";
import { and, desc, eq, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customers, harvestSeasons, orderCustomerIdentityReviews, orders, products, reviews, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { DomainError } from "./errors";
import { normalizeEmail, normalizeMobile } from "./order-input";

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
  const timestamp = now();
  const id = randomUUID();

  let orderId: string | null = null;
  let customerId: string | null = null;
  let verifiedBuyer = false;
  let verificationType: "DIGITAL_ORDER" | "HISTORICAL_MATCH" | "STAFF_MANUAL" | "UNVERIFIED" = "UNVERIFIED";

  if (input.contact && input.contact.trim().length > 2) {
    const queryTerm = input.contact.trim();
    const cleanRef = queryTerm.replace(/^#/, "");

    let normalizedMobile: string | null = null;
    try {
      normalizedMobile = normalizeMobile(queryTerm);
    } catch {
      /* ignore invalid phone format for general search */
    }
    const normalizedEmail = normalizeEmail(queryTerm);

    // 1. Search orders by publicReference, mobile, email, or facebookProfile
    const orderMatch = await database.query.orders.findFirst({
      where: and(
        eq(orders.shopId, SHOP_ID),
        or(
          eq(orders.publicReference, queryTerm),
          eq(orders.publicReference, cleanRef),
          eq(orders.mobile, queryTerm),
          normalizedMobile ? eq(orders.mobile, normalizedMobile) : undefined,
          eq(orders.email, queryTerm),
          normalizedEmail ? eq(orders.email, normalizedEmail) : undefined,
          eq(orders.facebookProfile, queryTerm),
        ),
      ),
    });

    if (orderMatch) {
      orderId = orderMatch.id;
      customerId = orderMatch.customerId || null;
      verifiedBuyer = true;
      verificationType = "DIGITAL_ORDER";
    } else {
      // 2. Search customers by mobile, email, facebookProfile, or name
      const custMatch = await database.query.customers.findFirst({
        where: and(
          eq(customers.shopId, SHOP_ID),
          or(
            eq(customers.mobile, queryTerm),
            normalizedMobile ? eq(customers.mobile, normalizedMobile) : undefined,
            eq(customers.email, queryTerm),
            normalizedEmail ? eq(customers.email, normalizedEmail) : undefined,
            eq(customers.facebookProfile, queryTerm),
            eq(customers.name, queryTerm),
          ),
        ),
      });

      if (custMatch) {
        customerId = custMatch.id;
        verifiedBuyer = true;
        verificationType = "HISTORICAL_MATCH";
      } else {
        // 3. Auto-create Customer in CRM if contact looks like valid Phone, Email, or FB profile
        const isEmail = Boolean(normalizedEmail && queryTerm.includes("@"));
        const isPhone = Boolean(normalizedMobile);
        const isFb = queryTerm.includes("facebook.com/") || queryTerm.startsWith("@");

        if ((isEmail || isPhone || isFb) && input.crmConsent) {
          const newCustomerId = randomUUID();
          await database.insert(customers).values({
            id: newCustomerId,
            shopId: SHOP_ID,
            name: displayName || "Anonymous customer",
            mobile: normalizedMobile,
            email: isEmail ? normalizedEmail : null,
            facebookProfile: isFb ? queryTerm : null,
            matchStatus: "ACTIVE",
            notes: "Auto-created from storefront review submission.",
            createdAt: timestamp,
            updatedAt: timestamp,
          });

          customerId = newCustomerId;
          verifiedBuyer = true;
          verificationType = "HISTORICAL_MATCH";
        }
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
    verifiedBuyer,
    verificationType,
    featured: false,
    featuredUntil: null,
    moderationReason: null,
    rejectionReason: null,
    moderatedBy: null,
    moderatedAt: null,
    sellerReplyText: null,
    sellerRepliedAt: null,
    sellerRepliedBy: null,
    productId: input.productId || null,
    customerId,
    orderId,
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  return { id, status: "PENDING" as const, verifiedBuyer, verificationType, isAnonymous };
}

export async function listManagerReviews(database: Database) {
  const { SHOP_ID } = env();
  return database
    .select()
    .from(reviews)
    .where(eq(reviews.shopId, SHOP_ID))
    .orderBy(sql`COALESCE(${reviews.fulfillmentDate}, ${reviews.createdAt}) DESC`);
}

export async function getManagerReviewDetail(database: Database, reviewId: string) {
  const { SHOP_ID } = env();
  const review = await database.query.reviews.findFirst({
    where: and(eq(reviews.id, reviewId), eq(reviews.shopId, SHOP_ID)),
  });
  if (!review) throw new DomainError("NOT_FOUND", "Review not found", 404);

  const [customer, order, product, season] = await Promise.all([
    review.customerId
      ? database.query.customers.findFirst({ where: and(eq(customers.id, review.customerId), eq(customers.shopId, SHOP_ID)) })
      : Promise.resolve(null),
    review.orderId
      ? database.query.orders.findFirst({ where: and(eq(orders.id, review.orderId), eq(orders.shopId, SHOP_ID)) })
      : Promise.resolve(null),
    review.productId
      ? database.query.products.findFirst({ where: and(eq(products.id, review.productId), eq(products.shopId, SHOP_ID)) })
      : Promise.resolve(null),
    review.orderId
      ? database
          .select({ season: harvestSeasons })
          .from(orders)
          .leftJoin(harvestSeasons, eq(harvestSeasons.id, orders.seasonId))
          .where(and(eq(orders.id, review.orderId), eq(orders.shopId, SHOP_ID)))
          .then((rows) => rows[0]?.season ?? null)
      : Promise.resolve(null),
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

  let matchedOrderId: string | null = null;
  let matchedCustomerId: string | null = null;
  let verificationType: "DIGITAL_ORDER" | "HISTORICAL_MATCH" | "STAFF_MANUAL" | "UNVERIFIED" = "UNVERIFIED";

  if (input.orderId && input.orderId.trim()) {
    const queryTerm = input.orderId.trim();
    const cleanRef = queryTerm.replace(/^#/, "");

    const orderMatch = await database.query.orders.findFirst({
      where: and(
        eq(orders.shopId, SHOP_ID),
        or(
          eq(orders.id, queryTerm),
          eq(orders.publicReference, queryTerm),
          eq(orders.publicReference, cleanRef),
          eq(orders.mobile, queryTerm),
          eq(orders.email, queryTerm),
          eq(orders.facebookProfile, queryTerm),
        ),
      ),
    });

    if (orderMatch) {
      matchedOrderId = orderMatch.id;
      matchedCustomerId = orderMatch.customerId || null;
      verificationType = "DIGITAL_ORDER";
    } else {
      const custMatch = await database.query.customers.findFirst({
        where: and(
          eq(customers.shopId, SHOP_ID),
          or(
            eq(customers.mobile, queryTerm),
            eq(customers.email, queryTerm),
            eq(customers.facebookProfile, queryTerm),
            eq(customers.name, queryTerm),
          ),
        ),
      });

      if (custMatch) {
        matchedCustomerId = custMatch.id;
        verificationType = "HISTORICAL_MATCH";
      } else {
        throw new DomainError(
          "NOT_FOUND",
          `No order or customer matching "${queryTerm}" was found. Please check the Order Reference (e.g. H-A1B2C), Facebook profile, phone number, or leave blank.`,
          404,
        );
      }
    }
  }

  const hasAck = Boolean(input.acknowledgementSource);
  // The contact match is the new review's starting basis for the shared verification rule.
  const { verifiedBuyer, verificationType: finalVerificationType } = reviewVerification(
    { verifiedBuyer: false, orderId: null, customerId: matchedCustomerId, verificationType },
    { verified: input.verifiedBuyer ?? Boolean(matchedOrderId || matchedCustomerId), orderId: matchedOrderId, customerId: matchedCustomerId },
  );

  const isAnonymous = Boolean(input.isAnonymous);
  const reviewerName = input.reviewerName?.trim() || input.displayName.trim();
  return database.transaction(async (tx) => {
    await tx.insert(reviews).values({
      id,
      shopId: SHOP_ID,
      customerId: matchedCustomerId,
      orderId: matchedOrderId,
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
      verificationType: finalVerificationType,
      featured: false,
      featuredUntil: null,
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
      detailsJson: JSON.stringify({ orderId: input.orderId ?? null, acknowledgementSource: input.acknowledgementSource ?? null }),
      createdAt: timestamp,
    });

    return (await tx.query.reviews.findFirst({ where: and(eq(reviews.id, id), eq(reviews.shopId, SHOP_ID)) }))!;
  });
}

type ReviewModerationInput = {
  id: string;
  status?: "APPROVED" | "REJECTED" | "HIDDEN" | "ARCHIVED";
  displayText?: string;
  reason?: string;
  rejectionReason?: "SPAM" | "PROFANITY" | "UNRELATED" | "COMPETITOR" | "OTHER";
  featured?: boolean;
  featuredUntil?: string;
  verifiedBuyer?: boolean;
  actor: string;
};

/** Moderates one review; the review, its audit entry, and the rating rollup commit together. */
export async function moderateReview(database: Database, input: ReviewModerationInput) {
  return database.transaction((tx) => applyReviewModeration(tx, input));
}

async function applyReviewModeration(database: ReviewDatabase, input: ReviewModerationInput) {
  const { SHOP_ID } = env();
  const current = await database.query.reviews.findFirst({
    where: and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)),
  });

  if (!current) throw new DomainError("NOT_FOUND", "Review not found", 404);

  const targetStatus = input.status ?? current.status;

  if (targetStatus === "APPROVED" && !current.publicationAcknowledgement) {
    throw new DomainError("VALIDATION_ERROR", "Publication acknowledgement is required before approving", 422);
  }

  if (input.featured && targetStatus !== "APPROVED") {
    throw new DomainError("VALIDATION_ERROR", "Only approved reviews can be featured on homepage", 422);
  }

  const timestamp = now();
  const verification = input.verifiedBuyer === undefined
    ? { verifiedBuyer: current.verifiedBuyer, verificationType: current.verificationType }
    : reviewVerification(current, { verified: input.verifiedBuyer, orderId: current.orderId, customerId: current.customerId });
  const isFeatured = targetStatus === "APPROVED" ? (input.featured !== undefined ? Boolean(input.featured) : current.featured) : false;
  const featuredUntil = targetStatus === "APPROVED" ? (input.featuredUntil !== undefined ? input.featuredUntil || null : current.featuredUntil) : null;

  await database
    .update(reviews)
    .set({
      status: targetStatus,
      displayText: input.displayText !== undefined ? input.displayText.trim() : current.displayText,
      moderationReason: input.reason?.trim() || current.moderationReason,
      rejectionReason: targetStatus === "REJECTED" ? input.rejectionReason || "OTHER" : null,
      ...verification,
      moderatedBy: input.actor,
      moderatedAt: timestamp,
      featured: isFeatured,
      featuredUntil,
      updatedAt: timestamp,
    })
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
      rejectionReason: input.rejectionReason ?? null,
      featured: isFeatured,
    }),
    createdAt: timestamp,
  });

  await recalculateReviewRollup(database);

  return (await database.query.reviews.findFirst({ where: and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)) }))!;
}

export async function bulkModerateReviews(
  database: Database,
  input: {
    ids: string[];
    status: "APPROVED" | "REJECTED" | "HIDDEN" | "ARCHIVED";
    reason?: string;
    rejectionReason?: "SPAM" | "PROFANITY" | "UNRELATED" | "COMPETITOR" | "OTHER";
    actor: string;
  },
) {
  const ids = [...new Set(input.ids)];
  if (!ids.length || ids.length > 100) throw new DomainError("VALIDATION_ERROR", "Select between 1 and 100 reviews", 422);

  const updated = await database.transaction(async (transaction) => {
    const results = [];
    for (const id of ids) {
      results.push(await applyReviewModeration(transaction, {
        id,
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
  input: {
    id: string;
    replyText: string;
    actor: string;
  },
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const current = await tx.query.reviews.findFirst({
      where: and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)),
    });

    if (!current) throw new DomainError("NOT_FOUND", "Review not found", 404);

    const timestamp = now();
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
      detailsJson: JSON.stringify({ replyText: replyText ? replyText.substring(0, 100) : null }),
      createdAt: timestamp,
    });

    return (await tx.query.reviews.findFirst({ where: and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)) }))!;
  });
}

export async function confirmManualReview(
  database: Database,
  input: {
    id: string;
    source: string;
    note?: string;
    actor: string;
  },
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const current = await tx.query.reviews.findFirst({
      where: and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)),
    });
    if (!current) throw new DomainError("NOT_FOUND", "Review not found", 404);

    const timestamp = now();
    await tx
      .update(reviews)
      .set({
        publicationAcknowledgement: true,
        acknowledgementSource: input.source,
        acknowledgedAt: timestamp,
        status: current.status === "PENDING_CONFIRMATION" ? "PENDING" : current.status,
        moderationReason: input.note?.trim() || current.moderationReason,
        updatedAt: timestamp,
      })
      .where(and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)));

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor: input.actor,
      action: "review.publication_confirmed",
      entityType: "review",
      entityId: input.id,
      detailsJson: JSON.stringify({ source: input.source, note: input.note ?? null }),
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

export async function setReviewsVisibility(database: Database, visible: boolean) {
  const { SHOP_ID } = env();
  await database.update(shops).set({ reviewsVisible: visible }).where(eq(shops.id, SHOP_ID));
  return visible;
}

/**
 * Resolves the order and customer a review should reference. Editing and identity
 * linking share these rules: shop isolation, known orders, no order awaiting customer
 * identity resolution, eligible customers, and matching customer/order pairs.
 */
async function resolveReviewAssociation(
  database: ReviewDatabase,
  review: typeof reviews.$inferSelect,
  input: { orderTerm?: string; customerId?: string; matchOrderContact?: boolean },
) {
  const { SHOP_ID } = env();
  const orderTerm = input.orderTerm?.trim();
  const order = orderTerm
    ? await database.query.orders.findFirst({
      where: and(
        eq(orders.shopId, SHOP_ID),
        or(
          eq(orders.id, orderTerm),
          eq(orders.publicReference, orderTerm),
          eq(orders.publicReference, orderTerm.replace(/^#/, "")),
          ...(input.matchOrderContact ? [eq(orders.mobile, orderTerm), eq(orders.email, orderTerm)] : []),
        ),
      ),
    })
    : input.orderTerm === undefined && review.orderId
      ? await database.query.orders.findFirst({ where: and(eq(orders.id, review.orderId), eq(orders.shopId, SHOP_ID)) })
      : undefined;
  if (orderTerm && !order) throw new DomainError("NOT_FOUND", "Order not found", 404);

  const orderChanged = Boolean(order) && order!.id !== review.orderId;
  // A newly linked order brings its own customer unless staff chose one explicitly.
  const explicitCustomerId = input.customerId?.trim() || null;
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
  input: {
    reviewId: string;
    orderId?: string;
    customerId?: string;
    verifiedBuyer?: boolean;
    actor: string;
  },
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const review = await tx.query.reviews.findFirst({
      where: and(eq(reviews.id, input.reviewId), eq(reviews.shopId, SHOP_ID)),
    });
    if (!review) throw new DomainError("NOT_FOUND", "Review not found", 404);

    const { orderId: targetOrderId, customerId: targetCustomerId, fulfillmentDate } = await resolveReviewAssociation(tx, review, { orderTerm: input.orderId?.trim() || undefined, customerId: input.customerId });
    const { verifiedBuyer: verified, verificationType } = reviewVerification(review, {
      verified: input.verifiedBuyer ?? Boolean(targetOrderId || targetCustomerId), orderId: targetOrderId, customerId: targetCustomerId,
    });
    const timestamp = now();

    // Linking changes only the review. Customer profile changes belong to the CRM workflows (#519).
    await tx
      .update(reviews)
      .set({ orderId: targetOrderId, customerId: targetCustomerId, fulfillmentDate, verifiedBuyer: verified, verificationType, updatedAt: timestamp })
      .where(and(eq(reviews.id, input.reviewId), eq(reviews.shopId, SHOP_ID)));

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor: input.actor,
      action: "review.identity_linked",
      entityType: "review",
      entityId: input.reviewId,
      detailsJson: JSON.stringify({ orderId: targetOrderId, customerId: targetCustomerId, verifiedBuyer: verified, verificationType }),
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
  input: {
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
    const { publicationIdentity, actor, id, ...fields } = input;
    if (publicationIdentity) {
      const identityResult = await applyReviewPublicationIdentity(tx, { id, actor, ...publicationIdentity });
      if (Object.values(fields).every((value) => value === undefined)) return identityResult;
    }

    const current = await tx.query.reviews.findFirst({
      where: and(eq(reviews.id, id), eq(reviews.shopId, SHOP_ID)),
    });
    if (!current) throw new DomainError("NOT_FOUND", "Review not found", 404);

    const timestamp = now();
    const payload: Record<string, unknown> = { updatedAt: timestamp };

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

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor,
      action: "review.updated",
      entityType: "review",
      entityId: id,
      detailsJson: JSON.stringify(payload),
      createdAt: timestamp,
    });

    await recalculateReviewRollup(tx);

    return (await tx.query.reviews.findFirst({ where: and(eq(reviews.id, id), eq(reviews.shopId, SHOP_ID)) }))!;
  });
}

export async function deleteReview(
  database: Database,
  input: {
    id: string;
    actor: string;
  },
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const current = await tx.query.reviews.findFirst({
      where: and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)),
    });

    if (!current) throw new DomainError("NOT_FOUND", "Review not found", 404);

    const timestamp = now();

    await tx.delete(reviews).where(and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)));

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor: input.actor,
      action: "review.deleted",
      entityType: "review",
      entityId: input.id,
      detailsJson: JSON.stringify({ displayName: current.displayName, rating: current.rating }),
      createdAt: timestamp,
    });

    await recalculateReviewRollup(tx);

    return { id: input.id, deleted: true };
  });
}

export async function updateReviewPublicationIdentity(
  database: Database,
  input: ReviewPublicationIdentityInput & { id: string; actor: string },
) {
  return database.transaction((tx) => applyReviewPublicationIdentity(tx, input));
}

async function applyReviewPublicationIdentity(
  database: ReviewDatabase,
  input: ReviewPublicationIdentityInput & { id: string; actor: string },
) {
  const { SHOP_ID } = env();
  const current = await database.query.reviews.findFirst({ where: and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)) });
  if (!current) throw new DomainError("NOT_FOUND", "Review not found", 404);

  const reviewerName = input.reviewerName?.trim() || "";
  if (!input.isAnonymous && reviewerName.length < 2) {
    throw new DomainError("VALIDATION_ERROR", "A public reviewer name is required", 422, { reviewerName: "REQUIRED" });
  }
  if (!input.consentSource.trim() || input.consentNote.trim().length < 2) {
    throw new DomainError("VALIDATION_ERROR", "Consent source and note are required", 422);
  }

  const timestamp = now();
  const currentReviewerName = current.reviewerName || current.displayName;
  const publicNameChanged = !input.isAnonymous && reviewerName !== currentReviewerName;
  const requiresRemoderation = (current.isAnonymous && !input.isAnonymous) || publicNameChanged;
  const nextStatus = requiresRemoderation ? "PENDING_CONFIRMATION" : current.status;
  await database.update(reviews).set({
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
  }).where(and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)));

  await database.insert(auditEntries).values({
    id: randomUUID(), shopId: SHOP_ID, actor: input.actor, action: "review.publication_identity_changed",
    entityType: "review", entityId: input.id,
    detailsJson: JSON.stringify({ fromAnonymous: current.isAnonymous, toAnonymous: input.isAnonymous, status: nextStatus }),
    createdAt: timestamp,
  });
  if (nextStatus !== current.status) await recalculateReviewRollup(database);
  return (await database.query.reviews.findFirst({ where: and(eq(reviews.id, input.id), eq(reviews.shopId, SHOP_ID)) }))!;
}
