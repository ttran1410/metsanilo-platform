import type { AdminListAddress } from "../shared/use-admin-list";

const views = ["pending", "approved", "featured", "rejected", "all"] as const;
export type ReviewView = (typeof views)[number];
type ReviewsAddress = AdminListAddress<ReviewView, "rating">;

/** What the address of the Reviews list may say. The view keeps its old name, `status`, so saved links still work. */
export const REVIEWS_ADDRESS = { views, viewKey: "status", filters: { rating: ["5", "4", "3", "2", "1"] as readonly string[] } };

const VIEW_QUERY: Record<ReviewView, Record<string, string>> = {
  pending: { status: "PENDING,PENDING_CONFIRMATION" },
  approved: { status: "APPROVED" },
  featured: { status: "APPROVED", featured: "true" },
  rejected: { status: "REJECTED" },
  all: {},
};

export function reviewsRequestPath({ view, q, filters, page, pageSize }: ReviewsAddress) {
  const params = new URLSearchParams({ q: q.trim(), page: String(page), pageSize: String(pageSize), ...VIEW_QUERY[view], ...(filters.rating && { rating: filters.rating }) });
  return `/api/admin/reviews?${params}`;
}
