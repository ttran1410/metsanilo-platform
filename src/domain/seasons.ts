import { randomUUID } from "node:crypto";
import type { Database } from "@/db/client";
import { and, asc, desc, eq, gt, gte, inArray, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { auditEntries, availability, harvestSeasons, orders, products, seasons } from "@/db/schema";
import { env } from "@/lib/env";
import { bilingualName, formatDateRange } from "@/lib/format";
import { DomainError } from "./errors";
import { settingsConflict } from "./settings-conflict";
import { CLOSED_ORDER_STATUSES } from "./order-transitions";
import { shopToday } from "./shop-time";
import { synchronizeProductAvailabilityWindow } from "./products";
import { forgetPlacesIn, noteHarvestStatus } from "./waiting-list";
import { loadHarvestCapacity, loadHarvestOrders } from "./season-reporting";

type SeasonDatabase = Pick<Database, "select" | "query">;

export type SeasonStatus = "UPCOMING" | "ACTIVE" | "PAUSED" | "COMPLETED";

export function addDaysToDateStr(dateStr: string, days: number) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function listHarvestSeasons(database: SeasonDatabase, productId: string) {
  const { SHOP_ID } = env();
  return database
    .select()
    .from(harvestSeasons)
    .where(and(eq(harvestSeasons.shopId, SHOP_ID), eq(harvestSeasons.productId, productId)))
    .orderBy(desc(harvestSeasons.startDate));
}

export async function getHarvestSeasonSummary(database: Database, seasonId: string) {
  const { SHOP_ID } = env();
  const season = await database.query.harvestSeasons.findFirst({
    where: and(eq(harvestSeasons.id, seasonId), eq(harvestSeasons.shopId, SHOP_ID)),
  });
  if (!season) throw new DomainError("NOT_FOUND", "Harvest season not found", 404);

  const [capacityOf, ordersOf] = await Promise.all([loadHarvestCapacity(database, [seasonId]), loadHarvestOrders(database, [seasonId])]);
  const capacity = capacityOf(seasonId);
  return {
    season,
    ...capacity,
    remainingVolumeMl: Math.max(0, capacity.plannedVolumeMl - capacity.reservedVolumeMl),
    ...ordersOf(seasonId),
  };
}

/**
 * The harvest that sets a product's sale dates before the cutover: the ACTIVE or PAUSED one covering today, so advance
 * sales of the next harvest never stop the current one (#777), else the nearest future ACTIVE one, else any covering
 * today, else the nearest upcoming one (never a later year's copy, #692), else the most recent one. Archived never do.
 */
export async function getActiveHarvestSeason(database: SeasonDatabase, productId: string) {
  const seasons = (await listHarvestSeasons(database, productId)).filter((season) => !season.archivedAt);
  const today = await shopToday(database, env().SHOP_ID);
  // A product's harvests never overlap, so at most one covers today.
  const current = seasons.find((s) => s.startDate <= today && today <= s.endDate);
  if (current?.status === "ACTIVE" || current?.status === "PAUSED") return current;
  // Newest first, so the last upcoming one starts soonest.
  const upcoming = seasons.filter((s) => s.startDate > today);
  return upcoming.findLast((s) => s.status === "ACTIVE") ?? current ?? upcoming.at(-1) ?? seasons[0] ?? null;
}

export async function getHarvestSeasonForDate(database: SeasonDatabase, productId: string, date: string) {
  const { SHOP_ID } = env();
  const seasons = await database
    .select()
    .from(harvestSeasons)
    .where(and(eq(harvestSeasons.shopId, SHOP_ID), eq(harvestSeasons.productId, productId), lte(harvestSeasons.startDate, date), gte(harvestSeasons.endDate, date)))
    .orderBy(desc(harvestSeasons.status), desc(harvestSeasons.startDate));
  return seasons.find((season) => season.status === "ACTIVE") ?? seasons[0] ?? null;
}

export type SeasonTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type HarvestSeasonRow = typeof harvestSeasons.$inferSelect;

export const LAST_DAY_FIRST = "The last day cannot be before the first day";

export function assertValidWindow(startDate: string, endDate: string) {
  if (startDate > endDate) throw new DomainError("VALIDATION_ERROR", LAST_DAY_FIRST, 422, { endDate: LAST_DAY_FIRST });
}

/** Refuses an old version. `expectedUpdatedAt` is the `updatedAt` the client loaded, which tells whose changes it has not seen. */
export async function assertSeasonVersion(tx: SeasonTransaction, entityType: "season" | "harvest_season", current: { id: string; version: number }, { expectedVersion, expectedUpdatedAt }: { expectedVersion?: number; expectedUpdatedAt?: string }) {
  if (expectedVersion === undefined || current.version === expectedVersion) return;
  throw await settingsConflict(tx, { shopId: env().SHOP_ID, entityType, entityId: current.id, message: entityType === "season" ? "Season changed" : "Harvest season changed", since: expectedUpdatedAt });
}

/** An order that still needs work and was sold from, or is credited to, one of these harvests (R6, #778). */
export async function findUnfinishedOrder(tx: SeasonTransaction, assignmentIds: string[]) {
  if (!assignmentIds.length) return undefined;
  const [order] = await tx.select({ id: orders.id }).from(orders).where(and(
    eq(orders.shopId, env().SHOP_ID),
    or(inArray(orders.seasonId, assignmentIds), inArray(orders.reportingAssignmentId, assignmentIds)),
    notInArray(orders.status, [...CLOSED_ORDER_STATUSES]),
  )).limit(1);
  return order;
}

/** A harvest as staff know it, by its season or else its own name: "Summer 2027 (Kesä 2027), 1 Jul 2027 – 31 Jul 2027". */
function harvestLabel(harvest: Pick<HarvestSeasonRow, "nameFi" | "nameEn" | "startDate" | "endDate" | "archivedAt">, season: { nameFi: string; nameEn: string } | null) {
  return `${bilingualName(season ?? harvest)}, ${formatDateRange(harvest, "en")}${harvest.archivedAt ? ", archived" : ""}`;
}

/**
 * Checks one harvest window against R1 and R4: it lies inside its shared season, the product has no other
 * window in that season, and it shares no day with any other window of the product (legacy, paused,
 * completed and archived windows included). Runs inside the write transaction, which SQLite serializes.
 */
async function assertAssignmentWindow(
  tx: SeasonTransaction,
  window: { id?: string; productId: string; sharedSeasonId: string | null; startDate: string; endDate: string },
) {
  const { SHOP_ID } = env();
  assertValidWindow(window.startDate, window.endDate);

  if (window.sharedSeasonId) {
    const parent = await tx.query.seasons.findFirst({ where: and(eq(seasons.id, window.sharedSeasonId), eq(seasons.shopId, SHOP_ID)) });
    if (!parent) throw new DomainError("NOT_FOUND", "Season not found", 404);
    if (window.startDate < parent.startDate || window.endDate > parent.endDate) {
      throw new DomainError("SEASON_OUTSIDE_PARENT", "Harvest dates must lie inside the season. Extend the season first.", 409, {
        startDate: `The season runs ${formatDateRange(parent, "en")}`,
      }, { productId: window.productId });
    }
    const [sibling] = await tx.select({ id: harvestSeasons.id }).from(harvestSeasons).where(and(
      eq(harvestSeasons.shopId, SHOP_ID),
      eq(harvestSeasons.sharedSeasonId, window.sharedSeasonId),
      eq(harvestSeasons.productId, window.productId),
      window.id ? ne(harvestSeasons.id, window.id) : undefined,
    )).limit(1);
    if (sibling) throw new DomainError("SEASON_ASSIGNMENT_EXISTS", "This product already has harvest dates in this season", 409, undefined, { assignmentId: sibling.id });
  }

  const [overlapping] = await tx.select({ harvest: harvestSeasons, season: seasons }).from(harvestSeasons)
    .leftJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, harvestSeasons.shopId))).where(and(
    eq(harvestSeasons.shopId, SHOP_ID),
    eq(harvestSeasons.productId, window.productId),
    lte(harvestSeasons.startDate, window.endDate),
    gte(harvestSeasons.endDate, window.startDate),
    window.id ? ne(harvestSeasons.id, window.id) : undefined,
  )).limit(1);
  if (overlapping) {
    throw new DomainError("SEASON_WINDOW_CONFLICT", "Harvest dates overlap another harvest window of this product", 409, {
      startDate: `Overlaps ${harvestLabel(overlapping.harvest, overlapping.season)}`,
    }, { assignmentId: overlapping.harvest.id, productId: window.productId });
  }
}

/** A window may not shrink past orders that still need work, or past litres reserved from today on (finished orders keep past litres, #724). */
async function assertNoDependenciesOutside(tx: SeasonTransaction, assignmentId: string, startDate: string, endDate: string) {
  const { SHOP_ID } = env();
  const [order] = await tx.select({ id: orders.id }).from(orders).where(and(
    eq(orders.shopId, SHOP_ID),
    eq(orders.seasonId, assignmentId),
    notInArray(orders.status, [...CLOSED_ORDER_STATUSES]),
    or(lt(orders.fulfillmentDate, startDate), gt(orders.fulfillmentDate, endDate)),
  )).limit(1);
  if (order) throw new DomainError("PRODUCT_WINDOW_CONFLICT", "Harvest dates would exclude an unfinished order", 409, { orderId: order.id });

  const [row] = await tx.select({ id: availability.id }).from(availability).where(and(
    eq(availability.shopId, SHOP_ID),
    eq(availability.seasonId, assignmentId),
    gt(availability.reservedMl, 0),
    gte(availability.businessDate, await shopToday(tx, SHOP_ID)),
    or(lt(availability.businessDate, startDate), gt(availability.businessDate, endDate)),
  )).limit(1);
  if (row) throw new DomainError("PRODUCT_WINDOW_CONFLICT", "Harvest dates would exclude reserved harvest capacity", 409, { availabilityId: row.id });
}

/**
 * Days planned before a harvest was made shorter keep their litres outside it. Those it takes in again, from today on,
 * lose the ones nobody reserved, or the shop would sell days that staff did not choose (#1419, #1530). With the season
 * switch off, reopening them is how the shop works (#485).
 */
async function emptyReturningDays(tx: SeasonTransaction, before: { id: string; productId: string; startDate: string; endDate: string }, after: { startDate: string; endDate: string }, actor: string | undefined, now: string) {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  if (!SHARED_SEASONS_ENFORCED || (after.startDate >= before.startDate && after.endDate <= before.endDate)) return;
  const returning = await tx.select({ id: availability.id, date: availability.businessDate }).from(availability).where(and(
    eq(availability.shopId, SHOP_ID),
    eq(availability.seasonId, before.id),
    gt(availability.capacityMl, availability.reservedMl),
    gte(availability.businessDate, await shopToday(tx, SHOP_ID)),
    gte(availability.businessDate, after.startDate),
    lte(availability.businessDate, after.endDate),
    or(lt(availability.businessDate, before.startDate), gt(availability.businessDate, before.endDate)),
  )).orderBy(availability.businessDate);
  if (!returning.length) return;
  await tx.update(availability).set({ capacityMl: sql`${availability.reservedMl}`, version: sql`${availability.version} + 1`, updatedAt: now })
    .where(and(eq(availability.shopId, SHOP_ID), inArray(availability.id, returning.map(({ id }) => id))));
  await tx.insert(auditEntries).values({
    id: randomUUID(), shopId: SHOP_ID, actor: actor ?? "system", action: "availability.planned", entityType: "product", entityId: before.productId,
    detailsJson: JSON.stringify({ seasonId: before.id, dates: returning.map(({ date }) => date), capacityMl: 0 }), createdAt: now,
  });
}

async function syncLegacyWindowUnlessEnforced(tx: SeasonTransaction, productId: string) {
  if (!env().SHARED_SEASONS_ENFORCED) await syncProductLegacyWindow(tx, productId);
}

async function writeSeasonAudit(tx: SeasonTransaction, actor: string | undefined, action: string, entityType: string, entityId: string, details: unknown, createdAt: string) {
  if (!actor) return;
  await tx.insert(auditEntries).values({
    id: randomUUID(),
    shopId: env().SHOP_ID,
    actor,
    action,
    entityType,
    entityId,
    detailsJson: JSON.stringify(details),
    createdAt,
  });
}

/** The fields an edit changed, with their values before and after; undefined when it changed none (#780). */
export function changedFields<Values extends object>(current: Values, next: Values) {
  const keys = (Object.keys(next) as (keyof Values)[]).filter((key) => current[key] !== next[key]);
  if (!keys.length) return undefined;
  const pick = (values: Values) => Object.fromEntries(keys.map((key) => [key, values[key]]));
  return { before: pick(current), after: pick(next) };
}

/** The reason to store when a season or harvest becomes paused; undefined for any other change (#779). */
export function newPauseReason(from: SeasonStatus, to: SeasonStatus, reason: string | undefined) {
  if (to !== "PAUSED" || from === "PAUSED") return undefined;
  const trimmed = reason?.trim() ?? "";
  if (trimmed.length < 2 || trimmed.length > 500) {
    throw new DomainError("VALIDATION_ERROR", "Give a reason for the pause", 422, { reason: "Write 2 to 500 characters" });
  }
  return trimmed;
}

/** Windows of an archived shared season are frozen (#682): only archiving them is still allowed. */
async function assertParentNotArchived(tx: SeasonTransaction, sharedSeasonId: string | null) {
  if (!sharedSeasonId) return;
  const parent = await tx.query.seasons.findFirst({ where: and(eq(seasons.id, sharedSeasonId), eq(seasons.shopId, env().SHOP_ID)), columns: { archivedAt: true } });
  if (parent?.archivedAt) throw new DomainError("SEASON_ARCHIVED", "Harvest dates in an archived season cannot change", 409);
}

/**
 * What a harvest command was sent for. A harvest removed and added again has a new ID but may repeat the version,
 * so commands name the ID too, and those sent through a season also name that season (#761).
 */
type HarvestTarget = { expectedVersion?: number; expectedUpdatedAt?: string; sharedSeasonId?: string };

async function findHarvestSeason(tx: SeasonTransaction, seasonId: string, productId: string, target: HarvestTarget) {
  const existing = await tx.query.harvestSeasons.findFirst({
    where: and(
      eq(harvestSeasons.id, seasonId),
      eq(harvestSeasons.shopId, env().SHOP_ID),
      eq(harvestSeasons.productId, productId),
      target.sharedSeasonId ? eq(harvestSeasons.sharedSeasonId, target.sharedSeasonId) : undefined,
    ),
  });
  if (!existing) throw new DomainError("NOT_FOUND", "Harvest season not found", 404);
  await assertSeasonVersion(tx, "harvest_season", existing, target);
  return existing;
}

export type HarvestSeasonCreateInput = {
  productId: string;
  sharedSeasonId?: string | null;
  nameFi: string;
  nameEn: string;
  startDate: string;
  endDate: string;
  status?: SeasonStatus;
  targetVolumeMl?: number | null;
  notes?: string | null;
};

export async function createHarvestSeason(database: Database, input: HarvestSeasonCreateInput, actor?: string) {
  return database.transaction((tx) => insertHarvestSeason(tx, input, actor));
}

/**
 * Inserts one harvest window with every create rule, inside the caller's transaction. `keepSaleDates` leaves the
 * product's legacy window alone, for copies that must not affect current sales (#692).
 */
export async function insertHarvestSeason(tx: SeasonTransaction, input: HarvestSeasonCreateInput, actor?: string, options: { keepSaleDates?: boolean } = {}) {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  assertValidWindow(input.startDate, input.endDate);
  // After cutover every new harvest window belongs to a shared season (#479).
  if (SHARED_SEASONS_ENFORCED && !input.sharedSeasonId) {
    throw new DomainError("SEASON_REQUIRED", "Choose the season these harvest dates belong to", 422, { sharedSeasonId: "Required" });
  }

  const id = randomUUID();
  const now = new Date().toISOString();

  const newSeason = {
    id,
    shopId: SHOP_ID,
    productId: input.productId,
    sharedSeasonId: input.sharedSeasonId ?? null,
    nameFi: input.nameFi.trim(),
    nameEn: input.nameEn.trim(),
    startDate: input.startDate,
    endDate: input.endDate,
    status: input.status ?? "UPCOMING",
    targetVolumeMl: input.targetVolumeMl ?? null,
    notes: input.notes?.trim() ?? null,
    version: 1,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  const product = await tx.query.products.findFirst({ where: and(eq(products.id, input.productId), eq(products.shopId, SHOP_ID)), columns: { id: true } });
  if (!product) throw new DomainError("NOT_FOUND", "Product not found", 404);
  if (newSeason.sharedSeasonId) {
    const parent = await tx.query.seasons.findFirst({ where: and(eq(seasons.id, newSeason.sharedSeasonId), eq(seasons.shopId, SHOP_ID)) });
    if (parent?.archivedAt) throw new DomainError("SEASON_ARCHIVED", "Archived seasons cannot take new products", 409);
  }
  await assertAssignmentWindow(tx, newSeason);
  await tx.insert(harvestSeasons).values(newSeason);
  if (!options.keepSaleDates) await syncLegacyWindowUnlessEnforced(tx, input.productId);
  await writeSeasonAudit(tx, actor, "harvest_season.created", "harvest_season", id, newSeason, now);
  return newSeason;
}

export type HarvestSeasonUpdateInput = HarvestTarget & {
  nameFi?: string;
  nameEn?: string;
  startDate?: string;
  endDate?: string;
  status?: SeasonStatus;
  targetVolumeMl?: number | null;
  notes?: string | null;
  /** Why sales stop; required when the harvest becomes PAUSED, otherwise ignored. */
  reason?: string;
};

export async function updateHarvestSeason(database: Database, seasonId: string, productId: string, input: HarvestSeasonUpdateInput, actor?: string) {
  return database.transaction((tx) => changeHarvestSeason(tx, seasonId, productId, input, actor));
}

/** Changes one harvest window with every edit rule and its audit entry, inside the caller's transaction. */
export async function changeHarvestSeason(tx: SeasonTransaction, seasonId: string, productId: string, input: HarvestSeasonUpdateInput, actor?: string) {
  const { SHOP_ID } = env();
  const existing = await findHarvestSeason(tx, seasonId, productId, input);
  if (existing.archivedAt) throw new DomainError("SEASON_ARCHIVED", "Archived harvest seasons cannot be edited", 409);
  await assertParentNotArchived(tx, existing.sharedSeasonId);

  const startDate = input.startDate ?? existing.startDate;
  const endDate = input.endDate ?? existing.endDate;
  const status = input.status ?? existing.status;
  if (startDate !== existing.startDate || endDate !== existing.endDate) {
    await assertAssignmentWindow(tx, { id: seasonId, productId, sharedSeasonId: existing.sharedSeasonId, startDate, endDate });
    await assertNoDependenciesOutside(tx, seasonId, startDate, endDate);
  } else {
    assertValidWindow(startDate, endDate);
  }
  if (status === "COMPLETED" && existing.status !== "COMPLETED" && await findUnfinishedOrder(tx, [seasonId])) {
    throw new DomainError("SEASON_HAS_UNFINISHED_ORDERS", "Finish or cancel this harvest's orders before completing it", 409);
  }

  const reason = newPauseReason(existing.status, status, input.reason);

  const now = new Date().toISOString();
  const values = {
    nameFi: input.nameFi !== undefined ? input.nameFi.trim() : existing.nameFi,
    nameEn: input.nameEn !== undefined ? input.nameEn.trim() : existing.nameEn,
    startDate,
    endDate,
    status,
    targetVolumeMl: input.targetVolumeMl !== undefined ? input.targetVolumeMl : existing.targetVolumeMl,
    notes: input.notes !== undefined ? (input.notes ? input.notes.trim() : null) : existing.notes,
  };

  const [updated] = await tx
    .update(harvestSeasons)
    .set({ ...values, updatedAt: now, version: sql`${harvestSeasons.version} + 1` })
    .where(and(
      eq(harvestSeasons.id, seasonId),
      eq(harvestSeasons.shopId, SHOP_ID),
      eq(harvestSeasons.productId, productId),
      eq(harvestSeasons.version, existing.version),
    ))
    .returning();
  if (!updated) throw new DomainError("STALE_VERSION", "Harvest season changed", 409);

  await emptyReturningDays(tx, existing, updated, actor, now);
  await syncLegacyWindowUnlessEnforced(tx, existing.productId);
  if (status !== existing.status) await noteHarvestStatus(tx, SHOP_ID, [seasonId], status);
  const changes = changedFields<typeof values>(existing, values);
  if (changes) {
    await writeSeasonAudit(tx, actor, "harvest_season.updated", "harvest_season", seasonId, {
      productId,
      sharedSeasonId: existing.sharedSeasonId,
      ...(status !== existing.status ? { from: existing.status, to: status, reason } : {}),
      ...changes,
    }, now);
  }
  return updated;
}

/** Archives one product's harvest window; it keeps its dates, orders and capacity for history. */
export async function archiveHarvestSeason(database: Database, seasonId: string, productId: string, input: HarvestTarget, actor?: string) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const existing = await findHarvestSeason(tx, seasonId, productId, input);
    if (existing.archivedAt) return existing;
    if (await findUnfinishedOrder(tx, [seasonId])) {
      throw new DomainError("SEASON_HAS_UNFINISHED_ORDERS", "Finish or cancel this harvest's orders before archiving it", 409);
    }
    const now = new Date().toISOString();
    const [archived] = await tx.update(harvestSeasons)
      .set({ archivedAt: now, updatedAt: now, version: sql`${harvestSeasons.version} + 1` })
      .where(and(eq(harvestSeasons.id, seasonId), eq(harvestSeasons.shopId, SHOP_ID), eq(harvestSeasons.version, existing.version)))
      .returning();
    if (!archived) throw new DomainError("STALE_VERSION", "Harvest season changed", 409);
    await syncLegacyWindowUnlessEnforced(tx, productId);
    await writeSeasonAudit(tx, actor, "harvest_season.archived", "harvest_season", seasonId, { productId, sharedSeasonId: existing.sharedSeasonId }, now);
    return archived;
  });
}

/** Permanently deletes a harvest window only when nothing uses it: no orders, reporting links, reserved litres or litres planned from today on. Its other days go with it (#733, #839). */
export async function deleteHarvestSeason(database: Database, seasonId: string, productId: string, actor?: string, input: HarvestTarget = {}) {
  const { SHOP_ID } = env();
  await database.transaction(async (tx) => {
    const existing = await findHarvestSeason(tx, seasonId, productId, input);
    await assertParentNotArchived(tx, existing.sharedSeasonId);
    await assertHarvestSeasonUnused(tx, existing);
    const removedDays = await tx.delete(availability).where(and(eq(availability.shopId, SHOP_ID), eq(availability.seasonId, seasonId))).returning({ date: availability.businessDate });
    await forgetPlacesIn(tx, SHOP_ID, [seasonId], "HARVEST_DELETED");

    const [deleted] = await tx.delete(harvestSeasons).where(and(
      eq(harvestSeasons.id, seasonId),
      eq(harvestSeasons.shopId, SHOP_ID),
      eq(harvestSeasons.productId, productId),
    )).returning({ id: harvestSeasons.id });
    if (!deleted) throw new DomainError("NOT_FOUND", "Harvest season not found", 404);

    await syncLegacyWindowUnlessEnforced(tx, existing.productId);
    await writeSeasonAudit(tx, actor, "harvest_season.deleted", "harvest_season", seasonId, { seasonId, productId: existing.productId, removedDates: removedDays.map((day) => day.date).sort() }, new Date().toISOString());
  });

  return true;
}

/** A day that keeps its harvest from being deleted: litres are reserved on it, or planned from today on. Staff cannot empty a past day, so an unused one goes with the harvest (#839). */
export const dayBlocksRemoval = (today: string) => or(gt(availability.reservedMl, 0), and(gt(availability.capacityMl, 0), gte(availability.businessDate, today)));

async function assertHarvestSeasonUnused(tx: SeasonTransaction, season: HarvestSeasonRow) {
  const { SHOP_ID } = env();
  const [linkedOrder] = await tx.select({ id: orders.id }).from(orders).where(and(
    eq(orders.shopId, SHOP_ID),
    or(eq(orders.seasonId, season.id), eq(orders.reportingAssignmentId, season.id)),
  )).limit(1);
  if (linkedOrder) {
    throw new DomainError("SEASON_IN_USE", "Harvest season cannot be deleted while orders reference it", 409, {
      seasonId: "Order history uses this season",
    });
  }

  const [plannedDay] = await tx.select({ id: availability.id }).from(availability).where(and(
    eq(availability.shopId, SHOP_ID),
    eq(availability.seasonId, season.id),
    dayBlocksRemoval(await shopToday(tx, SHOP_ID)),
  )).orderBy(asc(availability.businessDate)).limit(1);
  if (plannedDay) {
    throw new DomainError("SEASON_IN_USE", "Harvest season cannot be deleted while it has planned capacity. Set its days to 0 L in Availability, or archive it.", 409, {
      availabilityId: plannedDay.id,
    });
  }
}

export async function syncProductLegacyWindow(database: Pick<Database, "select" | "query" | "update">, productId: string) {
  const { SHOP_ID } = env();
  const activeSeason = await getActiveHarvestSeason(database, productId);
  if (!activeSeason) return;
  const { startDate, endDate } = activeSeason;

  const product = await database.query.products.findFirst({ where: and(eq(products.id, productId), eq(products.shopId, SHOP_ID)), columns: { availableFrom: true, availableThrough: true } });
  if (!product) throw new DomainError("NOT_FOUND", "Product not found", 404);
  const datesChanged = product.availableFrom !== startDate || product.availableThrough !== endDate;
  if (datesChanged) {
    await database.update(products).set({ availableFrom: startDate, availableThrough: endDate })
      .where(and(eq(products.id, productId), eq(products.shopId, SHOP_ID)));
  }

  await synchronizeProductAvailabilityWindow(database, productId, startDate, endDate, { datesChanged });
}
