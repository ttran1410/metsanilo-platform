import { randomUUID } from "node:crypto";
import { and, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, harvestSeasons, seasons } from "@/db/schema";
import { env } from "@/lib/env";
import { DomainError } from "./errors";
import { assertValidWindow, createHarvestSeason, findUnfinishedOrder, type SeasonStatus, type SeasonTransaction } from "./seasons";

export type SharedSeasonInput = {
  nameFi: string;
  nameEn: string;
  startDate: string;
  endDate: string;
  status?: SeasonStatus;
  notes?: string | null;
};

async function findSeasonForWrite(tx: SeasonTransaction, seasonId: string, expectedVersion: number) {
  const season = await tx.query.seasons.findFirst({ where: and(eq(seasons.id, seasonId), eq(seasons.shopId, env().SHOP_ID)) });
  if (!season) throw new DomainError("NOT_FOUND", "Season not found", 404);
  if (season.version !== expectedVersion) throw new DomainError("STALE_VERSION", "Season changed", 409);
  return season;
}

async function memberIds(tx: SeasonTransaction, seasonId: string) {
  const rows = await tx.select({ id: harvestSeasons.id }).from(harvestSeasons)
    .where(and(eq(harvestSeasons.shopId, env().SHOP_ID), eq(harvestSeasons.sharedSeasonId, seasonId)));
  return rows.map((row) => row.id);
}

async function writeChange(tx: SeasonTransaction, seasonId: string, version: number, values: Partial<typeof seasons.$inferInsert>) {
  const [updated] = await tx.update(seasons)
    .set({ ...values, version: sql`${seasons.version} + 1` })
    .where(and(eq(seasons.id, seasonId), eq(seasons.shopId, env().SHOP_ID), eq(seasons.version, version)))
    .returning();
  if (!updated) throw new DomainError("STALE_VERSION", "Season changed", 409);
  return updated;
}

async function audit(tx: SeasonTransaction, actor: string, action: string, seasonId: string, details: unknown, createdAt: string) {
  await tx.insert(auditEntries).values({
    id: randomUUID(),
    shopId: env().SHOP_ID,
    actor,
    action,
    entityType: "season",
    entityId: seasonId,
    detailsJson: JSON.stringify(details),
    createdAt,
  });
}

export async function createSharedSeason(database: Database, input: SharedSeasonInput, actor: string) {
  assertValidWindow(input.startDate, input.endDate);
  const now = new Date().toISOString();
  const season = {
    id: randomUUID(),
    shopId: env().SHOP_ID,
    nameFi: input.nameFi.trim(),
    nameEn: input.nameEn.trim(),
    startDate: input.startDate,
    endDate: input.endDate,
    status: input.status ?? "UPCOMING",
    notes: input.notes?.trim() || null,
    version: 1,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await database.transaction(async (tx) => {
    await tx.insert(seasons).values(season);
    await audit(tx, actor, "season.created", season.id, season, now);
  });
  return season;
}

/** Edits names, notes and dates. Dates may not shrink past any product's harvest window (R1). */
export async function updateSharedSeason(
  database: Database,
  seasonId: string,
  input: Partial<Omit<SharedSeasonInput, "status">> & { expectedVersion: number },
  actor: string,
) {
  return database.transaction(async (tx) => {
    const season = await findSeasonForWrite(tx, seasonId, input.expectedVersion);
    if (season.archivedAt) throw new DomainError("SEASON_ARCHIVED", "Archived seasons cannot be edited", 409);
    const startDate = input.startDate ?? season.startDate;
    const endDate = input.endDate ?? season.endDate;
    assertValidWindow(startDate, endDate);

    const outside = await tx.select({ id: harvestSeasons.id, productId: harvestSeasons.productId }).from(harvestSeasons).where(and(
      eq(harvestSeasons.shopId, env().SHOP_ID),
      eq(harvestSeasons.sharedSeasonId, seasonId),
      or(lt(harvestSeasons.startDate, startDate), gt(harvestSeasons.endDate, endDate)),
    ));
    if (outside.length) {
      throw new DomainError("SEASON_WINDOW_CONFLICT", "Season dates would exclude product harvest dates. Change those first.", 409, undefined, {
        assignmentIds: outside.map((row) => row.id),
        productIds: outside.map((row) => row.productId),
      });
    }

    const now = new Date().toISOString();
    const values = {
      nameFi: input.nameFi !== undefined ? input.nameFi.trim() : season.nameFi,
      nameEn: input.nameEn !== undefined ? input.nameEn.trim() : season.nameEn,
      notes: input.notes !== undefined ? input.notes?.trim() || null : season.notes,
      startDate,
      endDate,
      updatedAt: now,
    };
    const updated = await writeChange(tx, seasonId, season.version, values);
    await audit(tx, actor, "season.updated", seasonId, values, now);
    return updated;
  });
}

/**
 * Changes only the season's own status; product statuses are never touched, so resuming a paused season
 * keeps a separately paused product paused (R2). Completing requires every product's orders to be finished (R6).
 */
export async function setSharedSeasonStatus(database: Database, seasonId: string, input: { status: SeasonStatus; expectedVersion: number }, actor: string) {
  return database.transaction(async (tx) => {
    const season = await findSeasonForWrite(tx, seasonId, input.expectedVersion);
    if (season.archivedAt) throw new DomainError("SEASON_ARCHIVED", "Archived seasons cannot change status", 409);
    if (season.status === input.status) return season;
    if (input.status === "COMPLETED" && await findUnfinishedOrder(tx, await memberIds(tx, seasonId))) {
      throw new DomainError("SEASON_HAS_UNFINISHED_ORDERS", "Finish or cancel this season's orders before completing it", 409);
    }
    const now = new Date().toISOString();
    const updated = await writeChange(tx, seasonId, season.version, { status: input.status, updatedAt: now });
    await audit(tx, actor, "season.status_changed", seasonId, { from: season.status, to: input.status }, now);
    return updated;
  });
}

/** Archives a completed season whose windows are all completed or archived; the windows are then frozen but archived separately (R2). */
export async function archiveSharedSeason(database: Database, seasonId: string, input: { expectedVersion: number }, actor: string) {
  return database.transaction(async (tx) => {
    const season = await findSeasonForWrite(tx, seasonId, input.expectedVersion);
    if (season.archivedAt) return season;
    if (season.status !== "COMPLETED") throw new DomainError("SEASON_NOT_COMPLETED", "Complete the season before archiving it", 409);
    const openWindows = await tx.select({ id: harvestSeasons.id, productId: harvestSeasons.productId }).from(harvestSeasons).where(and(
      eq(harvestSeasons.shopId, env().SHOP_ID),
      eq(harvestSeasons.sharedSeasonId, seasonId),
      isNull(harvestSeasons.archivedAt),
      ne(harvestSeasons.status, "COMPLETED"),
    ));
    if (openWindows.length) {
      throw new DomainError("SEASON_WINDOWS_OPEN", "Complete every product's harvest dates before archiving the season", 409, undefined, {
        assignmentIds: openWindows.map((row) => row.id),
        productIds: openWindows.map((row) => row.productId),
      });
    }
    if (await findUnfinishedOrder(tx, await memberIds(tx, seasonId))) {
      throw new DomainError("SEASON_HAS_UNFINISHED_ORDERS", "Finish or cancel this season's orders before archiving it", 409);
    }
    const now = new Date().toISOString();
    const updated = await writeChange(tx, seasonId, season.version, { archivedAt: now, updatedAt: now });
    await audit(tx, actor, "season.archived", seasonId, { status: season.status }, now);
    return updated;
  });
}

/** Permanently deletes a season only while no product has harvest dates in it (R6). */
export async function deleteSharedSeason(database: Database, seasonId: string, input: { expectedVersion: number }, actor: string) {
  await database.transaction(async (tx) => {
    const season = await findSeasonForWrite(tx, seasonId, input.expectedVersion);
    const members = await memberIds(tx, seasonId);
    if (members.length) {
      throw new DomainError("SEASON_IN_USE", "Remove every product from the season before deleting it, or archive it", 409, undefined, { assignmentIds: members });
    }
    const [deleted] = await tx.delete(seasons)
      .where(and(eq(seasons.id, seasonId), eq(seasons.shopId, env().SHOP_ID), eq(seasons.version, season.version)))
      .returning({ id: seasons.id });
    if (!deleted) throw new DomainError("STALE_VERSION", "Season changed", 409);
    await audit(tx, actor, "season.deleted", seasonId, { nameFi: season.nameFi, nameEn: season.nameEn }, new Date().toISOString());
  });
  return true;
}

/** Adds a product to a season with its own harvest window, target and status. Names default to the season's. */
export async function assignProductToSeason(
  database: Database,
  seasonId: string,
  input: { productId: string; startDate: string; endDate: string; status?: SeasonStatus; targetVolumeMl?: number | null; notes?: string | null; nameFi?: string; nameEn?: string },
  actor: string,
) {
  const season = await database.query.seasons.findFirst({ where: and(eq(seasons.id, seasonId), eq(seasons.shopId, env().SHOP_ID)) });
  if (!season) throw new DomainError("NOT_FOUND", "Season not found", 404);
  // createHarvestSeason rechecks the season, containment and overlap inside its own transaction.
  return createHarvestSeason(database, {
    productId: input.productId,
    sharedSeasonId: seasonId,
    nameFi: input.nameFi ?? season.nameFi,
    nameEn: input.nameEn ?? season.nameEn,
    startDate: input.startDate,
    endDate: input.endDate,
    status: input.status ?? "UPCOMING",
    targetVolumeMl: input.targetVolumeMl,
    notes: input.notes,
  }, actor);
}
