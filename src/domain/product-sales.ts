import { and, asc, eq, isNull } from "drizzle-orm";
import type { Database } from "@/db/client";
import { harvestSeasons, products, seasons, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { effectiveAssignmentStatus, salePause, type EffectiveAssignmentStatus } from "./availability-resolver";

export const PRODUCT_SALE_STATES = ["IN_SEASON", "PAUSED", "UPCOMING", "NO_HARVEST", "ARCHIVED"] as const;
export type ProductSaleState = typeof PRODUCT_SALE_STATES[number];

/** Dates a product sells on or is planned to: one per open harvest, or its own sale dates before the cutover. */
export type ProductSaleWindow = { assignmentId: string | null; startDate: string; endDate: string; status: EffectiveAssignmentStatus | null };

export type ProductSales = {
  state: ProductSaleState;
  windows: ProductSaleWindow[];
  /** Only a product without harvest dates keeps its own sale dates, and only before the cutover. */
  datesEditable: boolean;
};

type ProductDates = Pick<typeof products.$inferSelect, "id" | "active" | "availableFrom" | "availableThrough">;

export async function shopToday(database: Pick<Database, "query">, shopId: string) {
  const shop = await database.query.shops.findFirst({ columns: { timezone: true }, where: eq(shops.id, shopId) });
  return todayInTimezone(shop?.timezone ?? env().SHOP_TIMEZONE);
}

/** `windows` must be sorted by start date; harvests of a product never overlap, so the first is the current or next one. */
function saleState(active: boolean, windows: ProductSaleWindow[], today: string): ProductSaleState {
  if (!active) return "ARCHIVED";
  const [window] = windows;
  if (!window) return "NO_HARVEST";
  if (window.status === "PAUSED") return "PAUSED";
  return window.startDate <= today && (window.status === null || window.status === "ACTIVE") ? "IN_SEASON" : "UPCOMING";
}

/**
 * Where each product stands today, one state per product (#485). After the cutover its harvests in shared seasons
 * decide; before it, the product's own sale dates, because those still control sales, except during a pause (#757).
 */
export async function loadProductSales(database: Database, shopId: string, productRows: ProductDates[]) {
  const { SHARED_SEASONS_ENFORCED } = env();
  const [today, rows] = await Promise.all([
    shopToday(database, shopId),
    database.select({ harvest: harvestSeasons, parent: seasons }).from(harvestSeasons)
      .leftJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, harvestSeasons.shopId)))
      .where(and(eq(harvestSeasons.shopId, shopId), isNull(harvestSeasons.archivedAt)))
      .orderBy(asc(harvestSeasons.startDate), asc(harvestSeasons.id)),
  ]);
  const pausedToday = (own: typeof rows) => own.some(({ harvest, parent }) => harvest.startDate <= today && harvest.endDate >= today && salePause(harvest, parent ?? undefined));
  const harvests = Map.groupBy(rows, (row) => row.harvest.productId);

  return new Map(productRows.map((product) => {
    const own = harvests.get(product.id) ?? [];
    const planned: ProductSaleWindow[] = SHARED_SEASONS_ENFORCED
      ? own.map(({ harvest, parent }) => ({
        assignmentId: harvest.id, startDate: harvest.startDate, endDate: harvest.endDate, status: effectiveAssignmentStatus(harvest, parent ?? undefined),
      })).filter((window) => window.status !== "COMPLETED" && window.status !== "ARCHIVED" && window.status !== "NO_SEASON")
      : [{ assignmentId: null, startDate: product.availableFrom, endDate: product.availableThrough, status: pausedToday(own) ? "PAUSED" : null }];
    const windows = planned.filter((window) => window.endDate >= today);
    const sales: ProductSales = { state: saleState(product.active, windows, today), windows, datesEditable: !SHARED_SEASONS_ENFORCED && own.length === 0 };
    return [product.id, sales];
  }));
}
