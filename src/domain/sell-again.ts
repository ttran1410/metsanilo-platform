import { and, eq, gt, gte, inArray, lte, or } from "drizzle-orm";
import type { Database } from "@/db/client";
import { availability, harvestSeasons, orders, seasons } from "@/db/schema";
import { env } from "@/lib/env";
import { DomainError } from "./errors";
import { assertHarvestLitres, planHarvestLitres } from "./harvest-litres";
import { loadHarvestSales } from "./harvest-sale-state";
import { salePeriods, soldOut } from "./sale-periods";
import { assertSeasonVersion, changeHarvestSeason, type SeasonTransaction } from "./seasons";
import { shopToday } from "./shop-time";
import { noteFreedLitres } from "./waiting-list";
import { realOrder } from "./test-orders";

/** A berry sold, ran out, and comes back in the same harvest (#1248). */

/**
 * Each harvest's selling periods, read from its days with litres, and its days from today on that staff closed, which
 * selling again leaves closed. One query for all harvests of a page.
 */
export async function loadHarvestDays(database: Pick<Database, "select">, harvests: { id: string; startDate: string; endDate: string }[]) {
  const { SHOP_ID } = env();
  const today = harvests.length ? await shopToday(database, SHOP_ID) : "";
  const rows = harvests.length ? await database.select({ seasonId: availability.seasonId, date: availability.businessDate, capacityMl: availability.capacityMl, acceptsOrders: availability.acceptsOrders, manualSoldOut: availability.manualSoldOut })
    .from(availability).where(and(
      eq(availability.shopId, SHOP_ID),
      inArray(availability.seasonId, harvests.map(({ id }) => id)),
      or(gt(availability.capacityMl, 0), and(gte(availability.businessDate, today), or(eq(availability.acceptsOrders, false), eq(availability.manualSoldOut, true)))),
    )) : [];
  const byId = new Map(harvests.map((harvest) => {
    const own = rows.filter((row) => row.seasonId === harvest.id);
    return [harvest.id, {
      salePeriods: salePeriods(own.filter((row) => row.capacityMl > 0 && harvest.startDate <= row.date && row.date <= harvest.endDate).map((row) => row.date)),
      closedDays: own.filter((row) => row.date >= today && (!row.acceptsOrders || row.manualSoldOut)).map((row) => row.date).sort(),
    }];
  }));
  return (id: string) => byId.get(id) ?? { salePeriods: [], closedDays: [] };
}

type Harvest = typeof harvestSeasons.$inferSelect;
type Season = typeof seasons.$inferSelect;

/** Why this harvest cannot be sold again now, or null. The button shows under the same rules. */
async function whyNotSellAgain(tx: SeasonTransaction, harvest: Harvest, season: Season, today: string) {
  if (season.archivedAt || harvest.archivedAt) return "An archived harvest cannot be sold again.";
  if (season.status === "COMPLETED") return "The season is completed. Reopen it first.";
  if (season.status !== "ACTIVE") return "The season is not active. Start or resume it first.";
  if (season.endDate < today) return "The season has ended. Change its last day first.";
  if (harvest.status !== "ACTIVE") return "The harvest is not active. Start or resume it first.";
  const [sold] = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.shopId, env().SHOP_ID), realOrder, eq(orders.seasonId, harvest.id))).limit(1);
  if (!sold) return "This harvest has never sold. Plan its litres instead.";
  const saleOf = await loadHarvestSales(tx, [{ harvest, season }]);
  if (!soldOut(saleOf(harvest.id))) return "Customers can still order this harvest. Change its days in Availability.";
  return null;
}

export type SellAgainInput = { assignmentId: string; expectedVersion: number; expectedUpdatedAt?: string; capacityMl: number; dates: string[] };

/**
 * Sells one harvest of a season again: in one transaction its last day moves to the last new day when that is later,
 * and the new days get the same litres with every rule of Plan capacity. The first day never changes, so its orders
 * stay inside it, and a day staff closed stays closed. A repeated request is refused, because the version moved.
 *
 * Days planned before the harvest was made shorter keep their litres outside it. Those the harvest takes in again lose
 * them, or the shop would sell days that staff did not choose (#1419).
 */
export async function sellHarvestAgain(database: Database, seasonId: string, productId: string, { assignmentId, expectedVersion, expectedUpdatedAt, capacityMl, dates }: SellAgainInput, actor: string) {
  const { SHOP_ID } = env();
  assertHarvestLitres([{ litres: { capacityMl, dates } }]);
  const lastDay = [...dates].sort().at(-1)!;
  return database.transaction(async (tx) => {
    const found = await tx.select({ harvest: harvestSeasons, season: seasons }).from(harvestSeasons)
      .innerJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, harvestSeasons.shopId)))
      .where(and(eq(harvestSeasons.id, assignmentId), eq(harvestSeasons.shopId, SHOP_ID), eq(harvestSeasons.productId, productId), eq(harvestSeasons.sharedSeasonId, seasonId))).limit(1);
    if (!found.length) throw new DomainError("NOT_FOUND", "Harvest season not found", 404);
    const [{ harvest, season }] = found;
    await assertSeasonVersion(tx, "harvest_season", harvest, { expectedVersion, expectedUpdatedAt });
    const today = await shopToday(tx, SHOP_ID);
    const refusal = await whyNotSellAgain(tx, harvest, season, today);
    if (refusal) throw new DomainError("PLANNING_BLOCKED", refusal, 409, undefined, { assignmentId, productId });
    // Moves the version even when the last day stays, so the same request cannot save twice.
    const longer = await changeHarvestSeason(tx, harvest.id, productId, { expectedVersion, expectedUpdatedAt, sharedSeasonId: seasonId, ...(lastDay > harvest.endDate && { endDate: lastDay }) }, actor);
    const takenIn = longer.endDate > harvest.endDate ? await tx.select({ date: availability.businessDate }).from(availability).where(and(
      eq(availability.shopId, SHOP_ID), eq(availability.seasonId, harvest.id), gt(availability.capacityMl, 0),
      gt(availability.businessDate, harvest.endDate), lte(availability.businessDate, longer.endDate), gte(availability.businessDate, today),
    )) : [];
    const emptied = takenIn.map(({ date }) => date).filter((date) => !dates.includes(date)).sort();
    if (emptied.length) await planHarvestLitres(tx, longer, { capacityMl: 0, dates: emptied }, today, actor);
    await planHarvestLitres(tx, longer, { capacityMl, dates }, today, actor);
    await noteFreedLitres(tx, SHOP_ID, [{ productId, dates }]);
    return longer;
  });
}
