import { randomUUID } from "node:crypto";
import type { Database } from "@/db/client";
import { and, desc, eq, gt, gte, inArray, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { auditEntries, availability, harvestSeasons, orders, products, seasons } from "@/db/schema";
import { env } from "@/lib/env";
import { DomainError } from "./errors";
import { CLOSED_ORDER_STATUSES } from "./order-transitions";
import { synchronizeProductAvailabilityWindow } from "./products";

type SeasonDatabase = Pick<Database, "select" | "query">;

export type SeasonStatus = "UPCOMING" | "ACTIVE" | "PAUSED" | "COMPLETED";

export function todayDateStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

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

  const [days, seasonOrders] = await Promise.all([
    database
      .select({ capacityMl: availability.capacityMl, reservedMl: availability.reservedMl })
      .from(availability)
      .where(and(eq(availability.shopId, SHOP_ID), eq(availability.seasonId, seasonId), gte(availability.businessDate, season.startDate), lte(availability.businessDate, season.endDate))),
    database
      .select({ volumeMl: orders.volumeMl })
      .from(orders)
      .where(and(eq(orders.shopId, SHOP_ID), eq(orders.seasonId, seasonId), ne(orders.status, "CANCELLED"))),
  ]);

  const plannedVolumeMl = days.reduce((total, day) => total + day.capacityMl, 0);
  const reservedVolumeMl = days.reduce((total, day) => total + day.reservedMl, 0);
  const orderedVolumeMl = seasonOrders.reduce((total, order) => total + order.volumeMl, 0);

  return {
    season,
    availabilityDays: days.length,
    plannedVolumeMl,
    reservedVolumeMl,
    remainingVolumeMl: Math.max(0, plannedVolumeMl - reservedVolumeMl),
    orderCount: seasonOrders.length,
    orderedVolumeMl,
  };
}

/**
 * The harvest that sets a product's sale dates before the cutover: an ACTIVE one, else one covering today, else the
 * nearest upcoming one (never a later year's copy, #692), else the most recent one. Archived harvests never do.
 */
export async function getActiveHarvestSeason(database: SeasonDatabase, productId: string) {
  const seasons = (await listHarvestSeasons(database, productId)).filter((season) => !season.archivedAt);
  const today = todayDateStr();

  // Find explicit ACTIVE season or date-matched season
  const active = seasons.find((s) => s.status === "ACTIVE") ?? seasons.find((s) => s.startDate <= today && today <= s.endDate);
  // Newest first, so the last upcoming one starts soonest.
  return active ?? seasons.filter((s) => s.startDate > today).at(-1) ?? seasons[0] ?? null;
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

export function assertValidWindow(startDate: string, endDate: string) {
  if (startDate > endDate) throw new DomainError("VALIDATION_ERROR", "Start date cannot be after end date", 422);
}

function assertExpectedVersion(current: { version: number }, expectedVersion: number | undefined, label: string) {
  if (expectedVersion !== undefined && current.version !== expectedVersion) throw new DomainError("STALE_VERSION", `${label} changed`, 409);
}

/** Orders that still need work: every status outside CLOSED_ORDER_STATUSES. */
export async function findUnfinishedOrder(tx: SeasonTransaction, assignmentIds: string[]) {
  if (!assignmentIds.length) return undefined;
  const [order] = await tx.select({ id: orders.id }).from(orders).where(and(
    eq(orders.shopId, env().SHOP_ID),
    inArray(orders.seasonId, assignmentIds),
    notInArray(orders.status, [...CLOSED_ORDER_STATUSES]),
  )).limit(1);
  return order;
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
        startDate: `Season runs ${parent.startDate} to ${parent.endDate}`,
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

  const [overlapping] = await tx.select({ id: harvestSeasons.id, startDate: harvestSeasons.startDate, endDate: harvestSeasons.endDate }).from(harvestSeasons).where(and(
    eq(harvestSeasons.shopId, SHOP_ID),
    eq(harvestSeasons.productId, window.productId),
    lte(harvestSeasons.startDate, window.endDate),
    gte(harvestSeasons.endDate, window.startDate),
    window.id ? ne(harvestSeasons.id, window.id) : undefined,
  )).limit(1);
  if (overlapping) {
    throw new DomainError("SEASON_WINDOW_CONFLICT", "Harvest dates overlap another harvest window of this product", 409, {
      startDate: `Overlaps ${overlapping.startDate} to ${overlapping.endDate}`,
    }, { assignmentId: overlapping.id, productId: window.productId });
  }
}

/** A window may not shrink past orders that still need work or capacity that holds reservations. */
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
    or(lt(availability.businessDate, startDate), gt(availability.businessDate, endDate)),
  )).limit(1);
  if (row) throw new DomainError("PRODUCT_WINDOW_CONFLICT", "Harvest dates would exclude reserved harvest capacity", 409, { availabilityId: row.id });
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

/** Windows of an archived shared season are frozen (#682): only archiving them is still allowed. */
async function assertParentNotArchived(tx: SeasonTransaction, sharedSeasonId: string | null) {
  if (!sharedSeasonId) return;
  const parent = await tx.query.seasons.findFirst({ where: and(eq(seasons.id, sharedSeasonId), eq(seasons.shopId, env().SHOP_ID)), columns: { archivedAt: true } });
  if (parent?.archivedAt) throw new DomainError("SEASON_ARCHIVED", "Harvest dates in an archived season cannot change", 409);
}

async function findHarvestSeason(tx: SeasonTransaction, seasonId: string, productId: string) {
  const existing = await tx.query.harvestSeasons.findFirst({
    where: and(eq(harvestSeasons.id, seasonId), eq(harvestSeasons.shopId, env().SHOP_ID), eq(harvestSeasons.productId, productId)),
  });
  if (!existing) throw new DomainError("NOT_FOUND", "Harvest season not found", 404);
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

export async function createHarvestSeason(database: Database, input: HarvestSeasonCreateInput, actorEmail?: string) {
  return database.transaction((tx) => insertHarvestSeason(tx, input, actorEmail));
}

/**
 * Inserts one harvest window with every create rule, inside the caller's transaction. `keepSaleDates` leaves the
 * product's legacy window alone, for copies that must not affect current sales (#692).
 */
export async function insertHarvestSeason(tx: SeasonTransaction, input: HarvestSeasonCreateInput, actorEmail?: string, options: { keepSaleDates?: boolean } = {}) {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  assertValidWindow(input.startDate, input.endDate);
  // After cutover every new harvest window belongs to a shared season (#479).
  if (SHARED_SEASONS_ENFORCED && !input.sharedSeasonId) {
    throw new DomainError("SEASON_REQUIRED", "Choose the season these harvest dates belong to", 422, { sharedSeasonId: "Required" });
  }

  const id = randomUUID();
  const now = new Date().toISOString();

  // Determine initial status based on dates if not specified
  const today = todayDateStr();
  let defaultStatus: SeasonStatus = "UPCOMING";
  if (input.startDate <= today && today <= input.endDate) {
    defaultStatus = "ACTIVE";
  } else if (today > input.endDate) {
    defaultStatus = "COMPLETED";
  }

  const newSeason = {
    id,
    shopId: SHOP_ID,
    productId: input.productId,
    sharedSeasonId: input.sharedSeasonId ?? null,
    nameFi: input.nameFi.trim(),
    nameEn: input.nameEn.trim(),
    startDate: input.startDate,
    endDate: input.endDate,
    status: input.status ?? defaultStatus,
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
  await writeSeasonAudit(tx, actorEmail, "harvest_season.created", "harvest_season", id, newSeason, now);
  return newSeason;
}

export async function cloneHarvestSeason(
  database: Database,
  sourceSeasonId: string,
  overrides: Partial<Pick<typeof harvestSeasons.$inferInsert, "nameFi" | "nameEn" | "startDate" | "endDate" | "status" | "targetVolumeMl" | "notes">>,
  actorEmail?: string,
  expectedProductId?: string,
) {
  const source = await database.query.harvestSeasons.findFirst({
    where: and(eq(harvestSeasons.id, sourceSeasonId), eq(harvestSeasons.shopId, env().SHOP_ID)),
  });
  if (!source) throw new DomainError("NOT_FOUND", "Harvest season not found", 404);
  if (expectedProductId && source.productId !== expectedProductId) throw new DomainError("NOT_FOUND", "Harvest season not found", 404);

  return createHarvestSeason(database, {
    productId: source.productId,
    nameFi: overrides.nameFi ?? `${source.nameFi} copy`,
    nameEn: overrides.nameEn ?? `${source.nameEn} copy`,
    startDate: overrides.startDate ?? source.startDate,
    endDate: overrides.endDate ?? source.endDate,
    status: overrides.status,
    targetVolumeMl: overrides.targetVolumeMl !== undefined ? overrides.targetVolumeMl : source.targetVolumeMl,
    notes: overrides.notes !== undefined ? overrides.notes : source.notes,
  }, actorEmail);
}

export async function updateHarvestSeason(
  database: Database,
  seasonId: string,
  productId: string,
  input: {
    nameFi?: string;
    nameEn?: string;
    startDate?: string;
    endDate?: string;
    status?: SeasonStatus;
    targetVolumeMl?: number | null;
    notes?: string | null;
    expectedVersion?: number;
  },
  actorEmail?: string
) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const existing = await findHarvestSeason(tx, seasonId, productId);
    assertExpectedVersion(existing, input.expectedVersion, "Harvest season");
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

    const now = new Date().toISOString();
    const updatedValues = {
      nameFi: input.nameFi !== undefined ? input.nameFi.trim() : existing.nameFi,
      nameEn: input.nameEn !== undefined ? input.nameEn.trim() : existing.nameEn,
      startDate,
      endDate,
      status,
      targetVolumeMl: input.targetVolumeMl !== undefined ? input.targetVolumeMl : existing.targetVolumeMl,
      notes: input.notes !== undefined ? (input.notes ? input.notes.trim() : null) : existing.notes,
      updatedAt: now,
    };

    const [updated] = await tx
      .update(harvestSeasons)
      .set({ ...updatedValues, version: sql`${harvestSeasons.version} + 1` })
      .where(and(
        eq(harvestSeasons.id, seasonId),
        eq(harvestSeasons.shopId, SHOP_ID),
        eq(harvestSeasons.productId, productId),
        eq(harvestSeasons.version, existing.version),
      ))
      .returning();
    if (!updated) throw new DomainError("STALE_VERSION", "Harvest season changed", 409);

    await syncLegacyWindowUnlessEnforced(tx, existing.productId);
    await writeSeasonAudit(tx, actorEmail, "harvest_season.updated", "harvest_season", seasonId, updatedValues, now);
    return updated;
  });
}

export async function extendHarvestSeason(
  database: Database,
  seasonId: string,
  productId: string,
  days: number = 7,
  actorEmail?: string
) {
  const { SHOP_ID } = env();
  const existing = await database.query.harvestSeasons.findFirst({
    where: and(
      eq(harvestSeasons.id, seasonId),
      eq(harvestSeasons.shopId, SHOP_ID),
      eq(harvestSeasons.productId, productId),
    ),
  });

  if (!existing) throw new DomainError("NOT_FOUND", "Harvest season not found", 404);

  const newEndDate = addDaysToDateStr(existing.endDate, days);
  return updateHarvestSeason(database, seasonId, productId, { endDate: newEndDate, expectedVersion: existing.version }, actorEmail);
}

/** Archives one product's harvest window; it keeps its dates, orders and capacity for history. */
export async function archiveHarvestSeason(database: Database, seasonId: string, productId: string, input: { expectedVersion?: number }, actorEmail?: string) {
  const { SHOP_ID } = env();
  return database.transaction(async (tx) => {
    const existing = await findHarvestSeason(tx, seasonId, productId);
    assertExpectedVersion(existing, input.expectedVersion, "Harvest season");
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
    await writeSeasonAudit(tx, actorEmail, "harvest_season.archived", "harvest_season", seasonId, { productId, sharedSeasonId: existing.sharedSeasonId }, now);
    return archived;
  });
}

/** Permanently deletes a harvest window only when nothing uses it: no capacity rows, orders or reporting links. */
export async function deleteHarvestSeason(database: Database, seasonId: string, productId: string, actorEmail?: string, input: { expectedVersion?: number } = {}) {
  const { SHOP_ID } = env();
  await database.transaction(async (tx) => {
    const existing = await findHarvestSeason(tx, seasonId, productId);
    assertExpectedVersion(existing, input.expectedVersion, "Harvest season");
    await assertParentNotArchived(tx, existing.sharedSeasonId);
    await assertHarvestSeasonUnused(tx, existing);

    const [deleted] = await tx.delete(harvestSeasons).where(and(
      eq(harvestSeasons.id, seasonId),
      eq(harvestSeasons.shopId, SHOP_ID),
      eq(harvestSeasons.productId, productId),
    )).returning({ id: harvestSeasons.id });
    if (!deleted) throw new DomainError("NOT_FOUND", "Harvest season not found", 404);

    await syncLegacyWindowUnlessEnforced(tx, existing.productId);
    await writeSeasonAudit(tx, actorEmail, "harvest_season.deleted", "harvest_season", seasonId, { seasonId, productId: existing.productId }, new Date().toISOString());
  });

  return true;
}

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
  )).limit(1);
  if (plannedDay) {
    throw new DomainError("SEASON_IN_USE", "Harvest season cannot be deleted while it has planned capacity. Clear the capacity or archive it.", 409, {
      availabilityId: plannedDay.id,
    });
  }
}

export async function syncProductLegacyWindow(database: Pick<Database, "select" | "query" | "update">, productId: string) {
  const { SHOP_ID } = env();
  const activeSeason = await getActiveHarvestSeason(database, productId);
  if (!activeSeason) return;

  const [updatedProduct] = await database
    .update(products)
    .set({
      availableFrom: activeSeason.startDate,
      availableThrough: activeSeason.endDate,
    })
    .where(and(eq(products.id, productId), eq(products.shopId, SHOP_ID)))
    .returning({ id: products.id });
  if (!updatedProduct) throw new DomainError("NOT_FOUND", "Product not found", 404);

  await synchronizeProductAvailabilityWindow(database, productId, activeSeason.startDate, activeSeason.endDate);
}
