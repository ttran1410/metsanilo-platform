import type { Database } from "@/db/client";
import { cloneHarvestSeason, createHarvestSeason, deleteHarvestSeason, extendHarvestSeason, getHarvestSeasonSummary, listHarvestSeasons, updateHarvestSeason } from "./seasons";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";

export type AdminSeasonContext = AdminActionContext;
export type AdminSeasonCreateInput = Parameters<typeof createHarvestSeason>[1];
export type AdminSeasonUpdateInput = Parameters<typeof updateHarvestSeason>[3];

export function listAdminSeasons(database: Database, context: AdminSeasonContext, productId: string) {
  assertAdminActionContext(context);
  return listHarvestSeasons(database, productId);
}

export function getAdminSeasonSummary(database: Database, context: AdminSeasonContext, seasonId: string) {
  assertAdminActionContext(context);
  return getHarvestSeasonSummary(database, seasonId);
}

function actorName(context: AdminSeasonContext) {
  assertAdminActionContext(context);
  return context.actor.email ?? context.actor.id;
}

export function createAdminSeason(database: Database, context: AdminSeasonContext, input: AdminSeasonCreateInput) {
  return createHarvestSeason(database, input, actorName(context));
}

export function cloneAdminSeason(database: Database, context: AdminSeasonContext, sourceSeasonId: string, input: Parameters<typeof cloneHarvestSeason>[2], productId: string) {
  return cloneHarvestSeason(database, sourceSeasonId, input, actorName(context), productId);
}

export function updateAdminSeason(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, input: AdminSeasonUpdateInput) {
  return updateHarvestSeason(database, seasonId, productId, input, actorName(context));
}

export function extendAdminSeason(database: Database, context: AdminSeasonContext, seasonId: string, productId: string, days: number) {
  return extendHarvestSeason(database, seasonId, productId, days, actorName(context));
}

export function deleteAdminSeason(database: Database, context: AdminSeasonContext, seasonId: string, productId: string) {
  return deleteHarvestSeason(database, seasonId, productId, actorName(context));
}
