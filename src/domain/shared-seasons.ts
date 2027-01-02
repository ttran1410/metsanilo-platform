import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, orders, packages, products, seasons, shops } from "@/db/schema";
import { harvestDayMover } from "@/lib/calendar-date";
import { env } from "@/lib/env";
import { listLegacyReservations } from "./availability";
import { effectiveAssignmentStatus } from "./availability-resolver";
import { DomainError } from "./errors";
import { loadHarvestSales, productSaleGaps } from "./harvest-sale-state";
import { loadHarvestDays } from "./sell-again";
import { CLOSED_ORDER_STATUSES } from "./order-transitions";
import { assertHarvestLitres, insertSeasonHarvests, type SeasonProductInput } from "./harvest-litres";
import { shopToday } from "./shop-time";
import { loadHarvestCapacity, loadHarvestOrders } from "./season-reporting";
import { assertSeasonVersion, assertValidWindow, changedFields, changeHarvestSeason, dayBlocksRemoval, findUnfinishedOrder, insertHarvestSeason, newPauseReason, type SeasonStatus, type SeasonTransaction } from "./seasons";
import { loadPeopleWaiting, noteHarvestStatus } from "./waiting-list";
import { realOrder } from "./test-orders";

export type SharedSeasonInput = {
  nameFi: string;
  nameEn: string;
  startDate: string;
  endDate: string;
  status?: SeasonStatus;
  notes?: string | null;
};

/** The version the client loaded and, to name who changed the season since, its `updatedAt`. */
type Loaded = { expectedVersion: number; expectedUpdatedAt?: string };

async function findSeasonForWrite(tx: SeasonTransaction, seasonId: string, loaded: Loaded) {
  const season = await tx.query.seasons.findFirst({ where: and(eq(seasons.id, seasonId), eq(seasons.shopId, env().SHOP_ID)) });
  if (!season) throw new DomainError("NOT_FOUND", "Season not found", 404);
  await assertSeasonVersion(tx, "season", season, loaded);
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

/** Inserts one shared season with its audit entry, inside the caller's transaction. A copy (`sourceSeasonId`) is audited as `season.cloned`, as Duplicate is. */
export async function insertSharedSeason(tx: SeasonTransaction, { sourceSeasonId, ...input }: SharedSeasonInput & { id?: string; sourceSeasonId?: string }, actor: string) {
  assertValidWindow(input.startDate, input.endDate);
  const now = new Date().toISOString();
  const season = {
    id: input.id ?? randomUUID(),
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
  await tx.insert(seasons).values(season);
  await audit(tx, actor, sourceSeasonId ? "season.cloned" : "season.created", season.id, sourceSeasonId ? { sourceSeasonId, ...season } : season, now);
  return season;
}

/** New dates for one product's harvest, saved together with its season's (#710). */
export type HarvestMove = Loaded & { assignmentId: string; startDate: string; endDate: string };

/** One product's harvest to activate together with its season (#821). */
export type HarvestStart = Loaded & { assignmentId: string };

/** Changes harvests inside the season's transaction. A refusal names the product, and its field errors belong to that harvest. */
async function changeHarvests(tx: SeasonTransaction, seasonId: string, harvests: (HarvestStart & { startDate?: string; endDate?: string; status?: SeasonStatus })[], actor: string) {
  if (!harvests.length) return;
  // Otherwise the second change would edit and audit the harvest again (#763).
  if (new Set(harvests.map((harvest) => harvest.assignmentId)).size !== harvests.length) throw new DomainError("VALIDATION_ERROR", "Each harvest can be listed only once", 422, { harvests: "Each harvest can be listed only once" });
  const members = await tx.select({ id: harvestSeasons.id, productId: harvestSeasons.productId }).from(harvestSeasons)
    .where(and(eq(harvestSeasons.shopId, env().SHOP_ID), eq(harvestSeasons.sharedSeasonId, seasonId)));
  const productOf = new Map(members.map((row) => [row.id, row.productId]));
  for (const { assignmentId, ...change } of harvests) {
    const productId = productOf.get(assignmentId);
    if (!productId) throw new DomainError("NOT_FOUND", "This product has no harvest dates in this season", 404);
    try {
      await changeHarvestSeason(tx, assignmentId, productId, change, actor);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      const fieldErrors = error.fieldErrors && Object.fromEntries(Object.entries(error.fieldErrors).map(([field, message]) => [`harvests.${assignmentId}.${field}`, message]));
      throw new DomainError(error.code, error.message, error.status, fieldErrors, { ...(error.detail as object | undefined), assignmentId, productId });
    }
  }
}

/** Every harvest, archived ones included, lies inside the season's dates (R1). */
async function assertHarvestsInside(tx: SeasonTransaction, seasonId: string, range: { startDate: string; endDate: string }, which: "archived" | "all") {
  const outside = await tx.select({ id: harvestSeasons.id, productId: harvestSeasons.productId }).from(harvestSeasons).where(and(
    eq(harvestSeasons.shopId, env().SHOP_ID),
    eq(harvestSeasons.sharedSeasonId, seasonId),
    which === "archived" ? isNotNull(harvestSeasons.archivedAt) : undefined,
    or(lt(harvestSeasons.startDate, range.startDate), gt(harvestSeasons.endDate, range.endDate)),
  ));
  if (!outside.length) return;
  throw new DomainError("SEASON_WINDOW_CONFLICT", which === "archived"
    ? "Archived harvest dates are kept for history and cannot change. Choose season dates that still cover them."
    : "The new season dates leave out these harvest dates. Change them together with the season.", 409, undefined, {
    assignmentIds: outside.map((row) => row.id),
    productIds: outside.map((row) => row.productId),
  });
}

/** Edits names, notes and dates. `harvests` moves product harvests in the same transaction, so a season can move with its products (#710). */
export async function updateSharedSeason(
  database: Database,
  seasonId: string,
  input: Partial<Omit<SharedSeasonInput, "status">> & Loaded & { harvests?: HarvestMove[] },
  actor: string,
) {
  return database.transaction(async (tx) => {
    const season = await findSeasonForWrite(tx, seasonId, input);
    if (season.archivedAt) throw new DomainError("SEASON_ARCHIVED", "Archived seasons cannot be edited", 409);
    const startDate = input.startDate ?? season.startDate;
    const endDate = input.endDate ?? season.endDate;
    assertValidWindow(startDate, endDate);

    const now = new Date().toISOString();
    const values = {
      nameFi: input.nameFi !== undefined ? input.nameFi.trim() : season.nameFi,
      nameEn: input.nameEn !== undefined ? input.nameEn.trim() : season.nameEn,
      notes: input.notes !== undefined ? input.notes?.trim() || null : season.notes,
      startDate,
      endDate,
    };
    const updated = await writeChange(tx, seasonId, season.version, { ...values, updatedAt: now });
    const changes = changedFields<typeof values>(season, values);
    if (changes) await audit(tx, actor, "season.updated", seasonId, changes, now);
    // Archived harvests first: they rule these dates out, so staff must not cancel an order for a move that cannot happen.
    await assertHarvestsInside(tx, seasonId, values, "archived");
    // After the season, because each harvest is checked against the season's new dates.
    await changeHarvests(tx, seasonId, input.harvests ?? [], actor);
    await assertHarvestsInside(tx, seasonId, values, "all");
    return updated;
  });
}

/**
 * Changes the season's own status. A product's status changes only when `harvests` names it, which activates it in the
 * same transaction (#821), so resuming a paused season keeps a separately paused product paused (R2). Pausing needs a reason (#779). Completing requires every product's orders to be finished (R6).
 */
export async function setSharedSeasonStatus(database: Database, seasonId: string, input: Loaded & { status: SeasonStatus; reason?: string; harvests?: HarvestStart[] }, actor: string) {
  const starts = input.harvests ?? [];
  if (starts.length && input.status !== "ACTIVE") throw new DomainError("VALIDATION_ERROR", "Products can only start when the season becomes active", 422, { harvests: "Only with status ACTIVE" });
  return database.transaction(async (tx) => {
    const season = await findSeasonForWrite(tx, seasonId, input);
    if (season.archivedAt) throw new DomainError("SEASON_ARCHIVED", "Archived seasons cannot change status", 409);
    if (season.status === input.status && !starts.length) return season;
    const reason = newPauseReason(season.status, input.status, input.reason);
    if (input.status === "COMPLETED" && await findUnfinishedOrder(tx, await memberIds(tx, seasonId))) {
      throw new DomainError("SEASON_HAS_UNFINISHED_ORDERS", "Finish or cancel this season's orders before completing it", 409);
    }
    const now = new Date().toISOString();
    const updated = await writeChange(tx, seasonId, season.version, { status: input.status, updatedAt: now });
    if (season.status !== input.status) await audit(tx, actor, "season.status_changed", seasonId, { from: season.status, to: input.status, reason }, now);
    await changeHarvests(tx, seasonId, starts.map((harvest) => ({ ...harvest, status: "ACTIVE" })), actor);
    if (season.status !== input.status) await noteHarvestStatus(tx, env().SHOP_ID, await memberIds(tx, seasonId), input.status);
    return updated;
  });
}

/** Archives a completed season whose windows are all completed or archived; the windows are then frozen but archived separately (R2). */
export async function archiveSharedSeason(database: Database, seasonId: string, input: Loaded, actor: string) {
  return database.transaction(async (tx) => {
    const season = await findSeasonForWrite(tx, seasonId, input);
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
export async function deleteSharedSeason(database: Database, seasonId: string, input: Loaded, actor: string) {
  await database.transaction(async (tx) => {
    const season = await findSeasonForWrite(tx, seasonId, input);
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

/** Adds products to a season, each with its own harvest window, target, status and litres: all of them or none. */
export async function assignProductsToSeason(database: Database, seasonId: string, items: SeasonProductInput[], actor: string) {
  assertHarvestLitres(items);
  return database.transaction(async (tx) => {
    const season = await tx.query.seasons.findFirst({ where: and(eq(seasons.id, seasonId), eq(seasons.shopId, env().SHOP_ID)) });
    if (!season) throw new DomainError("NOT_FOUND", "Season not found", 404);
    return insertSeasonHarvests(tx, season, items, actor);
  });
}

/** The days one harvest holds, with the name staff know it by: its season's, or its own while it has none. */
function heldDays(harvest: HarvestAssignmentRow, season: { nameEn: string } | null) {
  return { startDate: harvest.startDate, endDate: harvest.endDate, seasonName: (season ?? harvest).nameEn };
}

/**
 * The active products a season does not have yet. Each comes with the harvests that already hold days inside the season's
 * dates, archived ones too, because a new harvest may not share a day with any of them (R4, #826). With `includeLitres`
 * it also comes with the days, from today on, where orders without a harvest already hold litres (#703).
 */
export async function listSeasonProductOptions(database: Database, seasonId: string, options: { includeLitres: boolean }) {
  const season = await database.query.seasons.findFirst({ where: and(eq(seasons.id, seasonId), eq(seasons.shopId, env().SHOP_ID)) });
  if (!season) throw new DomainError("NOT_FOUND", "Season not found", 404);
  return listProductOptions(database, season, options);
}

/**
 * The same for a season that is not saved yet, by its days (#830). `saleGaps` is what keeps each product off sale
 * whatever its harvest does, by the rule of the season page (#820). Without `id`, no product is a member.
 */
export async function listProductOptions(database: Database, season: { id?: string; startDate: string; endDate: string }, { includeLitres }: { includeLitres: boolean }) {
  const { SHOP_ID } = env();
  const today = includeLitres ? await shopToday(database, SHOP_ID) : null;
  const [productRows, harvestRows, legacyRows, packaged, shop] = await Promise.all([
    database.select({ id: products.id, nameFi: products.nameFi, nameEn: products.nameEn, color: products.color, showOnReserve: products.showOnReserve }).from(products)
      .where(and(eq(products.shopId, SHOP_ID), eq(products.active, true))).orderBy(asc(products.sortOrder), asc(products.nameFi)),
    database.select({ harvest: harvestSeasons, season: seasons }).from(harvestSeasons)
      .leftJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, harvestSeasons.shopId)))
      .where(and(eq(harvestSeasons.shopId, SHOP_ID), lte(harvestSeasons.startDate, season.endDate), gte(harvestSeasons.endDate, season.startDate)))
      .orderBy(asc(harvestSeasons.startDate), asc(harvestSeasons.id)),
    today === null ? [] : listLegacyReservations(database, { startDate: today > season.startDate ? today : season.startDate, endDate: season.endDate }),
    database.selectDistinct({ productId: packages.productId }).from(packages).where(and(eq(packages.shopId, SHOP_ID), eq(packages.active, true))),
    database.query.shops.findFirst({ where: eq(shops.id, SHOP_ID), columns: { active: true } }),
  ]);
  // A member's harvest lies inside the season, so the date filter keeps it.
  const members = new Set(harvestRows.filter(({ harvest }) => season.id && harvest.sharedSeasonId === season.id).map(({ harvest }) => harvest.productId));
  return productRows.filter((product) => !members.has(product.id)).map(({ showOnReserve, ...product }) => ({
    ...product,
    harvests: harvestRows.filter(({ harvest }) => harvest.productId === product.id)
      .map(({ harvest, season: parent }) => heldDays(harvest, parent)),
    legacyReservations: legacyRows.filter(({ productId }) => productId === product.id).map(({ date, reservedMl, remainingMl }) => ({ date, reservedMl, remainingMl })),
    saleGaps: productSaleGaps({ active: true, showOnReserve }, packaged.some(({ productId }) => productId === product.id), Boolean(shop?.active)),
  }));
}

type HarvestAssignmentRow = typeof harvestSeasons.$inferSelect;

/** Response shape for a product's harvest window: both IDs explicit (#479). */
export function toHarvestAssignment(row: HarvestAssignmentRow) {
  return { ...row, assignmentId: row.id };
}

/** Response shape for a shared season: its ID repeated as `sharedSeasonId` (#479). */
export function toSharedSeason<T extends { id: string }>(season: T) {
  return { ...season, sharedSeasonId: season.id };
}

/** Every season with its number of products, and how many of them behave as paused, the season's own state included (#790). */
export async function listSharedSeasons(database: Database, options: { includeOrderMetrics: boolean }) {
  const { SHOP_ID } = env();
  const archived = sql<string | null>`max(${harvestSeasons.archivedAt})`;
  const [rows, groups, targeted] = await Promise.all([
    database.select().from(seasons).where(eq(seasons.shopId, SHOP_ID)).orderBy(desc(seasons.startDate), asc(seasons.id)),
    database.select({ sharedSeasonId: harvestSeasons.sharedSeasonId, status: harvestSeasons.status, archivedAt: archived, products: count() }).from(harvestSeasons)
      .where(and(eq(harvestSeasons.shopId, SHOP_ID), isNotNull(harvestSeasons.sharedSeasonId)))
      .groupBy(harvestSeasons.sharedSeasonId, harvestSeasons.status, isNull(harvestSeasons.archivedAt)),
    options.includeOrderMetrics ? database.select({ id: harvestSeasons.id, sharedSeasonId: harvestSeasons.sharedSeasonId, targetVolumeMl: harvestSeasons.targetVolumeMl }).from(harvestSeasons)
      .where(and(eq(harvestSeasons.shopId, SHOP_ID), isNotNull(harvestSeasons.sharedSeasonId), isNotNull(harvestSeasons.targetVolumeMl))) : [],
  ]);
  const ordersOf = options.includeOrderMetrics ? await loadHarvestOrders(database, targeted.map((row) => row.id)) : null;
  return rows.map((season) => {
    const own = groups.filter((group) => group.sharedSeasonId === season.id);
    const total = (status?: "PAUSED") => own.reduce((sum, group) => sum + (!status || effectiveAssignmentStatus(group, season) === status ? group.products : 0), 0);
    return { ...toSharedSeason(season), productCount: total(), pausedCount: total("PAUSED"), progress: ordersOf && targetTotals(targeted.filter((row) => row.sharedSeasonId === season.id), (id) => ordersOf(id).fulfilledVolumeMl) };
  });
}

/** What stands in the way of completing, archiving (unfinished orders) or deleting (any order, or a day that blocks removal) each window. */
async function loadAssignmentUsage(database: Database, assignmentIds: string[]) {
  type Orders = { rows: number; first: string | null; last: string | null };
  if (!assignmentIds.length) return { unfinished: new Set<string | null>(), sold: new Map<string | null, Orders>(), credited: new Map<string | null, Orders>(), planned: new Map<string | null, number>() };
  const { SHOP_ID } = env();
  const isUnfinished = notInArray(orders.status, [...CLOSED_ORDER_STATUSES]);
  const today = await shopToday(database, SHOP_ID);
  /** The first and last day of the orders that `holds` picks, of those still inside their harvest's dates: one outside already waits in Review orders. */
  const days = (holds: SQL | undefined) => {
    const day = sql`case when ${and(gte(orders.fulfillmentDate, harvestSeasons.startDate), lte(orders.fulfillmentDate, harvestSeasons.endDate), holds)} then ${orders.fulfillmentDate} end`;
    return { rows: count(), first: sql<string | null>`min(${day})`, last: sql<string | null>`max(${day})` };
  };
  const [unfinished, unfinishedReported, sold, credited, planned] = await Promise.all([
    database.selectDistinct({ id: orders.seasonId }).from(orders)
      .where(and(eq(orders.shopId, SHOP_ID), realOrder, inArray(orders.seasonId, assignmentIds), isUnfinished)),
    database.selectDistinct({ id: orders.reportingAssignmentId }).from(orders)
      .where(and(eq(orders.shopId, SHOP_ID), realOrder, inArray(orders.reportingAssignmentId, assignmentIds), isUnfinished)),
    // One credited to another harvest needs this one's dates only until it is finished, because the server then refuses to leave it out.
    database.select({ id: orders.seasonId, ...days(or(isNull(orders.reportingAssignmentId), eq(orders.reportingAssignmentId, orders.seasonId), isUnfinished)) }).from(orders)
      .innerJoin(harvestSeasons, and(eq(harvestSeasons.id, orders.seasonId), eq(harvestSeasons.shopId, orders.shopId)))
      .where(and(eq(orders.shopId, SHOP_ID), realOrder, inArray(orders.seasonId, assignmentIds))).groupBy(orders.seasonId),
    // An order sold from the harvest it is credited to counts once.
    database.select({ id: orders.reportingAssignmentId, ...days(undefined) }).from(orders)
      .innerJoin(harvestSeasons, and(eq(harvestSeasons.id, orders.reportingAssignmentId), eq(harvestSeasons.shopId, orders.shopId)))
      .where(and(eq(orders.shopId, SHOP_ID), realOrder, inArray(orders.reportingAssignmentId, assignmentIds), sql`${orders.seasonId} is not ${orders.reportingAssignmentId}`)).groupBy(orders.reportingAssignmentId),
    database.select({ id: availability.seasonId, rows: count() }).from(availability)
      .where(and(eq(availability.shopId, SHOP_ID), inArray(availability.seasonId, assignmentIds), dayBlocksRemoval(today))).groupBy(availability.seasonId),
  ]);
  return {
    unfinished: new Set([...unfinished, ...unfinishedReported].map((row) => row.id)),
    sold: new Map(sold.map((row) => [row.id, row])),
    credited: new Map(credited.map((row) => [row.id, row])),
    planned: new Map(planned.map((row) => [row.id, row.rows])),
  };
}

/** `hasSales`: orders were sold from it, so it cannot be deleted while they exist. Other `hasOrders` are reviewed links, which staff can remove. `orderCount` is null for callers who may not read orders. `orderDays`: new dates that leave out a day between these send an order back to Review orders, or are refused (#1246). */
function assignmentUsage(usage: Awaited<ReturnType<typeof loadAssignmentUsage>>, assignmentId: string, includeOrderMetrics: boolean) {
  const groups = [usage.sold.get(assignmentId), usage.credited.get(assignmentId)];
  const sold = groups[0]?.rows ?? 0;
  const orderCount = sold + (groups[1]?.rows ?? 0);
  const days = groups.flatMap((group) => group?.first && group.last ? [group.first, group.last] : []).sort();
  return { hasUnfinishedOrders: usage.unfinished.has(assignmentId), hasSales: sold > 0, hasOrders: orderCount > 0, orderCount: includeOrderMetrics ? orderCount : null, plannedDays: usage.planned.get(assignmentId) ?? 0, orderDays: days.length ? { first: days[0], last: days.at(-1)! } : null };
}

/**
 * The reason of each current pause, read from its audit entry (#779); null when the record is not paused, or was paused
 * without one: before reasons existed, or by being created paused.
 */
async function loadPauseReasons(database: Database, records: { id: string; status: SeasonStatus }[]) {
  const paused = records.filter((record) => record.status === "PAUSED").map((record) => record.id);
  const entries = paused.length ? await database.select({ id: auditEntries.entityId, reason: sql<string | null>`json_extract(${auditEntries.detailsJson}, '$.reason')` }).from(auditEntries)
    .where(and(
      eq(auditEntries.shopId, env().SHOP_ID),
      inArray(auditEntries.action, ["season.status_changed", "harvest_season.updated"]),
      inArray(auditEntries.entityId, paused),
      sql`json_extract(${auditEntries.detailsJson}, '$.to') = 'PAUSED'`,
    ))
    .orderBy(asc(auditEntries.createdAt), sql`${auditEntries}.rowid`) : [];
  const latest = new Map(entries.map((entry) => [entry.id, entry.reason]));
  return (id: string) => latest.get(id) ?? null;
}

/**
 * Progress of a season, the same in the list and on its page: it compares only harvests that have a target, so
 * `fulfilledTowardsTargetMl` can be lower than everything fulfilled, and a missing target is never read as zero.
 */
function targetTotals(harvests: Pick<HarvestAssignmentRow, "id" | "targetVolumeMl">[], fulfilledOf: (id: string) => number) {
  const targeted = harvests.filter((row) => row.targetVolumeMl !== null);
  return {
    targetCount: targeted.length,
    targetVolumeMl: targeted.reduce((sum, row) => sum + (row.targetVolumeMl ?? 0), 0),
    fulfilledTowardsTargetMl: targeted.reduce((sum, row) => sum + fulfilledOf(row.id), 0),
  };
}

/** Season-wide litres. */
function seasonTotals(assignments: HarvestAssignmentRow[], capacityOf: Awaited<ReturnType<typeof loadHarvestCapacity>>, ordersOf: Awaited<ReturnType<typeof loadHarvestOrders>> | null) {
  const total = (rows: HarvestAssignmentRow[], value: (id: string) => number) => rows.reduce((sum, row) => sum + value(row.id), 0);
  const { fulfilledTowardsTargetMl, ...targets } = targetTotals(assignments, (id) => ordersOf?.(id).fulfilledVolumeMl ?? 0);
  return {
    harvestCount: assignments.length,
    ...targets,
    reservedVolumeMl: total(assignments, (id) => capacityOf(id).reservedVolumeMl),
    orderMetrics: ordersOf && {
      orderCount: total(assignments, (id) => ordersOf(id).orderCount),
      orderedVolumeMl: total(assignments, (id) => ordersOf(id).orderedVolumeMl),
      fulfilledVolumeMl: total(assignments, (id) => ordersOf(id).fulfilledVolumeMl),
      fulfilledTowardsTargetMl,
    },
  };
}

/**
 * One season with its products' harvest windows, each with its effective status, sale state, selling periods and, for callers who may act on
 * it (`includeUsage`), what blocks closing or deleting it. `otherHarvests` hold days this one cannot use (R4).
 * Order metrics are included only when the caller may read orders and match the product season summary (`loadHarvestOrders`).
 */
export async function getSharedSeason(database: Database, seasonId: string, options: { includeOrderMetrics: boolean; includeUsage?: boolean; includeWaiting?: boolean }) {
  const { SHOP_ID } = env();
  const season = await database.query.seasons.findFirst({ where: and(eq(seasons.id, seasonId), eq(seasons.shopId, SHOP_ID)) });
  if (!season) throw new DomainError("NOT_FOUND", "Season not found", 404);
  const assignments = await database.select().from(harvestSeasons)
    .where(and(eq(harvestSeasons.shopId, SHOP_ID), eq(harvestSeasons.sharedSeasonId, seasonId)))
    .orderBy(asc(harvestSeasons.startDate), asc(harvestSeasons.id));

  const assignmentIds = assignments.map((row) => row.id);
  const productIds = assignments.map((row) => row.productId);
  const [pauseReasonOf, capacityOf, ordersOf, saleOf, daysOf, others] = await Promise.all([
    loadPauseReasons(database, [season, ...assignments]),
    loadHarvestCapacity(database, assignmentIds),
    options.includeOrderMetrics ? loadHarvestOrders(database, assignmentIds) : null,
    loadHarvestSales(database, assignments.map((harvest) => ({ harvest, season }))),
    loadHarvestDays(database, assignments),
    // All of them, not only those that touch the season: its dates can move, and its harvests with them.
    assignments.length ? database.select({ harvest: harvestSeasons, season: seasons }).from(harvestSeasons)
      .leftJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, harvestSeasons.shopId)))
      .where(and(eq(harvestSeasons.shopId, SHOP_ID), inArray(harvestSeasons.productId, productIds), notInArray(harvestSeasons.id, assignmentIds)))
      .orderBy(asc(harvestSeasons.startDate), asc(harvestSeasons.id)) : [],
  ]);
  const usage = options.includeUsage ? await loadAssignmentUsage(database, assignments.map((row) => row.id)) : null;
  const waiting = options.includeWaiting ? await loadPeopleWaiting(database, SHOP_ID, assignmentIds) : null;
  const productRows = assignments.length
    ? await database.select({ id: products.id, nameFi: products.nameFi, nameEn: products.nameEn, color: products.color }).from(products)
      .where(and(eq(products.shopId, SHOP_ID), inArray(products.id, productIds)))
    : [];
  const productById = new Map(productRows.map((row) => [row.id, row]));
  return {
    season: { ...toSharedSeason(season), pauseReason: pauseReasonOf(season.id) },
    totals: seasonTotals(assignments, capacityOf, ordersOf),
    peopleWaiting: waiting && waiting(),
    assignments: assignments.map((row) => ({
      ...toHarvestAssignment(row),
      product: productById.get(row.productId) ?? null,
      effectiveStatus: effectiveAssignmentStatus(row, season),
      sale: saleOf(row.id),
      ...daysOf(row.id),
      pauseReason: pauseReasonOf(row.id),
      usage: usage && assignmentUsage(usage, row.id, options.includeOrderMetrics),
      peopleWaiting: waiting && waiting(row.id),
      otherHarvests: others.filter(({ harvest }) => harvest.productId === row.productId).map(({ harvest, season: parent }) => heldDays(harvest, parent)),
      plannedVolumeMl: capacityOf(row.id).plannedVolumeMl,
      lastPlannedDate: capacityOf(row.id).lastPlannedDate,
      reservedVolumeMl: capacityOf(row.id).reservedVolumeMl,
      orderMetrics: ordersOf && ordersOf(row.id),
    })),
  };
}

/** One product's harvest windows, newest first, each with its season (null when unmapped), effective status, sale state, selling periods, pause reason and `usage`. */
export async function listProductHarvests(database: Database, productId: string, options: { includeUsage: boolean; includeOrderMetrics: boolean; includeWaiting?: boolean }) {
  const { SHOP_ID } = env();
  const product = await database.query.products.findFirst({ where: and(eq(products.id, productId), eq(products.shopId, SHOP_ID)), columns: { id: true } });
  if (!product) throw new DomainError("NOT_FOUND", "Product not found", 404);
  const rows = await database.select({ harvest: harvestSeasons, season: seasons }).from(harvestSeasons)
    .leftJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, harvestSeasons.shopId)))
    .where(and(eq(harvestSeasons.shopId, SHOP_ID), eq(harvestSeasons.productId, productId)))
    .orderBy(desc(harvestSeasons.startDate), asc(harvestSeasons.id));
  const usage = options.includeUsage ? await loadAssignmentUsage(database, rows.map((row) => row.harvest.id)) : null;
  const waiting = options.includeWaiting ? await loadPeopleWaiting(database, SHOP_ID, rows.map((row) => row.harvest.id)) : null;
  const pauseReasonOf = await loadPauseReasons(database, rows.flatMap(({ harvest, season }) => season ? [harvest, season] : [harvest]));
  const [saleOf, daysOf] = await Promise.all([loadHarvestSales(database, rows), loadHarvestDays(database, rows.map(({ harvest }) => harvest))]);
  return rows.map(({ harvest, season }) => ({
    ...toHarvestAssignment(harvest),
    season: season && { ...toSharedSeason(season), pauseReason: pauseReasonOf(season.id) },
    effectiveStatus: effectiveAssignmentStatus(harvest, season ?? undefined),
    sale: saleOf(harvest.id),
    ...daysOf(harvest.id),
    pauseReason: pauseReasonOf(harvest.id),
    usage: usage && assignmentUsage(usage, harvest.id, options.includeOrderMetrics),
    peopleWaiting: waiting && waiting(harvest.id),
  }));
}

/**
 * Copies a season's configuration into a new UPCOMING season: names, notes, and each unarchived product's
 * window (moved with the season start), target and notes. Windows start UPCOMING. `copyProducts: false` leaves the new
 * season empty, and `copyTargets: false` leaves out the targets (#788).
 * Orders, capacity and fulfillment are never copied, and the products' current sale dates do not move (#692). Everything commits together or not at all.
 */
export async function cloneSharedSeason(
  database: Database,
  sourceSeasonId: string,
  input: { nameFi: string; nameEn: string; startDate: string; endDate: string; notes?: string | null; copyProducts?: boolean; copyTargets?: boolean },
  actor: string,
) {
  assertValidWindow(input.startDate, input.endDate);
  const { SHOP_ID } = env();
  const copyProducts = input.copyProducts ?? true;
  const copyTargets = copyProducts && (input.copyTargets ?? true);
  return database.transaction(async (tx) => {
    const source = await tx.query.seasons.findFirst({ where: and(eq(seasons.id, sourceSeasonId), eq(seasons.shopId, SHOP_ID)) });
    if (!source) throw new DomainError("NOT_FOUND", "Season not found", 404);
    const members = copyProducts ? await tx.select().from(harvestSeasons)
      .where(and(eq(harvestSeasons.shopId, SHOP_ID), eq(harvestSeasons.sharedSeasonId, sourceSeasonId), isNull(harvestSeasons.archivedAt))) : [];

    const now = new Date().toISOString();
    const season = {
      id: randomUUID(),
      shopId: SHOP_ID,
      nameFi: input.nameFi.trim(),
      nameEn: input.nameEn.trim(),
      startDate: input.startDate,
      endDate: input.endDate,
      status: "UPCOMING" as const,
      notes: input.notes !== undefined ? input.notes?.trim() || null : source.notes,
      version: 1,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await tx.insert(seasons).values(season);

    const move = harvestDayMover(source.startDate, input.startDate);
    const assignments = [];
    for (const member of members) {
      assignments.push(await insertHarvestSeason(tx, {
        productId: member.productId,
        sharedSeasonId: season.id,
        nameFi: season.nameFi,
        nameEn: season.nameEn,
        startDate: move(member.startDate),
        endDate: move(member.endDate),
        status: "UPCOMING",
        targetVolumeMl: copyTargets ? member.targetVolumeMl : null,
        notes: member.notes,
      }, actor, { keepSaleDates: true }));
    }
    await audit(tx, actor, "season.cloned", season.id, { sourceSeasonId, copyProducts, copyTargets, assignmentCount: assignments.length }, now);
    return { season: toSharedSeason(season), assignments: assignments.map(toHarvestAssignment) };
  });
}
