import { randomUUID } from "node:crypto";
import { and, count, desc, asc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Database } from "@/db/client";
import { auditEntries, harvestSeasons, orders, products, seasons } from "@/db/schema";
import { env } from "@/lib/env";
import { matchAssignmentsForDate } from "./availability-resolver";
import { DomainError } from "./errors";
import { CLOSED_ORDER_STATUSES } from "./order-transitions";
import type { SeasonTransaction } from "./seasons";
import { realOrder } from "./test-orders";

// Reviewed season links for orders (#486). A link (`orders.reportingAssignmentId`) only says which harvest an order
// counts towards in reports; the reservation context (`orders.seasonId`), capacity, money and status never change here.

export const RECONCILIATION_GROUPS = ["SUGGESTED", "AMBIGUOUS", "CONFLICT", "MISSING", "LINKED"] as const;
export type ReconciliationGroup = (typeof RECONCILIATION_GROUPS)[number];
export type ReconciliationReason = "OUTSIDE_HARVEST_DATES" | "HARVEST_WITHOUT_SEASON" | "NO_HARVEST";

/** One page and one save: the save is a single transaction with two writes per order, and Turso ends one after 5 seconds. */
export const RECONCILIATION_BATCH_SIZE = 25;

type Reader = Pick<Database, "select">;
type Harvest = Awaited<ReturnType<typeof loadHarvests>>[number];
type OrderLink = { productId: string; fulfillmentDate: string; seasonId: string | null; reportingAssignmentId: string | null; status: typeof orders.$inferSelect.status };

function loadHarvests(reader: Reader, ids?: string[]) {
  const { SHOP_ID } = env();
  return reader.select({
    id: harvestSeasons.id, productId: harvestSeasons.productId, version: harvestSeasons.version,
    startDate: harvestSeasons.startDate, endDate: harvestSeasons.endDate, status: harvestSeasons.status, archivedAt: harvestSeasons.archivedAt,
    season: { id: seasons.id, nameFi: seasons.nameFi, nameEn: seasons.nameEn, status: seasons.status, archivedAt: seasons.archivedAt },
  }).from(harvestSeasons)
    .leftJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, harvestSeasons.shopId)))
    .where(and(eq(harvestSeasons.shopId, SHOP_ID), ids ? inArray(harvestSeasons.id, ids) : undefined))
    .orderBy(asc(harvestSeasons.startDate), asc(harvestSeasons.id));
}

/** Why an order may not be linked to a harvest; archived harvests are allowed, because the link is only for reports. */
function linkProblem(order: OrderLink, harvest: Harvest): ReconciliationReason | null {
  if (!harvest.season) return "HARVEST_WITHOUT_SEASON";
  // Staff may confirm the harvest the order was sold from even when its dates have moved since.
  if (harvest.id === order.seasonId) return null;
  return matchAssignmentsForDate([harvest], { productId: order.productId, businessDate: order.fulfillmentDate }).length ? null : "OUTSIDE_HARVEST_DATES";
}

/** A completed or archived harvest or season takes no unfinished order, so its final figures stay final (#778). */
function mustFinishFirst(order: OrderLink, harvest: Harvest) {
  const closed = [harvest, harvest.season].some((level) => level && (level.status === "COMPLETED" || level.archivedAt));
  return closed && !(CLOSED_ORDER_STATUSES as readonly string[]).includes(order.status);
}

type Classification = {
  group: ReconciliationGroup;
  reason: ReconciliationReason | null;
  options: Harvest[];
  /** A closed harvest fits, but only once this order is finished. */
  finishFirst: boolean;
};

function classify(order: OrderLink, harvests: Harvest[]): Classification {
  const covering = matchAssignmentsForDate(harvests, { productId: order.productId, businessDate: order.fulfillmentDate });
  const fitting = harvests.filter((harvest) => harvest.productId === order.productId && !linkProblem(order, harvest));
  const options = fitting.filter((harvest) => !mustFinishFirst(order, harvest));
  const finishFirst = fitting.some((harvest) => harvest.id !== order.reportingAssignmentId && mustFinishFirst(order, harvest));
  if (order.reportingAssignmentId) {
    const linked = harvests.find((harvest) => harvest.id === order.reportingAssignmentId);
    const reason = linked ? linkProblem(order, linked) : "NO_HARVEST";
    return { group: reason ? "CONFLICT" : "LINKED", reason, options, finishFirst };
  }
  if (order.seasonId) return { group: "CONFLICT", reason: "OUTSIDE_HARVEST_DATES", options, finishFirst };
  if (!options.length) return { group: "MISSING", reason: finishFirst ? null : covering.length ? "HARVEST_WITHOUT_SEASON" : "NO_HARVEST", options, finishFirst };
  return { group: covering.length > 1 ? "AMBIGUOUS" : "SUGGESTED", reason: null, options, finishFirst };
}

function toOption(harvest: Harvest) {
  return {
    assignmentId: harvest.id, version: harvest.version, startDate: harvest.startDate, endDate: harvest.endDate,
    season: harvest.season && { id: harvest.season.id, nameFi: harvest.season.nameFi, nameEn: harvest.season.nameEn },
    archived: Boolean(harvest.archivedAt || harvest.season?.archivedAt),
  };
}

/**
 * Orders whose season needs a review, or already had one, in one group and page. An order still inside the harvest it
 * was sold from needs no review and is left out. The product and the first and last day narrow every group, its count
 * and its litres. No customer details are read.
 */
export async function previewSeasonReconciliation(database: Database, input: { group: ReconciliationGroup; page: number; productId?: string; from?: string; to?: string }) {
  const { SHOP_ID } = env();
  const [rows, harvests, productOptions] = await Promise.all([
    database.select({
      id: orders.id, version: orders.version, publicReference: orders.publicReference, productId: orders.productId,
      productNameEn: products.nameEn, productNameFi: products.nameFi, fulfillmentDate: orders.fulfillmentDate, volumeMl: orders.volumeMl,
      status: orders.status, historicalEntry: orders.historicalEntry, seasonId: orders.seasonId, reportingAssignmentId: orders.reportingAssignmentId,
    }).from(orders)
      .innerJoin(products, and(eq(products.id, orders.productId), eq(products.shopId, orders.shopId)))
      .leftJoin(harvestSeasons, and(eq(harvestSeasons.id, orders.seasonId), eq(harvestSeasons.shopId, orders.shopId)))
      .where(and(
        eq(orders.shopId, SHOP_ID),
        realOrder,
        input.productId ? eq(orders.productId, input.productId) : undefined,
        input.from ? gte(orders.fulfillmentDate, input.from) : undefined,
        input.to ? lte(orders.fulfillmentDate, input.to) : undefined,
        or(
          isNull(orders.seasonId),
          isNotNull(orders.reportingAssignmentId),
          lt(orders.fulfillmentDate, harvestSeasons.startDate),
          gt(orders.fulfillmentDate, harvestSeasons.endDate),
        ),
      ))
      .orderBy(desc(orders.fulfillmentDate), asc(orders.id)),
    loadHarvests(database),
    database.select({ id: products.id, nameFi: products.nameFi, nameEn: products.nameEn }).from(products).where(eq(products.shopId, SHOP_ID)).orderBy(asc(products.nameEn), asc(products.id)),
  ]);

  const counts: Record<ReconciliationGroup, number> = { SUGGESTED: 0, AMBIGUOUS: 0, CONFLICT: 0, MISSING: 0, LINKED: 0 };
  const members = rows.flatMap((order) => {
    const result = classify(order, harvests);
    counts[result.group] += 1;
    return result.group === input.group ? [{ order, ...result }] : [];
  });
  const page = Math.min(input.page, Math.max(1, Math.ceil(members.length / RECONCILIATION_BATCH_SIZE)));
  const byId = new Map(harvests.map((harvest) => [harvest.id, harvest]));
  return {
    group: input.group,
    counts,
    page,
    pageSize: RECONCILIATION_BATCH_SIZE,
    total: members.length,
    totalVolumeMl: members.reduce((sum, { order }) => sum + order.volumeMl, 0),
    /** The product filter's choices. */
    products: productOptions,
    orders: members.slice((page - 1) * RECONCILIATION_BATCH_SIZE, page * RECONCILIATION_BATCH_SIZE).map(({ order, reason, options, finishFirst }) => {
      const { seasonId, reportingAssignmentId, ...rest } = order;
      const current = byId.get(reportingAssignmentId ?? seasonId ?? "");
      return {
        ...rest,
        reason,
        finishFirst,
        originalAssignmentId: seasonId,
        linkedAssignmentId: reportingAssignmentId,
        /** The harvest the order counts towards now: its reviewed link, else the one it was sold from. */
        current: current ? toOption(current) : null,
        options: options.map(toOption),
      };
    }),
  };
}

/** How many orders wait for a review: every group above except `LINKED`, counted in the database (#828). */
export async function countOrdersToReview(database: Database) {
  const { SHOP_ID } = env();
  const linked = alias(harvestSeasons, "linked");
  const outside = (harvest: typeof harvestSeasons | typeof linked) => or(lt(orders.fulfillmentDate, harvest.startDate), gt(orders.fulfillmentDate, harvest.endDate));
  const [row] = await database.select({ waiting: count() }).from(orders)
    .leftJoin(harvestSeasons, and(eq(harvestSeasons.id, orders.seasonId), eq(harvestSeasons.shopId, orders.shopId)))
    .leftJoin(linked, and(eq(linked.id, orders.reportingAssignmentId), eq(linked.shopId, orders.shopId)))
    .where(and(eq(orders.shopId, SHOP_ID), realOrder, or(
      and(isNull(orders.reportingAssignmentId), or(isNull(orders.seasonId), outside(harvestSeasons))),
      // A link needs a new review when its harvest left the season, or its dates moved away from an order sold elsewhere.
      and(isNotNull(orders.reportingAssignmentId), or(isNull(linked.sharedSeasonId), and(sql`${orders.seasonId} is not ${linked.id}`, outside(linked)))),
    )));
  return { waiting: row.waiting };
}

export type ReconciliationChoice = {
  orderId: string;
  expectedVersion: number;
} & ({ assignmentId: string; assignmentVersion: number } | { assignmentId: null });

/**
 * Saves reviewed links, or removes them with `assignmentId: null`, all or nothing. An order that already has the
 * requested link is skipped, so a retry after a lost answer is safe; any other change since the review stops the batch.
 */
export async function applySeasonReconciliation(database: Database, input: { reason: string; choices: ReconciliationChoice[] }, actor: string) {
  const { SHOP_ID } = env();
  const reason = input.reason.trim();
  if (reason.length < 2) throw new DomainError("VALIDATION_ERROR", "Give a reason for this change", 422, { reason: "Required" });
  const orderIds = input.choices.map((choice) => choice.orderId);
  if (!orderIds.length || orderIds.length > RECONCILIATION_BATCH_SIZE || new Set(orderIds).size !== orderIds.length) {
    throw new DomainError("VALIDATION_ERROR", `Choose between 1 and ${RECONCILIATION_BATCH_SIZE} different orders`, 422);
  }

  return database.transaction(async (tx) => {
    const rows = await tx.select({
      id: orders.id, version: orders.version, publicReference: orders.publicReference, status: orders.status, productId: orders.productId, fulfillmentDate: orders.fulfillmentDate,
      seasonId: orders.seasonId, reportingAssignmentId: orders.reportingAssignmentId,
    }).from(orders).where(and(eq(orders.shopId, SHOP_ID), realOrder, inArray(orders.id, orderIds)));
    const orderById = new Map(rows.map((order) => [order.id, order]));
    if (orderById.size !== orderIds.length) throw new DomainError("NOT_FOUND", "Order not found", 404);

    const pending = input.choices.filter((choice) => orderById.get(choice.orderId)!.reportingAssignmentId !== choice.assignmentId);
    const targetIds = [...new Set(pending.flatMap((choice) => choice.assignmentId ?? []))];
    const harvestById = new Map(targetIds.length ? (await loadHarvests(tx, targetIds)).map((harvest) => [harvest.id, harvest]) : []);

    for (const choice of pending) {
      const order = orderById.get(choice.orderId)!;
      if (order.version !== choice.expectedVersion) throw staleReview(order.id);
      if (choice.assignmentId === null) continue;
      const harvest = harvestById.get(choice.assignmentId);
      if (!harvest || harvest.productId !== order.productId) throw new DomainError("NOT_FOUND", "Harvest not found for this order's product", 404, undefined, { orderId: order.id });
      if (harvest.version !== choice.assignmentVersion) throw staleReview(order.id);
      const problem = linkProblem(order, harvest);
      if (problem) {
        throw new DomainError("SEASON_MISMATCH", problem === "HARVEST_WITHOUT_SEASON" ? "This harvest is not part of a season yet" : "The order's date is outside this harvest", 409, undefined, { orderId: order.id, reason: problem });
      }
      if (mustFinishFirst(order, harvest)) {
        throw new DomainError("SEASON_HAS_UNFINISHED_ORDERS", `Finish or cancel order ${order.publicReference} before linking it to a completed or archived harvest. Nothing was saved.`, 409, undefined, { orderId: order.id });
      }
    }
    const now = new Date().toISOString();
    for (const choice of pending) await writeLink(tx, orderById.get(choice.orderId)!, choice.assignmentId, { reason, actor, now });
    return { changed: pending.length, unchanged: input.choices.length - pending.length };
  });
}

function staleReview(orderId: string) {
  return new DomainError("STALE_VERSION", "An order or harvest changed since you reviewed it. Nothing was saved.", 409, undefined, { orderId });
}

async function writeLink(tx: SeasonTransaction, order: OrderLink & { id: string; version: number }, assignmentId: string | null, input: { reason: string; actor: string; now: string }) {
  const { SHOP_ID } = env();
  const changed = await tx.update(orders)
    .set({ reportingAssignmentId: assignmentId, version: sql`${orders.version} + 1`, updatedAt: input.now })
    .where(and(eq(orders.id, order.id), eq(orders.shopId, SHOP_ID), eq(orders.version, order.version))).run();
  if (changed.rowsAffected !== 1) throw staleReview(order.id);
  await tx.insert(auditEntries).values({
    id: randomUUID(), shopId: SHOP_ID, actor: input.actor, action: "order.season_link_changed", entityType: "order", entityId: order.id,
    detailsJson: JSON.stringify({ before: { reportingAssignmentId: order.reportingAssignmentId }, after: { reportingAssignmentId: assignmentId }, originalAssignmentId: order.seasonId, reason: input.reason }),
    createdAt: input.now,
  });
}
