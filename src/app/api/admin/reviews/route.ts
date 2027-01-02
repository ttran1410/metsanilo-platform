import { z } from "zod";
import { DomainError, fromZodError } from "@/domain/errors";
import { adminQueryParam, hasListQuery, parseAdminListQuery } from "@/lib/admin-list-query";
import { assertAdminPermission, authenticateAdmin, executeAdminRoute, parseJson, type AdminExecutionContext } from "../module";
import { bulkModerateAdminReviews, confirmAdminReview, createAdminReview, deleteAdminReview, getAdminReviewDetail, getAdminReviews, linkAdminReviewIdentity, moderateAdminReview, replyAdminToReview, updateAdminReview, updateAdminReviewPublicationIdentity } from "@/domain/admin-review-actions";

export const runtime = "nodejs";

/** The review and the `updatedAt` of the copy the person saw. Another one by now is a `409 STALE_VERSION` (#1112). */
const readReview = z.object({ id: z.string().min(1), expectedUpdatedAt: z.string().min(1) });

/** Who bought the berries is chosen from orders and customers, so it is for people who may read both (#1216). */
async function assertMayChooseBuyer(input: { orderId?: string; customerId?: string }, context: AdminExecutionContext) {
  if (input.orderId === undefined && input.customerId === undefined) return;
  await assertAdminPermission(context, "orders.read");
  await assertAdminPermission(context, "customers.read");
}

/** The stars and the words are the customer's own: nobody changes them or writes others (#1506). */
const CUSTOMERS_OWN = {
  rating: z.never({ message: "The stars cannot be changed. If staff made a mistake while adding the review, delete it and add it again." }).optional(),
  originalText: z.never({ message: "The customer's words cannot be changed." }).optional(),
  displayText: z.never({ message: "The shop shows only the customer's own words." }).optional(),
};

const commandSchema = readReview.extend({
  ...CUSTOMERS_OWN,
  action: z.enum(["moderate", "link_identity", "publication_identity"]).optional(),
  orderId: z.string().optional(),
  customerId: z.string().optional(),
  status: z.enum(["APPROVED", "REJECTED", "HIDDEN", "ARCHIVED"]).optional(),
  reason: z.string().max(500).optional(),
  rejectionReason: z.enum(["SPAM", "PROFANITY", "UNRELATED", "COMPETITOR", "OTHER"]).optional(),
  featured: z.boolean().optional(),
  verifiedBuyer: z.boolean().optional(),
  foundOrderId: z.string().nullable().optional(),
  confirmSource: z.string().max(80).optional(),
  confirmNote: z.string().max(500).optional(),
  sellerReplyText: z.string().max(2000).optional(),
  isAnonymous: z.boolean().optional(),
  reviewerName: z.string().max(80).optional(),
  consentSource: z.string().max(80).optional(),
  consentNote: z.string().max(500).optional(),
});

const manualReviewSchema = z.object({
  displayName: z.string().min(2).max(80),
  isAnonymous: z.boolean().optional(),
  reviewerName: z.string().max(80).optional(),
  rating: z.number().int().min(1).max(5),
  originalText: z.string().min(10).max(2000),
  orderId: z.string().optional(),
  customerId: z.string().optional(),
  productId: z.string().optional(),
  verifiedBuyer: z.boolean().optional(),
  acknowledgementSource: z.string().max(80).optional(),
  publicationConsentNote: z.string().max(500).optional(),
});

const editReviewSchema = readReview.extend({
  ...CUSTOMERS_OWN,
  action: z.literal("publication_identity").optional(),
  displayName: z.string().min(2).max(80).optional(),
  isAnonymous: z.boolean().optional(),
  reviewerName: z.string().max(80).optional(),
  consentSource: z.string().max(80).optional(),
  consentNote: z.string().max(500).optional(),
  source: z.enum(["PUBLIC_FORM", "MANUAL_IMPORT"]).optional(),
  acknowledgementSource: z.string().max(80).optional(),
  orderId: z.string().optional(),
  customerId: z.string().optional(),
  verifiedBuyer: z.boolean().optional(),
});

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "reviews.read",
    run: async (_input, { database, context }) => {
      if (hasListQuery(request)) {
        const rating = adminQueryParam(request, "rating");
        const verified = z.enum(["true", "false"]).optional().safeParse(adminQueryParam(request, "verified"));
        if (!verified.success) throw new DomainError("VALIDATION_ERROR", "Invalid review filter", 422, { verified: "INVALID" });
        return getAdminReviews(database, { actor: context.actor, shop: { id: context.shop.shopId } }, {
          list: parseAdminListQuery(request),
          filters: {
            status: adminQueryParam(request, "status"),
            rating: rating ? Number(rating) : undefined,
            verification: adminQueryParam(request, "verification"),
            verified: verified.data === undefined ? undefined : verified.data === "true",
            productId: adminQueryParam(request, "productId"),
            source: adminQueryParam(request, "source"),
            featured: adminQueryParam(request, "featured") === undefined ? undefined : adminQueryParam(request, "featured") === "true",
            hasReply: adminQueryParam(request, "hasReply") === "true" ? true : undefined,
          },
        });
      }
      const id = new URL(request.url).searchParams.get("id");
      return id
        ? getAdminReviewDetail(database, { actor: context.actor, shop: { id: context.shop.shopId } }, id)
        : getAdminReviews(database, { actor: context.actor, shop: { id: context.shop.shopId } });
    },
  });
}

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "reviews.create",
    status: 201,
    parse: async (incoming) => {
      const parsed = manualReviewSchema.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid manual review payload");
      return parsed.data;
    },
    authorize: (input, { context }) => assertMayChooseBuyer(input, context),
    run: async (input, { database, context }) =>
      createAdminReview(database, { actor: context.actor, shop: { id: context.shop.shopId } }, input),
  });
}

export async function PUT(request: Request) {
  return executeAdminRoute(request, {
    permission: "reviews.moderate",
    parse: async (incoming) => {
      const parsed = editReviewSchema.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid edit review payload");
      return parsed.data;
    },
    authorize: (input, { context }) => assertMayChooseBuyer(input, context),
    run: async (input, { database, context }) => {
      const actionContext = { actor: context.actor, shop: { id: context.shop.shopId } };
      const { action, isAnonymous, reviewerName, consentSource, consentNote, ...fields } = input;
      return updateAdminReview(database, actionContext, {
        ...fields,
        publicationIdentity: action === "publication_identity"
          ? { isAnonymous: isAnonymous ?? false, reviewerName, consentSource: consentSource ?? "", consentNote: consentNote ?? "" }
          : undefined,
      });
    },
  });
}

export async function DELETE(request: Request) {
  return executeAdminRoute(request, {
    permission: "reviews.moderate",
    parse: async () => {
      const url = new URL(request.url);
      const id = url.searchParams.get("id");
      if (!id) throw new DomainError("VALIDATION_ERROR", "Review ID required", 400);
      const parsed = readReview.safeParse({ id, expectedUpdatedAt: url.searchParams.get("expectedUpdatedAt") ?? undefined });
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid delete review request");
      return parsed.data;
    },
    run: async (input, { database, context: { actor, shop } }) =>
      deleteAdminReview(database, { actor, shop: { id: shop.shopId } }, input),
  });
}

export async function PATCH(request: Request) {
  return executeAdminRoute(request, {
    permissions: ["reviews.moderate", "reviews.feature"],
    parse: async (incoming) => parseJson<Record<string, unknown>>(incoming),
    run: async (payload, { database, context }) => {
      const actionContext = { actor: context.actor, shop: { id: context.shop.shopId } };

      const bulk = z.object({
        action: z.literal("bulk_moderate"),
        reviews: z.array(readReview).min(1).max(100),
        status: z.enum(["APPROVED", "REJECTED", "HIDDEN", "ARCHIVED"]),
        reason: z.string().max(500).optional(),
        rejectionReason: z.enum(["SPAM", "PROFANITY", "UNRELATED", "COMPETITOR", "OTHER"]).optional(),
      }).safeParse(payload);

      if (bulk.success) {
        await authenticateAdmin(request, "reviews.moderate");
        return bulkModerateAdminReviews(database, actionContext, bulk.data);
      }

      const parsed = commandSchema.safeParse(payload);
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid review moderation payload");

      // Authorize every operation in the command before any branch mutates: featuring needs
      // reviews.feature, and everything else (identity, linking, replies, confirmation, status,
      // verification) needs reviews.moderate. A pure feature toggle needs only reviews.feature.
      const featureFields = new Set(["id", "expectedUpdatedAt", "featured"]);
      const changesFeature = parsed.data.featured !== undefined;
      if (changesFeature) await authenticateAdmin(request, "reviews.feature");
      if (!changesFeature || Object.entries(parsed.data).some(([field, value]) => value !== undefined && !featureFields.has(field))) {
        await authenticateAdmin(request, "reviews.moderate");
      }
      await assertMayChooseBuyer(parsed.data, context);

      const { id, expectedUpdatedAt } = parsed.data;
      if (parsed.data.action === "publication_identity") {
        return updateAdminReviewPublicationIdentity(database, actionContext, {
          id,
          expectedUpdatedAt,
          isAnonymous: parsed.data.isAnonymous ?? false,
          reviewerName: parsed.data.reviewerName,
          consentSource: parsed.data.consentSource ?? "",
          consentNote: parsed.data.consentNote ?? "",
        });
      }

      if (parsed.data.action === "link_identity" || (parsed.data.orderId !== undefined || parsed.data.customerId !== undefined)) {
        return linkAdminReviewIdentity(database, actionContext, {
          reviewId: id,
          expectedUpdatedAt,
          orderId: parsed.data.orderId,
          customerId: parsed.data.customerId,
          verifiedBuyer: parsed.data.verifiedBuyer,
        });
      }

      if (parsed.data.sellerReplyText !== undefined) {
        return replyAdminToReview(database, actionContext, {
          id,
          expectedUpdatedAt,
          replyText: parsed.data.sellerReplyText!,
        });
      }

      if (parsed.data.confirmSource) {
        return confirmAdminReview(database, actionContext, {
          id,
          expectedUpdatedAt,
          source: parsed.data.confirmSource!,
          note: parsed.data.confirmNote,
        });
      }

      return moderateAdminReview(database, actionContext, {
        id,
        expectedUpdatedAt,
        status: parsed.data.status,
        reason: parsed.data.reason,
        rejectionReason: parsed.data.rejectionReason,
        featured: parsed.data.featured,
        verifiedBuyer: parsed.data.verifiedBuyer,
        foundOrderId: parsed.data.foundOrderId,
      });
    },
  });
}

