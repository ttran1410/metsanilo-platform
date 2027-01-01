import { randomUUID } from "node:crypto";
import { and, desc, eq, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customers, orderCustomerIdentityReviews, orders, products, reviews, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { PrivateLinkToken } from "@/lib/private-link";
import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { DomainError } from "./errors";
import { takeReviewRight } from "./order-links";
import { withBusyRetry } from "./payment-retry";
import { savedReviewContact } from "./review-contact";
import { describeMatch, isHandedOver, isMatchedOnRead, matchReviews, reviewsOfOrders } from "./review-matching";
import { loadOrderSeasons } from "./season-reporting";
import { settingsConflict } from "./settings-conflict";
import { shopCountry } from "./shop-location";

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
    rating: number;
    originalText: string;
    publicationAcknowledgement: boolean;
    contact?: string;
    productId?: string;
    locale: "fi" | "en";
    /** From the customer's private link (#1217). The order then says who bought what, and `contact` and `productId` are not read. */
    linkToken?: string;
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
  const source = input.linkToken === undefined ? "PUBLIC_FORM" as const : "ORDER_LINK" as const;
  const written = {
    id,
    shopId: SHOP_ID,
    displayName: displayName || "Anonymous customer",
    reviewerName,
    isAnonymous,
    publicNameConsentAt: timestamp,
    publicNameConsentSource: source,
    publicNameConsentNote: isAnonymous ? "Anonymous publication selected." : "Named publication selected.",
    publicNameConsentBy: null,
    rating: input.rating,
    originalText,
    displayText: null,
    source,
    status: "PENDING" as const,
    publicationAcknowledgement: true,
    acknowledgementSource: source,
    acknowledgedAt: timestamp,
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
  };

  if (input.linkToken !== undefined) {
    const token = PrivateLinkToken.read(input.linkToken);
    await withBusyRetry(() => database.transaction(async (tx) => {
      const order = await takeReviewRight(tx, token, new Date(timestamp));
      await tx.insert(reviews).values({ ...written, ...order, contact: null, verifiedBuyer: true, verificationType: "DIGITAL_ORDER" });
    }));
    return { id, status: written.status };
  }

  if (input.productId && !(await database.query.products.findFirst({ where: and(eq(products.id, input.productId), eq(products.shopId, SHOP_ID)), columns: { id: true } }))) {
    throw new DomainError("NOT_FOUND", "Product not found", 404);
  }
  const contact = savedReviewContact(input.contact, await shopCountry(database, SHOP_ID));
  // Only the customer is saved, so that erasing them clears this review too. The order waits until staff publish (#1216).
  const { customerId } = (await matchReviews(database, SHOP_ID, [{ id, contact, createdAt: timestamp }])).get(id)!;
  await database.insert(reviews).values({ ...written, contact, customerId, productId: input.productId || null, verifiedBuyer: false, verificationType: "UNVERIFIED" });
  return { id, status: written.status };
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

  const [customer, order, product, season, match] = await Promise.all([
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
    isMatchedOnRead(review) ? matchReviews(database, SHOP_ID, [review]).then((found) => describeMatch(found.get(review.id)!.match, canRead)) : null,
  ]);

  return { review, customer, order, product, season, match };
}

export async function createManualReview(
  database: Database,
  input: {
    displayName: string;
    isAnonymous?: boolean;
    reviewerName?: string;
    rating: number;
    originalText: string;
    /** The order that staff chose: its ID or its number. */
    orderId?: string;
    /** A saved customer who bought before the website. */
    customerId?: string;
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
    const association = await resolveReviewAssociation(tx, NO_ASSOCIATION, input);
    const { verifiedBuyer, verificationType } = reviewVerification(
      { verifiedBuyer: false, orderId: null, customerId: null, verificationType: "UNVERIFIED" },
      { verified: input.verifiedBuyer ?? Boolean(association.orderId || association.customerId), orderId: association.orderId, customerId: association.customerId },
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
  if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== current.updatedAt) {
    // An audit entry has the same time as the version it made, so the entries after that copy are the changes the person missed.
    throw await settingsConflict(database, { shopId: SHOP_ID, entityType: "review", entityId: id, message: "This review changed elsewhere. Load the latest version and try again.", since: expectedUpdatedAt });
  }
  // Always later than the last change, so two changes in one millisecond still give two versions.
  const timestamp = new Date(Math.max(Date.now(), (Date.parse(current.updatedAt) || 0) + 1)).toISOString();
  return { current, timestamp };
}

type ReviewModerationInput = ReadReview & {
  id: string;
  status?: "APPROVED" | "REJECTED" | "HIDDEN" | "ARCHIVED";
  displayText?: string;
  reason?: string;
  rejectionReason?: "SPAM" | "PROFANITY" | "UNRELATED" | "COMPETITOR" | "OTHER";
  featured?: boolean;
  /** `false` while publishing leaves out the badge, also when an order was found: a typed number does not prove who writes. */
  verifiedBuyer?: boolean;
  /** The order that was found for the review when the person decided, or `null` for none. Another one by now refuses the publishing (#1216). */
  foundOrderId?: string | null;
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

  await assertOrderStillFree(database, current.status, { status: targetStatus, orderId: current.orderId });
  const found = targetStatus === "APPROVED" ? await takeFoundOrder(database, current, input) : null;
  const { orderId, customerId, fulfillmentDate } = found ?? current;
  const verified = found ? true : input.verifiedBuyer;
  const verification = verified === undefined
    ? { verifiedBuyer: current.verifiedBuyer, verificationType: current.verificationType }
    : reviewVerification(current, { verified, orderId, customerId });
  const rejectionReason = targetStatus === "REJECTED" ? input.rejectionReason ?? current.rejectionReason ?? "OTHER" : null;
  const isFeatured = targetStatus === "APPROVED" ? (input.featured !== undefined ? Boolean(input.featured) : current.featured) : false;

  const changes = {
    status: targetStatus,
    displayText: input.displayText !== undefined ? input.displayText.trim() : current.displayText,
    moderationReason: input.reason?.trim() || current.moderationReason,
    rejectionReason,
    orderId, customerId, fulfillmentDate,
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

/**
 * Publishing gives the review the order that its contact finds, looked up once more in the same transaction: two waiting
 * reviews can find one order, and only the first one that is published gets it (#1216).
 */
async function takeFoundOrder(database: ReviewDatabase, current: ReviewRow, input: Pick<ReviewModerationInput, "verifiedBuyer" | "foundOrderId">): Promise<ReviewAssociation | null> {
  if (!isMatchedOnRead(current)) return null;
  const { match } = (await matchReviews(database, env().SHOP_ID, [current])).get(current.id)!;
  const order = match.kind === "FOUND" ? match.order : null;
  if (input.foundOrderId !== undefined && input.foundOrderId !== (order?.id ?? null)) {
    throw new DomainError("REVIEW_BUYER_CHANGED", match.kind === "TAKEN"
      ? "Another review got this order meanwhile, and one order verifies one review. Check the buyer, then publish again."
      : "The order found for this review changed meanwhile. Check the buyer, then publish again.", 409);
  }
  return order && input.verifiedBuyer !== false ? { orderId: order.id, customerId: order.customerId ?? current.customerId, fulfillmentDate: order.fulfillmentDate } : null;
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
 * Resolves the order and customer that staff chose for a review. Creation, editing, and linking share these rules:
 * shop isolation, known orders, a newly chosen order that is handed over and has no other review (#1216), no order
 * awaiting customer identity resolution, eligible customers, and matching customer/order pairs.
 * An empty `orderId` takes the order away; without one it stays.
 */
async function resolveReviewAssociation(database: ReviewDatabase, review: ReviewAssociation, input: { orderId?: string; customerId?: string }): Promise<ReviewAssociation> {
  const { SHOP_ID } = env();
  const chosen = input.orderId === undefined ? review.orderId : input.orderId.trim().replace(/^#/, "");
  const order = chosen
    ? await database.query.orders.findFirst({ where: and(eq(orders.shopId, SHOP_ID), or(eq(orders.id, chosen), eq(orders.publicReference, chosen))) })
    : undefined;
  if (input.orderId?.trim() && !order) throw new DomainError("NOT_FOUND", "Order not found", 404);

  const orderChanged = Boolean(order) && order!.id !== review.orderId;
  if (orderChanged) await assertOrderCanVerify(database, order!);
  // A newly linked order brings its own customer unless staff chose one explicitly.
  const explicitCustomerId = input.customerId?.trim() || undefined;
  const customerId = explicitCustomerId ?? ((orderChanged && order!.customerId) || review.customerId || order?.customerId || null);
  const associationChanged = Boolean(explicitCustomerId) || orderChanged || customerId !== review.customerId;
  // Either side of a link to an order awaiting identity resolution may change only after staff resolve it.
  // Unchanged historical links are preserved during unrelated edits.
  if (order && (orderChanged || customerId !== review.customerId)) {
    const pending = await database.query.orderCustomerIdentityReviews.findFirst({
      where: and(
        eq(orderCustomerIdentityReviews.shopId, SHOP_ID),
        eq(orderCustomerIdentityReviews.orderId, order.id),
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

/** Only an order that the customer really got makes a verified buyer, and it verifies one review (#1216). */
async function assertOrderCanVerify(database: ReviewDatabase, order: Pick<typeof orders.$inferSelect, "id" | "status">) {
  if (!isHandedOver(order)) throw new DomainError("ORDER_NOT_HANDED_OVER", "This order is not handed over to the customer. Only a picked up or delivered order makes a verified buyer.", 409, { orderId: "NOT_HANDED_OVER" });
  if ((await reviewsOfOrders(database, env().SHOP_ID, [order.id])).size) throw new DomainError("ORDER_ALREADY_REVIEWED", "This order already has a review. One order verifies one review.", 409, { orderId: "ALREADY_REVIEWED" });
}

/** A rejected review gave its order back, and another one may have it now. Every way out of `REJECTED` asks this before it saves. */
async function assertOrderStillFree(database: ReviewDatabase, before: ReviewRow["status"], after: Pick<ReviewRow, "status" | "orderId">) {
  if (before === "REJECTED" && after.status !== "REJECTED" && after.orderId && (await reviewsOfOrders(database, env().SHOP_ID, [after.orderId])).size) {
    throw new DomainError("ORDER_ALREADY_REVIEWED", "Another review has this order now, and one order verifies one review. Choose another buyer under Edit review first.", 409);
  }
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

    const { orderId: targetOrderId, customerId: targetCustomerId, fulfillmentDate } = await resolveReviewAssociation(tx, review, input);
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
    customerId?: string;
    verifiedBuyer?: boolean;
    publicationIdentity?: ReviewPublicationIdentityInput;
    actor: string;
  },
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const { publicationIdentity, actor, id, expectedUpdatedAt, ...fields } = input;
    const { current: opened } = await readReviewToChange(tx, id, expectedUpdatedAt);
    // Before the name: a rejected review can leave `REJECTED` with the buyer of this same save.
    const association: ReviewAssociation = input.orderId !== undefined || input.customerId !== undefined
      ? await resolveReviewAssociation(tx, opened, input)
      : { orderId: opened.orderId, customerId: opened.customerId, fulfillmentDate: opened.fulfillmentDate };
    if (publicationIdentity) {
      const identityResult = await applyReviewPublicationIdentity(tx, { id, actor, expectedUpdatedAt, ...publicationIdentity }, association.orderId);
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
  /** The order that the same save gives the review. Without it the review keeps its own. */
  orderId?: string | null,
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
  await assertOrderStillFree(database, current.status, { status: nextStatus, orderId: orderId === undefined ? current.orderId : orderId });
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
