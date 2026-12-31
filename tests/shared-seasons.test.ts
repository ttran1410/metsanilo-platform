import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, orders, packages, products, seasons, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { addDaysToDateStr, archiveHarvestSeason, createHarvestSeason, deleteHarvestSeason, updateHarvestSeason } from "@/domain/seasons";
import {
  archiveSharedSeason,
  assignProductsToSeason,
  deleteSharedSeason,
  getSharedSeason,
  listProductHarvests,
  setSharedSeasonStatus,
  updateSharedSeason,
} from "@/domain/shared-seasons";
import { createSeasonWithHarvests } from "@/domain/season-setup";
import { salePeriods } from "@/domain/sale-periods";
import { sellHarvestAgain } from "@/domain/sell-again";

// #478: shared season lifecycle, membership and safe removal, on a disposable database per test.
const SHOP = "shop-seasons";
const ACTOR = "seasons-test@example.fi";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-shared-seasons-test-"));
let databaseUrl = "";
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;

const season = (nameEn: string, startDate: string, endDate: string, status: "UPCOMING" | "ACTIVE" = "ACTIVE") =>
  createSeasonWithHarvests(database, { nameFi: nameEn, nameEn, startDate, endDate, status }, ACTOR);
const assign = (seasonId: string, productId: string, startDate: string, endDate: string, status: "ACTIVE" | "PAUSED" = "ACTIVE") =>
  assignProductsToSeason(database, seasonId, [{ productId, startDate, endDate, status }], ACTOR).then(([added]) => added);
const reload = async (id: string) => (await database.query.seasons.findFirst({ where: eq(seasons.id, id) }))!;
const reloadAssignment = async (id: string) => (await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, id) }))!;

async function insertOrder(id: string, productId: string, seasonId: string | null, status: typeof orders.$inferInsert.status, fulfillmentDate = "2027-07-15") {
  const now = new Date().toISOString();
  await database.insert(orders).values({
    id, shopId: SHOP, publicReference: id, idempotencyKey: id, productId, packageId: `package-${productId}`, seasonId,
    productNameFi: "Marja", productNameEn: "Berry", packageLabelFi: "1 l", packageLabelEn: "1 l",
    quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, fulfillmentDate, fulfillmentMethod: "PICKUP",
    customerName: "Customer", locale: "fi", status, createdAt: now, updatedAt: now,
  });
}

beforeEach(async () => {
  // Before the 2027 seasons below: litres reserved on a day that has passed no longer block a change (#724).
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T10:00:00Z") });
  testNumber += 1;
  databaseUrl = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = SHOP;
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  for (const shopId of [SHOP, "shop-other"]) {
    await database.insert(shops).values({
      id: shopId, slug: shopId, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki",
      pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instructions",
    });
  }
  for (const [id, shopId] of [["blueberry", SHOP], ["raspberry", SHOP], ["foreign-berry", "shop-other"]]) {
    await database.insert(products).values({ id, shopId, code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2027-06-01", availableThrough: "2027-09-30" });
    await database.insert(packages).values({ id: `package-${id}`, shopId, productId: id, labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
  }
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

describe("the days a harvest form may offer (#1246)", () => {
  const read = async (seasonId: string) => (await getSharedSeason(database, seasonId, { includeOrderMetrics: false, includeUsage: true })).assignments;
  const orderDays = async (seasonId: string) => (await read(seasonId)).map(({ usage }) => usage!.orderDays);

  it("gives the first and last day of the orders Review orders would ask about if the dates moved away", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const july = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31");
    const spring = await season("Spring", "2027-05-01", "2027-05-31");
    const may = await assign(spring.id, "blueberry", "2027-05-01", "2027-05-31");
    expect(await orderDays(summer.id)).toEqual([null]);

    // A cancelled order is reviewed like any other. One outside the dates already waits for its review.
    await insertOrder("middle", "blueberry", july.id, "PICKED_UP", "2027-07-15");
    await insertOrder("last", "blueberry", july.id, "CANCELLED", "2027-07-20");
    await insertOrder("outside", "blueberry", july.id, "PICKED_UP", "2027-08-05");
    expect(await orderDays(summer.id)).toEqual([{ first: "2027-07-15", last: "2027-07-20" }]);

    // Credited to this harvest, and sold from another one or from none.
    await insertOrder("credited", "blueberry", may.id, "PICKED_UP", "2027-07-02");
    await insertOrder("history", "blueberry", null, "PICKED_UP", "2027-07-31");
    for (const id of ["credited", "history"]) await database.update(orders).set({ reportingAssignmentId: july.id }).where(eq(orders.id, id));
    expect(await orderDays(summer.id)).toEqual([{ first: "2027-07-02", last: "2027-07-31" }]);

    // Credited to another harvest: finished, it needs this one no more; unfinished, the server refuses to leave it out.
    await database.update(orders).set({ reportingAssignmentId: may.id }).where(eq(orders.id, "history"));
    await database.update(orders).set({ reportingAssignmentId: may.id }).where(eq(orders.id, "last"));
    expect(await orderDays(summer.id)).toEqual([{ first: "2027-07-02", last: "2027-07-15" }]);
    await database.update(orders).set({ status: "CONFIRMED" }).where(eq(orders.id, "last"));
    expect(await orderDays(summer.id)).toEqual([{ first: "2027-07-02", last: "2027-07-20" }]);
    await expect(updateHarvestSeason(database, july.id, "blueberry", { endDate: "2027-07-19" }, ACTOR)).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT" });
    expect((await listProductHarvests(database, "blueberry", { includeUsage: true, includeOrderMetrics: false })).find(({ id }) => id === july.id)!.usage!.orderDays).toEqual({ first: "2027-07-02", last: "2027-07-20" });
  });

  it("lists every other harvest of the berry, archived and unmapped ones too, but not its own or another berry's", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const autumn = await season("Autumn", "2027-09-01", "2027-10-31");
    await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31");
    await assign(summer.id, "raspberry", "2027-07-01", "2027-07-31");
    const late = await assign(autumn.id, "blueberry", "2027-09-01", "2027-09-30");
    await archiveHarvestSeason(database, late.id, "blueberry", {}, ACTOR);
    await createHarvestSeason(database, { productId: "blueberry", nameFi: "Vanha", nameEn: "Old", startDate: "2026-07-01", endDate: "2026-07-31" }, ACTOR);
    await database.insert(harvestSeasons).values({ id: "foreign", shopId: "shop-other", productId: "foreign-berry", nameFi: "Muu", nameEn: "Foreign", startDate: "2027-08-01", endDate: "2027-08-05", createdAt: "2027-01-01", updatedAt: "2027-01-01" });

    expect(Object.fromEntries((await read(summer.id)).map(({ productId, otherHarvests }) => [productId, otherHarvests]))).toEqual({
      blueberry: [{ startDate: "2026-07-01", endDate: "2026-07-31", seasonName: "Old" }, { startDate: "2027-09-01", endDate: "2027-09-30", seasonName: "Autumn" }],
      raspberry: [],
    });
  });
});

describe("harvest windows inside shared seasons", () => {
  it("allows adjacent windows and other berries but rejects a shared day, even with a legacy or archived window", async () => {
    const first = await season("2027-1", "2027-06-01", "2027-08-31");
    const second = await season("2027-2", "2027-08-01", "2027-09-30");
    const early = await assign(first.id, "blueberry", "2027-07-01", "2027-08-15");

    await expect(assign(second.id, "blueberry", "2027-08-15", "2027-09-15")).rejects.toMatchObject({ code: "SEASON_WINDOW_CONFLICT", status: 409 });
    await assign(second.id, "blueberry", "2027-08-16", "2027-09-15");
    await assign(second.id, "raspberry", "2027-08-01", "2027-09-30");
    await expect(assign(first.id, "raspberry", "2027-06-01", "2027-08-01")).rejects.toMatchObject({ code: "SEASON_WINDOW_CONFLICT" });

    await archiveHarvestSeason(database, early.id, "blueberry", {}, ACTOR);
    const legacyOverlap = createHarvestSeason(database, { productId: "blueberry", nameFi: "Vanha", nameEn: "Legacy", startDate: "2027-08-10", endDate: "2027-08-12" }, ACTOR);
    await expect(legacyOverlap).rejects.toMatchObject({ code: "SEASON_WINDOW_CONFLICT" });
    expect(await database.select().from(harvestSeasons).where(eq(harvestSeasons.productId, "blueberry"))).toHaveLength(2);
  });

  it("keeps each window inside its season, once per product, including on a leap day", async () => {
    const leap = await season("Leap", "2028-02-01", "2028-02-29");
    await assign(leap.id, "blueberry", "2028-02-20", "2028-02-29");

    await expect(assign(leap.id, "raspberry", "2028-02-20", "2028-03-01")).rejects.toMatchObject({ code: "SEASON_OUTSIDE_PARENT", status: 409 });
    await expect(assign(leap.id, "blueberry", "2028-02-01", "2028-02-05")).rejects.toMatchObject({ code: "SEASON_ASSIGNMENT_EXISTS", status: 409 });
    await expect(assign(leap.id, "foreign-berry", "2028-02-01", "2028-02-05")).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(assign(leap.id, "raspberry", "2028-02-10", "2028-02-01")).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
  });

  it("rejects shrinking a season around its product windows and accepts extending the season first", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const window = await assign(summer.id, "blueberry", "2027-07-01", "2027-08-31");

    const renamed = await updateSharedSeason(database, summer.id, { nameEn: "Summer 2027", expectedVersion: 1 }, ACTOR);
    await expect(updateSharedSeason(database, summer.id, { endDate: "2027-08-30", expectedVersion: renamed.version }, ACTOR))
      .rejects.toMatchObject({ code: "SEASON_WINDOW_CONFLICT", detail: { assignmentIds: [window.id] } });
    await expect(updateHarvestSeason(database, window.id, "blueberry", { endDate: "2027-09-10" }, ACTOR)).rejects.toMatchObject({ code: "SEASON_OUTSIDE_PARENT" });

    await updateSharedSeason(database, summer.id, { endDate: "2027-09-15", expectedVersion: renamed.version }, ACTOR);
    await updateHarvestSeason(database, window.id, "blueberry", { endDate: "2027-09-10" }, ACTOR);
    expect(await reloadAssignment(window.id)).toMatchObject({ endDate: "2027-09-10", version: 2 });
  });

  it.each([
    ["later", "2027-07-01", "2027-09-30"], ["earlier", "2027-05-01", "2027-07-31"], ["to another year", "2028-06-01", "2028-08-31"],
  ])("moves a season %s together with the harvests its new dates leave out (#710)", async (_label, startDate, endDate) => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const blue = await assign(summer.id, "blueberry", "2027-06-01", "2027-08-31");
    const alone = { startDate, endDate, expectedVersion: 1 };
    await expect(updateSharedSeason(database, summer.id, alone, ACTOR)).rejects.toMatchObject({ code: "SEASON_WINDOW_CONFLICT" });
    await expect(updateHarvestSeason(database, blue.id, "blueberry", alone, ACTOR)).rejects.toMatchObject({ code: "SEASON_OUTSIDE_PARENT" });

    await updateSharedSeason(database, summer.id, { ...alone, harvests: [{ assignmentId: blue.id, ...alone }] }, ACTOR);

    expect(await reload(summer.id)).toMatchObject({ startDate, endDate, version: 2 });
    expect(await reloadAssignment(blue.id)).toMatchObject({ startDate, endDate, version: 2 });
    const entries = await database.select().from(auditEntries);
    expect(entries.filter((row) => row.action.endsWith(".updated")).map((row) => [row.action, row.entityId, row.actor]).sort())
      .toEqual([["harvest_season.updated", blue.id, ACTOR], ["season.updated", summer.id, ACTOR]]);
  });

  it("moves nothing when one harvest is refused, and names its product (#710)", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const autumn = await season("Autumn", "2027-09-01", "2027-10-31");
    const blue = await assign(summer.id, "blueberry", "2027-06-01", "2027-08-31");
    const rasp = await assign(summer.id, "raspberry", "2027-06-01", "2027-08-31");
    const other = await assign(autumn.id, "raspberry", "2027-09-15", "2027-10-31");
    const dates = { startDate: "2027-07-01", endDate: "2027-09-30", expectedVersion: 1 };
    const move = (raspDates: object, blueDates: object = {}) => updateSharedSeason(database, summer.id, { ...dates, harvests: [{ assignmentId: blue.id, ...dates, ...blueDates }, { assignmentId: rasp.id, ...dates, ...raspDates }] }, ACTOR);
    const raspberry = { assignmentId: rasp.id, productId: "raspberry" };
    const auditCount = (await database.select().from(auditEntries)).length;

    await expect(move({})).rejects.toMatchObject({ code: "SEASON_WINDOW_CONFLICT", detail: raspberry, fieldErrors: { [`harvests.${rasp.id}.startDate`]: "Overlaps Autumn, 15 Sept 2027 – 31 Oct 2027" } });
    await expect(move({ endDate: "2027-09-14", expectedVersion: 9 })).rejects.toMatchObject({ code: "STALE_VERSION", detail: raspberry });
    // Sending the old dates back must not slip past the season's new ones.
    await expect(move({ startDate: "2027-06-01", endDate: "2027-08-31" })).rejects.toMatchObject({ code: "SEASON_WINDOW_CONFLICT", detail: { productIds: ["raspberry"] } });
    await expect(updateSharedSeason(database, summer.id, { ...dates, harvests: [{ assignmentId: other.id, ...dates }] }, ACTOR)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await insertOrder("open", "raspberry", rasp.id, "CONFIRMED", "2027-06-10");
    await expect(move({ endDate: "2027-09-14" })).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", detail: raspberry });
    await database.update(orders).set({ status: "PICKED_UP" }).where(eq(orders.id, "open"));
    await database.insert(availability).values({ id: "held", shopId: SHOP, productId: "raspberry", seasonId: rasp.id, businessDate: "2027-06-10", capacityMl: 5000, reservedMl: 1000, updatedAt: "2027-01-01" });
    await expect(move({ endDate: "2027-09-14" })).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", detail: raspberry });

    expect(await reload(summer.id)).toMatchObject({ startDate: "2027-06-01", endDate: "2027-08-31", version: 1 });
    expect(await reloadAssignment(blue.id)).toMatchObject({ startDate: "2027-06-01", version: 1 });
    expect(await database.select().from(auditEntries)).toHaveLength(auditCount);
  });

  it("keeps a season covering its archived harvests and says why (#710)", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const old = await assign(summer.id, "blueberry", "2027-08-01", "2027-08-31");
    const rasp = await assign(summer.id, "raspberry", "2027-08-01", "2027-08-31");
    await insertOrder("open", "raspberry", rasp.id, "CONFIRMED", "2027-08-20");
    await archiveHarvestSeason(database, old.id, "blueberry", {}, ACTOR);

    // Said before the raspberry order, which nobody should cancel for dates that are impossible anyway.
    await expect(updateSharedSeason(database, summer.id, { endDate: "2027-08-15", expectedVersion: 1, harvests: [{ assignmentId: rasp.id, startDate: "2027-08-01", endDate: "2027-08-15", expectedVersion: 1 }] }, ACTOR))
      .rejects.toMatchObject({ code: "SEASON_WINDOW_CONFLICT", message: expect.stringContaining("Archived harvest dates"), detail: { productIds: ["blueberry"] } });
  });

  it("rejects shrinking a window past an unfinished order but not past a finished one", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const window = await assign(summer.id, "blueberry", "2027-07-01", "2027-08-31");
    await insertOrder("done", "blueberry", window.id, "PICKED_UP", "2027-07-02");
    await insertOrder("open", "blueberry", window.id, "CONFIRMED", "2027-08-20");

    await expect(updateHarvestSeason(database, window.id, "blueberry", { endDate: "2027-08-19" }, ACTOR))
      .rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", fieldErrors: { orderId: "open" } });
    await updateHarvestSeason(database, window.id, "blueberry", { startDate: "2027-07-05" }, ACTOR);
    expect(await reloadAssignment(window.id)).toMatchObject({ startDate: "2027-07-05", endDate: "2027-08-31" });

    await database.update(orders).set({ status: "DELIVERED" }).where(eq(orders.id, "open"));
    await database.insert(availability).values({ id: "reserved", shopId: SHOP, productId: "blueberry", seasonId: window.id, businessDate: "2027-08-25", capacityMl: 5000, reservedMl: 1000, updatedAt: new Date().toISOString() });
    await expect(updateHarvestSeason(database, window.id, "blueberry", { endDate: "2027-08-24" }, ACTOR))
      .rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", fieldErrors: { availabilityId: "reserved" } });
  });

  it("rejects a stale harvest window version without changing it", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const window = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31");
    await updateHarvestSeason(database, window.id, "blueberry", { notes: "First", expectedVersion: 1 }, ACTOR);

    await expect(updateHarvestSeason(database, window.id, "blueberry", { notes: "Lost", expectedVersion: 1 }, ACTOR)).rejects.toMatchObject({ code: "STALE_VERSION", status: 409 });
    await expect(deleteHarvestSeason(database, window.id, "blueberry", ACTOR, { expectedVersion: 1 })).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect(await reloadAssignment(window.id)).toMatchObject({ notes: "First", version: 2 });
  });
});

describe("season status, archive and delete", () => {
  it("pauses and resumes the season without changing its products' statuses", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const active = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31", "ACTIVE");
    const paused = await assign(summer.id, "raspberry", "2027-07-01", "2027-07-31", "PAUSED");

    const pausedSeason = await setSharedSeasonStatus(database, summer.id, { status: "PAUSED", reason: "Heavy rain", expectedVersion: 1 }, ACTOR);
    await setSharedSeasonStatus(database, summer.id, { status: "ACTIVE", expectedVersion: pausedSeason.version }, ACTOR);

    expect(await reload(summer.id)).toMatchObject({ status: "ACTIVE", version: 3 });
    expect((await reloadAssignment(active.id)).status).toBe("ACTIVE");
    expect((await reloadAssignment(paused.id)).status).toBe("PAUSED");
  });

  it("starts the chosen products with the season in one transaction, each with its audit entry (#821)", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31", "UPCOMING");
    const add = (productId: string, status: "UPCOMING" | "PAUSED") => assignProductsToSeason(database, summer.id, [{ productId, startDate: "2027-07-01", endDate: "2027-07-31", status }], ACTOR).then(([added]) => added);
    const blue = await add("blueberry", "UPCOMING");
    const rasp = await add("raspberry", "PAUSED");
    const start = (harvests: { assignmentId: string; expectedVersion: number }[], expectedVersion = 1) => setSharedSeasonStatus(database, summer.id, { status: "ACTIVE", expectedVersion, harvests }, "staff-7");
    const before = await database.select().from(auditEntries);
    const statuses = async () => [(await reload(summer.id)).status, (await reloadAssignment(blue.id)).status, (await reloadAssignment(rasp.id)).status];

    // The first harvest is valid and already written when the second one is refused.
    await expect(start([{ assignmentId: blue.id, expectedVersion: 1 }, { assignmentId: rasp.id, expectedVersion: 9 }])).rejects.toMatchObject({ code: "STALE_VERSION", detail: { assignmentId: rasp.id, productId: "raspberry" } });
    await expect(start([{ assignmentId: blue.id, expectedVersion: 1 }, { assignmentId: "elsewhere", expectedVersion: 1 }])).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await statuses()).toEqual(["UPCOMING", "UPCOMING", "PAUSED"]);
    expect(await database.select().from(auditEntries)).toEqual(before);

    await start([{ assignmentId: blue.id, expectedVersion: 1 }]);
    expect(await statuses()).toEqual(["ACTIVE", "ACTIVE", "PAUSED"]);
    const added = (await database.select().from(auditEntries)).slice(before.length);
    expect(added.map((entry) => [entry.action, entry.entityId, entry.actor, JSON.parse(entry.detailsJson).from, JSON.parse(entry.detailsJson).to])).toEqual([
      ["season.status_changed", summer.id, "staff-7", "UPCOMING", "ACTIVE"], ["harvest_season.updated", blue.id, "staff-7", "UPCOMING", "ACTIVE"],
    ]);
    // The same request again is out of date.
    await expect(start([{ assignmentId: blue.id, expectedVersion: 1 }])).rejects.toMatchObject({ code: "STALE_VERSION" });
  });

  it("blocks completing and archiving while any product has unfinished orders", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const window = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31");
    await insertOrder("open", "blueberry", window.id, "READY");

    await expect(setSharedSeasonStatus(database, summer.id, { status: "COMPLETED", expectedVersion: 1 }, ACTOR)).rejects.toMatchObject({ code: "SEASON_HAS_UNFINISHED_ORDERS" });
    await expect(updateHarvestSeason(database, window.id, "blueberry", { status: "COMPLETED" }, ACTOR)).rejects.toMatchObject({ code: "SEASON_HAS_UNFINISHED_ORDERS" });
    await expect(archiveHarvestSeason(database, window.id, "blueberry", {}, ACTOR)).rejects.toMatchObject({ code: "SEASON_HAS_UNFINISHED_ORDERS" });
    await expect(archiveSharedSeason(database, summer.id, { expectedVersion: 1 }, ACTOR)).rejects.toMatchObject({ code: "SEASON_NOT_COMPLETED" });

    await database.update(orders).set({ status: "PICKED_UP" }).where(eq(orders.id, "open"));
    const completed = await setSharedSeasonStatus(database, summer.id, { status: "COMPLETED", expectedVersion: 1 }, ACTOR);
    await expect(updateSharedSeason(database, summer.id, { nameEn: "Renamed", expectedVersion: completed.version }, ACTOR)).resolves.toBeDefined();
    const archived = await archiveSharedSeason(database, summer.id, { expectedVersion: completed.version + 1 }, ACTOR).catch((error) => error);
    // #682: every window must be completed (or archived) before the season can be archived.
    expect(archived).toMatchObject({ code: "SEASON_WINDOWS_OPEN", status: 409, detail: { assignmentIds: [window.id] } });
  });

  it.each(["NEW", "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY"] as const)("counts a %s order against the harvest it was sold from and the one it is credited to (#778)", async (status) => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const autumn = await season("Autumn", "2027-09-01", "2027-10-31");
    const sold = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31");
    const credited = await assign(autumn.id, "blueberry", "2027-09-01", "2027-09-30");
    await insertOrder("moved", "blueberry", sold.id, status);
    await database.update(orders).set({ reportingAssignmentId: credited.id }).where(eq(orders.id, "moved"));
    const before = { audits: await database.select().from(auditEntries), harvests: await database.select().from(harvestSeasons), seasons: await database.select().from(seasons) };

    const refused = { code: "SEASON_HAS_UNFINISHED_ORDERS", status: 409 };
    for (const [parent, window] of [[summer, sold], [autumn, credited]] as const) {
      await expect(updateHarvestSeason(database, window.id, "blueberry", { status: "COMPLETED" }, ACTOR)).rejects.toMatchObject(refused);
      await expect(archiveHarvestSeason(database, window.id, "blueberry", {}, ACTOR)).rejects.toMatchObject(refused);
      await expect(setSharedSeasonStatus(database, parent.id, { status: "COMPLETED", expectedVersion: 1 }, ACTOR)).rejects.toMatchObject(refused);
      const detail = await getSharedSeason(database, parent.id, { includeOrderMetrics: false, includeUsage: true });
      expect(detail.assignments[0].usage).toMatchObject({ hasUnfinishedOrders: true });
    }
    expect({ audits: await database.select().from(auditEntries), harvests: await database.select().from(harvestSeasons), seasons: await database.select().from(seasons) }).toEqual(before);

    // Pausing never waits for orders; finishing the order unblocks every action.
    await setSharedSeasonStatus(database, autumn.id, { status: "PAUSED", reason: "Heavy rain", expectedVersion: 1 }, ACTOR);
    await database.update(orders).set({ status: "PICKED_UP" }).where(eq(orders.id, "moved"));
    for (const [parent, window, version] of [[summer, sold, 1], [autumn, credited, 2]] as const) {
      await updateHarvestSeason(database, window.id, "blueberry", { status: "COMPLETED" }, ACTOR);
      const completed = await setSharedSeasonStatus(database, parent.id, { status: "COMPLETED", expectedVersion: version }, ACTOR);
      await archiveSharedSeason(database, parent.id, { expectedVersion: completed.version }, ACTOR);
    }
  });

  it("ignores an unfinished linked order once the link is removed (#778)", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const window = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31");
    await insertOrder("legacy", "blueberry", null, "READY");
    await database.update(orders).set({ reportingAssignmentId: window.id }).where(eq(orders.id, "legacy"));
    await expect(archiveHarvestSeason(database, window.id, "blueberry", {}, ACTOR)).rejects.toMatchObject({ code: "SEASON_HAS_UNFINISHED_ORDERS" });
    await database.update(orders).set({ reportingAssignmentId: null }).where(eq(orders.id, "legacy"));
    await archiveHarvestSeason(database, window.id, "blueberry", {}, ACTOR);
  });

  it("archives a season only when every window has ended, then freezes those windows", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const finished = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31");
    const retired = await assign(summer.id, "raspberry", "2027-07-01", "2027-07-31", "PAUSED");
    await archiveHarvestSeason(database, retired.id, "raspberry", {}, ACTOR);
    await updateHarvestSeason(database, finished.id, "blueberry", { status: "COMPLETED" }, ACTOR);
    const completed = await setSharedSeasonStatus(database, summer.id, { status: "COMPLETED", expectedVersion: 1 }, ACTOR);

    const archived = await archiveSharedSeason(database, summer.id, { expectedVersion: completed.version }, ACTOR);

    expect(archived.archivedAt).not.toBeNull();
    expect((await reloadAssignment(finished.id)).archivedAt).toBeNull();
    await expect(updateSharedSeason(database, summer.id, { nameEn: "Renamed", expectedVersion: archived.version }, ACTOR)).rejects.toMatchObject({ code: "SEASON_ARCHIVED" });
    await expect(assign(summer.id, "raspberry", "2027-08-01", "2027-08-10")).rejects.toMatchObject({ code: "SEASON_ARCHIVED" });
    await expect(updateHarvestSeason(database, finished.id, "blueberry", { notes: "Too late" }, ACTOR)).rejects.toMatchObject({ code: "SEASON_ARCHIVED" });
    await expect(updateHarvestSeason(database, finished.id, "blueberry", { status: "ACTIVE" }, ACTOR)).rejects.toMatchObject({ code: "SEASON_ARCHIVED" });
    await expect(deleteHarvestSeason(database, finished.id, "blueberry", ACTOR)).rejects.toMatchObject({ code: "SEASON_ARCHIVED" });

    await archiveHarvestSeason(database, finished.id, "blueberry", {}, ACTOR);
    expect(await reloadAssignment(finished.id)).toMatchObject({ status: "COMPLETED", notes: null });
    expect((await reloadAssignment(finished.id)).archivedAt).not.toBeNull();
  });

  it("permanently deletes only unused seasons and windows", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const window = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31");
    const reported = await assign(summer.id, "raspberry", "2027-07-01", "2027-07-31");
    await insertOrder("historical", "raspberry", null, "DELIVERED");
    await database.update(orders).set({ reportingAssignmentId: reported.id }).where(eq(orders.id, "historical"));

    await expect(deleteSharedSeason(database, summer.id, { expectedVersion: 1 }, ACTOR)).rejects.toMatchObject({ code: "SEASON_IN_USE" });
    await expect(deleteHarvestSeason(database, reported.id, "raspberry", ACTOR)).rejects.toMatchObject({ code: "SEASON_IN_USE" });

    await deleteHarvestSeason(database, window.id, "blueberry", ACTOR);
    await database.update(orders).set({ reportingAssignmentId: null }).where(eq(orders.id, "historical"));
    await deleteHarvestSeason(database, reported.id, "raspberry", ACTOR);
    await deleteSharedSeason(database, summer.id, { expectedVersion: 1 }, ACTOR);
    expect(await database.select().from(seasons)).toEqual([]);
  });

  const updateDetails = async (entityId: string) => (await database.select().from(auditEntries).where(eq(auditEntries.entityId, entityId)))
    .filter((entry) => entry.action.endsWith(".updated")).map((entry) => JSON.parse(entry.detailsJson));

  it("audits only the season fields an edit changed, with their old values (#780)", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    await updateSharedSeason(database, summer.id, { nameEn: "Summer", endDate: "2027-09-15", notes: " Late berries ", expectedVersion: 1 }, ACTOR);
    await updateSharedSeason(database, summer.id, { notes: null, expectedVersion: 2 }, ACTOR);
    await updateSharedSeason(database, summer.id, { nameEn: "Summer", startDate: "2027-06-01", expectedVersion: 3 }, ACTOR);

    expect(await updateDetails(summer.id)).toEqual([
      { before: { notes: null, endDate: "2027-08-31" }, after: { notes: "Late berries", endDate: "2027-09-15" } },
      { before: { notes: "Late berries" }, after: { notes: null } },
    ]);
  });

  it("audits a harvest status change apart from other edits, with the harvest's product and season (#780)", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const blue = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31");
    const link = { productId: "blueberry", sharedSeasonId: summer.id };
    await updateHarvestSeason(database, blue.id, "blueberry", { status: "PAUSED", reason: "Heavy rain", expectedVersion: 1 }, ACTOR);
    await updateHarvestSeason(database, blue.id, "blueberry", { status: "ACTIVE", targetVolumeMl: 1, expectedVersion: 2 }, ACTOR);
    await updateHarvestSeason(database, blue.id, "blueberry", { targetVolumeMl: null, notes: "", expectedVersion: 3 }, ACTOR);
    await updateHarvestSeason(database, blue.id, "blueberry", { status: "ACTIVE", endDate: "2027-07-31", expectedVersion: 4 }, ACTOR);

    expect(await updateDetails(blue.id)).toEqual([
      { ...link, from: "ACTIVE", to: "PAUSED", reason: "Heavy rain", before: { status: "ACTIVE" }, after: { status: "PAUSED" } },
      { ...link, from: "PAUSED", to: "ACTIVE", before: { status: "PAUSED", targetVolumeMl: null }, after: { status: "ACTIVE", targetVolumeMl: 1 } },
      { ...link, before: { targetVolumeMl: 1 }, after: { targetVolumeMl: null } },
    ]);
  });

  it("shows the reason of the current pause only, on the season and on the product (#779)", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    const blue = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31");
    // Created paused, so nobody gave a reason.
    await assign(summer.id, "raspberry", "2027-07-01", "2027-07-31", "PAUSED");
    const shown = async () => {
      const detail = await getSharedSeason(database, summer.id, { includeOrderMetrics: false });
      const [onProduct] = await listProductHarvests(database, "blueberry", { includeUsage: false, includeOrderMetrics: false });
      expect([onProduct.season?.pauseReason, onProduct.pauseReason]).toEqual([detail.season.pauseReason, detail.assignments.find((row) => row.id === blue.id)!.pauseReason]);
      return [detail.season.pauseReason, ...["blueberry", "raspberry"].map((id) => detail.assignments.find((row) => row.productId === id)!.pauseReason)];
    };
    const setBlue = (status: "PAUSED" | "ACTIVE", reason?: string) => updateHarvestSeason(database, blue.id, "blueberry", { status, reason }, ACTOR);
    expect(await shown()).toEqual([null, null, null]);

    await setBlue("PAUSED", "  Heavy rain  ");
    await updateHarvestSeason(database, blue.id, "blueberry", { notes: "Edited while paused" }, ACTOR);
    expect(await shown()).toEqual([null, "Heavy rain", null]);
    await setSharedSeasonStatus(database, summer.id, { status: "PAUSED", reason: "Van broken", expectedVersion: 1 }, ACTOR);
    expect(await shown()).toEqual(["Van broken", "Heavy rain", null]);
    await setSharedSeasonStatus(database, summer.id, { status: "ACTIVE", expectedVersion: 2 }, ACTOR);
    await setBlue("ACTIVE");
    expect(await shown()).toEqual([null, null, null]);
    await setBlue("PAUSED", "Frost");
    expect(await shown()).toEqual([null, "Frost", null]);
  });

  it("rejects a stale version and rolls back the change when its audit write fails", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    await updateSharedSeason(database, summer.id, { nameEn: "Summer 2027", expectedVersion: 1 }, ACTOR);
    await expect(updateSharedSeason(database, summer.id, { nameEn: "Lost update", expectedVersion: 1 }, ACTOR)).rejects.toMatchObject({ code: "STALE_VERSION", status: 409 });

    const faultClient = createClient({ url: databaseUrl });
    try {
      await faultClient.execute(`CREATE TRIGGER fail_season_status_audit BEFORE INSERT ON audit_entries
        WHEN NEW.action = 'season.status_changed' BEGIN SELECT RAISE(ABORT, 'audit failure'); END`);
      await expect(setSharedSeasonStatus(database, summer.id, { status: "PAUSED", reason: "Heavy rain", expectedVersion: 2 }, ACTOR)).rejects.toThrow();
    } finally {
      faultClient.close();
    }

    expect(await reload(summer.id)).toMatchObject({ nameEn: "Summer 2027", status: "ACTIVE", version: 2 });
    expect((await database.select().from(auditEntries).where(eq(auditEntries.entityId, summer.id))).map((entry) => entry.action))
      .toEqual(["season.created", "season.updated"]);
  });
});

// SQLite serializes write transactions: the loser fails with SQLITE_BUSY when it begins, before any domain
// check. These assert only the end state; the in-transaction rechecks are tested deterministically below.
describe("concurrent membership writes", () => {
  it("never commits two overlapping windows for a product", async () => {
    const first = await season("2027-1", "2027-06-01", "2027-08-31");
    const second = await season("2027-2", "2027-06-01", "2027-08-31");

    const results = await Promise.allSettled([
      assign(first.id, "blueberry", "2027-07-01", "2027-07-31"),
      assign(second.id, "blueberry", "2027-07-15", "2027-08-15"),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(await database.select().from(harvestSeasons).where(eq(harvestSeasons.productId, "blueberry"))).toHaveLength(1);
  });

  it("never leaves a window in a deleted season when delete races an assignment", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");

    await Promise.allSettled([
      deleteSharedSeason(database, summer.id, { expectedVersion: 1 }, ACTOR),
      assign(summer.id, "blueberry", "2027-07-01", "2027-07-31"),
    ]);

    const remainingSeasons = await database.select().from(seasons);
    const windows = await database.select().from(harvestSeasons);
    expect(remainingSeasons.length === 1 ? windows.length <= 1 : windows.length === 0).toBe(true);
    expect(windows.every((window) => remainingSeasons.some((row) => row.id === window.sharedSeasonId))).toBe(true);
  });
});

describe("in-transaction rechecks", () => {
  it("rejects a window for a season deleted after the caller read it", async () => {
    await expect(createHarvestSeason(database, { productId: "blueberry", sharedSeasonId: "deleted-season", nameFi: "Kesä", nameEn: "Summer", startDate: "2027-07-01", endDate: "2027-07-31" }, ACTOR))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });
});

describe("rollout switch", () => {
  it("stops harvest windows from overwriting the product window when enforced", async () => {
    const summer = await season("Summer", "2027-06-01", "2027-08-31");
    process.env.SHARED_SEASONS_ENFORCED = "true";
    resetEnvForTests();
    await assign(summer.id, "blueberry", "2027-07-01", "2027-07-31");
    expect(await database.query.products.findFirst({ where: eq(products.id, "blueberry") })).toMatchObject({ availableFrom: "2027-06-01", availableThrough: "2027-09-30" });

    delete process.env.SHARED_SEASONS_ENFORCED;
    resetEnvForTests();
    await assign(summer.id, "raspberry", "2027-07-01", "2027-07-31");
    expect(await database.query.products.findFirst({ where: eq(products.id, "raspberry") })).toMatchObject({ availableFrom: "2027-07-01", availableThrough: "2027-07-31" });
  });
});

describe("planned capacity", () => {
  it("keeps a window with planned capacity from being deleted", async () => {
    const summer = await season("Summer", "2099-06-01", "2099-08-31");
    const window = await assign(summer.id, "blueberry", "2099-07-01", "2099-07-31");
    await database.insert(availability).values({ id: "planned", shopId: SHOP, productId: "blueberry", seasonId: window.id, businessDate: "2099-07-10", capacityMl: 5000, updatedAt: new Date().toISOString() });

    await expect(deleteHarvestSeason(database, window.id, "blueberry", ACTOR)).rejects.toMatchObject({ code: "SEASON_IN_USE", fieldErrors: { availabilityId: "planned" } });
    expect(await reloadAssignment(window.id)).toBeDefined();
  });

  it("removes a harvest planned by mistake together with its emptied days, and nothing else (#733)", async () => {
    const summer = await season("Summer", "2099-06-01", "2099-08-31");
    const window = await assign(summer.id, "blueberry", "2099-07-01", "2099-07-31");
    const other = await assign(summer.id, "raspberry", "2099-07-01", "2099-07-31");
    const day = (id: string, productId: string, seasonId: string | null, businessDate: string, values: Partial<typeof availability.$inferInsert> = {}) => ({ id, shopId: SHOP, productId, seasonId, businessDate, capacityMl: 0, updatedAt: new Date().toISOString(), ...values });
    await database.insert(availability).values([
      day("empty", "blueberry", window.id, "2099-07-10"),
      day("planned", "blueberry", window.id, "2099-07-11", { capacityMl: 5000 }),
      day("legacy", "blueberry", null, "2099-07-10"),
      day("sibling", "raspberry", other.id, "2099-07-10"),
    ]);
    const usage = async () => (await getSharedSeason(database, summer.id, { includeOrderMetrics: false, includeUsage: true })).assignments.find((row) => row.id === window.id)!.usage;

    expect(await usage()).toMatchObject({ plannedDays: 1 });
    await expect(deleteHarvestSeason(database, window.id, "blueberry", ACTOR)).rejects.toMatchObject({ code: "SEASON_IN_USE", fieldErrors: { availabilityId: "planned" } });
    expect((await database.select().from(availability)).length).toBe(4);

    // Following the message: set the day to 0 L, then remove the harvest.
    await database.update(availability).set({ capacityMl: 0 }).where(eq(availability.id, "planned"));
    expect(await usage()).toMatchObject({ plannedDays: 0 });
    await deleteHarvestSeason(database, window.id, "blueberry", ACTOR);
    expect((await database.select().from(availability)).map((row) => row.id).sort()).toEqual(["legacy", "sibling"]);
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "harvest_season.deleted"));
    expect(JSON.parse(entry.detailsJson)).toMatchObject({ removedDates: ["2099-07-10", "2099-07-11"] });
  });

  it("removes a harvest whose only planned days have passed unused, but not while today or a reservation remains (#839)", async () => {
    const today = todayInTimezone("Europe/Helsinki");
    const past = addDaysToDateStr(today, -1);
    const parent = await season("Now", addDaysToDateStr(today, -30), addDaysToDateStr(today, 30));
    const window = await assign(parent.id, "blueberry", addDaysToDateStr(today, -10), addDaysToDateStr(today, 10));
    const day = (id: string, businessDate: string, reservedMl = 0) => ({ id, shopId: SHOP, productId: "blueberry", seasonId: window.id, businessDate, capacityMl: 5000, reservedMl, updatedAt: new Date().toISOString() });
    await database.insert(availability).values([day("past", past), day("today", today)]);
    const plannedDays = async () => (await getSharedSeason(database, parent.id, { includeOrderMetrics: false, includeUsage: true })).assignments[0].usage!.plannedDays;
    const remove = () => deleteHarvestSeason(database, window.id, "blueberry", ACTOR);

    expect(await plannedDays()).toBe(1);
    await expect(remove()).rejects.toMatchObject({ code: "SEASON_IN_USE", fieldErrors: { availabilityId: "today" } });
    await database.update(availability).set({ capacityMl: 0 }).where(eq(availability.id, "today"));
    await database.update(availability).set({ reservedMl: 1000 }).where(eq(availability.id, "past"));
    expect(await plannedDays()).toBe(1);
    await expect(remove()).rejects.toMatchObject({ code: "SEASON_IN_USE", fieldErrors: { availabilityId: "past" } });

    await database.update(availability).set({ reservedMl: 0 }).where(eq(availability.id, "past"));
    expect(await plannedDays()).toBe(0);
    await remove();
    expect(await database.select().from(availability)).toEqual([]);
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "harvest_season.deleted"));
    expect(JSON.parse(entry.detailsJson)).toMatchObject({ removedDates: [past, today] });
  });
});

describe("selling periods (#1248)", () => {
  const days = (from: string, to: string, weekdays = [0, 1, 2, 3, 4, 5, 6]) => {
    const list: string[] = [];
    for (let day = from; day <= to; day = addDaysToDateStr(day, 1)) if (weekdays.includes(new Date(`${day}T00:00:00Z`).getUTCDay())) list.push(day);
    return list;
  };

  it("joins days with litres into runs, and ends a run only after 7 days without litres", () => {
    expect(salePeriods([])).toEqual([]);
    expect(salePeriods(["2027-07-02", "2027-07-01", "2027-07-01"])).toEqual([{ startDate: "2027-07-01", endDate: "2027-07-02" }]);
    expect(salePeriods([...days("2027-07-01", "2027-07-20"), ...days("2027-08-10", "2027-08-30")])).toEqual([{ startDate: "2027-07-01", endDate: "2027-07-20" }, { startDate: "2027-08-10", endDate: "2027-08-30" }]);
    // Six days without litres stay in the period, seven end it.
    expect(salePeriods(["2027-07-01", "2027-07-08"])).toEqual([{ startDate: "2027-07-01", endDate: "2027-07-08" }]);
    expect(salePeriods(["2027-07-01", "2027-07-09"])).toEqual([{ startDate: "2027-07-01", endDate: "2027-07-01" }, { startDate: "2027-07-09", endDate: "2027-07-09" }]);
    // Across the end of a month.
    expect(salePeriods(["2027-07-28", "2027-08-03"])).toEqual([{ startDate: "2027-07-28", endDate: "2027-08-03" }]);
  });

  it("keeps a berry sold Mon–Fri or only at weekends for six weeks in one period", () => {
    expect(salePeriods(days("2027-07-05", "2027-08-15", [1, 2, 3, 4, 5]))).toEqual([{ startDate: "2027-07-05", endDate: "2027-08-13" }]);
    expect(salePeriods(days("2027-07-03", "2027-08-15", [0, 6]))).toEqual([{ startDate: "2027-07-03", endDate: "2027-08-15" }]);
  });
});

describe("sell a berry again in the same harvest (#1248)", () => {
  let summer: Awaited<ReturnType<typeof season>>;
  let july: Awaited<ReturnType<typeof assign>>;
  const day = (date: string) => addDaysToDateStr("2027-07-01", Math.round((Date.parse(date) - Date.parse("2027-07-01")) / 86_400_000));
  const range = (from: string, to: string) => { const list: string[] = []; for (let date = from; date <= to; date = day(addDaysToDateStr(date, 1))) list.push(date); return list; };
  const sell = (harvest: { id: string; productId: string; version: number }, dates: string[], { capacityMl = 50_000, seasonId = summer.id } = {}) =>
    sellHarvestAgain(database, seasonId, harvest.productId, { assignmentId: harvest.id, expectedVersion: harvest.version, capacityMl, dates }, ACTOR);
  const litres = async (harvestId: string) => (await database.select().from(availability).where(eq(availability.seasonId, harvestId))).map(({ businessDate, capacityMl }) => [businessDate, capacityMl]).sort();
  async function planned(harvestId: string, productId: string, from: string, to: string, capacityMl = 60_000) {
    await database.insert(availability).values(range(from, to).map((businessDate) => ({ id: `${harvestId}:${businessDate}`, shopId: SHOP, productId, seasonId: harvestId, businessDate, capacityMl, reservedMl: 0, updatedAt: "2027-07-01T00:00:00.000Z" })));
  }

  beforeEach(async () => {
    process.env.SHARED_SEASONS_ENFORCED = "true";
    resetEnvForTests();
    // It is 2 August: blueberry sold 1–20 July and is finished.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-08-02T09:00:00Z") });
    summer = await season("Summer", "2027-07-01", "2027-10-16");
    july = await assign(summer.id, "blueberry", "2027-07-01", "2027-07-20");
    await planned(july.id, "blueberry", "2027-07-01", "2027-07-20");
    await insertOrder("sold-in-july", "blueberry", july.id, "PICKED_UP", "2027-07-15");
  });
  afterEach(() => { vi.useRealTimers(); });

  it("makes the same harvest longer, with the litres on the new days only, and says who did it", async () => {
    await database.delete(auditEntries);
    const longer = await sell(july, range("2027-08-10", "2027-08-30"));
    expect(longer).toMatchObject({ id: july.id, startDate: "2027-07-01", endDate: "2027-08-30", version: july.version + 1 });
    expect(await database.select().from(harvestSeasons).where(eq(harvestSeasons.productId, "blueberry"))).toHaveLength(1);
    expect(await litres(july.id)).toEqual([...range("2027-07-01", "2027-07-20").map((date) => [date, 60_000]), ...range("2027-08-10", "2027-08-30").map((date) => [date, 50_000])]);
    expect((await database.select().from(auditEntries)).map(({ actor, action, detailsJson }) => [actor, action, JSON.parse(detailsJson!).after ?? JSON.parse(detailsJson!).dates.length])).toEqual([
      [ACTOR, "harvest_season.updated", { endDate: "2027-08-30" }], [ACTOR, "availability.planned", 21],
    ]);
    const [read] = (await getSharedSeason(database, summer.id, { includeOrderMetrics: false })).assignments;
    expect(read.salePeriods).toEqual([{ startDate: "2027-07-01", endDate: "2027-07-20" }, { startDate: "2027-08-10", endDate: "2027-08-30" }]);
    expect((await listProductHarvests(database, "blueberry", { includeUsage: false, includeOrderMetrics: false }))[0].salePeriods).toEqual(read.salePeriods);
  });

  it("keeps the last day when the new days are inside the harvest, and still moves its version", async () => {
    const august = await updateHarvestSeason(database, july.id, "blueberry", { endDate: "2027-08-31", expectedVersion: july.version }, ACTOR);
    await database.delete(auditEntries);
    const sold = await sell(august, range("2027-08-10", "2027-08-15"));
    expect(sold).toMatchObject({ endDate: "2027-08-31", version: august.version + 1 });
    expect((await database.select().from(auditEntries)).map(({ action }) => action)).toEqual(["availability.planned"]);
  });

  it("changes nothing more on a repeated request, or when two people send it at once", async () => {
    await sell(july, range("2027-08-10", "2027-08-30"));
    const before = await litres(july.id);
    await expect(sell(july, range("2027-08-10", "2027-09-05"), { capacityMl: 1000 })).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect(await litres(july.id)).toEqual(before);

    const raspberry = await assign(summer.id, "raspberry", "2027-07-01", "2027-07-20");
    await insertOrder("raspberry-sold", "raspberry", raspberry.id, "PICKED_UP");
    const results = await Promise.allSettled([sell(raspberry, ["2027-08-10"]), sell(raspberry, ["2027-08-11"])]);
    // As with the other races here, only the end state is certain: the losing write fails on its version or the lock.
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await database.select().from(availability).where(eq(availability.seasonId, raspberry.id))).toHaveLength(1);
  });

  it("cannot jump over another harvest of the berry, or leave the season, and then saves nothing", async () => {
    const late = await season("Late", "2027-08-15", "2027-09-30");
    await assign(late.id, "blueberry", "2027-08-20", "2027-08-31");
    await expect(sell(july, range("2027-09-05", "2027-09-10"))).rejects.toMatchObject({ code: "SEASON_WINDOW_CONFLICT" });
    await expect(sell(july, ["2027-10-17"])).rejects.toMatchObject({ code: "SEASON_OUTSIDE_PARENT" });
    await expect(sell(july, ["2027-08-01", "2027-08-10"])).rejects.toMatchObject({ code: "HISTORICAL_DATE" });
    expect(await reloadAssignment(july.id)).toMatchObject({ endDate: "2027-07-20", version: july.version });
    expect(await litres(july.id)).toHaveLength(20);
  });

  it("keeps the first day of a harvest that has not started, and then saves nothing", async () => {
    const raspberry = await assign(summer.id, "raspberry", "2027-08-05", "2027-08-10");
    await planned(raspberry.id, "raspberry", "2027-08-05", "2027-08-10", 1000);
    await database.update(availability).set({ reservedMl: 1000 }).where(eq(availability.seasonId, raspberry.id));
    await insertOrder("raspberry-sold", "raspberry", raspberry.id, "CONFIRMED", "2027-08-06");
    await expect(sell(raspberry, ["2027-08-03", "2027-08-20"])).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await reloadAssignment(raspberry.id)).toMatchObject({ startDate: "2027-08-05", endDate: "2027-08-10", version: raspberry.version });
    expect(await litres(raspberry.id)).toHaveLength(6);
  });

  it("refuses a harvest the button is not offered for", async () => {
    const refused = (reason: RegExp) => ({ code: "PLANNING_BLOCKED", status: 409, message: expect.stringMatching(reason) });
    // Never sold: it keeps Plan litres.
    const raspberry = await assign(summer.id, "raspberry", "2027-07-01", "2027-07-20");
    await expect(sell(raspberry, ["2027-08-10"])).rejects.toMatchObject(refused(/never sold/));
    // Still on sale: a day from today on is open with litres left.
    await planned(july.id, "blueberry", "2027-08-05", "2027-08-05", 1000);
    await updateHarvestSeason(database, july.id, "blueberry", { endDate: "2027-08-05" }, ACTOR);
    await expect(sell(await reloadAssignment(july.id), ["2027-08-10"])).rejects.toMatchObject(refused(/can still order/));
    // Full: it can be sold again.
    await database.update(availability).set({ reservedMl: 1000 }).where(eq(availability.businessDate, "2027-08-05"));
    await expect(sell(await reloadAssignment(july.id), ["2027-08-10"])).resolves.toMatchObject({ endDate: "2027-08-10" });

    const paused = await updateHarvestSeason(database, july.id, "blueberry", { status: "PAUSED", reason: "Frost", expectedVersion: (await reloadAssignment(july.id)).version }, ACTOR);
    await expect(sell(paused, ["2027-08-20"])).rejects.toMatchObject(refused(/resume/));
    await updateHarvestSeason(database, july.id, "blueberry", { status: "ACTIVE" }, ACTOR);
    await setSharedSeasonStatus(database, summer.id, { status: "COMPLETED", expectedVersion: (await reload(summer.id)).version }, ACTOR);
    await expect(sell(await reloadAssignment(july.id), ["2027-08-20"])).rejects.toMatchObject(refused(/Reopen/));
    await setSharedSeasonStatus(database, summer.id, { status: "ACTIVE", expectedVersion: (await reload(summer.id)).version }, ACTOR);
    const archived = await archiveHarvestSeason(database, july.id, "blueberry", {}, ACTOR);
    await expect(sell(archived, ["2027-08-20"])).rejects.toMatchObject(refused(/archived/));
  });

  it("refuses a season whose last day has passed, though nobody completed it", async () => {
    const spring = await season("Spring", "2027-06-01", "2027-07-31");
    const june = await assign(spring.id, "raspberry", "2027-06-01", "2027-06-30");
    await insertOrder("june-sold", "raspberry", june.id, "PICKED_UP", "2027-06-15");
    await expect(sell(june, ["2027-08-10"], { seasonId: spring.id })).rejects.toMatchObject({ code: "PLANNING_BLOCKED", message: expect.stringMatching(/has ended/) });
  });

  it("finds no harvest of another shop or another season, and needs seasons to control sales", async () => {
    await database.insert(seasons).values({ id: "foreign-season", shopId: "shop-other", nameFi: "Muu", nameEn: "Other", startDate: "2027-07-01", endDate: "2027-10-16", status: "ACTIVE", createdAt: "2027-07-01", updatedAt: "2027-07-01" });
    await database.insert(harvestSeasons).values({ id: "foreign-harvest", shopId: "shop-other", productId: "foreign-berry", sharedSeasonId: "foreign-season", nameFi: "Muu", nameEn: "Other", startDate: "2027-07-01", endDate: "2027-07-20", status: "ACTIVE", createdAt: "2027-07-01", updatedAt: "2027-07-01" });
    await expect(sell({ id: "foreign-harvest", productId: "foreign-berry", version: 1 }, ["2027-08-10"], { seasonId: "foreign-season" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const other = await season("Other", "2027-07-01", "2027-10-16");
    await expect(sell(july, ["2027-08-10"], { seasonId: other.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    process.env.SHARED_SEASONS_ENFORCED = "false";
    resetEnvForTests();
    await expect(sell(july, ["2027-08-10"])).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await reloadAssignment(july.id)).toMatchObject({ endDate: "2027-07-20", version: july.version });
  });
});
