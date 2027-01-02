import { adminRequest } from "../shared/admin-response";
import { conflictText } from "../shared/conflict-text";
import type { Review } from "./review-preview";

export const REJECTION_REASONS = { SPAM: "Spam", PROFANITY: "Bad language", UNRELATED: "Not about our berries", COMPETITOR: "From a competitor", OTHER: "Another reason" };
export type RejectionReason = keyof typeof REJECTION_REASONS;

export type ReviewSource = { key: string; labelEn: string };

/** The published text and the rating are only in changes from before #1506. */
const CONFLICT_WORDS: Record<string, string> = {
  status: "the decision", rejectionReason: "the decision", featured: "if it is featured", displayText: "the published text", sellerReplyText: "the shop's reply", rating: "the rating",
  isAnonymous: "the name", reviewerName: "the name", displayName: "the name", orderId: "the buyer", customerId: "the buyer", verifiedBuyer: "the buyer",
  source: "how it came through", acknowledgementSource: "how it came through", publicationAcknowledgement: "the agreement to publish",
};
/** The review as it is now, or null when it did not load. */
export const loadReview = (id: string) => adminRequest<ReviewDetail>(`/api/admin/reviews?id=${encodeURIComponent(id)}`, { cache: "no-store" }).then(readDetail, () => null);

/** One review comes with its links beside it, and a row of the list has them inside. */
export type ReviewDetail = { review: Review } & Pick<Review, "season" | "order" | "customer" | "match">;
export const readDetail = ({ review, season, order, customer, match }: ReviewDetail): Review => ({ ...review, season, order, customer, match });

/** The copy of a review that a change is made on. The server refuses the change when there is a newer one (#1112). */
export const readCopy = ({ id, updatedAt }: Pick<Review, "id" | "updatedAt">) => ({ id, expectedUpdatedAt: updatedAt });

export type ReviewRefusal = { failure: string; /** Somebody else changed the review, and `failure` says who. */ conflict?: boolean };
type ReviewAnswer = { data: Review; failure?: undefined } | (ReviewRefusal & { data?: undefined });

/** Sends one change and never throws: it returns the data, or why it failed. */
export async function sendReview(method: "POST" | "PUT" | "PATCH" | "DELETE", body: Record<string, unknown>): Promise<ReviewAnswer> {
  try {
    const response = method === "DELETE"
      ? await fetch(`/api/admin/reviews?${new URLSearchParams(body as Record<string, string>)}`, { method })
      : await fetch("/api/admin/reviews", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const answer = await response.json().catch(() => null);
    if (response.ok && answer?.data) return { data: answer.data as Review };
    if (answer?.code === "STALE_VERSION") return { failure: conflictText({ changedFields: [], updatedBy: null, updatedAt: null, ...answer.detail }, CONFLICT_WORDS, "this review"), conflict: true };
    return { failure: String(answer?.message || "The server refused the change. Try again.") };
  } catch {
    return { failure: "The server could not be reached, so it is not known if the change was saved. Reload the page to check." };
  }
}

/** The shop can rename and delete its sources, and a review keeps the code of a deleted one. */
export function sourceName(code: string | null, sources: ReviewSource[]) {
  if (!code) return "Added by staff";
  if (code === "PUBLIC_FORM") return "The shop's form";
  const words = code.replaceAll("_", " ").toLowerCase();
  return sources.find(({ key }) => key === code)?.labelEn ?? words[0].toUpperCase() + words.slice(1);
}
