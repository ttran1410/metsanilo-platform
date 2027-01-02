import type { Database } from "@/db/client";
import { hasUserPermission } from "./access";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { bulkModerateReviews, confirmManualReview, createManualReview, deleteReview, getReviewsVisibility, getManagerReviewDetail, linkReviewToCustomerOrOrder, listManagerReviews, moderateReview, replyToReview, updateFullReview, updateReviewPublicationIdentity } from "./reviews";
import { searchManagerReviews } from "./admin-search";
import { searchReviewBuyers } from "./review-buyers";
import { updateAdminSettings } from "./admin-settings-actions";
import { withoutFields } from "./without-fields";
import type { AdminListQuery } from "@/lib/admin-list-query";

/** Kept with the review, but no screen shows them (#963). `verifiedBuyer` says what staff need of `verificationType`, and `displayText` is what staff wrote before #1506. */
const visibleReview = <T extends { acknowledgedAt: unknown; displayText: unknown; featuredUntil: unknown; verificationType: unknown }>(review: T) => withoutFields(review, ["acknowledgedAt", "displayText", "featuredUntil", "verificationType"]);

function actorId(context: AdminActionContext) {
  assertAdminActionContext(context);
  return context.actor.id;
}

export type AdminReviewsQueryFilters = { status?: string; rating?: number; verification?: string; verified?: boolean; productId?: string; source?: string; featured?: boolean; hasReply?: boolean };
export async function getAdminReviews(database: Database, context: AdminActionContext, query?: { list?: AdminListQuery; filters?: AdminReviewsQueryFilters }) {
  assertAdminActionContext(context);
  if (!query?.list) return (await listManagerReviews(database)).map(visibleReview);
  const [customers, orders] = await Promise.all([hasUserPermission(database, context.actor, "customers.read"), hasUserPermission(database, context.actor, "orders.read")]);
  const result = await searchManagerReviews(database, query.list, query.filters, { customers, orders });
  return { ...result, items: result.items.map(visibleReview) };
}

export async function getAdminReviewDetail(database: Database, context: AdminActionContext, reviewId: string) {
  assertAdminActionContext(context);
  const [canReadCustomers, canReadOrders] = await Promise.all([hasUserPermission(database, context.actor, "customers.read"), hasUserPermission(database, context.actor, "orders.read")]);
  const detail = await getManagerReviewDetail(database, reviewId, { customers: canReadCustomers, orders: canReadOrders });
  return { ...detail, review: visibleReview(detail.review) };
}

export async function searchAdminReviewBuyers(database: Database, context: AdminActionContext, query: string) {
  assertAdminActionContext(context);
  return searchReviewBuyers(database, context.shop.id, query);
}

/** A change made on a copy of the review: without its `updatedAt` the change could replace somebody else's (#1112). */
type OnReadReview<Input> = Omit<Input, "actor" | "expectedUpdatedAt"> & { expectedUpdatedAt: string };

export type AdminReviewModerationInput = OnReadReview<Parameters<typeof moderateReview>[1]>;
export type AdminReviewCreateInput = Omit<Parameters<typeof createManualReview>[1], "actor">;
export async function createAdminReview(database: Database, context: AdminActionContext, input: AdminReviewCreateInput) {
  return visibleReview(await createManualReview(database, { ...input, actor: actorId(context) }));
}

export async function moderateAdminReview(database: Database, context: AdminActionContext, input: AdminReviewModerationInput) { return visibleReview(await moderateReview(database, { ...input, actor: actorId(context) })); }

export type AdminReviewBulkModerationInput = Omit<Parameters<typeof bulkModerateReviews>[1], "actor" | "reviews"> & { reviews: Array<{ id: string; expectedUpdatedAt: string }> };
export async function bulkModerateAdminReviews(database: Database, context: AdminActionContext, input: AdminReviewBulkModerationInput) {
  const result = await bulkModerateReviews(database, { ...input, actor: actorId(context) });
  return { ...result, items: result.items.map(visibleReview) };
}

export type AdminReviewReplyInput = OnReadReview<Parameters<typeof replyToReview>[1]>;
export async function replyAdminToReview(database: Database, context: AdminActionContext, input: AdminReviewReplyInput) { return visibleReview(await replyToReview(database, { ...input, actor: actorId(context) })); }

export type AdminReviewLinkInput = OnReadReview<Parameters<typeof linkReviewToCustomerOrOrder>[1]>;
export async function linkAdminReviewIdentity(database: Database, context: AdminActionContext, input: AdminReviewLinkInput) { return visibleReview(await linkReviewToCustomerOrOrder(database, { ...input, actor: actorId(context) })); }

export type AdminReviewUpdateInput = OnReadReview<Parameters<typeof updateFullReview>[1]>;
export async function updateAdminReview(database: Database, context: AdminActionContext, input: AdminReviewUpdateInput) { return visibleReview(await updateFullReview(database, { ...input, actor: actorId(context) })); }

export type AdminReviewPublicationIdentityInput = OnReadReview<Parameters<typeof updateReviewPublicationIdentity>[1]>;
export async function updateAdminReviewPublicationIdentity(database: Database, context: AdminActionContext, input: AdminReviewPublicationIdentityInput) { return visibleReview(await updateReviewPublicationIdentity(database, { ...input, actor: actorId(context) })); }

export type AdminReviewDeleteInput = OnReadReview<Parameters<typeof deleteReview>[1]>;
export async function deleteAdminReview(database: Database, context: AdminActionContext, input: AdminReviewDeleteInput) { return deleteReview(database, { ...input, actor: actorId(context) }); }

export type AdminReviewConfirmationInput = OnReadReview<Parameters<typeof confirmManualReview>[1]>;
export async function confirmAdminReview(database: Database, context: AdminActionContext, input: AdminReviewConfirmationInput) { return visibleReview(await confirmManualReview(database, { ...input, actor: actorId(context) })); }
export async function getAdminReviewsVisibility(database: Database, context: AdminActionContext) { assertAdminActionContext(context); return getReviewsVisibility(database); }
export async function setAdminReviewsVisibility(database: Database, context: AdminActionContext, visible: boolean) { return (await updateAdminSettings(database, context, { reviewsVisible: visible })).reviewsVisible; }
