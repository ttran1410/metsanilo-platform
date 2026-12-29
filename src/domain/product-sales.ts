import { and, asc, eq, isNull } from "drizzle-orm";
import type { Database } from "@/db/client";
import { harvestSeasons, products, seasons, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { effectiveAssignmentStatus, salePause, type AssignmentWindow, type EffectiveAssignmentStatus, type ParentSeason } from "./availability-resolver";

export const PRODUCT_SALE_STATES = ["IN_SEASON", "PAUSED", "UPCOMING", "NO_HARVEST", "ARCHIVED"] as const;
export type ProductSaleState = typeof PRODUCT_SALE_STATES[number];

/** Dates a product sells on or is planned to: one per open harvest, or its own sale dates before the cutover. */
export type ProductSaleWindow = { assignmentId: string | null; startDate: string; endDate: string; status: EffectiveAssignmentStatus | null };

export type ProductSales = {
  state: ProductSaleState;
  windows: ProductSaleWindow[];
  /** Only a product without harvest dates keeps its own sale dates, and only before the cutover. */
  datesEditable: boolean;
  /** Out of season and set to hide then, so no public page shows it (#1066). */
  hiddenOffSeason: boolean;
};

/** What a product still lacks. Missing texts and photos are advice; the product sells without them (#952). */
export const PRODUCT_GAPS = ["NAME_EN", "DESCRIPTION_FI", "DESCRIPTION_EN", "PACKAGE", "PHOTO", "HARVEST", "CAPACITY"] as const;
export type ProductGap = typeof PRODUCT_GAPS[number];
export type PlannedDay = { seasonId: string | null; businessDate: string };

/** `plannedDays` are the product's days with litres from today on. `selling`: customers can order it on the reservation page and it has something to sell. */
export function productGaps(item: {
  product: Pick<typeof products.$inferSelect, "nameEn" | "descriptionFi" | "descriptionEn" | "showOnReserve">;
  packages: { active: boolean }[];
  media: { active: boolean }[];
  sales: ProductSales;
}, plannedDays: PlannedDay[], today: string): { gaps: ProductGap[]; selling: boolean } {
  const { product, sales: { state, windows } } = item;
  const plannedIn = (own: ProductSaleWindow[]) => plannedDays.some((day) => own.some((window) => (window.assignmentId === null || window.assignmentId === day.seasonId) && window.startDate <= day.businessDate && day.businessDate <= window.endDate));
  const missing: Record<ProductGap, boolean> = {
    NAME_EN: !product.nameEn.trim(),
    DESCRIPTION_FI: !product.descriptionFi.trim(),
    DESCRIPTION_EN: !product.descriptionEn.trim(),
    PACKAGE: !item.packages.some((row) => row.active),
    PHOTO: !item.media.some((photo) => photo.active),
    // A pause and a harvest still ahead are plans, not gaps. A harvest that has begun but was never activated is one.
    HARVEST: windows.length === 0 || (state === "UPCOMING" && windows[0].startDate <= today),
    CAPACITY: !plannedIn(windows),
  };
  return {
    gaps: PRODUCT_GAPS.filter((gap) => missing[gap]),
    selling: state === "IN_SEASON" && !missing.PACKAGE && plannedIn(windows.filter(({ status }) => status === null || status === "ACTIVE")) && product.showOnReserve,
  };
}

type ProductDates = Pick<typeof products.$inferSelect, "id" | "active" | "availableFrom" | "availableThrough" | "offSeasonDisplay">;

/**
 * Whether a product set to hide out of season is hidden now (#1066). It shows from the moment a harvest that is not over
 * has been started together with its season, also before its first day; a pause does not hide it. Both levels are checked
 * because a paused season makes a harvest that was never started count as paused. Before the cutover it also shows on its own sale
 * dates, because it sells then, and a harvest needs no season. Dates still ahead count only without a harvest: otherwise
 * they are a harvest's, copied when it was planned, and that harvest may not have been started.
 */
export function isHiddenOffSeason(product: Pick<ProductDates, "availableFrom" | "availableThrough" | "offSeasonDisplay">, harvests: Array<{ harvest: Pick<AssignmentWindow, "endDate" | "status" | "archivedAt">; parent: ParentSeason | null | undefined }>, today: string) {
  if (product.offSeasonDisplay === "SHOW") return false;
  const { SHARED_SEASONS_ENFORCED } = env();
  if (!SHARED_SEASONS_ENFORCED && product.availableThrough >= today
    && (product.availableFrom <= today || harvests.every(({ harvest }) => harvest.archivedAt))) return false;
  return !harvests.some(({ harvest, parent }) => {
    if (harvest.endDate < today || harvest.status === "UPCOMING" || parent?.status === "UPCOMING") return false;
    const status = effectiveAssignmentStatus(harvest, parent ?? undefined);
    return status === "ACTIVE" || status === "PAUSED" || (!SHARED_SEASONS_ENFORCED && status === "NO_SEASON" && harvest.status !== "COMPLETED");
  });
}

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
    const sales: ProductSales = { state: saleState(product.active, windows, today), windows, datesEditable: !SHARED_SEASONS_ENFORCED && own.length === 0, hiddenOffSeason: isHiddenOffSeason(product, own, today) };
    return [product.id, sales];
  }));
}
