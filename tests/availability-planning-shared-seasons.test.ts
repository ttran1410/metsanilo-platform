import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { createDatabaseConnection, type Database } from "@/db/client";
import * as schema from "@/db/schema";
import { auditEntries, availability, harvestSeasons, orders, packages, products, seasons, shops } from "@/db/schema";
import { AVAILABILITY_PLAN_LIMITS, getAvailabilityWorkspace, getPublicCatalog, planAvailability, planAvailabilityBatch, previewAvailabilityPlan, updateAvailability, type AvailabilityPlanInput } from "@/domain/availability";
import { assignProductsToSeason, listSeasonProductOptions, setSharedSeasonStatus } from "@/domain/shared-seasons";
import { deleteHarvestSeason, updateHarvestSeason } from "@/domain/seasons";
import { sellHarvestAgain } from "@/domain/sell-again";
import { listProductHarvests } from "@/domain/shared-seasons";
import { resetEnvForTests } from "@/lib/env";
import { berryDay } from "@/app/admin/availability/day-model";
import { availabilityPlanBatchCommandSchema } from "@/app/api/admin/availability/plan/schema";

// Planning after the shared-seasons cutover (#482): every planned date writes the product's own harvest window.
const directory = mkdtempSync(join(tmpdir(), "metsanilo-shared-planning-"));
const now = "2026-01-01T00:00:00.000Z";
let database: Database;
let testNumber = 0;

function product(id: string, code: string) {
  return { id, shopId: "shop-main", code, slug: code, nameFi: code, nameEn: code, descriptionFi: "", descriptionEn: "", availableFrom: "2099-07-01", availableThrough: "2099-07-31", active: true, showOnHomepage: true, showOnReserve: true, sortOrder: 1 };
}

function window(id: string, productId: string, startDate: string, endDate: string, values: Partial<typeof harvestSeasons.$inferInsert> = {}) {
  return { id, shopId: "shop-main", productId, sharedSeasonId: "summer", nameFi: id, nameEn: id, startDate, endDate, status: "ACTIVE" as const, createdAt: now, updatedAt: now, ...values };
}

beforeEach(async () => {
  testNumber += 1;
  const url = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-main";
  process.env.SHARED_SEASONS_ENFORCED = "true";
  resetEnvForTests();
  database = createDatabaseConnection(url).database;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "", pickupInstructionsEn: "", pickupTime: "20:00" });
  await database.insert(products).values([product("straw", "mansikka"), product("blue", "mustikka"), product("none", "puolukka")]);
  await database.insert(seasons).values([
    { id: "summer", shopId: "shop-main", nameFi: "Kesä", nameEn: "Summer", startDate: "2099-06-01", endDate: "2099-08-31", status: "ACTIVE", createdAt: now, updatedAt: now },
    { id: "autumn", shopId: "shop-main", nameFi: "Syksy", nameEn: "Autumn", startDate: "2099-09-01", endDate: "2099-10-31", status: "ACTIVE", createdAt: now, updatedAt: now },
  ]);
  await database.insert(harvestSeasons).values([
    window("straw-summer", "straw", "2099-07-01", "2099-07-10"),
    window("blue-summer", "blue", "2099-07-05", "2099-07-20", { status: "UPCOMING" }),
    window("straw-autumn", "straw", "2099-09-01", "2099-09-10", { sharedSeasonId: "autumn" }),
  ]);
});

afterEach(() => {
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
});

const days = (startDate: string, endDate: string) => ({ frequency: "DAY" as const, startDate, endDate, capacityMl: 20000 });

async function reviewed(input: Omit<AvailabilityPlanInput, "expectedRows">): Promise<AvailabilityPlanInput> {
  const preview = await previewAvailabilityPlan(database, input);
  return { ...input, expectedRows: preview.entries.map(({ date, availabilityId, version, assignmentId, assignmentVersion, seasonVersion }) => ({ date, availabilityId, version, assignmentId, assignmentVersion, seasonVersion })) };
}

const rowsOf = async (productId: string) => (await database.select({ seasonId: availability.seasonId, businessDate: availability.businessDate }).from(availability).where(eq(availability.productId, productId))).sort((a, b) => a.businessDate.localeCompare(b.businessDate));

describe("assignment-aware planning (#482)", () => {
  it("resolves one shared season to each berry's own window, with its bounds, status and blockers", async () => {
    const straw = await previewAvailabilityPlan(database, { productId: "straw", sharedSeasonId: "summer", ...days("2099-07-04", "2099-07-06") });
    const blue = await previewAvailabilityPlan(database, { productId: "blue", sharedSeasonId: "summer", ...days("2099-07-04", "2099-07-06") });

    expect(straw.entries.map((entry) => [entry.date, entry.assignmentId, entry.block, entry.canApply])).toEqual([
      ["2099-07-04", "straw-summer", null, true], ["2099-07-05", "straw-summer", null, true], ["2099-07-06", "straw-summer", null, true],
    ]);
    // Blue's window starts later and is still UPCOMING: preparing it is allowed, the day before it is not.
    expect(blue.entries.map((entry) => [entry.date, entry.assignmentId, entry.block, entry.canApply])).toEqual([
      ["2099-07-04", "blue-summer", "OUTSIDE_WINDOW", false], ["2099-07-05", "blue-summer", null, true], ["2099-07-06", "blue-summer", null, true],
    ]);
    expect(blue.assignments).toEqual([expect.objectContaining({ id: "blue-summer", startDate: "2099-07-05", endDate: "2099-07-20", effectiveStatus: "UPCOMING" })]);
    // The blocked day is not counted as new (#822).
    expect(blue.summary).toEqual({ creates: 2, overwrites: 0, blocked: 1 });
    expect(await rowsOf("blue")).toEqual([]);
  });

  it("rejects unassigned products and dates outside every window, and rolls back the whole batch", async () => {
    const none = await previewAvailabilityPlan(database, { productId: "none", ...days("2099-07-04", "2099-07-05") });
    expect(none.entries.map((entry) => entry.block)).toEqual(["NO_ASSIGNMENT", "NO_ASSIGNMENT"]);
    const gap = await previewAvailabilityPlan(database, { productId: "straw", ...days("2099-07-10", "2099-07-11") });
    expect(gap.entries.map((entry) => [entry.assignmentId, entry.block])).toEqual([["straw-summer", null], [null, "NO_ASSIGNMENT"]]);

    // A product with no window in the selected season never falls back to its window in another season.
    expect((await previewAvailabilityPlan(database, { productId: "blue", sharedSeasonId: "autumn", ...days("2099-07-05", "2099-07-05") })).entries[0]).toMatchObject({ assignmentId: null, block: "NO_ASSIGNMENT" });
    await expect(previewAvailabilityPlan(database, { productId: "straw", sharedSeasonId: "missing", ...days("2099-07-05", "2099-07-05") })).rejects.toMatchObject({ code: "NOT_FOUND" });
    // Imported overlapping windows are never resolved by picking one.
    await database.insert(harvestSeasons).values(window("straw-import", "straw", "2099-07-08", "2099-07-08", { sharedSeasonId: null }));
    expect((await previewAvailabilityPlan(database, { productId: "straw", ...days("2099-07-08", "2099-07-08") })).entries[0]).toMatchObject({ assignmentId: null, block: "AMBIGUOUS_ASSIGNMENT" });
    await expect(planAvailability(database, await reviewed({ productId: "straw", ...days("2099-07-08", "2099-07-08") }))).rejects.toMatchObject({ code: "PLANNING_BLOCKED", detail: { reason: "AMBIGUOUS_ASSIGNMENT" } });

    const straw = await reviewed({ productId: "straw", sharedSeasonId: "summer", ...days("2099-07-05", "2099-07-06") });
    const blue = await reviewed({ productId: "blue", sharedSeasonId: "summer", ...days("2099-07-04", "2099-07-05") });
    await expect(planAvailabilityBatch(database, { plans: [straw, blue] })).rejects.toMatchObject({ code: "PLANNING_BLOCKED", status: 409, detail: { date: "2099-07-04", reason: "OUTSIDE_WINDOW" } });
    await expect(planAvailability(database, await reviewed({ productId: "none", ...days("2099-07-04", "2099-07-04") }))).rejects.toMatchObject({ code: "PLANNING_BLOCKED", detail: { reason: "NO_ASSIGNMENT" } });
    expect(await rowsOf("straw")).toEqual([]);
  });

  it("writes each berry's own window rows, never a legacy row or a sibling's window", async () => {
    await database.insert(availability).values({ id: "legacy-05", shopId: "shop-main", productId: "straw", seasonId: null, businessDate: "2099-07-05", capacityMl: 1000, updatedAt: now });
    const straw = await reviewed({ productId: "straw", sharedSeasonId: "summer", ...days("2099-07-05", "2099-07-06") });
    const blue = await reviewed({ productId: "blue", sharedSeasonId: "summer", ...days("2099-07-05", "2099-07-06") });
    expect(straw.expectedRows.map((row) => row.availabilityId)).toEqual([null, null]);

    // The batch API passes the reviewed window snapshot through to the domain.
    const parsed = availabilityPlanBatchCommandSchema.parse({ plans: [straw, blue] });
    expect(parsed.plans[1]).toMatchObject({ sharedSeasonId: "summer", expectedRows: [expect.objectContaining({ assignmentId: "blue-summer", assignmentVersion: 1, seasonVersion: 1 }), expect.anything()] });
    await planAvailabilityBatch(database, { ...parsed, actor: "manager@example.fi" });
    expect(await rowsOf("straw")).toEqual([
      { seasonId: null, businessDate: "2099-07-05" }, { seasonId: "straw-summer", businessDate: "2099-07-05" }, { seasonId: "straw-summer", businessDate: "2099-07-06" },
    ]);
    expect(await rowsOf("blue")).toEqual([{ seasonId: "blue-summer", businessDate: "2099-07-05" }, { seasonId: "blue-summer", businessDate: "2099-07-06" }]);
    expect((await database.query.availability.findFirst({ where: eq(availability.id, "legacy-05") }))?.capacityMl).toBe(1000);

    await expect(previewAvailabilityPlan(database, { productId: "blue", seasonId: "straw-summer", ...days("2099-07-05", "2099-07-05") })).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(previewAvailabilityPlan(database, { productId: "straw", seasonId: "straw-autumn", sharedSeasonId: "summer", ...days("2099-09-02", "2099-09-02") })).rejects.toMatchObject({ code: "SEASON_MISMATCH" });
  });

  it("reports litres already reserved on a day's row without a harvest, before and after the cutover (#703)", async () => {
    const legacy = (id: string, businessDate: string, capacityMl: number, reservedMl: number, productId = "straw") => ({ id, shopId: "shop-main", productId, seasonId: null, businessDate, capacityMl, reservedMl, updatedAt: now });
    await database.insert(availability).values([
      legacy("legacy-05", "2099-07-05", 30000, 12000),
      legacy("legacy-06", "2099-07-06", 30000, 0),
      legacy("legacy-blue-07", "2099-07-07", 30000, 5000, "blue"),
      legacy("legacy-11", "2099-07-11", 30000, 7000),
    ]);
    for (const enforced of ["false", "true"]) {
      process.env.SHARED_SEASONS_ENFORCED = enforced;
      resetEnvForTests();
      const preview = await previewAvailabilityPlan(database, { productId: "straw", ...days("2099-07-05", "2099-07-07") });
      expect(preview.entries.map((entry) => [entry.date, entry.reservedMl, entry.legacyReservation, entry.canApply]), `enforced=${enforced}`).toEqual([
        ["2099-07-05", 0, { capacityMl: 30000, reservedMl: 12000, remainingMl: 18000 }, true],
        ["2099-07-06", 0, null, true],
        ["2099-07-07", 0, null, true],
      ]);
    }
    // A date outside the chosen season's harvest cannot be planned, so its block is the only message.
    expect((await previewAvailabilityPlan(database, { productId: "straw", sharedSeasonId: "summer", ...days("2099-07-11", "2099-07-11") })).entries[0]).toMatchObject({ block: "OUTSIDE_WINDOW", legacyReservation: null });
    // Before the cutover a date without a harvest writes the legacy row itself, whose litres are already in reservedMl.
    process.env.SHARED_SEASONS_ENFORCED = "false";
    resetEnvForTests();
    expect((await previewAvailabilityPlan(database, { productId: "straw", ...days("2099-07-11", "2099-07-11") })).entries[0]).toMatchObject({ availabilityId: "legacy-11", reservedMl: 7000, legacyReservation: null });
  });

  it("fails the whole batch when a window or its season changed after preview", async () => {
    const straw = await reviewed({ productId: "straw", sharedSeasonId: "summer", ...days("2099-07-05", "2099-07-06") });
    const blue = await reviewed({ productId: "blue", sharedSeasonId: "summer", ...days("2099-07-05", "2099-07-06") });

    // Blue leaves the season after review: its planned dates now have no window.
    await deleteHarvestSeason(database, "blue-summer", "blue", "test");
    await expect(planAvailabilityBatch(database, { plans: [straw, blue] })).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect(await rowsOf("straw")).toEqual([]);

    // A window date change bumps its version even when the planned dates stay inside it.
    const beforeEdit = await reviewed({ productId: "straw", sharedSeasonId: "summer", ...days("2099-07-05", "2099-07-06") });
    await updateHarvestSeason(database, "straw-summer", "straw", { endDate: "2099-07-09", expectedVersion: 1 }, "test");
    await expect(planAvailability(database, beforeEdit)).rejects.toMatchObject({ code: "STALE_VERSION" });

    const fresh = await reviewed({ productId: "straw", sharedSeasonId: "summer", ...days("2099-07-05", "2099-07-06") });
    await setSharedSeasonStatus(database, "summer", { status: "PAUSED", reason: "Heavy rain", expectedVersion: 1 }, "test");
    await expect(planAvailability(database, fresh)).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect(await rowsOf("straw")).toEqual([]);

    // A paused season can still be prepared once reviewed again.
    await planAvailability(database, await reviewed({ productId: "straw", sharedSeasonId: "summer", ...days("2099-07-05", "2099-07-06") }));
    expect(await rowsOf("straw")).toHaveLength(2);
  });

  it("writes the date of a refused plan as the admin pages do (#829)", async () => {
    await database.insert(availability).values({ id: "straw-05", shopId: "shop-main", productId: "straw", seasonId: "straw-summer", businessDate: "2099-07-05", capacityMl: 20000, reservedMl: 8000, acceptsOrders: true, updatedAt: now });
    const plan = { productId: "straw", ...days("2099-07-05", "2099-07-05") };
    const refusal = async (input: AvailabilityPlanInput) => planAvailability(database, input).then(() => null, (error: Error) => error.message);

    expect(await refusal(await reviewed({ ...plan, capacityMl: 5000 }))).toBe("Capacity for 5 Jul 2099 cannot be below reserved volume");
    expect(await refusal(await reviewed({ ...plan, capacityMl: 8000, manualSoldOut: false }))).toBe("Increase capacity before reopening 5 Jul 2099");
    const beforeHarvestEdit = await reviewed(plan);
    await database.update(harvestSeasons).set({ version: 2 }).where(eq(harvestSeasons.id, "straw-summer"));
    expect(await refusal(beforeHarvestEdit)).toBe("Harvest window changed for 5 Jul 2099");
    const beforeDayEdit = await reviewed(plan);
    await database.update(availability).set({ version: 2 }).where(eq(availability.id, "straw-05"));
    expect(await refusal(beforeDayEdit)).toBe("Availability changed for 5 Jul 2099");
    // The structured date stays ISO.
    await expect(planAvailability(database, await reviewed({ productId: "none", ...days("2099-07-05", "2099-07-05") }))).rejects.toMatchObject({ message: "No harvest window covers this date (5 Jul 2099)", detail: { date: "2099-07-05" } });
  });

  it("freezes and reopens window rows, keeps cutoff flags and reservation floors, and never plans completed or archived windows", async () => {
    await database.insert(availability).values({ id: "straw-05", shopId: "shop-main", productId: "straw", seasonId: "straw-summer", businessDate: "2099-07-05", capacityMl: 10000, reservedMl: 8000, cutoffOverride: "OPEN", updatedAt: now });
    const plan = { productId: "straw", ...days("2099-07-05", "2099-07-05") };

    await expect(planAvailability(database, await reviewed({ ...plan, capacityMl: 5000 }))).rejects.toMatchObject({ code: "BELOW_RESERVED" });
    await planAvailability(database, await reviewed({ ...plan, manualSoldOut: true, soldOutReason: "Rain" }));
    await planAvailability(database, await reviewed({ ...plan, manualSoldOut: false }));
    expect(await database.query.availability.findFirst({ where: eq(availability.id, "straw-05") })).toMatchObject({ acceptsOrders: true, manualSoldOut: false, cutoffOverride: "OPEN", capacityMl: 20000, reservedMl: 8000 });

    await database.update(harvestSeasons).set({ status: "COMPLETED" }).where(eq(harvestSeasons.id, "straw-summer"));
    expect((await previewAvailabilityPlan(database, plan)).entries[0]).toMatchObject({ block: "COMPLETED", canApply: false });
    await database.update(harvestSeasons).set({ status: "PAUSED", archivedAt: now }).where(eq(harvestSeasons.id, "straw-summer"));
    expect((await previewAvailabilityPlan(database, plan)).entries[0]).toMatchObject({ block: "ARCHIVED", canApply: false });
  });

  it("guards single-row edits by the row's window, and keeps legacy rows on the product window", async () => {
    // The stale legacy product window no longer decides a window row.
    await database.update(products).set({ availableFrom: "2099-07-01", availableThrough: "2099-07-02" }).where(eq(products.id, "straw"));
    await database.insert(availability).values([
      { id: "straw-05", shopId: "shop-main", productId: "straw", seasonId: "straw-summer", businessDate: "2099-07-05", capacityMl: 10000, updatedAt: now },
      { id: "legacy-02", shopId: "shop-main", productId: "straw", seasonId: null, businessDate: "2099-07-02", capacityMl: 10000, updatedAt: now },
      { id: "legacy-05", shopId: "shop-main", productId: "straw", seasonId: null, businessDate: "2099-07-05", capacityMl: 10000, updatedAt: now },
    ]);
    await database.update(harvestSeasons).set({ status: "PAUSED" }).where(eq(harvestSeasons.id, "straw-summer"));

    await updateAvailability(database, { id: "straw-05", operation: "CAPACITY", capacityMl: 12000, expectedVersion: 1 });
    await updateAvailability(database, { id: "legacy-02", operation: "CAPACITY", capacityMl: 12000, expectedVersion: 1 });
    await expect(updateAvailability(database, { id: "legacy-05", operation: "CAPACITY", capacityMl: 12000, expectedVersion: 1 })).rejects.toMatchObject({ code: "OUTSIDE_PRODUCT_WINDOW" });

    await database.update(harvestSeasons).set({ status: "COMPLETED" }).where(eq(harvestSeasons.id, "straw-summer"));
    await expect(updateAvailability(database, { id: "straw-05", operation: "SOLD_OUT", manualSoldOut: true, soldOutReason: "Done", expectedVersion: 2 })).rejects.toMatchObject({ code: "PLANNING_BLOCKED", detail: { reason: "COMPLETED" } });
    await database.update(harvestSeasons).set({ status: "PAUSED", sharedSeasonId: null }).where(eq(harvestSeasons.id, "straw-summer"));
    await expect(updateAvailability(database, { id: "straw-05", operation: "CUTOFF", cutoffOverride: "OPEN", expectedVersion: 2 })).rejects.toMatchObject({ code: "PLANNING_BLOCKED", detail: { reason: "MISSING_PARENT" } });
  });

  it("shows every berry's rows and its harvests with the status they act with", async () => {
    await database.insert(availability).values([
      { id: "straw-05", shopId: "shop-main", productId: "straw", seasonId: "straw-summer", businessDate: "2099-07-05", capacityMl: 10000, updatedAt: now },
      { id: "blue-05", shopId: "shop-main", productId: "blue", seasonId: "blue-summer", businessDate: "2099-07-05", capacityMl: 10000, updatedAt: now },
      { id: "legacy-05", shopId: "shop-main", productId: "straw", seasonId: null, businessDate: "2099-07-05", capacityMl: 10000, updatedAt: now },
    ]);
    const workspace = await getAvailabilityWorkspace(database, { startDate: "2099-07-01", days: 7 });
    expect(Object.fromEntries(workspace.rows.map((row) => [row.availability.id, row.mask]))).toEqual({ "blue-05": null, "straw-05": null, "legacy-05": "HARVEST_COVERS" });
    expect(workspace.sharedSeasonsEnforced).toBe(true);
    expect(workspace.products.find((item) => item.id === "blue")?.seasons).toEqual([expect.objectContaining({ id: "blue-summer", effectiveStatus: "UPCOMING" })]);
  });

  // The page decides from the workspace which days it offers; the server decides at the save. A day the page offers must save (#1236).
  it.each([["true"], ["false"]])("offers on the page exactly the days the server takes a change on (enforced: %s)", async (enforced) => {
    process.env.SHARED_SEASONS_ENFORCED = enforced;
    resetEnvForTests();
    await database.insert(products).values(product("rows", "vadelma"));
    type State = { status?: "UPCOMING" | "ACTIVE" | "PAUSED" | "COMPLETED"; archivedAt?: string };
    const over: State = { status: "COMPLETED", archivedAt: now };
    /** A day with its harvest and the season around it. A product has one harvest per season, so each has its own. */
    const harvests: Array<{ name: string; date: string; harvest?: State; season?: State | null }> = [
      { name: "active", date: "2099-07-01" }, { name: "upcoming", date: "2099-07-02", harvest: { status: "UPCOMING" } },
      { name: "paused", date: "2099-07-03", harvest: { status: "PAUSED" } }, { name: "paused season", date: "2099-07-04", season: { status: "PAUSED" } },
      { name: "completed", date: "2099-07-05", harvest: { status: "COMPLETED" } }, { name: "completed season", date: "2099-07-06", season: { status: "COMPLETED" } },
      { name: "archived", date: "2099-07-07", harvest: over }, { name: "archived season", date: "2099-07-08", season: over },
      { name: "without a season", date: "2099-07-09", season: null }, { name: "outside the sale dates", date: "2099-08-01" },
    ];
    await database.insert(seasons).values(harvests.flatMap(({ name, season }) => season === null ? [] : [{ id: name, shopId: "shop-main", nameFi: name, nameEn: name, startDate: "2099-06-01", endDate: "2099-08-31", status: "ACTIVE" as const, createdAt: now, updatedAt: now, ...season }]));
    const cases = [...harvests, { name: "no harvest", date: "2099-07-10" }, { name: "no harvest, outside the sale dates", date: "2099-08-02" }];
    const harvestId = (productId: string, name: string) => harvests.some((own) => own.name === name) ? `${productId}-${name}` : null;
    for (const productId of ["none", "rows"]) await database.insert(harvestSeasons).values(harvests.map(({ name, date, harvest, season }) => window(harvestId(productId, name)!, productId, date, date, { sharedSeasonId: season === null ? null : name, ...harvest })));
    await database.insert(availability).values(cases.map(({ name, date }) => ({ id: name, shopId: "shop-main", productId: "rows", seasonId: harvestId("rows", name), businessDate: date, capacityMl: 20000, updatedAt: now })));

    const refusal = (answer: Promise<unknown>) => answer.then(() => null, (error: { code: string }) => error.code);
    const changes = [
      { operation: "CAPACITY", capacityMl: 12000 }, { operation: "SOLD_OUT", manualSoldOut: true, soldOutReason: "Rain" },
      { operation: "SOLD_OUT", manualSoldOut: false }, { operation: "CUTOFF", cutoffOverride: "OPEN" },
    ] as const;
    const offered: string[] = [], taken: string[] = [];
    const workspace = await getAvailabilityWorkspace(database, { startDate: "2099-07-01", days: 40 });
    const pageDay = (productId: string, date: string) => berryDay(workspace, workspace.products.find(({ id }) => id === productId)!, date);
    for (const { name, date } of cases) {
      if (pageDay("none", date).block === null) offered.push(`plan: ${name}`);
      if (await refusal(reviewed({ productId: "none", ...days(date, date) }).then((plan) => planAvailability(database, plan))) === null) taken.push(`plan: ${name}`);
      if (pageDay("rows", date).block === null) offered.push(`change: ${name}`);
      let version = 1;
      const answers: Array<string | null> = [];
      for (const change of changes) {
        const code = await refusal(updateAvailability(database, { id: name, ...change, expectedVersion: version }));
        if (code === null) version += 1;
        answers.push(code);
      }
      if (answers.every((code) => code === null)) taken.push(`change: ${name}`);
      else for (const code of answers) expect(code, name).toMatch(/^(PLANNING_BLOCKED|OUTSIDE_PRODUCT_WINDOW)$/);
    }
    expect(offered).toEqual(taken);
  });

  it.each([["true"], ["false"]])("saves a large plan with the same number of database calls as a small one, all or nothing (#798, enforced: %s)", async (enforced) => {
    process.env.SHARED_SEASONS_ENFORCED = enforced;
    resetEnvForTests();
    await database.update(seasons).set({ startDate: "2099-01-01", endDate: "2099-12-31" }).where(eq(seasons.id, "summer"));
    await database.delete(harvestSeasons).where(eq(harvestSeasons.id, "straw-autumn"));
    await database.update(harvestSeasons).set({ startDate: "2099-01-01", endDate: "2099-12-31" }).where(eq(harvestSeasons.id, "straw-summer"));
    await database.update(products).set({ availableFrom: "2099-01-01", availableThrough: "2099-12-31" }).where(eq(products.id, "straw"));
    const statements: string[] = [];
    const url = process.env.TURSO_DATABASE_URL!;
    const logged = drizzle(createClient({ url }), { schema, logger: { logQuery: (query) => { statements.push(query); } } });
    // Half of the days exist already, with their own sold-out state and cutoff.
    await planAvailability(database, await reviewed({ productId: "straw", frequency: "DAY", startDate: "2099-01-01", endDate: "2099-06-30", capacityMl: 5000, manualSoldOut: true, soldOutReason: "Rain" }));
    await database.update(availability).set({ cutoffOverride: "OPEN" });
    const callsFor = async (startDate: string, endDate: string) => {
      const plan = await reviewed({ productId: "straw", ...days(startDate, endDate) });
      statements.length = 0;
      await planAvailability(logged, plan);
      return statements.length;
    };
    const small = await callsFor("2099-06-30", "2099-07-01");
    expect(await callsFor("2099-01-01", "2099-12-31")).toBe(small);
    const saved = await database.select().from(availability);
    expect(saved).toHaveLength(365);
    expect(saved.every((row) => row.capacityMl === 20000 && row.seasonId === "straw-summer")).toBe(true);
    expect(saved.find((row) => row.businessDate === "2099-03-01")).toMatchObject({ version: 2, manualSoldOut: true, manualSoldOutReason: "Rain", acceptsOrders: false, cutoffOverride: "OPEN" });
    expect(saved.find((row) => row.businessDate === "2099-09-01")).toMatchObject({ version: 1, manualSoldOut: false, acceptsOrders: true });

    // One changed or oversold day among 365 leaves every day as it was.
    const plan = await reviewed({ productId: "straw", ...days("2099-01-01", "2099-12-31"), capacityMl: 3000 });
    const change = (values: Partial<typeof availability.$inferInsert>) => database.update(availability).set(values).where(eq(availability.businessDate, "2099-11-11"));
    await change({ version: 9 });
    await expect(planAvailability(database, plan)).rejects.toMatchObject({ code: "STALE_VERSION" });
    await change({ version: 1, reservedMl: 4000 });
    await expect(planAvailability(database, plan)).rejects.toMatchObject({ code: "BELOW_RESERVED" });
    expect((await database.select().from(availability)).every((row) => row.capacityMl === 20000)).toBe(true);
  });

  it.each([["true"], ["false"]])("keeps the largest plan to eight database calls per product (#842, enforced: %s)", async (enforced) => {
    process.env.SHARED_SEASONS_ENFORCED = enforced;
    resetEnvForTests();
    const ids = Array.from({ length: AVAILABILITY_PLAN_LIMITS.maxPlans }, (_, index) => `berry-${index}`);
    await database.insert(products).values(ids.map((id) => product(id, id)));
    await database.insert(harvestSeasons).values(ids.map((id) => window(`harvest-${id}`, id, "2099-07-01", "2099-07-10")));
    const plans = await Promise.all(ids.map((productId) => reviewed({ productId, ...days("2099-07-01", "2099-07-02") })));
    let calls = 0;
    const counted = drizzle(createClient({ url: process.env.TURSO_DATABASE_URL! }), { schema, logger: { logQuery: () => { calls += 1; } } });

    // One product whose days changed since the review stops all of them.
    await planAvailability(database, plans[19]);
    await expect(planAvailabilityBatch(counted, { plans })).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect(await database.select().from(availability)).toHaveLength(2);

    plans[19] = await reviewed({ productId: ids[19], ...days("2099-07-01", "2099-07-02") });
    calls = 0;
    await planAvailabilityBatch(counted, { plans });
    expect(await database.select().from(availability)).toHaveLength(40);
    // Eight per product, and one look at the waiting list for the whole batch (#1197).
    expect(calls).toBeLessThanOrEqual(ids.length * 8 + 1);
    await expect(planAvailabilityBatch(database, { plans: [...plans, { ...plans[0], productId: "straw" }] })).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
  });

  it("keeps planning by shared season off before the cutover", async () => {
    process.env.SHARED_SEASONS_ENFORCED = "false";
    resetEnvForTests();
    await expect(previewAvailabilityPlan(database, { productId: "straw", sharedSeasonId: "summer", ...days("2099-07-05", "2099-07-05") })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const legacy = await previewAvailabilityPlan(database, { productId: "straw", ...days("2099-07-05", "2099-07-05") });
    expect(legacy.entries[0]).toMatchObject({ assignmentId: null, block: null, canApply: true });
  });
});

describe("a harvest saved with its litres (#1247)", () => {
  const add = (items: Parameters<typeof assignProductsToSeason>[2], seasonId = "summer") => assignProductsToSeason(database, seasonId, items, "staff-1");
  const berry = (productId: string, litres?: { capacityMl: number; dates: string[] }, values: Partial<Parameters<typeof add>[0][number]> = {}) => ({ productId, startDate: "2099-07-01", endDate: "2099-07-31", ...(litres && { litres }), ...values });
  const nothingSaved = async () => {
    expect(await database.select().from(harvestSeasons).where(eq(harvestSeasons.productId, "none"))).toEqual([]);
    expect(await database.select().from(availability)).toEqual([]);
    expect(await database.select().from(auditEntries)).toEqual([]);
  };
  afterEach(() => { vi.useRealTimers(); });

  it("saves the harvest and exactly the given days, with both audit entries from the staff member", async () => {
    // A Friday and the Monday after it.
    const [harvest] = await add([berry("none", { capacityMl: 25_000, dates: ["2099-07-06", "2099-07-03", "2099-07-03"] })]);
    const rows = await database.select().from(availability);
    expect(rows.map(({ productId, seasonId, businessDate, capacityMl, reservedMl, acceptsOrders }) => ({ productId, seasonId, businessDate, capacityMl, reservedMl, acceptsOrders }))).toEqual(["2099-07-03", "2099-07-06"].map((businessDate) => ({ productId: "none", seasonId: harvest.id, businessDate, capacityMl: 25_000, reservedMl: 0, acceptsOrders: true })));
    expect((await database.select().from(auditEntries)).map(({ actor, action, entityId, detailsJson }) => [actor, action, entityId, JSON.parse(detailsJson!).dates])).toEqual([
      ["staff-1", "harvest_season.created", harvest.id, undefined], ["staff-1", "availability.planned", "none", ["2099-07-03", "2099-07-06"]],
    ]);
  });

  it("lets customers order exactly those days once it runs", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2099-07-10T09:00:00Z") });
    await database.insert(packages).values({ id: "small", shopId: "shop-main", productId: "none", labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
    // The harvest began last week: it can still join, and only days from today on have litres.
    await add([berry("none", { capacityMl: 25_000, dates: ["2099-07-10", "2099-07-13"] }, { status: "ACTIVE" })]);
    const sold = (await getPublicCatalog(database))!.rows.filter(({ product }) => product.id === "none").map(({ availability: day }) => day?.businessDate);
    expect(sold).toEqual(["2099-07-10", "2099-07-13"]);
  });

  it("saves nothing at all when one part is refused, and names the product", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2099-07-10T09:00:00Z") });
    const good = { capacityMl: 25_000, dates: ["2099-07-20"] };
    // The second product already has a harvest in the season, so the first is taken back with its litres.
    await expect(add([berry("none", good), berry("straw", good)])).rejects.toMatchObject({ code: "SEASON_ASSIGNMENT_EXISTS", detail: { productId: "straw" } });
    await nothingSaved();
    await expect(add([berry("none", { ...good, dates: ["2099-07-09", "2099-07-10"] })])).rejects.toMatchObject({ code: "HISTORICAL_DATE", detail: { productId: "none" } });
    await expect(add([berry("none", { ...good, dates: ["2099-08-01"] })])).rejects.toMatchObject({ code: "VALIDATION_ERROR", detail: { productId: "none" } });
    await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other", timezone: "Europe/Helsinki", pickupNameFi: "N", pickupNameEn: "P", pickupAddress: "T", pickupInstructionsFi: "", pickupInstructionsEn: "" });
    await database.insert(products).values({ ...product("foreign", "vieras"), shopId: "shop-other" });
    await expect(add([berry("foreign", good)])).rejects.toMatchObject({ code: "NOT_FOUND" });
    await database.update(seasons).set({ status: "COMPLETED" }).where(eq(seasons.id, "summer"));
    await expect(add([berry("none", good)])).rejects.toMatchObject({ code: "PLANNING_BLOCKED", detail: { productId: "none" } });
    await nothingSaved();
  });

  it("refuses more than one save can take, and any litres while seasons do not control sales", async () => {
    const dates = (count: number) => Array.from({ length: count }, (_, day) => new Date(Date.UTC(2099, 5, 1 + day)).toISOString().slice(0, 10));
    const many = (count: number, days: number) => Array.from({ length: count }, (_, index) => berry(`berry-${index}`, { capacityMl: 1000, dates: dates(days) }));
    for (const items of [many(AVAILABILITY_PLAN_LIMITS.maxPlans + 1, 1), many(11, 91), many(1, AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan + 1)]) await expect(add(items)).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    process.env.SHARED_SEASONS_ENFORCED = "false";
    resetEnvForTests();
    await expect(add([berry("none", { capacityMl: 1000, dates: ["2099-07-01"] })])).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    await nothingSaved();
  });

  it("keeps the largest save to twelve database calls per product (#842)", async () => {
    const ids = Array.from({ length: AVAILABILITY_PLAN_LIMITS.maxPlans }, (_, index) => `berry-${index}`);
    await database.insert(products).values(ids.map((id) => product(id, id)));
    let calls = 0;
    const counted = drizzle(createClient({ url: process.env.TURSO_DATABASE_URL! }), { schema, logger: { logQuery: () => { calls += 1; } } });
    const dates = Array.from({ length: AVAILABILITY_PLAN_LIMITS.maxBatchRows / ids.length }, (_, day) => new Date(Date.UTC(2099, 5, 1 + day)).toISOString().slice(0, 10));
    await assignProductsToSeason(counted, "summer", ids.map((id) => berry(id, { capacityMl: 1000, dates }, { startDate: "2099-06-01", endDate: "2099-08-31" })), "staff-1");
    expect(await database.select().from(availability)).toHaveLength(AVAILABILITY_PLAN_LIMITS.maxBatchRows);
    // And three for the whole save: the season, the shop's day, and who waits for these days (#1401).
    expect(calls).toBeLessThanOrEqual(ids.length * 12 + 3);
  });

  it("tells who plans litres on which days orders without a harvest already hold some (#703)", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2099-07-10T09:00:00Z") });
    const day = (businessDate: string, reservedMl: number, seasonId: string | null = null) => ({ id: businessDate, shopId: "shop-main", productId: "none", seasonId, businessDate, capacityMl: 10_000, reservedMl, updatedAt: now });
    await database.insert(availability).values([day("2099-07-09", 2000), day("2099-07-10", 4000), day("2099-07-11", 0), day("2099-08-31", 10_000), day("2099-09-01", 2000)]);
    const read = async (includeLitres: boolean) => (await listSeasonProductOptions(database, "summer", { includeLitres })).find(({ id }) => id === "none")!.legacyReservations;
    expect(await read(true)).toEqual([{ date: "2099-07-10", reservedMl: 4000, remainingMl: 6000 }, { date: "2099-08-31", reservedMl: 10_000, remainingMl: 0 }]);
    expect(await read(false)).toEqual([]);
  });
});

describe("sell a harvest again: its new days and their litres (#1248)", () => {
  // It is Saturday 10 July, 12:00 in Helsinki. Strawberry sold 1–10 July; today is full.
  const row = (businessDate: string, values: Partial<typeof availability.$inferInsert> = {}) => ({ id: `straw:${businessDate}`, shopId: "shop-main", productId: "straw", seasonId: "straw-summer", businessDate, capacityMl: 20_000, reservedMl: 0, updatedAt: now, ...values });
  const sell = async (dates: string[], capacityMl = 25_000) => {
    const { version } = (await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, "straw-summer") }))!;
    return sellHarvestAgain(database, "summer", "straw", { assignmentId: "straw-summer", expectedVersion: version, capacityMl, dates }, "staff-1");
  };
  const dayOf = async (businessDate: string) => database.query.availability.findFirst({ where: eq(availability.businessDate, businessDate) });
  /** The days a customer can order strawberry on. */
  const offered = async () => (await getPublicCatalog(database))!.rows.flatMap(({ product, availability: day }) => product.id === "straw" && day?.acceptsOrders && !day.manualSoldOut && day.capacityMl > day.reservedMl ? [day.businessDate] : []);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2099-07-10T09:00:00Z") });
    await database.insert(packages).values({ id: "straw-small", shopId: "shop-main", productId: "straw", labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
    await database.insert(orders).values({ id: "sold", shopId: "shop-main", publicReference: "sold", idempotencyKey: "sold", productId: "straw", packageId: "straw-small", seasonId: "straw-summer", productNameFi: "Mansikka", productNameEn: "Strawberry", packageLabelFi: "1 l", packageLabelEn: "1 l", quantity: 2, volumeMl: 2000, itemSubtotalCents: 2000, fulfillmentDate: "2099-07-10", fulfillmentMethod: "PICKUP", customerName: "Customer", locale: "fi", status: "CONFIRMED", createdAt: now, updatedAt: now });
    await database.insert(availability).values([row("2099-07-09"), row("2099-07-10", { capacityMl: 2000, reservedMl: 2000 })]);
  });
  afterEach(() => { vi.useRealTimers(); });

  it("offers exactly the new days in the shop, not the days between", async () => {
    expect(await offered()).toEqual([]);
    await sell(["2099-07-15", "2099-07-16", "2099-07-17"]);
    expect(await offered()).toEqual(["2099-07-15", "2099-07-16", "2099-07-17"]);
  });

  it("keeps the days closed that still had litres from before the harvest was made shorter (#1419)", async () => {
    // Planned until 20 July, then shortened to 10 July. The litres of the later days stay saved outside the harvest.
    await database.insert(availability).values(["2099-07-12", "2099-07-14", "2099-07-16", "2099-07-18"].map((date) => row(date)));
    expect(await offered()).toEqual([]);
    await sell(["2099-07-15", "2099-07-17"]);
    expect(await offered()).toEqual(["2099-07-15", "2099-07-17"]);
    expect(await dayOf("2099-07-14")).toMatchObject({ capacityMl: 0, version: 2 });
    // After the new last day, so still outside the harvest: nothing changes.
    expect(await dayOf("2099-07-18")).toMatchObject({ version: 1 });
    const planned = (await database.select().from(auditEntries).where(eq(auditEntries.action, "availability.planned"))).map(({ actor, detailsJson }) => ({ actor, ...JSON.parse(detailsJson!) }));
    expect(planned).toEqual(expect.arrayContaining([expect.objectContaining({ actor: "staff-1", capacityMl: 0, dates: ["2099-07-12", "2099-07-14", "2099-07-16"] })]));
    expect(planned).toHaveLength(2);
  });

  it("never plans below what orders hold on a full day, and saves nothing then", async () => {
    await expect(sell(["2099-07-10", "2099-07-15"], 1000)).rejects.toMatchObject({ code: "BELOW_RESERVED" });
    expect(await dayOf("2099-07-15")).toBeUndefined();
    expect((await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, "straw-summer") }))!.endDate).toBe("2099-07-10");
    // More than they hold opens the day again.
    await sell(["2099-07-10", "2099-07-15"], 3000);
    expect(await dayOf("2099-07-10")).toMatchObject({ capacityMl: 3000, reservedMl: 2000, acceptsOrders: true });
  });

  it("leaves a day that staff closed closed, and names it on the harvest", async () => {
    await database.insert(availability).values(row("2099-07-20", { capacityMl: 0, acceptsOrders: false, manualSoldOut: true, manualSoldOutReason: "Market day" }));
    const [harvest] = (await listProductHarvests(database, "straw", { includeUsage: false, includeOrderMetrics: false })).filter(({ id }) => id === "straw-summer");
    expect(harvest.closedDays).toEqual(["2099-07-20"]);
    await sell(["2099-07-19", "2099-07-20", "2099-07-21"]);
    expect(await dayOf("2099-07-20")).toMatchObject({ capacityMl: 25_000, acceptsOrders: false, manualSoldOut: true, manualSoldOutReason: "Market day" });
    expect(await offered()).toEqual(["2099-07-19", "2099-07-21"]);
    // A full day (10 July) and closed days (20 and now 21 July) still have litres, so they stay inside their periods;
    // the 8 days between them without litres end the first one.
    await database.update(availability).set({ acceptsOrders: false }).where(eq(availability.businessDate, "2099-07-21"));
    const [after] = (await listProductHarvests(database, "straw", { includeUsage: false, includeOrderMetrics: false })).filter(({ id }) => id === "straw-summer");
    expect(after.salePeriods).toEqual([{ startDate: "2099-07-09", endDate: "2099-07-10" }, { startDate: "2099-07-19", endDate: "2099-07-21" }]);
  });

  it("gives no litres back to days a harvest takes in again when its days are edited (#1530)", async () => {
    // Litres from before: a past day, two days after the harvest, one of them closed by staff, and one far after it.
    await database.insert(availability).values([row("2099-06-28"), row("2099-07-12"), row("2099-07-16", { acceptsOrders: false, manualSoldOut: true }), row("2099-07-25")]);
    const { version } = (await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, "straw-summer") }))!;
    await updateHarvestSeason(database, "straw-summer", "straw", { startDate: "2099-06-28", endDate: "2099-07-20", expectedVersion: version }, "staff-1");

    expect(await offered()).toEqual([]);
    const kept = await Promise.all(["2099-06-28", "2099-07-10", "2099-07-12", "2099-07-16", "2099-07-25"].map(async (date) => { const found = (await dayOf(date))!; return [date.slice(5), found.capacityMl, found.manualSoldOut]; }));
    expect(kept).toEqual([["06-28", 20_000, false], ["07-10", 2000, false], ["07-12", 0, false], ["07-16", 0, true], ["07-25", 20_000, false]]);
    const planned = (await database.select().from(auditEntries).where(eq(auditEntries.action, "availability.planned"))).map(({ actor, detailsJson }) => ({ actor, ...JSON.parse(detailsJson!) }));
    expect(planned).toEqual([expect.objectContaining({ actor: "staff-1", capacityMl: 0, dates: ["2099-07-12", "2099-07-16"] })]);
  });

  it("plans only the weekdays it is given", async () => {
    // Monday to Friday of the week after next; the weekend between stays without litres.
    await sell(["2099-07-19", "2099-07-20", "2099-07-21", "2099-07-22", "2099-07-23", "2099-07-26"]);
    const planned = (await database.select().from(availability).where(eq(availability.seasonId, "straw-summer"))).map(({ businessDate }) => businessDate).sort();
    expect(planned).toEqual(["2099-07-09", "2099-07-10", "2099-07-19", "2099-07-20", "2099-07-21", "2099-07-22", "2099-07-23", "2099-07-26"]);
  });

  it("can plan today after the same-day cutoff, though the shop then offers it from tomorrow", async () => {
    await database.update(shops).set({ sameDayCutoffEnabled: true, sameDayCutoffTime: "10:00" });
    await database.update(availability).set({ reservedMl: 0, capacityMl: 0 }).where(eq(availability.businessDate, "2099-07-10"));
    await sell(["2099-07-10", "2099-07-11"]);
    expect(await dayOf("2099-07-10")).toMatchObject({ capacityMl: 25_000 });
    expect(await offered()).toEqual(["2099-07-11"]);
  });
});

describe("litres from before, when a harvest's first day moves earlier (#1530)", () => {
  it.each([["true", 0, 1], ["false", 20_000, 0]])("with the season switch %s, leaves %i ml", async (enforced, left, entries) => {
    process.env.SHARED_SEASONS_ENFORCED = enforced;
    resetEnvForTests();
    await database.insert(availability).values({ id: "before", shopId: "shop-main", productId: "blue", seasonId: "blue-summer", businessDate: "2099-07-02", capacityMl: 20_000, reservedMl: 0, updatedAt: now });

    const { version } = (await database.query.harvestSeasons.findFirst({ where: eq(harvestSeasons.id, "blue-summer") }))!;
    await updateHarvestSeason(database, "blue-summer", "blue", { startDate: "2099-07-01", expectedVersion: version }, "staff-1");

    expect(await database.query.availability.findFirst({ where: eq(availability.id, "before") })).toMatchObject({ capacityMl: left });
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "availability.planned"))).toHaveLength(entries);
  });
});
