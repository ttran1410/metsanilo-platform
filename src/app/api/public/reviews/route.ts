import { z } from "zod";
import { db } from "@/db/client";
import { createPublicReview, getReviewRollup, getReviewsVisibility, listPublishedReviews } from "@/domain/reviews";
import { parseJson, visitorAddress } from "../../request";
import { failure, success } from "../../response";
import { DomainError, fromZodError } from "@/domain/errors";
import { limitRequests } from "@/domain/request-limits";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 16_384;
/** Decided by the owner on 31 December 2026: 10 reviews an hour from one connection, from the open form and from private links together. */
const LIMIT = { kind: "review", max: 10, windowMinutes: 60 };

const input = z.object({
  displayName: z.string().max(80).optional(),
  isAnonymous: z.boolean().default(false),
  rating: z.number().int().min(1).max(5),
  reviewText: z.string().min(10).max(2000),
  contact: z.string().max(254).optional(),
  productId: z.string().max(100).optional(),
  publicationAcknowledgement: z.literal(true),
  locale: z.enum(["fi", "en"]),
  /** From the customer's private link (#1217). The order then decides the customer and the berry. */
  linkToken: z.string().max(100).optional(),
});

export async function GET(request: Request) {
  try {
    if (!(await getReviewsVisibility(db()))) {
      return success({ reviews: [], rollup: { ratingAvg: 0, reviewCount: 0, starDistribution: { "5": 0, "4": 0, "3": 0, "2": 0, "1": 0 } } }, request);
    }
    const locale = new URL(request.url).searchParams.get("locale") === "fi" ? "fi" : "en";
    const reviewsList = await listPublishedReviews(db(), { locale });
    const rollup = await getReviewRollup(db());
    return success({ reviews: reviewsList, rollup }, request);
  } catch (error) {
    return failure(error, request);
  }
}

export async function POST(request: Request) {
  try {
    const parsed = input.safeParse(await parseJson<unknown>(request, { maxBytes: MAX_BODY_BYTES }));
    if (!parsed.success) throw fromZodError(parsed.error, "Invalid review");
    // The link itself says that reviews are hidden, and only to somebody with a working link.
    if (parsed.data.linkToken === undefined && !(await getReviewsVisibility(db()))) throw new DomainError("NOT_FOUND", "Reviews are not available", 404);
    // After the check of the fields, so that a mistake in the form costs nothing.
    await limitRequests(db(), LIMIT, visitorAddress(request));
    const { id, status } = await createPublicReview(db(), {
      displayName: parsed.data.displayName,
      isAnonymous: parsed.data.isAnonymous,
      rating: parsed.data.rating,
      originalText: parsed.data.reviewText,
      publicationAcknowledgement: parsed.data.publicationAcknowledgement,
      contact: parsed.data.contact,
      productId: parsed.data.productId,
      locale: parsed.data.locale,
      linkToken: parsed.data.linkToken,
    });
    // Never whether a phone number or an order was found: anyone could ask that about somebody else (#1143).
    return success({ id, status }, request, 201);
  } catch (error) {
    return failure(error, request);
  }
}
