import type { Database } from "@/db/client";
import { archiveHarvestSeason, createHarvestSeason, deleteHarvestSeason, getHarvestSeasonSummary, updateHarvestSeason } from "./seasons";
import {
  archiveSharedSeason,
  assignProductsToSeason,
  cloneSharedSeason,
  deleteSharedSeason,
  getSharedSeason,
  listProductHarvests,
  listProductOptions,
  listSeasonProductOptions,
  listSharedSeasons,
  setSharedSeasonStatus,
  toHarvestAssignment,
  toSharedSeason,
  updateSharedSeason,
} from "./shared-seasons";
import { createSeasonWithHarvests, type SeasonSetupInput } from "./season-setup";
import { sellHarvestAgain, type SellAgainInput } from "./sell-again";
import { applySeasonReconciliation, countOrdersToReview, previewSeasonReconciliation } from "./season-reconciliation";
import { DomainError } from "./errors";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";

export type AdminSeasonContext = AdminActionContext;
export type AdminSeasonCreateInput = Parameters<typeof createHarvestSeason>[1];
export type AdminSeasonUpdateInput = Parameters<typeof updateHarvestSeason>[3];

/** The shop membership ID: an email can change or be reused (#762). */
function actorId(context: AdminSeasonContext) {
  assertAdminActionContext(context);
  return context.actor.id;
}

// Product routes: adapters over one product's harvest windows (assignments).

export function listAdminSeasons(database: Database, context: AdminSeasonContext, productId: string, options: Parameters<typeof listProductHarvests>[2]) {
  assertAdminActionContext(context);
  return listProductHarvests(database, productId, options);
}

/** Order metrics are null unless the caller may read orders (#479); capacity metrics stay. */
export async function getAdminSeasonSummary(database: Database, context: AdminSeasonContext, seasonId: string, options: { includeOrderMetrics: boolean }) {
  assertAdminActionContext(context);
  const summary = await getHarvestSeasonSummary(database, seasonId);
  return {
    ...summary,
    season: toHarvestAssignment(summary.season),
    orderCount: options.includeOrderMetrics ? summary.orderCount : null,
    orderedVolumeMl: options.includeOrderMetrics ? summary.orderedVolumeMl : null,
    fulfilledVolumeMl: options.includeOrderMetrics ? summary.fulfilledVolumeMl : null,
  };
}

/** Staff add harvests only to an existing season, before the cutover too (#485). */
export async function createAdminSeason(database: Database, context: AdminSeasonContext, input: AdminSeasonCreateInput) {
  if (!input.sharedSeasonId) throw new DomainError("SEASON_REQUIRED", "Choose the season these harvest dates belong to", 422, { sharedSeasonId: "Required" });
  return toHarvestAssignment(await createHarvestSeason(database, input, actorId(context)));
}

export async function updateAdminSeason(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, input: AdminSeasonUpdateInput) {
  return toHarvestAssignment(await updateHarvestSeason(database, seasonId, productId, input, actorId(context)));
}

export async function archiveAdminSeason(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, input: { expectedVersion: number; expectedUpdatedAt?: string }) {
  return toHarvestAssignment(await archiveHarvestSeason(database, seasonId, productId, input, actorId(context)));
}

export function deleteAdminSeason(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, input: { expectedVersion?: number; expectedUpdatedAt?: string } = {}) {
  return deleteHarvestSeason(database, seasonId, productId, actorId(context), input);
}

// Shared season routes (/api/admin/seasons).

export function listAdminSharedSeasons(database: Database, context: AdminSeasonContext, options: Parameters<typeof listSharedSeasons>[1]) {
  assertAdminActionContext(context);
  return listSharedSeasons(database, options);
}

export function getAdminSharedSeason(database: Database, context: AdminSeasonContext, seasonId: string, options: Parameters<typeof getSharedSeason>[2]) {
  assertAdminActionContext(context);
  return getSharedSeason(database, seasonId, options);
}

/** A new season, with the berries and litres of the guided setup (#830). */
export function createAdminSharedSeason(database: Database, context: AdminSeasonContext, input: SeasonSetupInput) {
  return createSeasonWithHarvests(database, input, actorId(context));
}

export function cloneAdminSharedSeason(database: Database, context: AdminSeasonContext, sourceSeasonId: string, input: Parameters<typeof cloneSharedSeason>[2]) {
  return cloneSharedSeason(database, sourceSeasonId, input, actorId(context));
}

export async function updateAdminSharedSeason(database: Database, context: AdminSeasonContext, seasonId: string, input: Parameters<typeof updateSharedSeason>[2]) {
  return toSharedSeason(await updateSharedSeason(database, seasonId, input, actorId(context)));
}

export async function setAdminSharedSeasonStatus(database: Database, context: AdminSeasonContext, seasonId: string, input: Parameters<typeof setSharedSeasonStatus>[2]) {
  return toSharedSeason(await setSharedSeasonStatus(database, seasonId, input, actorId(context)));
}

export async function archiveAdminSharedSeason(database: Database, context: AdminSeasonContext, seasonId: string, input: { expectedVersion: number; expectedUpdatedAt?: string }) {
  return toSharedSeason(await archiveSharedSeason(database, seasonId, input, actorId(context)));
}

export function deleteAdminSharedSeason(database: Database, context: AdminSeasonContext, seasonId: string, input: { expectedVersion: number; expectedUpdatedAt?: string }) {
  return deleteSharedSeason(database, seasonId, input, actorId(context));
}

// Season member routes (/api/admin/seasons/{id}/products/{productId}).

export function listAdminSeasonProductOptions(database: Database, context: AdminSeasonContext, seasonId: string, options: Parameters<typeof listSeasonProductOptions>[2]) {
  assertAdminActionContext(context);
  return listSeasonProductOptions(database, seasonId, options);
}

/** The products a season that is not saved yet can take, by its days (#830). */
export function listAdminProductOptions(database: Database, context: AdminSeasonContext, range: { startDate: string; endDate: string }, options: Parameters<typeof listProductOptions>[2]) {
  assertAdminActionContext(context);
  return listProductOptions(database, range, options);
}

export async function assignAdminProductsToSeason(database: Database, context: AdminSeasonContext, seasonId: string, items: Parameters<typeof assignProductsToSeason>[2]) {
  return (await assignProductsToSeason(database, seasonId, items, actorId(context))).map(toHarvestAssignment);
}

/** Which harvest of the season the command is for; checked together with the season, product and version (#761). */
type SeasonMemberTarget = { assignmentId: string; expectedVersion: number; expectedUpdatedAt?: string };

export async function updateAdminSeasonMember(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, { assignmentId, ...input }: AdminSeasonUpdateInput & SeasonMemberTarget) {
  return toHarvestAssignment(await updateHarvestSeason(database, assignmentId, productId, { ...input, sharedSeasonId: seasonId }, actorId(context)));
}

/** The caller has checked `availability.write` too (#1248). */
export async function sellAdminHarvestAgain(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, input: SellAgainInput) {
  return toHarvestAssignment(await sellHarvestAgain(database, seasonId, productId, input, actorId(context)));
}

export async function archiveAdminSeasonMember(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, { assignmentId, expectedVersion, expectedUpdatedAt }: SeasonMemberTarget) {
  return toHarvestAssignment(await archiveHarvestSeason(database, assignmentId, productId, { expectedVersion, expectedUpdatedAt, sharedSeasonId: seasonId }, actorId(context)));
}

export async function deleteAdminSeasonMember(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, { assignmentId, expectedVersion, expectedUpdatedAt }: SeasonMemberTarget) {
  return deleteHarvestSeason(database, assignmentId, productId, actorId(context), { expectedVersion, expectedUpdatedAt, sharedSeasonId: seasonId });
}

// Reviewed season links for orders (/api/admin/seasons/reconciliation).

export function previewAdminSeasonReconciliation(database: Database, context: AdminSeasonContext, input: Parameters<typeof previewSeasonReconciliation>[1]) {
  assertAdminActionContext(context);
  return previewSeasonReconciliation(database, input);
}

export function countAdminOrdersToReview(database: Database, context: AdminSeasonContext) {
  assertAdminActionContext(context);
  return countOrdersToReview(database);
}

export async function applyAdminSeasonReconciliation(database: Database, context: AdminSeasonContext, input: Parameters<typeof applySeasonReconciliation>[1]) {
  return applySeasonReconciliation(database, input, actorId(context));
}
