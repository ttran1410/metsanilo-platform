import { randomUUID } from "node:crypto";
import { and, asc, count, eq, gte, inArray, isNotNull, isNull, notInArray, or, sql, sum } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, orders, products, seasons, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { CUTOVER_CLOSE_REASON, effectiveAssignmentStatus } from "./availability-resolver";
import { DomainError } from "./errors";
import { CAPACITY_RELEASING_STATUSES, CLOSED_ORDER_STATUSES } from "./order-transitions";
import { getMappingInvariants } from "./season-mapping";

/** One batch is one transaction of three calls; Turso ends an interactive transaction after 5 seconds. */
const CLOSE_BATCH_SIZE = 100;

type Reader = Pick<Database, "select">;
type Day = typeof availability.$inferSelect;

export type CutoverIssue = {
  code:
    | "HARVEST_WITHOUT_SEASON" | "OVERLAPPING_HARVESTS" | "OPEN_LEGACY_DAY" | "UNPLANNED_HARVEST_DAY" | "DOUBLE_SALE" | "BALANCE_MISMATCH" | "UNFINISHED_ORDERS" | "INCOMPATIBLE_CLIENT"
    | "DAY_WITHOUT_HARVEST" | "HARVEST_NOT_SELLING" | "HIDDEN_HARVEST_DAY" | "ORDERS_WITHOUT_SEASON";
  message: string;
  /** Harvest season or availability row IDs. */
  ids: string[];
  product?: string;
  date?: string;
  detail?: Record<string, string | number>;
};

async function shopToday(reader: Reader) {
  const { SHOP_ID } = env();
  const [shop] = await reader.select({ timezone: shops.timezone }).from(shops).where(eq(shops.id, SHOP_ID));
  if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
  return todayInTimezone(shop.timezone);
}

/**
 * A legacy day (no harvest season) counts as closed only when it is sold out without the product-window marker:
 * a staff date override ignores `acceptsOrders`, and a harvest save reopens marked days while the switch is off.
 */
const openLegacyDays = (today: string) => and(
  eq(availability.shopId, env().SHOP_ID),
  isNull(availability.seasonId),
  gte(availability.businessDate, today),
  or(eq(availability.manualSoldOut, false), eq(availability.closedByProductWindow, true)),
);
const isOpenLegacyDay = (row: Day) => !row.manualSoldOut || row.closedByProductWindow;

/** Whether every live client has the code the cutover needs: production must serve exactly the reviewed commit. */
export function findIncompatibleClient(health: unknown, expectedCommit: string): CutoverIssue | null {
  const { status, release } = (health ?? {}) as { status?: string; release?: { commit?: string } };
  if (status === "ok" && release?.commit === expectedCommit) return null;
  return {
    code: "INCOMPATIBLE_CLIENT", ids: [], message: "The live site does not serve this checkout's commit. Release it first.",
    detail: { liveCommit: release?.commit ?? "unknown", expectedCommit },
  };
}

/**
 * Read-only: everything that makes turning on SHARED_SEASONS_ENFORCED unsafe (blockers) or surprising (warnings).
 * One read batch, so an order placed meanwhile cannot look like a balance mismatch and live orders never wait for it.
 */
export async function checkSeasonCutover(database: Database) {
  const { SHOP_ID } = env();
  const today = await shopToday(database);
  const productQuery = database.select({ id: products.id, nameFi: products.nameFi }).from(products).where(eq(products.shopId, SHOP_ID));
  const harvestQuery = database.select({ harvest: harvestSeasons, parent: seasons }).from(harvestSeasons)
    .leftJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, harvestSeasons.shopId)))
    .where(and(eq(harvestSeasons.shopId, SHOP_ID), gte(harvestSeasons.endDate, today)))
    .orderBy(asc(harvestSeasons.startDate), asc(harvestSeasons.id));
  const dayQuery = database.select().from(availability)
    .where(and(eq(availability.shopId, SHOP_ID), gte(availability.businessDate, today)))
    .orderBy(asc(availability.businessDate), asc(availability.productId), asc(availability.id));
  // Historical entries never reserve capacity; every other order holds its litres until a releasing exit.
  const orderQuery = database.select({
    productId: orders.productId, seasonId: orders.seasonId, date: orders.fulfillmentDate, volumeMl: sum(orders.volumeMl).mapWith(Number),
  }).from(orders).where(and(
    eq(orders.shopId, SHOP_ID),
    gte(orders.fulfillmentDate, today),
    eq(orders.historicalEntry, false),
    notInArray(orders.status, [...CAPACITY_RELEASING_STATUSES]),
  )).groupBy(orders.productId, orders.seasonId, orders.fulfillmentDate).orderBy(asc(orders.fulfillmentDate), asc(orders.productId));
  const unlinkedQuery = database.select({ total: count() }).from(orders)
    .where(and(eq(orders.shopId, SHOP_ID), isNull(orders.seasonId), isNull(orders.reportingAssignmentId)));
  // Past days too: an order left open last month is stuck just the same (#782).
  const unfinishedQuery = database.select({ orderId: orders.id, date: orders.fulfillmentDate, soldFrom: orders.seasonId, harvest: harvestSeasons, parent: seasons }).from(orders)
    .innerJoin(harvestSeasons, and(eq(harvestSeasons.shopId, orders.shopId), or(eq(harvestSeasons.id, orders.seasonId), eq(harvestSeasons.id, orders.reportingAssignmentId))))
    .leftJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, harvestSeasons.shopId)))
    .where(and(
      eq(orders.shopId, SHOP_ID),
      notInArray(orders.status, [...CLOSED_ORDER_STATUSES]),
      or(isNotNull(harvestSeasons.archivedAt), eq(harvestSeasons.status, "COMPLETED"), isNotNull(seasons.archivedAt), eq(seasons.status, "COMPLETED")),
    )).orderBy(asc(orders.fulfillmentDate), asc(harvestSeasons.id));
  const [productRows, harvests, days, orderTotals, [unlinked], unfinished] = await database.batch([productQuery, harvestQuery, dayQuery, orderQuery, unlinkedQuery, unfinishedQuery]);

  const names = new Map(productRows.map((product) => [product.id, product.nameFi]));
  const nameOf = (productId: string) => names.get(productId) ?? productId;
  const blockers: CutoverIssue[] = [];
  const warnings: CutoverIssue[] = [];

  const isFinished = (harvest: typeof harvestSeasons.$inferSelect) => Boolean(harvest.archivedAt) || harvest.status === "COMPLETED";
  for (const { harvest } of harvests) {
    if (harvest.sharedSeasonId || isFinished(harvest)) continue;
    blockers.push({ code: "HARVEST_WITHOUT_SEASON", ids: [harvest.id], product: nameOf(harvest.productId), message: `Harvest ${harvest.startDate} to ${harvest.endDate} belongs to no season, so it cannot sell. Map it.` });
  }
  harvests.forEach(({ harvest }, index) => {
    // One finished harvest still stops the other's sales on a shared date; two finished ones have none to stop.
    for (const { harvest: other } of harvests.slice(index + 1)) {
      if (other.productId !== harvest.productId || other.startDate > harvest.endDate || (isFinished(harvest) && isFinished(other))) continue;
      blockers.push({ code: "OVERLAPPING_HARVESTS", ids: [harvest.id, other.id], product: nameOf(harvest.productId), message: `Two harvests share ${other.startDate}, so those dates cannot sell. Change one harvest's dates.` });
    }
  });

  const keyOf = (productId: string, seasonId: string | null, date: string) => JSON.stringify([productId, seasonId, date]);
  const ordered = new Map(orderTotals.map((row) => [keyOf(row.productId, row.seasonId, row.date), row]));
  const byDate = new Map<string, { productId: string; date: string; legacy?: Day; harvests: Day[] }>();
  const mismatch = (row: { productId: string; date: string }, ids: string[], reservedMl: number, ordersMl: number) => blockers.push({
    code: "BALANCE_MISMATCH", ids, product: nameOf(row.productId), date: row.date, message: "Reserved litres differ from the orders on this day. Find the cause before the cutover.", detail: { reservedMl, ordersMl },
  });
  for (const row of days) {
    const key = JSON.stringify([row.productId, row.businessDate]);
    const group = byDate.get(key) ?? { productId: row.productId, date: row.businessDate, harvests: [] };
    if (row.seasonId) group.harvests.push(row);
    else group.legacy = row;
    byDate.set(key, group);

    const orderKey = keyOf(row.productId, row.seasonId, row.businessDate);
    const ordersMl = ordered.get(orderKey)?.volumeMl ?? 0;
    ordered.delete(orderKey);
    if (ordersMl !== row.reservedMl) mismatch({ productId: row.productId, date: row.businessDate }, [row.id], row.reservedMl, ordersMl);
  }
  for (const row of ordered.values()) mismatch(row, [], 0, row.volumeMl);

  // An order sold from one closed harvest and credited to another counts once, under the one it was sold from.
  const soldFromClosed = new Set(unfinished.filter((row) => row.soldFrom === row.harvest.id).map((row) => row.orderId));
  const stuck = new Map<string, { harvest: typeof harvestSeasons.$inferSelect; archived: boolean; date: string; orders: number }>();
  for (const { orderId, date, soldFrom, harvest, parent } of unfinished) {
    if (soldFrom !== harvest.id && soldFromClosed.has(orderId)) continue;
    const key = JSON.stringify([harvest.id, date]);
    const group = stuck.get(key) ?? { harvest, archived: Boolean(harvest.archivedAt ?? parent?.archivedAt), date, orders: 0 };
    group.orders += 1;
    stuck.set(key, group);
  }
  for (const { harvest, archived, date, orders: total } of stuck.values()) {
    blockers.push({
      code: "UNFINISHED_ORDERS", ids: [harvest.id], product: nameOf(harvest.productId), date, detail: { orders: total },
      message: `Unfinished orders belong to a harvest or season that is already ${archived ? "archived. Finish or cancel them." : "completed. Finish or cancel them, or reopen it."}`,
    });
  }

  for (const { productId, date, legacy, harvests: harvestDays } of byDate.values()) {
    if (!legacy) continue;
    const product = nameOf(productId);
    if (isOpenLegacyDay(legacy)) {
      blockers.push({ code: "OPEN_LEGACY_DAY", ids: [legacy.id], product, date, message: "This day belongs to no harvest and can still sell. Close it." });
    }
    const covering = harvests.filter(({ harvest }) => harvest.productId === productId && harvest.startDate <= date && date <= harvest.endDate);
    if (legacy.capacityMl > legacy.reservedMl && !harvestDays.some((day) => covering.some(({ harvest }) => harvest.id === day.seasonId))) {
      warnings.push({ code: "DAY_WITHOUT_HARVEST", ids: [legacy.id], product, date, message: "No harvest has capacity on this day, so customers cannot order it after the cutover.", detail: { unsoldMl: legacy.capacityMl - legacy.reservedMl } });
    }
    if (legacy.reservedMl === 0) continue;
    // A phone order that overrides a harvest date without a row creates one for its own litres (order-intake.ts).
    if (covering.some(({ harvest }) => !isFinished(harvest) && !harvestDays.some((day) => day.seasonId === harvest.id))) {
      blockers.push({
        code: "UNPLANNED_HARVEST_DAY", ids: [legacy.id], product, date, detail: { legacyReservedMl: legacy.reservedMl, unsoldMl: Math.max(0, legacy.capacityMl - legacy.reservedMl) },
        message: "Old orders hold litres here and the harvest has no capacity set, so a phone order would open new litres. Plan the harvest day, or mark it sold out.",
      });
    }
    // Only sold out stops a phone order; `acceptsOrders` does not.
    const selling = harvestDays.filter((day) => !day.manualSoldOut);
    const harvestCapacityMl = selling.reduce((total, day) => total + day.capacityMl, 0);
    const excessMl = harvestCapacityMl + legacy.reservedMl - legacy.capacityMl;
    if (selling.length && excessMl > 0) {
      blockers.push({
        code: "DOUBLE_SALE", ids: [legacy.id, ...selling.map((day) => day.id)], product, date,
        message: "The harvest offers litres already reserved outside it. Lower the harvest capacity, mark the harvest day sold out, or raise the old day's capacity if there are more berries.",
        detail: { legacyCapacityMl: legacy.capacityMl, legacyReservedMl: legacy.reservedMl, harvestCapacityMl, excessMl },
      });
    }
  }

  for (const { harvest, parent } of harvests) {
    const status = effectiveAssignmentStatus(harvest, parent ?? undefined);
    if (status === "ACTIVE" || status === "NO_SEASON" || !days.some((day) => day.seasonId === harvest.id && !day.manualSoldOut)) continue;
    warnings.push({ code: "HARVEST_NOT_SELLING", ids: [harvest.id], product: nameOf(harvest.productId), message: "This harvest has open days, but customers cannot order them after the cutover until it and its season are active.", detail: { status } });
  }
  for (const { harvest } of harvests) {
    const hidden = days.filter((day) => day.seasonId === harvest.id && day.closedByProductWindow && harvest.startDate <= day.businessDate && day.businessDate <= harvest.endDate);
    if (isFinished(harvest) || !hidden.length) continue;
    warnings.push({ code: "HIDDEN_HARVEST_DAY", ids: hidden.map((day) => day.id), product: nameOf(harvest.productId), date: hidden[0].businessDate, message: "The product's sale dates closed these harvest days, and nothing reopens them after the cutover. Reopen them in Availability.", detail: { days: hidden.length } });
  }
  if (unlinked.total > 0) warnings.push({ code: "ORDERS_WITHOUT_SEASON", ids: [], message: "Orders without a season stay as they are. Review them under Seasons.", detail: { orders: unlinked.total } });

  const litres = (rows: Day[]) => rows.length ? { capacityMl: rows.reduce((total, row) => total + row.capacityMl, 0), reservedMl: rows.reduce((total, row) => total + row.reservedMl, 0) } : null;
  return {
    ready: blockers.length === 0,
    blockers,
    warnings,
    /** Compare before and after each step: closing days must change none of these. */
    totals: await getMappingInvariants(database),
    days: [...byDate.values()].map((group) => ({ product: nameOf(group.productId), date: group.date, legacy: litres(group.legacy ? [group.legacy] : []), harvest: litres(group.harvests) })),
  };
}

/** The legacy days `closeLegacyDays` would close now. */
export async function previewLegacyDays(database: Database) {
  const rows = await database.select({ id: availability.id, product: products.nameFi, date: availability.businessDate, capacityMl: availability.capacityMl, reservedMl: availability.reservedMl })
    .from(availability).innerJoin(products, and(eq(products.id, availability.productId), eq(products.shopId, availability.shopId)))
    .where(openLegacyDays(await shopToday(database))).orderBy(asc(availability.businessDate), asc(availability.id));
  return rows;
}

/**
 * Closes every future legacy day to new orders. Capacity and reservations stay, so its orders are fulfilled or
 * cancelled as before. Each batch commits with its audit entries; after an interruption, run it again.
 */
export async function closeLegacyDays(database: Database, actor: string) {
  const { SHOP_ID } = env();
  const today = await shopToday(database);
  let closed = 0;
  for (;;) {
    const batch = await database.transaction(async (tx) => {
      const rows = await tx.select().from(availability).where(openLegacyDays(today)).orderBy(asc(availability.businessDate), asc(availability.id)).limit(CLOSE_BATCH_SIZE);
      if (!rows.length) return 0;
      const now = new Date().toISOString();
      await tx.update(availability).set({
        acceptsOrders: false,
        manualSoldOut: true,
        manualSoldOutReason: sql`COALESCE(${availability.manualSoldOutReason}, ${CUTOVER_CLOSE_REASON})`,
        closedByProductWindow: false,
        version: sql`${availability.version} + 1`,
        updatedAt: now,
      }).where(and(eq(availability.shopId, SHOP_ID), inArray(availability.id, rows.map((row) => row.id))));
      await tx.insert(auditEntries).values(rows.map((row) => ({
        id: randomUUID(),
        shopId: SHOP_ID,
        actor,
        action: "availability.closed_for_cutover",
        entityType: "availability",
        entityId: row.id,
        detailsJson: JSON.stringify({
          productId: row.productId, businessDate: row.businessDate, capacityMl: row.capacityMl, reservedMl: row.reservedMl,
          before: { acceptsOrders: row.acceptsOrders, manualSoldOut: row.manualSoldOut, closedByProductWindow: row.closedByProductWindow },
        }),
        createdAt: now,
      })));
      return rows.length;
    });
    closed += batch;
    if (batch < CLOSE_BATCH_SIZE) break;
  }
  return { closed, remaining: (await previewLegacyDays(database)).length };
}
