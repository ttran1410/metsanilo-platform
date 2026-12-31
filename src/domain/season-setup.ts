import { and, eq, gt, inArray } from "drizzle-orm";
import type { Database } from "@/db/client";
import { availability, harvestSeasons, seasons } from "@/db/schema";
import { env } from "@/lib/env";
import { DomainError } from "./errors";
import { assertHarvestLitres, insertSeasonHarvests, type SeasonProductInput } from "./harvest-litres";
import { assertValidWindow, type SeasonTransaction } from "./seasons";
import { insertSharedSeason, toHarvestAssignment, toSharedSeason, type SharedSeasonInput } from "./shared-seasons";

/**
 * A new season with its berries and their litres, as the guided setup sends it (#830). `id` is made by the form, so a
 * repeated request finds what the first one saved. `sourceSeasonId` names the season it copies, for the audit log.
 */
export type SeasonSetupInput = SharedSeasonInput & { id?: string; sourceSeasonId?: string; products?: Omit<SeasonProductInput, "status">[] };

/** Also for an ID another shop uses, so the refusal does not say that it exists. */
const otherContent = () => new DomainError("IDEMPOTENCY_CONFLICT", "This form already saved a season with other details. Close it and find the season in the list.", 409);

/** The season, its harvests and their litres in one transaction, all upcoming: nothing is on sale yet. */
export async function createSeasonWithHarvests(database: Database, { products: items = [], ...input }: SeasonSetupInput, actor: string) {
  assertValidWindow(input.startDate, input.endDate);
  assertHarvestLitres(items);
  const harvests = items.map((item) => ({ ...item, status: "UPCOMING" as const }));
  try {
    return await database.transaction(async (tx) => await savedBefore(tx, input, harvests) ?? insertSetup(tx, input, harvests, actor));
  } catch (error) {
    if (!input.id || !isTakenId(error)) throw error;
    // Another request with this ID saved first, or the ID is another shop's.
    const saved = await database.transaction((tx) => savedBefore(tx, input, harvests));
    if (!saved) throw otherContent();
    return saved;
  }
}

async function insertSetup(tx: SeasonTransaction, input: Omit<SeasonSetupInput, "products">, items: SeasonProductInput[], actor: string) {
  if (input.sourceSeasonId) {
    const source = await tx.query.seasons.findFirst({ where: and(eq(seasons.id, input.sourceSeasonId), eq(seasons.shopId, env().SHOP_ID)), columns: { id: true } });
    if (!source) throw new DomainError("NOT_FOUND", "The season to copy was not found", 404);
  }
  const season = await insertSharedSeason(tx, input, actor);
  const harvests = await insertSeasonHarvests(tx, season, items, actor);
  return { ...toSharedSeason(season), assignments: harvests.map(toHarvestAssignment) };
}

/**
 * What an earlier request with this ID saved, when it had the same content: the season's names, days and note, and each
 * berry's days, target, note and litres. Its state may have moved on since. Null when this shop has no season with this ID.
 */
async function savedBefore(tx: SeasonTransaction, input: Omit<SeasonSetupInput, "products">, items: SeasonProductInput[]) {
  if (!input.id) return null;
  const { SHOP_ID } = env();
  const season = await tx.query.seasons.findFirst({ where: and(eq(seasons.id, input.id), eq(seasons.shopId, SHOP_ID)) });
  if (!season) return null;
  const harvests = await tx.select().from(harvestSeasons).where(and(eq(harvestSeasons.shopId, SHOP_ID), eq(harvestSeasons.sharedSeasonId, season.id)));
  const days = harvests.length ? await tx.select({ seasonId: availability.seasonId, date: availability.businessDate, capacityMl: availability.capacityMl }).from(availability)
    .where(and(eq(availability.shopId, SHOP_ID), inArray(availability.seasonId, harvests.map(({ id }) => id)), gt(availability.capacityMl, 0))) : [];
  const sameLitres = (harvestId: string, litres: SeasonProductInput["litres"]) => {
    const planned = days.filter(({ seasonId }) => seasonId === harvestId);
    const dates = new Set(litres?.dates);
    return planned.length === dates.size && planned.every(({ date, capacityMl }) => dates.has(date) && capacityMl === litres?.capacityMl);
  };
  const same = season.nameFi === input.nameFi.trim() && season.nameEn === input.nameEn.trim() && season.startDate === input.startDate && season.endDate === input.endDate
    && season.notes === (input.notes?.trim() || null) && harvests.length === items.length
    && items.every((item) => {
      const harvest = harvests.find(({ productId }) => productId === item.productId);
      return harvest && harvest.startDate === item.startDate && harvest.endDate === item.endDate && harvest.targetVolumeMl === (item.targetVolumeMl ?? null)
        && harvest.notes === (item.notes?.trim() ?? null) && sameLitres(harvest.id, item.litres);
    });
  if (!same) throw otherContent();
  return { ...toSharedSeason(season), assignments: harvests.map(toHarvestAssignment) };
}

function isTakenId(error: unknown) {
  for (let current = error; current instanceof Error; current = current.cause) {
    if (current.message.includes("UNIQUE constraint failed: seasons.id")) return true;
  }
  return false;
}
