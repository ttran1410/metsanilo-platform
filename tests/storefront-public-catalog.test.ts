import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/public/catalog/route";
import { loadHome, loadReserve } from "@/app/[locale]/_shop/load";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, harvestSeasons, packages, products, seasons, shops } from "@/db/schema";
import { getPublicCatalog } from "@/domain/availability";
import { setSharedSeasonStatus } from "@/domain/shared-seasons";
import { availabilityStatus, isFull, shopDays, type PublicProduct } from "@/domain/storefront-offer";
import { resetEnvForTests } from "@/lib/env";

const SHOP = "shop-main";
const now = "2027-01-01T00:00:00.000Z";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-public-catalog-"));
let database: Database;
let closeDatabase: () => void;

const use = (values: Record<string, string>) => { Object.assign(process.env, values); resetEnvForTests(); };
const product = (id: string, values: Partial<typeof products.$inferInsert> = {}) => ({ id, shopId: SHOP, code: id, slug: id, nameFi: `${id}-fi`, nameEn: `${id}-en`, availableFrom: "2027-07-01", availableThrough: "2027-07-31", ...values });
const season = (id: string, startDate: string, endDate: string, status: "UPCOMING" | "ACTIVE" | "PAUSED" | "COMPLETED") => ({ id, shopId: SHOP, nameFi: id, nameEn: id, startDate, endDate, status, createdAt: now, updatedAt: now });
const harvest = (productId: string, { id, startDate, endDate, status }: ReturnType<typeof season>) => ({ id: `${id}-${productId}`, shopId: SHOP, productId, sharedSeasonId: id, nameFi: id, nameEn: id, startDate, endDate, status, createdAt: now, updatedAt: now });
const summer = season("summer", "2027-07-01", "2027-07-31", "ACTIVE");

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const url = `file:${join(directory, "test.db")}`;
  use({ TURSO_DATABASE_URL: url, SHOP_ID: SHOP, SHARED_SEASONS_ENFORCED: "true" });
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: "main", nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, contactPhone: "+358401234567", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "", pickupInstructionsEn: "" });
  await database.insert(products).values([product("blue"), product("staff", { showOnReserve: false })]);
  await database.insert(packages).values(["blue", "staff"].map((id) => ({ id: `${id}-10`, shopId: SHOP, productId: id, labelFi: "10 l", labelEn: "10 l", volumeMl: 10_000, priceCents: 4700 })));
});
beforeEach(async () => {
  vi.setSystemTime(new Date("2027-07-10T09:00:00.000Z"));
  await database.delete(availability);
  await database.delete(harvestSeasons);
  await database.delete(seasons);
  await database.insert(seasons).values(summer);
  await database.insert(harvestSeasons).values([harvest("blue", summer), harvest("staff", summer)]);
});
afterAll(() => {
  vi.useRealTimers();
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

describe("the berries and days as they are now", () => {
  const get = async (query = "?locale=fi") => { const response = await GET(new Request(`http://localhost/api/public/catalog${query}`)); return { response, body: await response.json() }; };

  it("are those of the reservation page, in the asked language, and never from a cache", async () => {
    await database.insert(availability).values({ id: "day", shopId: SHOP, productId: "blue", seasonId: "summer-blue", businessDate: "2027-07-12", capacityMl: 40_000, reservedMl: 10_000, manualSoldOutReason: "Only for staff", updatedAt: now });
    const { response, body } = await get();
    expect([response.status, response.headers.get("cache-control")]).toEqual([200, "no-store"]);
    expect(body.data).toEqual({ products: (await loadReserve("fi", {}))!.reservation!.products });
    expect(body.data.products).toMatchObject([{ id: "blue", name: "blue-fi", dates: [{ date: "2027-07-12", remainingMl: 30_000, acceptsOrders: true, soldOut: false }] }]);
    expect(JSON.stringify(body)).not.toContain("Only for staff");
    expect((await get("?locale=en")).body.data.products[0].name).toBe("blue-en");
  });

  it("call a day that staff closed, or without litres, closed, and only a reserved one full, which can be waited for (#1196, #1521)", async () => {
    const day = (businessDate: string, values: Partial<typeof availability.$inferInsert> = {}) => ({ id: businessDate, shopId: SHOP, productId: "blue", seasonId: "summer-blue", businessDate, capacityMl: 40_000, reservedMl: 40_000, updatedAt: now, ...values });
    await database.insert(availability).values([
      day("2027-07-12"),
      day("2027-07-13", { reservedMl: 0, manualSoldOut: true, acceptsOrders: false, manualSoldOutReason: "Rain" }),
      day("2027-07-14", { reservedMl: 35_000 }),
      day("2027-07-15", { capacityMl: 0, reservedMl: 0 }),
      // Staff took an order on a day they had not planned: the day itself takes none.
      day("2027-07-16", { capacityMl: 5_000, reservedMl: 5_000, acceptsOrders: false }),
    ]);
    const [blue] = (await get()).body.data.products as PublicProduct[];
    expect(shopDays(blue, 10_000).map(({ date, reason, canWait }) => [date, reason, !!canWait])).toEqual([["2027-07-12", "full", true], ["2027-07-13", "closed", false], ["2027-07-14", "few", true], ["2027-07-15", "closed", false], ["2027-07-16", "closed", false]]);
    // Closed days alone never make the berry full.
    expect(isFull({ ...blue, dates: blue.dates.filter(({ date }) => date === "2027-07-13" || date === "2027-07-15") })).toBe(false);
    expect((await loadReserve("fi", {}))!.reservation!.waitingList).toBe(false);
    await database.update(shops).set({ waitingListVisible: true });
    expect((await loadReserve("fi", {}))!.reservation!.waitingList).toBe(true);
    await database.update(shops).set({ waitingListVisible: false });
  });

  it("need a language that the shop has, and a shop", async () => {
    for (const query of ["", "?locale=de", "?locale="]) {
      const { response, body } = await get(query);
      expect([response.status, body.code]).toEqual([422, "VALIDATION_ERROR"]);
    }
    use({ SHOP_ID: "shop-missing" });
    const { response, body } = await get();
    expect([response.status, body.code]).toEqual([404, "NOT_FOUND"]);
    use({ SHOP_ID: SHOP });
  });

  it("are not told during a pause, when the reservation page shows none either", async () => {
    await database.update(shops).set({ active: false });
    const { response, body } = await get();
    expect([response.status, body.code, body.data]).toEqual([409, "SHOP_PAUSED", undefined]);
    expect((await loadReserve("fi", {}))!.reservation).toBeUndefined();
    await database.update(shops).set({ active: true });
  });
});

describe("a pause of the season or of one berry (#1463)", () => {
  const berry = async () => (await loadHome("fi"))!.products.find(({ id }) => id === "blue")!;

  it.each(["season", "berry"])("reaches the shop as a pause, without the reason of staff: %s", async (what) => {
    await database.insert(availability).values({ id: "day", shopId: SHOP, productId: "blue", seasonId: "summer-blue", businessDate: "2027-07-12", capacityMl: 20_000, updatedAt: now });
    expect(await berry()).toMatchObject({ harvestPaused: false, dates: [{ date: "2027-07-12" }] });
    const reason = "Secret: the pickers are ill";
    if (what === "season") await setSharedSeasonStatus(database, "summer", { status: "PAUSED", reason, expectedVersion: 1 }, "manager");
    else await database.update(harvestSeasons).set({ status: "PAUSED", notes: reason }).where(eq(harvestSeasons.id, "summer-blue"));
    expect(await berry()).toMatchObject({ harvestPaused: true, dates: [] });
    expect(await berry()).not.toHaveProperty("newDays");
    expect((await loadReserve("fi", {}))!.reservation!.products).toMatchObject([{ id: "blue", harvestPaused: true }]);
    expect(JSON.stringify([await loadHome("fi"), await loadReserve("fi", {})])).not.toContain("Secret");
  });
});

describe("a harvest paused before its first day, with a later one of the berry (#1463)", () => {
  it("offers no waiting for the later one, and sells it once it has days", async () => {
    await database.update(shops).set({ waitingListVisible: true });
    await database.delete(harvestSeasons);
    const later = season("later", "2027-08-01", "2027-08-31", "ACTIVE");
    await database.insert(seasons).values(later);
    const first = harvest("blue", { ...summer, startDate: "2027-07-20" });
    await database.insert(harvestSeasons).values([first, harvest("blue", later)]);
    const read = async () => { const catalog = (await getPublicCatalog(database))!; return [catalog.pausedProducts.has("blue"), !!catalog.newDayWindows.blue]; };
    expect(await read()).toEqual([false, true]);
    await database.update(harvestSeasons).set({ status: "PAUSED" }).where(eq(harvestSeasons.id, first.id));
    expect(await read()).toEqual([true, false]);
    await database.insert(availability).values({ id: "day", shopId: SHOP, productId: "blue", seasonId: "later-blue", businessDate: "2027-08-02", capacityMl: 20_000, updatedAt: now });
    const blue = (await loadHome("fi"))!.products.find(({ id }) => id === "blue")!;
    expect(availabilityStatus(blue, "2027-07-10", false)).toMatchObject({ status: "available" });
  });
});

describe("the season is over", () => {
  const over = async (instant: string) => { vi.setSystemTime(new Date(instant)); return (await loadHome("fi"))!.seasonOver; };
  const plan = async (...rows: ReturnType<typeof season>[]) => { await database.insert(seasons).values(rows); await database.insert(harvestSeasons).values(rows.map((row) => harvest("blue", row))); };

  it("from the day after its last day, and stays so over the end of the year", async () => {
    expect([await over("2027-06-01T09:00:00.000Z"), await over("2027-07-31T09:00:00.000Z"), await over("2027-08-01T09:00:00.000Z"), await over("2028-01-02T09:00:00.000Z")]).toEqual([false, false, true, true]);
    expect((await loadReserve("fi", {}))!.seasonOver).toBe(true);
  });

  it("not while a season goes on over the end of the year", async () => {
    await plan(season("winter", "2027-12-01", "2028-02-28", "ACTIVE"));
    expect([await over("2027-12-31T09:00:00.000Z"), await over("2028-01-02T09:00:00.000Z"), await over("2028-02-29T09:00:00.000Z")]).toEqual([false, false, true]);
  });

  it.each(["UPCOMING", "ACTIVE", "PAUSED"] as const)("not when the next one is planned and %s", async (status) => {
    await plan(season("next", "2028-07-01", "2028-07-31", status));
    expect([await over("2027-09-01T09:00:00.000Z"), await over("2028-01-02T09:00:00.000Z")]).toEqual([false, false]);
  });

  it("not while a season is planned or goes on, also before its berries are added", async () => {
    await database.insert(seasons).values(season("next", "2028-07-01", "2028-07-31", "UPCOMING"));
    expect([await over("2027-09-01T09:00:00.000Z"), await over("2028-01-02T09:00:00.000Z"), await over("2028-08-01T09:00:00.000Z")]).toEqual([false, false, true]);
    await database.update(seasons).set({ archivedAt: now }).where(eq(seasons.id, "next"));
    expect(await over("2028-01-02T09:00:00.000Z")).toBe(true);
    await database.update(seasons).set({ endDate: "2027-09-30" }).where(eq(seasons.id, "summer"));
    expect([await over("2027-08-15T09:00:00.000Z"), await over("2027-10-01T09:00:00.000Z")]).toEqual([false, true]);
  });

  it("when staff ended it early, also for a berry that is hidden after its season", async () => {
    await database.update(seasons).set({ status: "COMPLETED" }).where(eq(seasons.id, "summer"));
    await database.update(harvestSeasons).set({ status: "COMPLETED" });
    await database.update(products).set({ offSeasonDisplay: "HIDE" });
    expect(await over("2027-07-10T09:00:00.000Z")).toBe(true);
    expect((await loadHome("fi"))!.products).toEqual([]);
    await database.update(products).set({ offSeasonDisplay: "SHOW" });
  });

  it("never without a season", async () => {
    await database.delete(harvestSeasons);
    expect(await over("2027-09-01T09:00:00.000Z")).toBe(false);
  });

  it("by the dates of the products before the seasons decide", async () => {
    use({ SHARED_SEASONS_ENFORCED: "false" });
    expect([await over("2027-07-31T09:00:00.000Z"), await over("2027-08-01T09:00:00.000Z")]).toEqual([false, true]);
    expect((await getPublicCatalog(database))!.saleWindows).toBeNull();
    use({ SHARED_SEASONS_ENFORCED: "true" });
  });
});
