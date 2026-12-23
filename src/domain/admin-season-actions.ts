import type { Database } from "@/db/client";
import { archiveHarvestSeason, createHarvestSeason, deleteHarvestSeason, getHarvestSeasonSummary, updateHarvestSeason } from "./seasons";
import {
  archiveSharedSeason,
  assignProductToSeason,
  cloneSharedSeason,
  createSharedSeason,
  deleteSharedSeason,
  findSeasonAssignment,
  getSharedSeason,
  listProductHarvests,
  listSharedSeasons,
  setSharedSeasonStatus,
  toHarvestAssignment,
  toSharedSeason,
  updateSharedSeason,
  type SharedSeasonInput,
} from "./shared-seasons";
import { applySeasonReconciliation, previewSeasonReconciliation } from "./season-reconciliation";
import { DomainError } from "./errors";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";

export type AdminSeasonContext = AdminActionContext;
export type AdminSeasonCreateInput = Parameters<typeof createHarvestSeason>[1];
export type AdminSeasonUpdateInput = Parameters<typeof updateHarvestSeason>[3];

function actorName(context: AdminSeasonContext) {
  assertAdminActionContext(context);
  return context.actor.email ?? context.actor.id;
}

// Product routes: adapters over one product's harvest windows (assignments).

export function listAdminSeasons(database: Database, context: AdminSeasonContext, productId: string, options: { includeUsage: boolean }) {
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
  return toHarvestAssignment(await createHarvestSeason(database, input, actorName(context)));
}

export async function updateAdminSeason(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, input: AdminSeasonUpdateInput) {
  return toHarvestAssignment(await updateHarvestSeason(database, seasonId, productId, input, actorName(context)));
}

export async function archiveAdminSeason(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, input: { expectedVersion: number }) {
  return toHarvestAssignment(await archiveHarvestSeason(database, seasonId, productId, input, actorName(context)));
}

export function deleteAdminSeason(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, input: { expectedVersion?: number } = {}) {
  return deleteHarvestSeason(database, seasonId, productId, actorName(context), input);
}

// Shared season routes (/api/admin/seasons).

export function listAdminSharedSeasons(database: Database, context: AdminSeasonContext) {
  assertAdminActionContext(context);
  return listSharedSeasons(database);
}

export function getAdminSharedSeason(database: Database, context: AdminSeasonContext, seasonId: string, options: Parameters<typeof getSharedSeason>[2]) {
  assertAdminActionContext(context);
  return getSharedSeason(database, seasonId, options);
}

export async function createAdminSharedSeason(database: Database, context: AdminSeasonContext, input: SharedSeasonInput) {
  return toSharedSeason(await createSharedSeason(database, input, actorName(context)));
}

export function cloneAdminSharedSeason(database: Database, context: AdminSeasonContext, sourceSeasonId: string, input: Parameters<typeof cloneSharedSeason>[2]) {
  return cloneSharedSeason(database, sourceSeasonId, input, actorName(context));
}

export async function updateAdminSharedSeason(database: Database, context: AdminSeasonContext, seasonId: string, input: Parameters<typeof updateSharedSeason>[2]) {
  return toSharedSeason(await updateSharedSeason(database, seasonId, input, actorName(context)));
}

export async function setAdminSharedSeasonStatus(database: Database, context: AdminSeasonContext, seasonId: string, input: Parameters<typeof setSharedSeasonStatus>[2]) {
  return toSharedSeason(await setSharedSeasonStatus(database, seasonId, input, actorName(context)));
}

export async function archiveAdminSharedSeason(database: Database, context: AdminSeasonContext, seasonId: string, input: { expectedVersion: number }) {
  return toSharedSeason(await archiveSharedSeason(database, seasonId, input, actorName(context)));
}

export function deleteAdminSharedSeason(database: Database, context: AdminSeasonContext, seasonId: string, input: { expectedVersion: number }) {
  return deleteSharedSeason(database, seasonId, input, actorName(context));
}

// Season member routes (/api/admin/seasons/{id}/products/{productId}).

export async function assignAdminProductToSeason(database: Database, context: AdminSeasonContext, seasonId: string, input: Parameters<typeof assignProductToSeason>[2]) {
  return toHarvestAssignment(await assignProductToSeason(database, seasonId, input, actorName(context)));
}

export async function updateAdminSeasonMember(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, input: AdminSeasonUpdateInput) {
  const actor = actorName(context);
  const assignment = await findSeasonAssignment(database, seasonId, productId);
  return toHarvestAssignment(await updateHarvestSeason(database, assignment.id, productId, input, actor));
}

export async function archiveAdminSeasonMember(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, input: { expectedVersion?: number }) {
  const actor = actorName(context);
  const assignment = await findSeasonAssignment(database, seasonId, productId);
  return toHarvestAssignment(await archiveHarvestSeason(database, assignment.id, productId, input, actor));
}

export async function deleteAdminSeasonMember(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, input: { expectedVersion?: number }) {
  const actor = actorName(context);
  const assignment = await findSeasonAssignment(database, seasonId, productId);
  return deleteHarvestSeason(database, assignment.id, productId, actor, input);
}

// Reviewed season links for orders (/api/admin/seasons/reconciliation).

export function previewAdminSeasonReconciliation(database: Database, context: AdminSeasonContext, input: Parameters<typeof previewSeasonReconciliation>[1]) {
  assertAdminActionContext(context);
  return previewSeasonReconciliation(database, input);
}

export async function applyAdminSeasonReconciliation(database: Database, context: AdminSeasonContext, input: Parameters<typeof applySeasonReconciliation>[1]) {
  return applySeasonReconciliation(database, input, actorName(context));
}
