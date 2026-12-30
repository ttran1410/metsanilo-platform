import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { berryDay } from "@/app/admin/availability/day-model";
import { createDatabaseConnection, type Database } from "@/db/client";
import { availability, harvestSeasons, packages, products, seasons, shops } from "@/db/schema";
import { getAvailabilityWorkspace } from "@/domain/availability";
import { loadDailyStock } from "@/domain/daily-stock";
import { resolveSale } from "@/domain/order-intake";
import { resetEnvForTests } from "@/lib/env";
import { subtractCalendarDays, todayInTimezone } from "@/lib/format";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-left-to-sell-test-"));
const today = todayInTimezone("Europe/Helsinki");
const tomorrow = subtractCalendarDays(today, -1);
const yesterday = subtractCalendarDays(today, 1);
const stamp = new Date().toISOString();
let database: Database;
let closeDatabase = () => {};

beforeEach(async () => {
  const url = `file:${join(directory, `case-${Math.random().toString(36).slice(2)}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-main";
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
});
afterEach(() => { closeDatabase(); delete process.env.SHARED_SEASONS_ENFORCED; resetEnvForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

type Setup = { harvest?: Partial<typeof harvestSeasons.$inferInsert> | null; season?: Partial<typeof seasons.$inferInsert>; product?: Partial<typeof products.$inferInsert>; day?: Partial<typeof availability.$inferInsert> };

/** A berry with 100 L planned on a day, 30 L of them reserved. */
async function plan(enforced: boolean, { harvest, season, product, day }: Setup) {
  process.env.SHARED_SEASONS_ENFORCED = String(enforced);
  resetEnvForTests();
  await database.insert(products).values({ id: "berry", shopId: "shop-main", code: "BERRY", slug: "berry", nameFi: "Marja", nameEn: "Berry", availableFrom: "2026-01-01", availableThrough: "2099-12-31", ...product });
  await database.insert(packages).values({ id: "pack", shopId: "shop-main", productId: "berry", labelFi: "1 L", labelEn: "1 L", volumeMl: 1000, priceCents: 1000 });
  await database.insert(seasons).values({ id: "season", shopId: "shop-main", nameFi: "Kausi", nameEn: "Season", startDate: "2026-01-01", endDate: "2099-12-31", status: "ACTIVE", createdAt: stamp, updatedAt: stamp, ...season });
  if (harvest !== null) await database.insert(harvestSeasons).values({ id: "harvest", shopId: "shop-main", productId: "berry", sharedSeasonId: "season", nameFi: "Sato", nameEn: "Harvest", startDate: yesterday, endDate: tomorrow, status: "ACTIVE", createdAt: stamp, updatedAt: stamp, ...harvest });
  await database.insert(availability).values({ id: "day", shopId: "shop-main", productId: "berry", seasonId: harvest === null ? null : "harvest", businessDate: tomorrow, capacityMl: 100_000, reservedMl: 30_000, updatedAt: stamp, ...day });
}

async function shown(date: string) {
  const workspace = await getAvailabilityWorkspace(database, { startDate: date, days: 1 });
  const day = berryDay(workspace, workspace.products[0], date);
  const [report] = await loadDailyStock(database, { from: date, to: date });
  return { state: day.state, left: day.leftMl / 1000, capacity: day.capacityMl / 1000, reported: report.remainingMl / 1000 };
}
const customerCanOrder = () => resolveSale(database, { shopId: "shop-main", productId: "berry", packageId: "pack", quantity: 1, fulfillmentDate: tomorrow, allowOverride: false, forStaff: false }).then(() => true, () => false);

const open = ["open", 70, 100];
const closed = ["closed", 0, 30];
const paused = ["paused", 0, 100];
const upcoming = ["upcoming", 0, 100];
const outside = { availableFrom: "2026-01-01", availableThrough: today };

describe("litres left to sell on the availability page (#1238)", () => {
  // What the page shows with the season switch on, and with it off.
  it.each<[string, Setup, (string | number)[], (string | number)[]]>([
    ["an active harvest", {}, open, open],
    ["a completed harvest", { harvest: { status: "COMPLETED" } }, closed, open],
    ["a completed season", { season: { status: "COMPLETED" } }, closed, open],
    ["an archived harvest", { harvest: { archivedAt: stamp } }, closed, open],
    ["an archived season", { season: { archivedAt: stamp } }, closed, open],
    ["a harvest without a season", { harvest: { sharedSeasonId: null } }, closed, open],
    ["a paused harvest", { harvest: { status: "PAUSED" } }, paused, paused],
    ["a paused season", { season: { status: "PAUSED" } }, paused, paused],
    ["a paused harvest without a season", { harvest: { status: "PAUSED", sharedSeasonId: null } }, closed, paused],
    ["a harvest archived while paused", { harvest: { status: "PAUSED", archivedAt: stamp } }, closed, closed],
    ["a season archived while paused", { season: { status: "PAUSED", archivedAt: stamp } }, closed, closed],
    ["a harvest that has not started", { harvest: { status: "UPCOMING" } }, upcoming, open],
    ["a season that has not started", { season: { status: "UPCOMING" } }, upcoming, open],
    ["a harvest outside the sale dates", { product: outside }, open, closed],
    ["a paused harvest outside the sale dates", { product: outside, harvest: { status: "PAUSED" } }, paused, closed],
    ["no harvest", { harvest: null }, closed, open],
    ["no harvest, outside the sale dates", { harvest: null, product: outside }, closed, closed],
    ["a berry that is archived", { product: { active: false } }, closed, closed],
    ["a paused harvest of a berry that is archived", { product: { active: false }, harvest: { status: "PAUSED" } }, closed, closed],
    ["a paused harvest, closed by staff", { harvest: { status: "PAUSED" }, day: { manualSoldOut: true, acceptsOrders: false } }, ["closed", 0, 100], ["closed", 0, 100]],
  ])("agrees with the report and checkout on a day of %s", async (_label, setup, on, off) => {
    await plan(true, setup);
    for (const [enforced, expected] of [[true, on], [false, off]] as const) {
      process.env.SHARED_SEASONS_ENFORCED = String(enforced);
      resetEnvForTests();
      const day = await shown(tomorrow);
      expect([day.state, day.left, day.capacity]).toEqual(expected);
      expect(day.reported).toBe(day.left);
      expect(await customerCanOrder()).toBe(day.left > 0);
    }
  });

  it.each<[string, Setup, boolean, boolean]>([
    ["an active harvest", {}, true, true],
    ["a paused harvest", { harvest: { status: "PAUSED" } }, false, false],
    ["a harvest archived while paused", { harvest: { status: "PAUSED", archivedAt: stamp } }, false, false],
    ["a season archived while paused", { season: { status: "PAUSED", archivedAt: stamp } }, false, false],
    ["a completed season with a paused harvest", { harvest: { status: "PAUSED" }, season: { status: "COMPLETED" } }, false, false],
    ["a harvest that has not started", { harvest: { status: "UPCOMING" } }, false, true],
    ["a harvest without a season", { harvest: { sharedSeasonId: null } }, false, true],
    ["a berry that is archived", { product: { active: false } }, false, false],
  ])("knows before litres are planned whether they would sell on a day of %s", async (_label, setup, on, off) => {
    await plan(true, setup);
    for (const [enforced, expected] of [[true, on], [false, off]] as const) {
      process.env.SHARED_SEASONS_ENFORCED = String(enforced);
      resetEnvForTests();
      const workspace = await getAvailabilityWorkspace(database, { startDate: tomorrow, days: 1 });
      expect(berryDay(workspace, workspace.products[0], tomorrow).sells).toBe(expected);
      expect(berryDay({ ...workspace, rows: [] }, workspace.products[0], tomorrow)).toMatchObject({ state: "unplanned", leftMl: 0, sells: expected });
    }
  });

  it("adds only the reserved litres of an old row next to a paused harvest", async () => {
    await plan(true, { harvest: { status: "PAUSED" } });
    await database.insert(availability).values({ id: "old", shopId: "shop-main", productId: "berry", seasonId: null, businessDate: tomorrow, capacityMl: 50_000, reservedMl: 20_000, updatedAt: stamp });
    expect(await shown(tomorrow)).toMatchObject({ state: "paused", left: 0, capacity: 120, reported: 0 });
  });

  it("keeps today's litres after the same-day cutoff, because staff can still sell them (#847)", async () => {
    await plan(true, { day: { businessDate: today } });
    await database.update(shops).set({ sameDayCutoffEnabled: true, sameDayCutoffTime: "00:00" });
    expect(await shown(today)).toMatchObject({ state: "open", left: 70, capacity: 100, reported: 70 });
  });

  it("keeps what was planned on a past day of a harvest that is over", async () => {
    await plan(true, { harvest: { status: "COMPLETED" }, day: { businessDate: yesterday } });
    expect(await shown(yesterday)).toMatchObject({ capacity: 100 });
  });
});
