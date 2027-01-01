import type { seasons } from "@/db/schema";
import { env } from "@/lib/env";
import { prepareAvailabilityPlan, writeAvailabilityPlan } from "./availability";
import { AVAILABILITY_PLAN_LIMITS } from "./availability-plan-limits";
import { DomainError } from "./errors";
import { insertHarvestSeason, type SeasonStatus, type SeasonTransaction } from "./seasons";
import { shopToday } from "./shop-time";
import { noteFreedLitres } from "./waiting-list";

/** The same litres for each of these days of one harvest. */
export type HarvestLitres = { capacityMl: number; dates: string[] };

export type SeasonProductInput = {
  productId: string; startDate: string; endDate: string; status?: SeasonStatus; targetVolumeMl?: number | null; notes?: string | null; nameFi?: string; nameEn?: string;
  /** Planned with the harvest (#1247). The caller has checked `availability.write`. */
  litres?: HarvestLitres;
};

/** Refuses litres that one save cannot take. Call it before the transaction opens. */
export function assertHarvestLitres(items: { litres?: HarvestLitres }[]) {
  const plans = items.flatMap(({ litres }) => litres ?? []);
  if (!plans.length) return;
  const { maxPlans, maxDatesPerPlan, maxBatchRows } = AVAILABILITY_PLAN_LIMITS;
  const refuse = (message: string) => { throw new DomainError("VALIDATION_ERROR", message, 422); };
  if (!env().SHARED_SEASONS_ENFORCED) refuse("Litres can be saved with a harvest only while seasons control sales");
  if (plans.length > maxPlans) refuse(`At most ${maxPlans} products can get litres together`);
  if (plans.some(({ dates }) => dates.length > maxDatesPerPlan)) refuse(`A harvest can get litres for at most ${maxDatesPerPlan} days at once`);
  if (plans.reduce((sum, { dates }) => sum + dates.length, 0) > maxBatchRows) refuse(`At most ${maxBatchRows} days can get litres together`);
}

/**
 * Plans litres on days of one harvest with every rule of Plan capacity, inside the caller's transaction. It reads the
 * days itself, so nobody has to review them first: a new harvest has none. The caller calls
 * `noteFreedLitres` once after all its plans (#1401).
 */
export async function planHarvestLitres(tx: SeasonTransaction, harvest: { id: string; productId: string; startDate: string; endDate: string }, { capacityMl, dates }: HarvestLitres, today: string, actor: string) {
  await writeAvailabilityPlan(tx, prepareAvailabilityPlan({ productId: harvest.productId, seasonId: harvest.id, frequency: "CUSTOM", startDate: harvest.startDate, endDate: harvest.endDate, dates, capacityMl, expectedRows: null, actor }), { today });
}

/**
 * Adds products to a season inside the caller's transaction, each with its own harvest and, when given, its litres.
 * Names default to the season's. A refusal names its product in `detail.productId`.
 */
export async function insertSeasonHarvests(tx: SeasonTransaction, season: Pick<typeof seasons.$inferSelect, "id" | "nameFi" | "nameEn">, items: SeasonProductInput[], actor: string) {
  const today = items.some(({ litres }) => litres) ? await shopToday(tx, env().SHOP_ID) : "";
  const added = [];
  for (const { litres, ...item } of items) {
    try {
      const harvest = await insertHarvestSeason(tx, { ...item, sharedSeasonId: season.id, nameFi: item.nameFi ?? season.nameFi, nameEn: item.nameEn ?? season.nameEn }, actor);
      if (litres) await planHarvestLitres(tx, harvest, litres, today, actor);
      added.push(harvest);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      throw new DomainError(error.code, error.message, error.status, error.fieldErrors, { ...(error.detail as object | undefined), productId: item.productId });
    }
  }
  // Once for all berries, as for plain plans. It rings only for days on sale now.
  await noteFreedLitres(tx, env().SHOP_ID, items.flatMap(({ productId, litres }) => litres ? [{ productId, dates: litres.dates }] : []));
  return added;
}
