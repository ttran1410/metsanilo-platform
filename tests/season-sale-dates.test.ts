import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, orders, packages, products, seasons, shops } from "@/db/schema";
import { submitOrder } from "@/domain/orders";
import { createExternalOrder } from "@/domain/operations";
import { archiveHarvestSeason, createHarvestSeason, updateHarvestSeason } from "@/domain/seasons";
import { setSharedSeasonStatus, updateSharedSeason } from "@/domain/shared-seasons";
import { resetEnvForTests } from "@/lib/env";

// Which harvest sets a product's sale dates before the cutover, and what a harvest save may refuse (#777, #775, #724, #725, #737).
const SHOP = "shop-main";
const ACTOR = "owner";
const now = "2027-01-01T00:00:00.000Z";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-sale-dates-"));
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;

const enforce = (on: boolean) => { process.env.SHARED_SEASONS_ENFORCED = String(on); resetEnvForTests(); };
const freeze = (instant: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(instant) });

type Harvest = typeof harvestSeasons.$inferInsert;
const harvest = (id: string, startDate: string, endDate: string, status: Harvest["status"], values: Partial<Harvest> = {}): Harvest =>
  ({ id, shopId: SHOP, productId: "blue", nameFi: id, nameEn: id, startDate, endDate, status, createdAt: now, updatedAt: now, ...values });
const day = (id: string, seasonId: string | null, businessDate: string, values: Partial<typeof availability.$inferInsert> = {}) =>
  ({ id, shopId: SHOP, productId: "blue", seasonId, businessDate, capacityMl: 20000, reservedMl: 0, updatedAt: now, ...values });
const july = (status: Harvest["status"] = "ACTIVE") => harvest("july", "2027-07-01", "2027-07-31", status);
const september = (status: Harvest["status"] = "UPCOMING") => harvest("september", "2027-09-01", "2027-09-30", status);

const saleDates = async () => {
  const product = (await database.query.products.findFirst({ where: eq(products.id, "blue") }))!;
  return [product.availableFrom, product.availableThrough];
};
const setSaleDates = (availableFrom: string, availableThrough: string) => database.update(products).set({ availableFrom, availableThrough }).where(eq(products.id, "blue"));
const rows = () => database.select().from(availability).orderBy(asc(availability.id));
const save = (id: string, input: Parameters<typeof updateHarvestSeason>[3]) => updateHarvestSeason(database, id, "blue", input, ACTOR);
const orderInput = (fulfillmentDate: string) => ({ locale: "fi" as const, productId: "blue", packageId: "package-blue", quantity: 1, fulfillmentDate, fulfillmentMethod: "PICKUP" as const, customerName: "Test Customer", mobile: "+358401234567", idempotencyKey: `sale-dates-idempotency-${fulfillmentDate}` });
const buy = (date: string) => submitOrder(database, orderInput(date));
const phoneOrder = (date: string) => createExternalOrder(database, { ...orderInput(date), shopId: SHOP, actor: { id: ACTOR, role: "ADMIN", shopId: SHOP, email: "owner@example.com" }, source: "PHONE", status: "NEW", allowDateOverride: true });

const JULY = ["2027-07-01", "2027-07-31"];
const SEPTEMBER = ["2027-09-01", "2027-09-30"];

beforeEach(async () => {
  testNumber += 1;
  const url = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  enforce(false);
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "", pickupInstructionsEn: "", pickupTime: "20:00" });
  await database.insert(products).values({ id: "blue", shopId: SHOP, code: "blue", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: JULY[0], availableThrough: JULY[1], active: true });
  await database.insert(packages).values({ id: "package-blue", shopId: SHOP, productId: "blue", labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 2500 });
  freeze("2027-07-15T09:00:00Z");
});

afterEach(() => { vi.useRealTimers(); closeDatabase(); });
afterAll(() => {
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

describe("the harvest that sets the sale dates (#777)", () => {
  it.each([
    ["first day, just after midnight in Helsinki", "2027-06-30T21:30:00Z"],
    ["mid-harvest", "2027-07-15T09:00:00Z"],
    ["last day, just before midnight in Helsinki", "2027-07-31T20:30:00Z"],
  ])("keeps the current harvest selling when the next one is activated: %s", async (_label, instant) => {
    freeze(instant);
    await database.insert(harvestSeasons).values([july(), september()]);
    await database.insert(availability).values([day("open", "july", "2027-07-31"), day("sold", "july", "2027-07-20", { reservedMl: 5000 })]);
    const before = await rows();

    await save("september", { status: "ACTIVE" });

    expect(await saleDates()).toEqual(JULY);
    expect(await rows()).toEqual(before);
  });

  it("keeps the current harvest selling when next season starts together with its products (#821)", async () => {
    await database.insert(seasons).values({ id: "autumn", shopId: SHOP, nameFi: "Syksy", nameEn: "Autumn", startDate: "2027-09-01", endDate: "2027-10-31", createdAt: now, updatedAt: now });
    await database.insert(harvestSeasons).values([july(), { ...september(), sharedSeasonId: "autumn" }]);
    await database.insert(availability).values(day("open", "july", "2027-07-31"));
    const before = await rows();

    await setSharedSeasonStatus(database, "autumn", { status: "ACTIVE", expectedVersion: 1, harvests: [{ assignmentId: "september", expectedVersion: 1 }] }, ACTOR);

    expect((await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, "september") }))!.status).toBe("ACTIVE");
    expect(await saleDates()).toEqual(JULY);
    expect(await rows()).toEqual(before);
  });

  it("still takes a customer order for the current harvest", async () => {
    await database.insert(harvestSeasons).values([july(), september()]);
    await database.insert(availability).values(day("open", "july", "2027-07-20"));
    await save("september", { status: "ACTIVE" });
    await expect(buy("2027-07-20")).resolves.toBeDefined();
  });

  it.each([["pause first", ["july", "september"]], ["activate first", ["september", "july"]]])("keeps the dates with a paused current harvest: %s", async (_label, order) => {
    await database.insert(harvestSeasons).values([july(), september()]);
    await database.insert(availability).values(day("open", "july", "2027-07-20"));
    const before = await rows();
    for (const id of order) await save(id, id === "july" ? { status: "PAUSED", reason: "Heavy rain" } : { status: "ACTIVE" });
    expect(await saleDates()).toEqual(JULY);
    expect(await rows()).toEqual(before);
    await save("july", { status: "ACTIVE" });
    await expect(buy("2027-07-20")).resolves.toBeDefined();
  });

  it("moves to the nearest future active harvest once the current one is completed", async () => {
    await database.insert(harvestSeasons).values([july(), september("ACTIVE"), harvest("next-year", "2028-07-01", "2028-07-31", "ACTIVE")]);
    await save("july", { status: "COMPLETED" });
    expect(await saleDates()).toEqual(SEPTEMBER);
  });

  it("does not hold on to a past harvest nobody completed", async () => {
    freeze("2027-08-10T09:00:00Z");
    await database.insert(harvestSeasons).values([july(), september()]);
    await save("september", { status: "ACTIVE" });
    expect(await saleDates()).toEqual(SEPTEMBER);
  });

  it("touches neither dates nor days once seasons are enforced", async () => {
    await database.insert(harvestSeasons).values([july(), september()]);
    await database.insert(availability).values([day("open", "july", "2027-07-20"), day("later", "september", "2027-09-05")]);
    enforce(true);
    const before = await rows();
    await save("september", { status: "ACTIVE" });
    await archiveHarvestSeason(database, "july", "blue", {}, ACTOR);
    expect(await saleDates()).toEqual(JULY);
    expect(await rows()).toEqual(before);
  });
});

describe("the shop's date just after midnight (#737)", () => {
  it("uses 1 August at 22:30 UTC on 31 July", async () => {
    freeze("2027-07-31T22:30:00Z");
    await database.insert(harvestSeasons).values(july("COMPLETED"));
    await createHarvestSeason(database, { productId: "blue", nameFi: "Elokuu", nameEn: "August", startDate: "2027-08-01", endDate: "2027-08-31" }, ACTOR);
    expect(await saleDates()).toEqual(["2027-08-01", "2027-08-31"]);
  });
});

describe("archiving a harvest (#775)", () => {
  it("hands the sale dates to the remaining harvest and reopens only days the window closed", async () => {
    await database.insert(harvestSeasons).values([july(), september()]);
    const closed = { acceptsOrders: false, manualSoldOut: true };
    await database.insert(availability).values([
      day("current", "july", "2027-07-20"),
      day("window-closed", "september", "2027-09-05", { ...closed, closedByProductWindow: true }),
      day("staff-closed", "september", "2027-09-06", { ...closed, manualSoldOutReason: "Rain" }),
    ]);

    await archiveHarvestSeason(database, "july", "blue", { expectedVersion: 1 }, ACTOR);

    expect(await saleDates()).toEqual(SEPTEMBER);
    expect(await rows()).toMatchObject([
      { id: "current", acceptsOrders: false, closedByProductWindow: true },
      { id: "staff-closed", acceptsOrders: false, manualSoldOutReason: "Rain", version: 1 },
      { id: "window-closed", acceptsOrders: true, manualSoldOut: false, closedByProductWindow: false },
    ]);
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "harvest_season.archived"))).toHaveLength(1);
  });

  it("leaves the dates alone when another harvest, or the last one, is archived", async () => {
    await database.insert(harvestSeasons).values([july(), september()]);
    await database.insert(availability).values(day("open", "july", "2027-07-20"));
    const before = await rows();
    await archiveHarvestSeason(database, "september", "blue", {}, ACTOR);
    await archiveHarvestSeason(database, "july", "blue", {}, ACTOR);
    expect(await saleDates()).toEqual(JULY);
    expect(await rows()).toEqual(before);
  });

  it("archives nothing when the new dates would leave out reserved litres", async () => {
    await database.insert(harvestSeasons).values([july(), september()]);
    await database.insert(availability).values(day("sold", "july", "2027-07-20", { reservedMl: 5000 }));
    await expect(archiveHarvestSeason(database, "july", "blue", {}, ACTOR)).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", fieldErrors: { availabilityId: "sold" } });
    expect(await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, "july") })).toMatchObject({ archivedAt: null, version: 1 });
    expect(await database.select().from(auditEntries)).toEqual([]);
  });
});

describe("dates past sold days of the harvest itself (#724)", () => {
  // 00:30 on 15 July in Helsinki, still 14 July in UTC.
  beforeEach(() => { freeze("2027-07-14T21:30:00Z"); });

  it.each([[false], [true]])("saves past a sold day before today, refuses from today on (enforced: %s)", async (enforced) => {
    enforce(enforced);
    await database.insert(harvestSeasons).values(july());
    await database.insert(availability).values([day("yesterday", "july", "2027-07-14", { reservedMl: 5000 }), day("today", "july", "2027-07-15", { reservedMl: 5000 })]);
    await save("july", { startDate: "2027-07-15" });
    expect((await rows()).find((row) => row.id === "yesterday")).toMatchObject({ seasonId: "july", reservedMl: 5000, version: 1 });
    await expect(save("july", { startDate: "2027-07-16" })).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", fieldErrors: { availabilityId: "today" } });
  });

  it("still refuses to leave out an unfinished order on a past day", async () => {
    await database.insert(harvestSeasons).values(july());
    await database.insert(availability).values(day("open", "july", "2027-07-20"));
    await buy("2027-07-20");
    await database.update(orders).set({ fulfillmentDate: "2027-07-10" });
    await database.update(availability).set({ reservedMl: 0 });
    await expect(save("july", { startDate: "2027-07-15" })).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", fieldErrors: { orderId: expect.any(String) } });
  });

  it("moves a whole season past the sold day", async () => {
    await database.insert(seasons).values({ id: "summer", shopId: SHOP, nameFi: "Kesä", nameEn: "Summer", startDate: "2027-07-01", endDate: "2027-07-31", status: "ACTIVE", createdAt: now, updatedAt: now });
    await database.insert(harvestSeasons).values({ ...july(), sharedSeasonId: "summer" });
    await database.insert(availability).values(day("yesterday", "july", "2027-07-14", { reservedMl: 5000 }));
    await updateSharedSeason(database, "summer", { startDate: "2027-07-15", expectedVersion: 1, harvests: [{ assignmentId: "july", startDate: "2027-07-15", endDate: "2027-07-31", expectedVersion: 1 }] }, ACTOR);
    expect(await saleDates()).toEqual(["2027-07-15", "2027-07-31"]);
  });
});

describe("saves that keep the sale dates (#725)", () => {
  it("saves target, notes and status with a phone order outside the dates, but refuses to move them past it", async () => {
    await database.insert(harvestSeasons).values([july(), september()]);
    await phoneOrder("2027-09-05");

    await save("july", { targetVolumeMl: 50_000 });
    await save("september", { notes: "Second crop" });
    await save("july", { status: "PAUSED", reason: "Heavy rain" });

    await setSaleDates("2027-06-01", "2027-09-30");
    await expect(save("july", { notes: "Moves the dates" })).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", fieldErrors: { orderId: expect.any(String) } });
    const stored = await database.query.availability.findFirst({ where: and(eq(availability.productId, "blue"), eq(availability.businessDate, "2027-09-05")) });
    expect(stored).toMatchObject({ reservedMl: 5000 });
  });
});
