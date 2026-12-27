import { and, eq, gte, isNull, lte } from "drizzle-orm";
import type { Database } from "@/db/client";
import { availability, harvestSeasons, seasons } from "@/db/schema";
import { effectiveAssignmentStatus } from "./availability-resolver";
import { DomainError } from "./errors";
import { NOT_ENOUGH_LITRES, resolveSale, type SaleRequest } from "./order-intake";

type Refusal = { code: string; message: string };

/**
 * What staff should know about a day before they enter a phone order (#825): its season, the litres left, and why
 * saving would refuse the order, without and with "Override closed day". It decides with `resolveSale`, as saving
 * does, and reserves nothing, so saving still decides again.
 */
export async function checkOrderDay(database: Database, input: Omit<SaleRequest, "allowOverride">) {
  const refusalFor = async (allowOverride: boolean): Promise<Refusal | null> => {
    try {
      const { current, totalVolumeMl } = await resolveSale(database, { ...input, allowOverride });
      return current && current.capacityMl - current.reservedMl < totalVolumeMl ? { code: "CAPACITY_CHANGED", message: NOT_ENOUGH_LITRES } : null;
    } catch (error) {
      if (error instanceof DomainError) return { code: error.code, message: error.message };
      throw error;
    }
  };
  const [harvests, refusal, overrideRefusal] = await Promise.all([
    database.select({ harvest: harvestSeasons, season: seasons }).from(harvestSeasons)
      .leftJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, harvestSeasons.shopId)))
      .where(and(eq(harvestSeasons.shopId, input.shopId), eq(harvestSeasons.productId, input.productId), lte(harvestSeasons.startDate, input.fulfillmentDate), gte(harvestSeasons.endDate, input.fulfillmentDate))),
    refusalFor(false),
    refusalFor(true),
  ]);
  // Several harvests on one day exist only in old data; the refusal then says so.
  const covering = harvests.length === 1 ? harvests[0] : null;
  const row = harvests.length > 1 ? undefined : await database.query.availability.findFirst({
    where: and(
      eq(availability.shopId, input.shopId), eq(availability.productId, input.productId), eq(availability.businessDate, input.fulfillmentDate),
      covering ? eq(availability.seasonId, covering.harvest.id) : isNull(availability.seasonId),
    ),
  });
  return {
    season: covering?.season ? { nameFi: covering.season.nameFi, nameEn: covering.season.nameEn } : null,
    /** The state the harvest behaves with, its season included; null when no single harvest covers the day. */
    status: covering ? effectiveAssignmentStatus(covering.harvest, covering.season ?? undefined) : null,
    /** Null when no capacity is planned; 0 when the day is sold out by hand. */
    remainingMl: row ? row.manualSoldOut ? 0 : Math.max(0, row.capacityMl - row.reservedMl) : null,
    refusal,
    overrideRefusal,
  };
}
