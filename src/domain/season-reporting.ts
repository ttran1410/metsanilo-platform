import { and, asc, count, desc, eq, gte, inArray, isNull, lte, notInArray, or, sql, sum, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { availability, harvestSeasons, orders, seasons } from "@/db/schema";
import { env } from "@/lib/env";
import { UNASSIGNED_SEASON } from "./admin-order-status-filter";
import { CAPACITY_RELEASING_STATUSES, FULFILLED_STATUSES } from "./order-transitions";
import { realOrder } from "./test-orders";

// Season figures for reports, order filters, Seasons and Products (#488). An order counts towards one season: that of
// its reviewed link, else of the harvest it was sold from.

type Reader = Pick<Database, "select">;

/** The harvest an order counts towards in reports: its reviewed link, else the one it was sold from, else null. */
export const reportingHarvestId = sql<string | null>`coalesce(${orders.reportingAssignmentId}, ${orders.seasonId})`;

const seasonOption = { id: seasons.id, nameFi: seasons.nameFi, nameEn: seasons.nameEn, startDate: seasons.startDate, endDate: seasons.endDate };

/** Every season of the shop for a filter, archived ones included because they hold history; newest first. */
export function listSeasonOptions(database: Reader) {
  return database.select(seasonOption).from(seasons).where(eq(seasons.shopId, env().SHOP_ID)).orderBy(desc(seasons.startDate), asc(seasons.id));
}

/** Orders that count towards a season, or towards none for `UNASSIGNED_SEASON`. */
export function countsTowardsSeason(sharedSeasonId: string): SQL | undefined {
  const inShop = sql`select ${harvestSeasons.id} from ${harvestSeasons} where ${harvestSeasons.shopId} = ${env().SHOP_ID}`;
  if (sharedSeasonId !== UNASSIGNED_SEASON) return sql`${reportingHarvestId} in (${inShop} and ${harvestSeasons.sharedSeasonId} = ${sharedSeasonId})`;
  return or(isNull(reportingHarvestId), sql`${reportingHarvestId} not in (${inShop} and ${harvestSeasons.sharedSeasonId} is not null)`);
}

/** `seasonId` is the harvest an order was sold from; `sharedSeasonId` is the season it counts towards. */
export function orderScopeFilter(filters: { productId?: string; seasonId?: string; sharedSeasonId?: string } = {}) {
  return and(
    filters.productId ? eq(orders.productId, filters.productId) : undefined,
    filters.seasonId ? eq(orders.seasonId, filters.seasonId) : undefined,
    filters.sharedSeasonId ? countsTowardsSeason(filters.sharedSeasonId) : undefined,
  );
}

/** Joins a capacity day to its harvest, only while the day lies inside that harvest's dates. */
export const dayInsideHarvest = and(
  eq(harvestSeasons.id, availability.seasonId),
  eq(harvestSeasons.shopId, availability.shopId),
  gte(availability.businessDate, harvestSeasons.startDate),
  lte(availability.businessDate, harvestSeasons.endDate),
);

/** `lastPlannedDate` is the last day with litres planned on it. */
export type HarvestCapacity = { availabilityDays: number; plannedVolumeMl: number; reservedVolumeMl: number; lastPlannedDate: string | null };
export type HarvestOrders = { orderCount: number; orderedVolumeMl: number; fulfilledVolumeMl: number };

/** Capacity of each harvest; a harvest without days reads as zero. */
export async function loadHarvestCapacity(database: Reader, harvestIds: string[]) {
  const rows = harvestIds.length ? await database.select({
    id: harvestSeasons.id, availabilityDays: count(), plannedVolumeMl: sum(availability.capacityMl).mapWith(Number), reservedVolumeMl: sum(availability.reservedMl).mapWith(Number),
    lastPlannedDate: sql<string | null>`max(case when ${availability.capacityMl} > 0 then ${availability.businessDate} end)`,
  }).from(availability).innerJoin(harvestSeasons, dayInsideHarvest)
    .where(and(eq(availability.shopId, env().SHOP_ID), inArray(harvestSeasons.id, harvestIds)))
    .groupBy(harvestSeasons.id) : [];
  const byId = new Map<string, HarvestCapacity>(rows.map(({ id, ...capacity }) => [id, capacity]));
  return (id: string): HarvestCapacity => byId.get(id) ?? { availabilityDays: 0, plannedVolumeMl: 0, reservedVolumeMl: 0, lastPlannedDate: null };
}

/**
 * Orders counting towards each harvest. "Ordered" leaves out every cancelled, rejected, declined and missed order;
 * "fulfilled" was handed over, so a refunded order still counts (ADR-0022).
 */
export async function loadHarvestOrders(database: Reader, harvestIds: string[]) {
  const rows = harvestIds.length ? await database.select({
    id: reportingHarvestId, orderCount: count(), orderedVolumeMl: sum(orders.volumeMl).mapWith(Number),
    fulfilledVolumeMl: sql<number>`sum(case when ${inArray(orders.status, [...FULFILLED_STATUSES])} then ${orders.volumeMl} else 0 end)`.mapWith(Number),
  }).from(orders)
    .where(and(eq(orders.shopId, env().SHOP_ID), realOrder, inArray(reportingHarvestId, harvestIds), notInArray(orders.status, [...CAPACITY_RELEASING_STATUSES])))
    .groupBy(reportingHarvestId) : [];
  const byId = new Map<string | null, HarvestOrders>(rows.map(({ id, ...totals }) => [id, totals]));
  return (id: string): HarvestOrders => byId.get(id) ?? { orderCount: 0, orderedVolumeMl: 0, fulfilledVolumeMl: 0 };
}

/** The season each order counts towards; orders without one are left out. */
export async function loadOrderSeasons(database: Reader, orderIds: string[]) {
  const rows = orderIds.length ? await database.select({ orderId: orders.id, season: seasonOption }).from(orders)
    .innerJoin(harvestSeasons, and(eq(harvestSeasons.id, reportingHarvestId), eq(harvestSeasons.shopId, orders.shopId)))
    .innerJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, orders.shopId)))
    .where(and(eq(orders.shopId, env().SHOP_ID), inArray(orders.id, orderIds))) : [];
  return new Map(rows.map((row) => [row.orderId, row.season]));
}
