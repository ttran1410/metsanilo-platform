import type { Database } from "@/db/client";
import { hasUserPermission } from "./access";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { bulkModerateReviews, confirmManualReview, createManualReview, deleteReview, getReviewsVisibility, getManagerReviewDetail, linkReviewToCustomerOrOrder, listManagerReviews, moderateReview, replyToReview, updateFullReview, updateReviewPublicationIdentity } from "./reviews";
import { searchManagerReviews } from "./admin-search";
import { updateAdminSettings } from "./admin-settings-actions";
import type { AdminListQuery } from "@/lib/admin-list-query";

function actorId(context: AdminActionContext) {
  assertAdminActionContext(context);
  return context.actor.id;
}

export type AdminReviewsQueryFilters = { status?: string; rating?: number; verification?: string; verified?: boolean; productId?: string; source?: string; featured?: boolean; hasReply?: boolean };
export async function getAdminReviews(database: Database, context: AdminActionContext, query?: { list?: AdminListQuery; filters?: AdminReviewsQueryFilters }) {
  assertAdminActionContext(context);
  if (!query?.list) return listManagerReviews(database);
  return searchManagerReviews(database, query.list, query.filters, { orders: await hasUserPermission(database, context.actor, "orders.read") });
}

export async function getAdminReviewDetail(database: Database, context: AdminActionContext, reviewId: string) {
  assertAdminActionContext(context);
  const [canReadCustomers, canReadOrders] = await Promise.all([hasUserPermission(database, context.actor, "customers.read"), hasUserPermission(database, context.actor, "orders.read")]);
  return getManagerReviewDetail(database, reviewId, { customers: canReadCustomers, orders: canReadOrders });
}

/** A change made on a copy of the review: without its `updatedAt` the change could replace somebody else's (#1112). */
type OnReadReview<Input> = Omit<Input, "actor" | "expectedUpdatedAt"> & { expectedUpdatedAt: string };

export type AdminReviewModerationInput = OnReadReview<Parameters<typeof moderateReview>[1]>;
export type AdminReviewCreateInput = Omit<Parameters<typeof createManualReview>[1], "actor">;
export async function createAdminReview(database: Database, context: AdminActionContext, input: AdminReviewCreateInput) {
  return createManualReview(database, { ...input, actor: actorId(context) });
}

export async function moderateAdminReview(database: Database, context: AdminActionContext, input: AdminReviewModerationInput) { return moderateReview(database, { ...input, actor: actorId(context) }); }

export type AdminReviewBulkModerationInput = Omit<Parameters<typeof bulkModerateReviews>[1], "actor" | "reviews"> & { reviews: Array<{ id: string; expectedUpdatedAt: string }> };
export async function bulkModerateAdminReviews(database: Database, context: AdminActionContext, input: AdminReviewBulkModerationInput) { return bulkModerateReviews(database, { ...input, actor: actorId(context) }); }

export type AdminReviewReplyInput = OnReadReview<Parameters<typeof replyToReview>[1]>;
export async function replyAdminToReview(database: Database, context: AdminActionContext, input: AdminReviewReplyInput) { return replyToReview(database, { ...input, actor: actorId(context) }); }

export type AdminReviewLinkInput = OnReadReview<Parameters<typeof linkReviewToCustomerOrOrder>[1]>;
export async function linkAdminReviewIdentity(database: Database, context: AdminActionContext, input: AdminReviewLinkInput) { return linkReviewToCustomerOrOrder(database, { ...input, actor: actorId(context) }); }

export type AdminReviewUpdateInput = OnReadReview<Parameters<typeof updateFullReview>[1]>;
export async function updateAdminReview(database: Database, context: AdminActionContext, input: AdminReviewUpdateInput) { return updateFullReview(database, { ...input, actor: actorId(context) }); }

export type AdminReviewPublicationIdentityInput = OnReadReview<Parameters<typeof updateReviewPublicationIdentity>[1]>;
export async function updateAdminReviewPublicationIdentity(database: Database, context: AdminActionContext, input: AdminReviewPublicationIdentityInput) { return updateReviewPublicationIdentity(database, { ...input, actor: actorId(context) }); }

export type AdminReviewDeleteInput = OnReadReview<Parameters<typeof deleteReview>[1]>;
export async function deleteAdminReview(database: Database, context: AdminActionContext, input: AdminReviewDeleteInput) { return deleteReview(database, { ...input, actor: actorId(context) }); }

export type AdminReviewConfirmationInput = OnReadReview<Parameters<typeof confirmManualReview>[1]>;
export async function confirmAdminReview(database: Database, context: AdminActionContext, input: AdminReviewConfirmationInput) { return confirmManualReview(database, { ...input, actor: actorId(context) }); }
export async function getAdminReviewsVisibility(database: Database, context: AdminActionContext) { assertAdminActionContext(context); return getReviewsVisibility(database); }
export async function setAdminReviewsVisibility(database: Database, context: AdminActionContext, visible: boolean) { return (await updateAdminSettings(database, context, { reviewsVisible: visible })).reviewsVisible; }
