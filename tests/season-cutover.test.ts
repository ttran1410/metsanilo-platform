import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { asc, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, orders, packages, products, seasons, shops, users } from "@/db/schema";
import { getPublicCatalog } from "@/domain/availability";
import { createExternalOrder } from "@/domain/operations";
import { submitOrder, transitionOrder } from "@/domain/orders";
import { checkSeasonCutover, closeLegacyDays, findIncompatibleClient } from "@/domain/season-cutover";
import { applySeasonMapping, previewSeasonMapping, type SeasonMappingPlan } from "@/domain/season-mapping";
import { updateHarvestSeason } from "@/domain/seasons";
import { resetEnvForTests } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";

// Cutover check, legacy day closing, and the full rehearsal of the shared-seasons switch (#489).
const directory = mkdtempSync(join(tmpdir(), "metsanilo-season-cutover-"));
const SHOP = "shop-main";
const now = "2026-01-01T00:00:00.000Z";
let database: Database;
let databaseUrl: string;
let testNumber = 0;

const enforce = (on: boolean) => { process.env.SHARED_SEASONS_ENFORCED = String(on); resetEnvForTests(); };

const day = (id: string, seasonId: string | null, businessDate: string, values: Partial<typeof availability.$inferInsert> = {}) =>
  ({ id, shopId: SHOP, productId: "blue", seasonId, businessDate, capacityMl: 20000, reservedMl: 0, updatedAt: now, ...values });

const harvest = (values: Partial<typeof harvestSeasons.$inferInsert> = {}) =>
  ({ id: "blue-summer", shopId: SHOP, productId: "blue", sharedSeasonId: "summer", nameFi: "Kesä", nameEn: "Summer", startDate: "2099-07-01", endDate: "2099-07-31", status: "ACTIVE" as const, createdAt: now, updatedAt: now, ...values });

let orderNumber = 0;
const orderInput = (fulfillmentDate: string, locale: "fi" | "en" = "fi") => {
  orderNumber += 1;
  return { locale, productId: "blue", packageId: "package-blue", quantity: 1, fulfillmentDate, fulfillmentMethod: "PICKUP" as const, customerName: "Test Customer", mobile: `+35840${1000000 + orderNumber}`, idempotencyKey: `cutover-idempotency-key-${orderNumber}` };
};
const buy = (date: string, locale?: "fi" | "en") => submitOrder(database, orderInput(date, locale));
/** A staff order that overrides a closed date. */
const phoneOrder = (date: string) => createExternalOrder(database, { ...orderInput(date), shopId: SHOP, actor: { id: "owner", role: "ADMIN", shopId: SHOP, email: "owner@example.com" }, source: "PHONE", status: "NEW", allowDateOverride: true });
const findOrder = async (reference: string) => (await database.query.orders.findFirst({ where: eq(orders.publicReference, reference) }))!;
const findDay = async (id: string) => (await database.query.availability.findFirst({ where: eq(availability.id, id) }))!;
const codes = (issues: Array<{ code: string }>) => [...new Set(issues.map((issue) => issue.code))].sort();
const check = async () => { const report = await checkSeasonCutover(database); return { ...report, blockerCodes: codes(report.blockers), warningCodes: codes(report.warnings) }; };

beforeEach(async () => {
  testNumber += 1;
  databaseUrl = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = SHOP;
  enforce(false);
  database = createDatabaseConnection(databaseUrl).database;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  for (const shopId of [SHOP, "shop-other"]) {
    await database.insert(shops).values({ id: shopId, slug: shopId, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "", pickupInstructionsEn: "", pickupTime: "20:00" });
  }
  for (const [id, shopId] of [["blue", SHOP], ["foreign", "shop-other"]]) {
    await database.insert(products).values({ id, shopId, code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2099-07-01", availableThrough: "2099-08-31", active: true });
    await database.insert(packages).values({ id: `package-${id}`, shopId, productId: id, labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 2500 });
  }
  await database.insert(users).values({ id: "owner", shopId: SHOP, email: "owner@example.com", displayName: "Owner", role: "ADMIN", createdAt: now });
  await database.insert(seasons).values({ id: "summer", shopId: SHOP, nameFi: "Kesä", nameEn: "Summer", startDate: "2099-06-01", endDate: "2099-09-30", status: "ACTIVE", createdAt: now, updatedAt: now });
  // Another shop's problems never count.
  await database.insert(availability).values(day("foreign-day", null, "2099-07-10", { shopId: "shop-other", productId: "foreign", reservedMl: 5000 }));
});

afterEach(() => {
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
});

describe("cutover check", () => {
  it("passes a mapped shop whose balances match its orders", async () => {
    await database.insert(harvestSeasons).values(harvest());
    await database.insert(availability).values(day("h-10", "blue-summer", "2099-07-10"));
    await buy("2099-07-10");
    const report = await check();
    expect(report).toMatchObject({ ready: true, blockers: [], warnings: [] });
    expect(report.days).toEqual([{ product: "blue", date: "2099-07-10", legacy: null, harvest: { capacityMl: 20000, reservedMl: 5000 } }]);
  });

  it("blocks unmapped and overlapping harvests that have not ended, but not finished ones", async () => {
    await database.insert(harvestSeasons).values([
      harvest({ sharedSeasonId: null }),
      harvest({ id: "overlap", startDate: "2099-07-31", endDate: "2099-08-05", sharedSeasonId: null, status: "PAUSED" }),
      harvest({ id: "past", startDate: "2020-07-01", endDate: "2020-07-31", sharedSeasonId: null }),
      harvest({ id: "completed", startDate: "2099-08-10", endDate: "2099-08-12", sharedSeasonId: null, status: "COMPLETED" }),
      harvest({ id: "archived", startDate: "2099-08-14", endDate: "2099-08-15", sharedSeasonId: null, archivedAt: now }),
    ]);
    const { blockers } = await check();
    expect(blockers.map((issue) => [issue.code, issue.ids])).toEqual([
      ["HARVEST_WITHOUT_SEASON", ["blue-summer"]], ["HARVEST_WITHOUT_SEASON", ["overlap"]], ["OVERLAPPING_HARVESTS", ["blue-summer", "overlap"]],
    ]);
  });

  it("blocks legacy days that sell now, or that a staff override or a harvest save could sell again", async () => {
    await database.insert(availability).values([
      day("open", null, "2099-08-01"),
      day("override", null, "2099-08-02", { acceptsOrders: false }),
      day("marker", null, "2099-08-03", { acceptsOrders: false, manualSoldOut: true, closedByProductWindow: true }),
      day("closed", null, "2099-08-04", { acceptsOrders: false, manualSoldOut: true }),
      day("past", null, "2020-08-01"),
    ]);
    // A date override really does sell on a day that is only marked as not accepting orders.
    await phoneOrder("2099-08-02");
    const { blockers } = await check();
    expect(blockers.filter((issue) => issue.code === "OPEN_LEGACY_DAY").map((issue) => issue.ids[0])).toEqual(["open", "override", "marker"]);
  });

  it("blocks a harvest day that offers more than the legacy day has left, at the exact litre", async () => {
    await database.insert(availability).values(day("legacy-10", null, "2099-07-10"));
    await buy("2099-07-10");
    await database.insert(harvestSeasons).values(harvest());
    await closeLegacyDays(database, "owner");

    await database.insert(availability).values(day("h-10", "blue-summer", "2099-07-10", { capacityMl: 15000 }));
    expect((await check()).blockers).toEqual([]);
    await database.update(availability).set({ capacityMl: 15001 }).where(eq(availability.id, "h-10"));
    expect((await check()).blockers).toEqual([expect.objectContaining({ code: "DOUBLE_SALE", date: "2099-07-10", ids: ["legacy-10", "h-10"], detail: { legacyCapacityMl: 20000, legacyReservedMl: 5000, harvestCapacityMl: 15001, excessMl: 1 } })]);
    // Not accepting orders is not enough, because a phone order ignores it; sold out resolves it.
    await database.update(availability).set({ acceptsOrders: false }).where(eq(availability.id, "h-10"));
    expect((await check()).blockerCodes).toEqual(["DOUBLE_SALE"]);
    await database.update(availability).set({ manualSoldOut: true }).where(eq(availability.id, "h-10"));
    expect((await check()).blockers).toEqual([]);
  });

  it("blocks a harvest date with old orders and no harvest capacity, where a phone order would open 100 more litres", async () => {
    await database.insert(availability).values([day("legacy-10", null, "2099-07-10"), day("legacy-11", null, "2099-07-11")]);
    await buy("2099-07-10");
    await database.insert(harvestSeasons).values(harvest());
    await closeLegacyDays(database, "owner");
    expect((await check()).blockers).toEqual([expect.objectContaining({ code: "UNPLANNED_HARVEST_DAY", date: "2099-07-10", detail: { legacyReservedMl: 5000, unsoldMl: 15000 } })]);

    // Planned as sold out, neither a customer nor a phone order can sell it.
    await database.insert(availability).values(day("h-10", "blue-summer", "2099-07-10", { capacityMl: 0, acceptsOrders: false, manualSoldOut: true }));
    expect((await check()).blockers).toEqual([]);
    enforce(true);
    await expect(phoneOrder("2099-07-10")).rejects.toMatchObject({ code: "DATE_CLOSED" });
  });

  it("does not block on two finished harvests that overlap, but does when one can still sell", async () => {
    await database.insert(harvestSeasons).values([harvest({ archivedAt: now }), harvest({ id: "other", sharedSeasonId: null, status: "COMPLETED" })]);
    expect((await check()).blockers).toEqual([]);
    await database.update(harvestSeasons).set({ archivedAt: null }).where(eq(harvestSeasons.id, "blue-summer"));
    expect((await check()).blockerCodes).toEqual(["OVERLAPPING_HARVESTS"]);
  });

  it("warns about harvest days the product's sale dates closed", async () => {
    await database.insert(harvestSeasons).values(harvest());
    await database.insert(availability).values([day("h-10", "blue-summer", "2099-07-10", { acceptsOrders: false, manualSoldOut: true, closedByProductWindow: true }), day("h-11", "blue-summer", "2099-07-11")]);
    expect((await check()).warnings).toEqual([expect.objectContaining({ code: "HIDDEN_HARVEST_DAY", ids: ["h-10"], date: "2099-07-10" })]);
  });

  it("blocks days whose reserved litres differ from their orders, by the row each order used", async () => {
    await database.insert(harvestSeasons).values(harvest());
    await database.insert(availability).values([day("h-10", "blue-summer", "2099-07-10"), day("h-11", "blue-summer", "2099-07-11")]);
    await buy("2099-07-10");
    const cancelled = await findOrder((await buy("2099-07-10")).publicReference);
    await transitionOrder(database, { orderId: cancelled.id, status: "CANCELLED", expectedVersion: cancelled.version, reason: "Customer asked", actor: "owner" });
    const handedOver = await findOrder((await buy("2099-07-10")).publicReference);
    await database.update(orders).set({ status: "PICKED_UP" }).where(eq(orders.id, handedOver.id));
    expect((await check()).blockers).toEqual([]);
    // A historical entry never reserved litres.
    await database.update(orders).set({ status: "DELIVERED", historicalEntry: true }).where(eq(orders.id, cancelled.id));
    expect((await check()).blockers).toEqual([]);

    await database.update(availability).set({ reservedMl: 4000 }).where(eq(availability.id, "h-10"));
    await database.update(availability).set({ reservedMl: 1000 }).where(eq(availability.id, "h-11"));
    // An order whose day has no row at all.
    await database.update(orders).set({ fulfillmentDate: "2099-07-12" }).where(eq(orders.id, cancelled.id));
    await database.update(orders).set({ status: "NEW", historicalEntry: false }).where(eq(orders.id, cancelled.id));
    expect((await check()).blockers.map((issue) => [issue.code, issue.date, issue.detail])).toEqual([
      ["BALANCE_MISMATCH", "2099-07-10", { reservedMl: 4000, ordersMl: 10000 }],
      ["BALANCE_MISMATCH", "2099-07-11", { reservedMl: 1000, ordersMl: 0 }],
      ["BALANCE_MISMATCH", "2099-07-12", { reservedMl: 0, ordersMl: 5000 }],
    ]);
  });

  describe("unfinished orders in closed harvests and seasons (#782)", () => {
    const closedOrders = async () => (await check()).blockers.filter((issue) => issue.code === "UNFINISHED_ORDERS").map((issue) => [issue.ids, issue.product, issue.date, issue.detail]);
    async function order(id: string, values: Partial<typeof orders.$inferInsert>) {
      await database.insert(orders).values({
        id, shopId: SHOP, publicReference: id, idempotencyKey: id, productId: "blue", packageId: "package-blue", productNameFi: "blue", productNameEn: "blue", packageLabelFi: "5 l", packageLabelEn: "5 l",
        quantity: 1, volumeMl: 5000, itemSubtotalCents: 2500, fulfillmentDate: "2020-07-10", fulfillmentMethod: "PICKUP", customerName: "Secret Customer", locale: "fi", status: "NEW", createdAt: now, updatedAt: now, ...values,
      });
    }

    it.each([
      ["a completed harvest", { status: "COMPLETED" as const }, {}, true],
      ["an archived harvest", { archivedAt: now }, {}, false],
      ["an active harvest in a completed season", {}, { status: "COMPLETED" as const }, true],
      ["an active harvest in an archived season", {}, { status: "COMPLETED" as const, archivedAt: now }, false],
    ])("blocks on %s that ended long ago, until the order is finished", async (_label, harvestValues, seasonValues, canReopen) => {
      if (Object.keys(seasonValues).length) await database.update(seasons).set(seasonValues);
      await database.insert(harvestSeasons).values(harvest({ startDate: "2020-07-01", endDate: "2020-07-31", ...harvestValues }));
      await order("late", { seasonId: "blue-summer" });
      await order("collected", { seasonId: "blue-summer", status: "PICKED_UP" });

      const report = await check();
      expect(report.ready).toBe(false);
      expect(report.blockers).toEqual([{ code: "UNFINISHED_ORDERS", ids: ["blue-summer"], product: "blue", date: "2020-07-10", detail: { orders: 1 }, message: expect.stringContaining("Finish or cancel") }]);
      expect(report.blockers[0].message.includes("reopen")).toBe(canReopen);
      expect(JSON.stringify(report)).not.toContain("Secret");

      await database.update(orders).set({ status: "NO_SHOW" }).where(eq(orders.id, "late"));
      expect(await check()).toMatchObject({ ready: true, totals: report.totals });
    });

    it("counts each order once per day, through either link, and leaves out open harvests and other shops", async () => {
      await database.insert(harvestSeasons).values([
        harvest({ id: "open", startDate: "2020-06-01", endDate: "2020-06-30" }),
        harvest({ id: "done", sharedSeasonId: null, startDate: "2020-07-01", endDate: "2020-07-31", status: "COMPLETED" }),
        harvest({ id: "older", sharedSeasonId: null, startDate: "2019-07-01", endDate: "2019-07-31", status: "COMPLETED" }),
        harvest({ id: "theirs", shopId: "shop-other", productId: "foreign", sharedSeasonId: null, startDate: "2020-07-01", endDate: "2020-07-31", status: "COMPLETED" }),
      ]);
      await order("both", { seasonId: "done", reportingAssignmentId: "older" });
      await order("same-day", { seasonId: "done" });
      await order("linked", { reportingAssignmentId: "older", fulfillmentDate: "2020-07-11" });
      await order("sold-open", { seasonId: "open", reportingAssignmentId: "done", fulfillmentDate: "2020-07-12" });
      await order("fine", { seasonId: "open" });
      await order("foreign", { shopId: "shop-other", productId: "foreign", packageId: "package-foreign", seasonId: "theirs" });

      expect(await closedOrders()).toEqual([
        [["done"], "blue", "2020-07-10", { orders: 2 }],
        [["older"], "blue", "2020-07-11", { orders: 1 }],
        [["done"], "blue", "2020-07-12", { orders: 1 }],
      ]);
    });
  });

  it("only warns about unlinked orders, days that stop selling, and harvests that are not on sale", async () => {
    await database.insert(harvestSeasons).values(harvest({ endDate: "2099-07-15" }));
    await database.insert(availability).values([day("h-10", "blue-summer", "2099-07-10"), day("legacy", null, "2099-08-01")]);
    await buy("2099-08-01");
    await closeLegacyDays(database, "owner");
    await database.update(seasons).set({ status: "PAUSED" });
    const report = await check();
    expect(report.ready).toBe(true);
    expect(report.warningCodes).toEqual(["DAY_WITHOUT_HARVEST", "HARVEST_NOT_SELLING", "ORDERS_WITHOUT_SEASON"]);
  });
});

it("treats a live site on any other commit, or no answer, as incompatible", () => {
  expect(findIncompatibleClient({ status: "ok", release: { commit: "abc" } }, "abc")).toBeNull();
  for (const health of [{ status: "ok", release: { commit: "old" } }, { status: "not_ready", release: { commit: "abc" } }, null]) {
    expect(findIncompatibleClient(health, "abc")).toMatchObject({ code: "INCOMPATIBLE_CLIENT" });
  }
});

describe("correcting harvests before the cutover (#706)", () => {
  const today = todayInTimezone("Europe/Helsinki");
  const shift = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

  async function overlapWithSoldDay(businessDate: string) {
    await database.insert(harvestSeasons).values([
      harvest({ startDate: shift(-60), endDate: shift(-20), status: "COMPLETED" }),
      harvest({ id: "second", sharedSeasonId: null, startDate: shift(-40), endDate: shift(60) }),
    ]);
    await database.insert(availability).values(day("sold", null, businessDate, { reservedMl: 5000 }));
  }
  const moveStart = (startDate: string) => updateHarvestSeason(database, "second", "blue", { startDate, expectedVersion: 1 }, "owner");

  it("moves a harvest past a finished, sold day and keeps that day's litres", async () => {
    await overlapWithSoldDay(shift(-1));
    await moveStart(today);
    expect((await findDay("sold")).reservedMl).toBe(5000);
    expect(await database.query.products.findFirst({ where: eq(products.id, "blue") })).toMatchObject({ availableFrom: today });
  });

  it("still refuses to leave out litres reserved today, or an unfinished order on a past day", async () => {
    await overlapWithSoldDay(today);
    await expect(moveStart(shift(1))).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", fieldErrors: { availabilityId: "sold" } });

    await database.update(availability).set({ reservedMl: 0 }).where(eq(availability.id, "sold"));
    await database.insert(availability).values(day("future", null, "2099-07-10"));
    await database.update(products).set({ availableThrough: "2099-08-31" });
    const { publicReference } = await buy("2099-07-10");
    await database.update(availability).set({ reservedMl: 0 }).where(eq(availability.id, "future"));
    await database.update(orders).set({ fulfillmentDate: shift(-1) }).where(eq(orders.publicReference, publicReference));
    await expect(moveStart(shift(1))).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT", fieldErrors: { orderId: expect.any(String) } });
  });
});

describe("closing legacy days", () => {
  it("closes only future sellable legacy days, keeps litres, and audits each one with the real actor", async () => {
    await database.insert(harvestSeasons).values(harvest());
    await database.insert(availability).values([
      day("open", null, "2099-08-01"),
      day("frozen", null, "2099-08-02", { acceptsOrders: false, manualSoldOut: true, manualSoldOutReason: "Rain" }),
      day("marker", null, "2099-08-03", { acceptsOrders: false, manualSoldOut: true, manualSoldOutReason: "Outside product availability window", closedByProductWindow: true }),
      day("past", null, "2020-08-01"),
      day("h-10", "blue-summer", "2099-07-10"),
    ]);
    await buy("2099-08-01");
    const before = await database.select().from(availability).orderBy(asc(availability.id));

    expect(await closeLegacyDays(database, "owner")).toMatchObject({ closed: 2, remaining: 0 });

    const after = await database.select().from(availability).orderBy(asc(availability.id));
    const closedState = { acceptsOrders: false, manualSoldOut: true, closedByProductWindow: false, updatedAt: expect.any(String) };
    expect(after).toEqual(before.map((row) => row.id === "open" ? { ...row, ...closedState, manualSoldOutReason: "Season cutover", version: row.version + 1 }
      : row.id === "marker" ? { ...row, ...closedState, version: row.version + 1 } : row));
    const audits = await database.select().from(auditEntries).where(eq(auditEntries.action, "availability.closed_for_cutover"));
    expect(audits.map((entry) => [entry.actor, entry.entityId]).sort()).toEqual([["owner", "marker"], ["owner", "open"]]);
    expect(JSON.parse(audits.find((entry) => entry.entityId === "open")!.detailsJson)).toEqual({ productId: "blue", businessDate: "2099-08-01", capacityMl: 20000, reservedMl: 5000, before: { acceptsOrders: true, manualSoldOut: false, closedByProductWindow: false } });

    expect(await closeLegacyDays(database, "owner")).toMatchObject({ closed: 0, remaining: 0 });
    expect(await database.select().from(availability).orderBy(asc(availability.id))).toEqual(after);
  });

  it("keeps committed batches after an interruption and finishes on a rerun", async () => {
    const dates = Array.from({ length: 120 }, (_, index) => new Date(Date.UTC(2099, 0, 1 + index)).toISOString().slice(0, 10));
    await database.insert(availability).values(dates.map((date) => day(`legacy-${date}`, null, date)));
    const last = `legacy-${dates[119]}`;
    await database.run(sql.raw(`CREATE TRIGGER stop_last BEFORE UPDATE ON availability WHEN NEW.id = '${last}' BEGIN SELECT RAISE(ABORT, 'interrupted'); END`));
    await expect(closeLegacyDays(database, "owner")).rejects.toThrow();
    const partial = await database.select().from(availability).where(eq(availability.manualSoldOut, true));
    expect(partial).toHaveLength(100);
    // Every closed day has its audit entry, and no audit entry lacks its closed day.
    expect((await database.select().from(auditEntries)).map((entry) => entry.entityId).sort()).toEqual(partial.map((row) => row.id).sort());
    expect((await check()).blockerCodes).toEqual(["OPEN_LEGACY_DAY"]);

    await database.run("DROP TRIGGER stop_last");
    expect(await closeLegacyDays(database, "owner")).toMatchObject({ closed: 20, remaining: 0 });
    expect(await database.select().from(auditEntries)).toHaveLength(120);
  });
});

describe("full cutover rehearsal", () => {
  it("maps, closes, checks, switches on, and rolls back without selling a berry twice", async () => {
    // A populated shop from before seasons: legacy days with orders, then an unmapped harvest over part of them.
    await database.delete(seasons);
    await database.insert(availability).values([day("l-10", null, "2099-07-10"), day("l-11", null, "2099-07-11"), day("l-aug", null, "2099-08-20")]);
    const toCancel = await buy("2099-07-10");
    const legacyRefs = [toCancel, await buy("2099-07-10", "en"), await buy("2099-08-20")].map((receipt) => receipt.publicReference);
    await database.insert(harvestSeasons).values(harvest({ sharedSeasonId: null }));
    await database.insert(availability).values([day("h-10", "blue-summer", "2099-07-10"), day("h-11", "blue-summer", "2099-07-11")]);
    const totals = (await check()).totals;
    expect((await check()).blockerCodes).toEqual(["DOUBLE_SALE", "HARVEST_WITHOUT_SEASON", "OPEN_LEGACY_DAY"]);

    // 1. Reviewed mapping.
    const { plan } = await previewSeasonMapping(database);
    const confirmed = { ...plan, groups: plan.groups.map((group) => ({ ...group, confirmed: true, season: "create" in group.season ? { ...group.season, create: { ...group.season.create, nameFi: "Kesä", nameEn: "Summer" } } : group.season })) } as SeasonMappingPlan;
    expect((await applySeasonMapping(database, confirmed, "owner")).results.map((group) => group.state)).toEqual(["APPLIED"]);
    // 2. Close legacy days. 3. Trim the harvest day to what its legacy orders leave: 20 L - 10 L.
    await closeLegacyDays(database, "owner");
    expect((await check()).blockerCodes).toEqual(["DOUBLE_SALE"]);
    await database.update(availability).set({ capacityMl: 10000 }).where(eq(availability.id, "h-10"));
    const ready = await check();
    expect(ready.ready).toBe(true);
    // Nothing reserved or ordered moved; the only capacity change is the trim.
    expect(ready.totals).toEqual({ ...totals, capacityMl: totals.capacityMl - 10000 });
    for (const reference of legacyRefs) expect((await findOrder(reference)).seasonId).toBeNull();

    // 4. Switch on: both languages sell the harvest's litres and no more.
    enforce(true);
    const listed = (await getPublicCatalog(database))!.rows.map((row) => row.availability?.businessDate).sort();
    expect(listed).toEqual(["2099-07-10", "2099-07-11"]);
    await buy("2099-07-10", "fi");
    await buy("2099-07-10", "en");
    await expect(buy("2099-07-10")).rejects.toMatchObject({ code: "SOLD_OUT" });
    await expect(buy("2099-08-20")).rejects.toMatchObject({ code: "DATE_CLOSED" });
    // Legacy cancellation releases its own day and never puts it back on sale.
    const order = await findOrder(legacyRefs[0]);
    await transitionOrder(database, { orderId: order.id, status: "CANCELLED", expectedVersion: order.version, reason: "Customer asked", actor: "owner" });
    expect([(await findDay("l-10")).reservedMl, (await findDay("h-10")).reservedMl]).toEqual([5000, 10000]);
    await expect(buy("2099-07-10")).rejects.toMatchObject({ code: "SOLD_OUT" });
    expect((await check()).ready).toBe(true);

    // 5. Roll back: legacy days stay closed, also after a harvest save that re-syncs the product window.
    enforce(false);
    const window = (await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, "blue-summer") }))!;
    const saveHarvest = () => updateHarvestSeason(database, window.id, "blue", { notes: "After rollback", expectedVersion: window.version }, "owner");
    // A harvest save sets the product's sale dates again, which an unfinished order outside the harvest refuses.
    await expect(saveHarvest()).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT" });
    const august = await findOrder(legacyRefs[2]);
    // Finishing it is not enough: a finished order keeps its litres. Only cancelling gives them back.
    await database.update(orders).set({ status: "PICKED_UP" }).where(eq(orders.id, august.id));
    await expect(saveHarvest()).rejects.toMatchObject({ code: "PRODUCT_WINDOW_CONFLICT" });
    await database.update(orders).set({ status: august.status }).where(eq(orders.id, august.id));
    await transitionOrder(database, { orderId: august.id, status: "CANCELLED", expectedVersion: august.version, reason: "Customer asked", actor: "owner" });
    await saveHarvest();
    await expect(buy("2099-07-10")).rejects.toMatchObject({ code: "SOLD_OUT" });
    await expect(buy("2099-08-20")).rejects.toMatchObject({ code: "DATE_CLOSED" });
    await expect(phoneOrder("2099-08-20")).rejects.toMatchObject({ code: "DATE_CLOSED" });
    await buy("2099-07-11");
    expect((await check()).ready).toBe(true);
  });
});

describe("season-cutover operator script", () => {
  const run = (...args: string[]) => spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/season-cutover.ts", ...args], {
    encoding: "utf8", env: { ...process.env, NODE_ENV: "test", RELEASE_PREFLIGHT: "", TURSO_DATABASE_URL: databaseUrl, SHOP_ID: SHOP },
  });

  it("fails the check until the days are closed, previews without writing, and needs a real staff user to apply", { timeout: 60_000 }, async () => {
    await database.insert(availability).values(day("open", null, "2099-08-01"));
    const blocked = run("--check");
    expect(blocked.status).toBe(1);
    expect(JSON.parse(blocked.stdout)).toMatchObject({ mode: "check", shopId: SHOP, ready: false, blockers: [{ code: "OPEN_LEGACY_DAY" }] });

    const preview = run("--close-legacy-days", "--preview");
    expect(preview.status).toBe(0);
    expect(JSON.parse(preview.stdout)).toMatchObject({ mode: "preview", days: [{ id: "open", date: "2099-08-01" }] });
    expect(run("--close-legacy-days", "--apply").status).not.toBe(0);
    expect(run("--close-legacy-days", "--apply", "--actor=nobody@example.com").status).not.toBe(0);
    expect(run("--check", "--actor=owner@example.com").status).not.toBe(0);
    expect((await findDay("open")).manualSoldOut).toBe(false);

    expect(run("--close-legacy-days", "--apply", "--actor=owner@example.com").status).toBe(0);
    expect(run("--check").status).toBe(0);
  });
});
