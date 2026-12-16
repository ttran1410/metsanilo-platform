import { and, eq, gte, lte } from "drizzle-orm";
import type { Database } from "@/db/client";
import { harvestSeasons } from "@/db/schema";
import { DomainError } from "./errors";

type AvailabilityDatabase = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];
type SeasonWindow = { id: string; productId: string; startDate: string; endDate: string };

export function resolveSeasonForAvailabilityFromRows<T extends SeasonWindow>(
  seasons: T[],
  input: { productId: string; businessDate: string; seasonId?: string | null },
): T | null {
  const matches = seasons.filter(
    (season) =>
      season.productId === input.productId
      && season.startDate <= input.businessDate
      && season.endDate >= input.businessDate,
  );
  if (matches.length > 1) throw new DomainError("SEASON_MISMATCH", "More than one harvest season matches the selected date", 409);
  const season = matches[0] ?? null;
  if (input.seasonId && (!season || season.id !== input.seasonId)) {
    throw new DomainError("SEASON_MISMATCH", "The selected season does not match the availability date", 409);
  }
  return season;
}

export function selectAvailabilityRowForSeason<T extends { seasonId: string | null }>(
  rows: T[],
  season: { id: string } | null,
): T | undefined {
  if (!rows.length) return undefined;
  if (season) {
    return rows.find((row) => row.seasonId === season.id);
  }
  const legacyRows = rows.filter((row) => row.seasonId === null);
  if (legacyRows.length > 1) {
    throw new DomainError("AMBIGUOUS_AVAILABILITY", "Multiple legacy availability rows exist for the selected date", 409);
  }
  return legacyRows[0];
}

export async function resolveSeasonForAvailability(
  database: AvailabilityDatabase,
  input: { shopId: string; productId: string; businessDate: string; seasonId?: string | null },
) {
  const seasons = await database
    .select()
    .from(harvestSeasons)
    .where(and(eq(harvestSeasons.shopId, input.shopId), eq(harvestSeasons.productId, input.productId), lte(harvestSeasons.startDate, input.businessDate), gte(harvestSeasons.endDate, input.businessDate)));
  return resolveSeasonForAvailabilityFromRows(seasons, input);
}
