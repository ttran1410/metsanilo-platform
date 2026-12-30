import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { availability, harvestSeasons, packages, products, seasons, shops } from "@/db/schema";
import { getPublicCatalog } from "@/domain/availability";
import { getSharedSeason, listSharedSeasons, listProductHarvests } from "@/domain/shared-seasons";
import { resetEnvForTests } from "@/lib/env";

// #820: one sale state per product of a season, and every step still missing, by the rules a real sale follows.
const SHOP = "shop-main";
const TODAY = "2027-07-10";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-harvest-sale-state-"));
const now = "2027-01-01T00:00:00.000Z";
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;

function enforce(value: boolean) {
  process.env.SHARED_SEASONS_ENFORCED = String(value);
  resetEnvForTests();
}
/** 09:00 UTC is 12:00 in Helsinki. */
const setClock = (instant: string) => vi.setSystemTime(new Date(instant));

const product = (id: string, values: Partial<typeof products.$inferInsert> = {}) => ({ id, shopId: SHOP, code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2027-07-01", availableThrough: "2027-07-31", ...values });
const pack = (productId: string, values: Partial<typeof packages.$inferInsert> = {}) => ({ id: `package-${productId}`, shopId: SHOP, productId, labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000, ...values });
const harvest = (productId: string, values: Partial<typeof harvestSeasons.$inferInsert> = {}) => ({ id: `harvest-${productId}`, shopId: SHOP, productId, sharedSeasonId: "summer", nameFi: productId, nameEn: productId, startDate: "2027-07-01", endDate: "2027-07-31", status: "ACTIVE" as const, createdAt: now, updatedAt: now, ...values });
const day = (businessDate: string, values: Partial<typeof availability.$inferInsert> = {}) => ({ id: `${values.seasonId ?? "harvest-rasp"}-${businessDate}`, shopId: SHOP, productId: "rasp", seasonId: "harvest-rasp", businessDate, capacityMl: 5000, updatedAt: now, ...values });
const plan = (...days: ReturnType<typeof day>[]) => database.insert(availability).values(days);
const setHarvest = (values: Partial<typeof harvestSeasons.$inferInsert>) => database.update(harvestSeasons).set(values).where(eq(harvestSeasons.id, "harvest-rasp"));
const setSeason = (values: Partial<typeof seasons.$inferInsert>) => database.update(seasons).set(values).where(eq(seasons.id, "summer"));

/** The state on the season page, which must equal the one on the product page and agree with the storefront. */
async function sale() {
  const detail = await getSharedSeason(database, "summer", { includeOrderMetrics: false });
  const shown = detail.assignments.find((row) => row.productId === "rasp")!;
  const onProduct = (await listProductHarvests(database, "rasp", { includeUsage: false, includeOrderMetrics: false })).find((row) => row.id === shown.id)!;
  expect(onProduct.sale).toEqual(shown.sale);
  const catalog = await getPublicCatalog(database);
  const orderable = Boolean(catalog?.shop.active && catalog.rows.some(({ product: { id, showOnReserve }, availability: row }) => id === "rasp" && showOnReserve && row?.seasonId === shown.id && row.acceptsOrders && !row.manualSoldOut && row.capacityMl > row.reservedMl));
  expect(shown.sale.state === "ON_SALE", "agrees with the storefront").toBe(orderable);
  return [shown.sale.state, ...shown.sale.missing];
}

beforeEach(async () => {
  testNumber += 1;
  vi.useFakeTimers({ toFake: ["Date"] });
  setClock(`${TODAY}T09:00:00.000Z`);
  const url = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  enforce(true);
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: "main", nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "", pickupInstructionsEn: "" });
  await database.insert(seasons).values({ id: "summer", shopId: SHOP, nameFi: "Kesä", nameEn: "Summer", startDate: "2027-06-01", endDate: "2027-08-31", status: "ACTIVE", createdAt: now, updatedAt: now });
  await database.insert(products).values(product("rasp"));
  await database.insert(packages).values(pack("rasp"));
  await database.insert(harvestSeasons).values(harvest("rasp"));
});
afterEach(() => {
  vi.useRealTimers();
  closeDatabase();
});
afterAll(() => {
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

describe("sale state with the season switch on", () => {
  it("lists every missing step in order while a season is being set up", async () => {
    await setSeason({ status: "UPCOMING" });
    await setHarvest({ status: "UPCOMING" });
    expect(await sale()).toEqual(["SEASON_NOT_STARTED", "SEASON_NOT_STARTED", "HARVEST_NOT_STARTED", "NO_CAPACITY"]);
    await setSeason({ status: "ACTIVE" });
    expect(await sale()).toEqual(["HARVEST_NOT_STARTED", "HARVEST_NOT_STARTED", "NO_CAPACITY"]);
    await setHarvest({ status: "ACTIVE" });
    expect(await sale()).toEqual(["NO_CAPACITY", "NO_CAPACITY"]);
    await plan(day("2027-07-20"));
    expect(await sale()).toEqual(["ON_SALE"]);
  });

  it("tells a season pause from the product's own pause, and lists both", async () => {
    await plan(day("2027-07-20"));
    await setSeason({ status: "PAUSED" });
    expect(await sale()).toEqual(["SEASON_PAUSED", "SEASON_PAUSED"]);
    await setHarvest({ status: "PAUSED" });
    expect(await sale()).toEqual(["SEASON_PAUSED", "SEASON_PAUSED", "HARVEST_PAUSED"]);
    await setSeason({ status: "ACTIVE" });
    expect(await sale()).toEqual(["HARVEST_PAUSED", "HARVEST_PAUSED"]);
  });

  it("counts only the harvest's own litres from today in the shop's timezone", async () => {
    await plan(day("2027-07-09"), day("2027-07-21", { id: "old-row", seasonId: null }), day("2027-07-22", { capacityMl: 0 }));
    expect(await sale()).toEqual(["NO_CAPACITY", "NO_CAPACITY"]);
    await plan(day(TODAY));
    expect(await sale()).toEqual(["ON_SALE"]);
    // Still 10 July in UTC, already 11 July in Helsinki.
    setClock("2027-07-10T21:30:00.000Z");
    expect(await sale()).toEqual(["NO_CAPACITY", "NO_CAPACITY"]);
  });

  it("is fully booked or closed when no planned day can take an order", async () => {
    await plan(day("2027-07-20", { reservedMl: 5000 }), day("2027-07-21", { acceptsOrders: false }), day("2027-07-22", { manualSoldOut: true }));
    expect(await sale()).toEqual(["NO_OPEN_DAY", "NO_OPEN_DAY"]);
    await database.update(availability).set({ reservedMl: 4000 }).where(eq(availability.businessDate, "2027-07-20"));
    expect(await sale()).toEqual(["ON_SALE"]);
  });

  it("stops counting today after the same-day cutoff, unless staff kept the day open", async () => {
    await database.update(shops).set({ sameDayCutoffEnabled: true, sameDayCutoffTime: "12:00" });
    await plan(day(TODAY));
    expect(await sale()).toEqual(["NO_OPEN_DAY", "NO_OPEN_DAY"]);
    await database.update(availability).set({ cutoffOverride: "OPEN" });
    expect(await sale()).toEqual(["ON_SALE"]);
  });

  it("sells an active harvest in advance", async () => {
    setClock("2027-06-01T09:00:00.000Z");
    await plan(day("2027-07-20"));
    expect(await sale()).toEqual(["ON_SALE"]);
  });

  it.each([
    ["PRODUCT_INACTIVE", () => database.update(products).set({ active: false })],
    ["NO_PACKAGE", () => database.update(packages).set({ active: false })],
    ["STAFF_ONLY", () => database.update(products).set({ showOnReserve: false })],
    ["SHOP_PAUSED", () => database.update(shops).set({ active: false })],
  ])("is never on sale with %s, also next to missing capacity", async (reason, stop) => {
    await stop();
    expect(await sale()).toEqual(["NO_CAPACITY", "NO_CAPACITY", reason]);
    await plan(day("2027-07-20"));
    expect(await sale()).toEqual([reason, reason]);
  });

  it.each([true, false])("sells to customers only from the reservation page, whatever the front page shows, with the season switch %s (#1067)", async (enforced) => {
    enforce(enforced);
    await plan(day("2027-07-20"));
    await database.update(products).set({ showOnHomepage: false });
    expect(await sale()).toEqual(["ON_SALE"]);
    await database.update(products).set({ showOnHomepage: true, showOnReserve: false });
    expect(await sale()).toEqual(["STAFF_ONLY", "STAFF_ONLY"]);
  });

  it("has nothing left to do once the harvest is over", async () => {
    await plan(day("2027-07-20"));
    await setHarvest({ status: "COMPLETED" });
    expect(await sale()).toEqual(["COMPLETED"]);
    await setHarvest({ status: "ACTIVE" });
    await setSeason({ status: "COMPLETED" });
    expect(await sale()).toEqual(["COMPLETED"]);
    await setSeason({ archivedAt: now });
    expect(await sale()).toEqual(["ARCHIVED"]);
    await setSeason({ status: "ACTIVE", archivedAt: null });
    setClock("2027-07-31T09:00:00.000Z");
    expect(await sale()).toEqual(["NO_CAPACITY", "NO_CAPACITY"]);
    setClock("2027-08-01T09:00:00.000Z");
    expect(await sale()).toEqual(["ENDED"]);
  });

  it("needs a season for an older harvest without one", async () => {
    await setHarvest({ sharedSeasonId: null });
    await plan(day("2027-07-20"));
    const [older] = await listProductHarvests(database, "rasp", { includeUsage: false, includeOrderMetrics: false });
    expect(older.sale).toEqual({ state: "NO_SEASON", missing: ["NO_SEASON"] });
  });
});

describe("sale state with the season switch off", () => {
  beforeEach(() => enforce(false));

  it("never blames a status that does not control sales, only a pause", async () => {
    await setSeason({ status: "UPCOMING" });
    await setHarvest({ status: "UPCOMING" });
    expect(await sale()).toEqual(["NO_CAPACITY", "NO_CAPACITY"]);
    await plan(day("2027-07-20"));
    expect(await sale()).toEqual(["ON_SALE"]);
    await setHarvest({ status: "COMPLETED" });
    expect(await sale()).toEqual(["ON_SALE"]);
    await setHarvest({ status: "PAUSED" });
    expect(await sale()).toEqual(["HARVEST_PAUSED", "HARVEST_PAUSED"]);
  });

  it("follows the product's sale dates", async () => {
    await plan(day("2027-07-20"));
    await database.update(products).set({ availableThrough: "2027-07-19" });
    expect(await sale()).toEqual(["NO_OPEN_DAY", "NO_OPEN_DAY"]);
  });
});

describe("season page figures", () => {
  it("adds planned litres and the last day that has any", async () => {
    await plan(day("2027-07-05"), day("2027-07-20"), day("2027-07-25", { capacityMl: 0 }));
    const { assignments: [shown] } = await getSharedSeason(database, "summer", { includeOrderMetrics: false });
    expect([shown.plannedVolumeMl, shown.lastPlannedDate]).toEqual([10_000, "2027-07-20"]);
  });

  it("uses the same number of queries for one product or season and for several", async () => {
    const countQueries = async () => {
      const client = (database as unknown as { $client: { execute: (...args: unknown[]) => unknown } }).$client;
      const execute = vi.spyOn(client, "execute");
      await getSharedSeason(database, "summer", { includeOrderMetrics: true, includeUsage: true });
      await listSharedSeasons(database, { includeOrderMetrics: true });
      const calls = execute.mock.calls.length;
      execute.mockRestore();
      return calls;
    };
    const one = await countQueries();
    expect(one).toBeGreaterThan(0);
    for (const id of ["blue", "lingon", "cloud"]) {
      await database.insert(products).values(product(id));
      await database.insert(packages).values(pack(id));
      await database.insert(harvestSeasons).values(harvest(id));
    }
    const [summer] = await database.select().from(seasons);
    await database.insert(seasons).values({ ...summer!, id: "next-summer" });
    expect(await countQueries()).toBe(one);
  });
});
