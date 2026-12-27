import { and, asc, eq, gte, lte } from "drizzle-orm";
import type { Database } from "@/db/client";
import { availability, harvestSeasons, products, seasons, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { matchAssignmentsForDate, selectSaleRow } from "./availability-resolver";
import { dayInsideHarvest } from "./season-reporting";

export type DailyStock = {
  date: string;
  productId: string;
  productName: string;
  configuredMl: number;
  reservedMl: number;
  remainingMl: number;
  manualSoldOut: boolean;
  manualSoldOutReason: string | null;
};

/**
 * Stock per date and product, ordered by both, for the dashboard and the capacity report (#755). A date can hold a
 * harvest's row next to older rows that can no longer sell: those add only the litres their orders still hold, so
 * stock is never counted twice and every commitment stays visible. From today on, remaining litres are what a customer
 * can still order, leaving out the same-day cutoff, after which staff can still sell today's litres (#847); before
 * today they are what was left unsold. A season covers its own harvests' rows only.
 */
export async function loadDailyStock(database: Database, scope: ({ sharedSeasonId: string } | { from: string; to: string }) & { productId?: string }): Promise<DailyStock[]> {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  const [days, harvests, parents, [shop]] = await Promise.all([
    database.select({ row: availability, product: products }).from(availability)
      .innerJoin(products, and(eq(products.id, availability.productId), eq(products.shopId, availability.shopId)))
      .leftJoin(harvestSeasons, dayInsideHarvest)
      .where(and(
        eq(availability.shopId, SHOP_ID),
        "sharedSeasonId" in scope ? eq(harvestSeasons.sharedSeasonId, scope.sharedSeasonId) : and(gte(availability.businessDate, scope.from), lte(availability.businessDate, scope.to)),
        scope.productId ? eq(availability.productId, scope.productId) : undefined,
      ))
      .orderBy(asc(availability.businessDate), asc(products.nameEn), asc(products.id), asc(availability.id)),
    database.select().from(harvestSeasons).where(eq(harvestSeasons.shopId, SHOP_ID)),
    database.select({ id: seasons.id, status: seasons.status, archivedAt: seasons.archivedAt }).from(seasons).where(eq(seasons.shopId, SHOP_ID)),
    database.select({ timezone: shops.timezone }).from(shops).where(eq(shops.id, SHOP_ID)),
  ]);
  const today = todayInTimezone(shop?.timezone ?? env().SHOP_TIMEZONE);
  const parentById = new Map(parents.map((parent) => [parent.id, parent]));
  const groups = new Map<string, { product: typeof products.$inferSelect; rows: (typeof availability.$inferSelect)[] }>();
  for (const { row, product } of days) {
    const key = JSON.stringify([row.businessDate, product.id]);
    const group = groups.get(key) ?? { product, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }

  const unsold = (row: typeof availability.$inferSelect) => Math.max(0, row.capacityMl - row.reservedMl);
  const total = (rows: (typeof availability.$inferSelect)[], litres: (row: typeof availability.$inferSelect) => number) => rows.reduce((sum, row) => sum + litres(row), 0);
  return [...groups.values()].map(({ product, rows }) => {
    const date = rows[0].businessDate;
    const day = { productId: product.id, businessDate: date };
    const covering = new Set<string | null>(matchAssignmentsForDate(harvests, day).map((harvest) => harvest.id));
    const harvestRows = rows.filter((row) => covering.has(row.seasonId));
    // The rows whose capacity counts: the harvest's own, else the older row without a harvest.
    const inCharge = harvestRows.length ? harvestRows : rows.filter((row) => row.seasonId === null);

    const onSale = product.active && (SHARED_SEASONS_ENFORCED || (product.availableFrom <= date && date <= product.availableThrough));
    const saleRow = onSale ? selectSaleRow(rows, harvests, parentById, day, SHARED_SEASONS_ENFORCED) : undefined;
    const sellable = saleRow && saleRow.acceptsOrders && !saleRow.manualSoldOut ? unsold(saleRow) : 0;
    return {
      date,
      productId: product.id,
      productName: product.nameEn,
      configuredMl: total(rows, (row) => inCharge.includes(row) ? row.capacityMl : row.reservedMl),
      reservedMl: total(rows, (row) => row.reservedMl),
      remainingMl: date < today ? total(inCharge, unsold) : sellable,
      manualSoldOut: inCharge.length > 0 && inCharge.every((row) => row.manualSoldOut),
      manualSoldOutReason: inCharge.find((row) => row.manualSoldOut)?.manualSoldOutReason ?? null,
    };
  });
}
