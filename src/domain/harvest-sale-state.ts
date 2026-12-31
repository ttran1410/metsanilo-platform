import { and, eq, gt, gte, inArray } from "drizzle-orm";
import type { Database } from "@/db/client";
import { availability, harvestSeasons, packages, products, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { localTimeInTimezone, todayInTimezone } from "@/lib/format";
import { effectiveAssignmentStatus, rowMask, salePause, selectSaleRow, type AssignmentWindow, type ParentSeason } from "./availability-resolver";
import { DomainError } from "./errors";
import { dayInsideHarvest } from "./season-reporting";

/** What still stops customers from ordering a harvest, in the order staff should sort it out. */
export type SaleGap =
  | "NO_SEASON" | "SEASON_NOT_STARTED" | "SEASON_PAUSED" | "HARVEST_NOT_STARTED" | "HARVEST_PAUSED"
  | "NO_CAPACITY" | "NO_OPEN_DAY" | "PRODUCT_INACTIVE" | "NO_PACKAGE"
  /** Not on the reservation page: a choice, not something to sort out (#1067). */
  | "STAFF_ONLY" | "SHOP_PAUSED";

/** `state` is the first of `missing`, else on sale; a harvest that is over has nothing missing. */
export type HarvestSale = { state: "ON_SALE" | "ENDED" | "COMPLETED" | "ARCHIVED" | SaleGap; missing: SaleGap[] };

/** What stops a product from selling whatever its harvest does, in the order of `SaleGap`. The setup checks a new season with it too (#830). */
export function productSaleGaps(product: { active: boolean; showOnReserve: boolean } | undefined, hasPackage: boolean, shopActive: boolean): SaleGap[] {
  const gaps: SaleGap[] = [];
  if (!product?.active) gaps.push("PRODUCT_INACTIVE");
  if (!hasPackage) gaps.push("NO_PACKAGE");
  if (product && !product.showOnReserve) gaps.push("STAFF_ONLY");
  if (!shopActive) gaps.push("SHOP_PAUSED");
  return gaps;
}

/**
 * Whether customers can order each harvest now, and if not, why (#820). A sellable day is found as the storefront finds
 * it: from today, open, with litres left, before the same-day cutoff, from the row `selectSaleRow` picks. With the
 * season switch off only a pause is ever given as a status that stops sales. Four queries, whatever the number of harvests.
 */
export async function loadHarvestSales(database: Pick<Database, "select" | "query">, entries: { harvest: AssignmentWindow; season: ParentSeason | null | undefined }[]) {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED: enforced } = env();
  const harvestIds = entries.map(({ harvest }) => harvest.id);
  const productIds = [...new Set(entries.map(({ harvest }) => harvest.productId))];
  const shop = await database.query.shops.findFirst({ where: eq(shops.id, SHOP_ID) });
  if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
  const today = todayInTimezone(shop.timezone);
  const pastCutoff = shop.sameDayCutoffEnabled && localTimeInTimezone(shop.timezone) >= shop.sameDayCutoffTime;
  const [days, windows, productRows] = await Promise.all([
    database.select({ row: availability }).from(availability).innerJoin(harvestSeasons, dayInsideHarvest)
      .where(and(eq(availability.shopId, SHOP_ID), inArray(availability.seasonId, harvestIds), gte(availability.businessDate, today), gt(availability.capacityMl, 0))),
    database.select().from(harvestSeasons).where(and(eq(harvestSeasons.shopId, SHOP_ID), inArray(harvestSeasons.productId, productIds))),
    database.select({ product: products, packageId: packages.id }).from(products)
      .leftJoin(packages, and(eq(packages.productId, products.id), eq(packages.shopId, products.shopId), eq(packages.active, true)))
      .where(and(eq(products.shopId, SHOP_ID), inArray(products.id, productIds))),
  ]);

  function saleOf(harvest: AssignmentWindow, season: ParentSeason | undefined): HarvestSale {
    const product = productRows.find((row) => row.product.id === harvest.productId)?.product;
    const planned = days.map(({ row }) => row).filter((row) => row.seasonId === harvest.id);
    const open = planned.filter((row) => row.acceptsOrders && !row.manualSoldOut && row.capacityMl > row.reservedMl
      && !(row.businessDate === today && pastCutoff && row.cutoffOverride !== "OPEN")
      && (enforced || (product && product.availableFrom <= row.businessDate && row.businessDate <= product.availableThrough))
      && rowMask(row, windows) === null);
    const parents = new Map(season ? [[season.id, season]] : []);
    const sells = open.some((row) => selectSaleRow([row], windows, parents, row, enforced));

    const status = effectiveAssignmentStatus(harvest, season);
    // Before the cutover a closed harvest can still sell, so its status is shown only when it does not.
    if ((status === "ARCHIVED" || status === "COMPLETED") && (enforced || !sells)) return { state: status, missing: [] };
    if (harvest.endDate < today) return { state: "ENDED", missing: [] };

    const missing: SaleGap[] = [];
    if (enforced && !season) missing.push("NO_SEASON");
    if (enforced && season?.status === "UPCOMING") missing.push("SEASON_NOT_STARTED");
    if (salePause({ status: "ACTIVE" }, season)) missing.push("SEASON_PAUSED");
    if (enforced && harvest.status === "UPCOMING") missing.push("HARVEST_NOT_STARTED");
    if (salePause(harvest, undefined)) missing.push("HARVEST_PAUSED");
    if (!planned.length) missing.push("NO_CAPACITY");
    else if (!open.length) missing.push("NO_OPEN_DAY");
    missing.push(...productSaleGaps(product, productRows.some((row) => row.product.id === harvest.productId && row.packageId), Boolean(shop?.active)));
    return { state: missing[0] ?? "ON_SALE", missing };
  }

  const byId = new Map(entries.map(({ harvest, season }) => [harvest.id, saleOf(harvest, season ?? undefined)]));
  return (id: string) => byId.get(id)!;
}
