import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, orders, packages, products, seasons, shops, users } from "@/db/schema";
import { applySeasonMapping, previewSeasonMapping, undoSeasonMapping, type SeasonMappingPlan } from "@/domain/season-mapping";
import { updateHarvestSeason } from "@/domain/seasons";
import { resetEnvForTests } from "@/lib/env";

// Reviewed backfill of legacy harvest windows into shared seasons (#480).
const directory = mkdtempSync(join(tmpdir(), "metsanilo-season-mapping-"));
const SHOP = "shop-main";
const now = "2026-01-01T00:00:00.000Z";
let database: Database;
let databaseUrl: string;
let testNumber = 0;

function window(id: string, productId: string, startDate: string, endDate: string, values: Partial<typeof harvestSeasons.$inferInsert> = {}) {
  // Identical labels everywhere: names must never decide a group.
  return { id, shopId: SHOP, productId, nameFi: "Kesä 2027", nameEn: "Summer 2027", startDate, endDate, status: "ACTIVE" as const, createdAt: now, updatedAt: now, ...values };
}

function order(id: string, productId: string, seasonId: string | null, status: typeof orders.$inferInsert.status) {
  return {
    id, shopId: SHOP, publicReference: id, idempotencyKey: id, productId, packageId: `package-${productId}`, seasonId,
    productNameFi: "Marja", productNameEn: "Berry", packageLabelFi: "1 l", packageLabelEn: "1 l", quantity: 1, volumeMl: 1000,
    itemSubtotalCents: 1050, finalTotalCents: 1250, fulfillmentDate: "2027-07-10", fulfillmentMethod: "PICKUP" as const,
    customerName: "Customer", locale: "fi" as const, status, createdAt: now, updatedAt: now,
  };
}

beforeEach(async () => {
  testNumber += 1;
  databaseUrl = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  database = createDatabaseConnection(databaseUrl).database;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  for (const shopId of [SHOP, "shop-other"]) {
    await database.insert(shops).values({ id: shopId, slug: shopId, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "", pickupInstructionsEn: "", pickupTime: "20:00" });
  }
  for (const [id, shopId] of [["blue", SHOP], ["rasp", SHOP], ["straw", SHOP], ["foreign", "shop-other"]]) {
    await database.insert(products).values({ id, shopId, code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2027-07-01", availableThrough: "2027-09-30", active: true });
    await database.insert(packages).values({ id: `package-${id}`, shopId, productId: id, labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1050 });
  }
  await database.insert(users).values({ id: "owner", shopId: SHOP, email: "Owner@example.com", displayName: "Owner", role: "ADMIN", createdAt: now });
  // Two 2027 seasons with the same names: July-August and September.
  await database.insert(harvestSeasons).values([
    window("blue-1", "blue", "2027-07-01", "2027-08-15"),
    window("rasp-1", "rasp", "2027-07-10", "2027-08-20"),
    window("blue-2", "blue", "2027-09-01", "2027-09-20", { status: "UPCOMING" }),
    window("rasp-2", "rasp", "2027-09-05", "2027-09-25", { status: "UPCOMING" }),
    window("foreign-1", "foreign", "2027-07-01", "2027-08-15", { shopId: "shop-other" }),
  ]);
  await database.insert(availability).values([
    { id: "day-blue", shopId: SHOP, productId: "blue", seasonId: "blue-1", businessDate: "2027-07-10", capacityMl: 9000, reservedMl: 1000, updatedAt: now },
    { id: "day-legacy", shopId: SHOP, productId: "straw", seasonId: null, businessDate: "2027-07-10", capacityMl: 5000, reservedMl: 1000, updatedAt: now },
  ]);
  await database.insert(orders).values([order("open-blue", "blue", "blue-1", "CONFIRMED"), order("open-legacy", "straw", null, "NEW"), order("done", "blue", "blue-1", "DELIVERED")]);
});

afterEach(() => {
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
});

/** What the operator does with a suggested plan: name each new season and confirm the group. */
function confirm(plan: SeasonMappingPlan): SeasonMappingPlan {
  return {
    ...plan,
    groups: plan.groups.map((group, index) => ({
      ...group,
      confirmed: true,
      ...("create" in group.season ? { season: { ...group.season, create: { ...group.season.create, nameFi: `Satokausi ${index + 1}`, nameEn: `Harvest ${index + 1}` } } } : {}),
    })) as SeasonMappingPlan["groups"],
  };
}

const reviewedPlan = async () => confirm((await previewSeasonMapping(database)).plan);
const groupedWindows = (plan: SeasonMappingPlan) => plan.groups.map((group) => group.windows.map((row) => row.id));
const windowRows = () => database.select().from(harvestSeasons).orderBy(asc(harvestSeasons.id));
async function everything() {
  return {
    windows: await windowRows(),
    seasons: await database.select().from(seasons).orderBy(asc(seasons.id)),
    orders: await database.select().from(orders).orderBy(asc(orders.id)),
    availability: await database.select().from(availability).orderBy(asc(availability.id)),
    products: await database.select().from(products).orderBy(asc(products.id)),
    audits: await database.select().from(auditEntries).orderBy(asc(auditEntries.id)),
  };
}

describe("season mapping preview (#480)", () => {
  it("separates two same-named 2027 seasons, inventories what is unmapped, and writes nothing", async () => {
    const before = await everything();
    const preview = await previewSeasonMapping(database);

    expect(groupedWindows(preview.plan)).toEqual([["blue-1", "rasp-1"], ["blue-2", "rasp-2"]]);
    expect(preview.plan.groups.map((group) => [group.confirmed, "create" in group.season && group.season.create])).toEqual([
      [false, { nameFi: "", nameEn: "", startDate: "2027-07-01", endDate: "2027-08-20", status: "ACTIVE" }],
      [false, { nameFi: "", nameEn: "", startDate: "2027-09-01", endDate: "2027-09-25", status: "UPCOMING" }],
    ]);
    expect(preview.counts).toEqual({ before: { seasons: 0, windows: 4, mapped: 0, unmapped: 4 }, afterReadyGroups: { seasons: 2, windows: 4, mapped: 4, unmapped: 0 } });
    expect(preview.inventory.unmappedWindows[0]).toMatchObject({ id: "blue-1", openOrders: 1, futureCapacity: { days: 1, capacityMl: 9000, reservedMl: 1000 } });
    expect(preview.inventory.withoutHarvestWindow).toEqual({ openOrders: 1, futureCapacity: [{ product: "straw", days: 1, capacityMl: 5000, reservedMl: 1000 }] });
    expect(preview.invariants).toEqual({ orders: 3, volumeMl: 3000, itemSubtotalCents: 3150, finalTotalCents: 3750, availabilityRows: 2, capacityMl: 14000, reservedMl: 2000 });
    expect(await everything()).toEqual(before);
  });

  it("suggests an existing season only when exactly one season contains the window, and no completed one for an open harvest", async () => {
    const season = { shopId: SHOP, nameFi: "Kesä", nameEn: "Summer", startDate: "2027-07-01", endDate: "2027-08-31", createdAt: now, updatedAt: now };
    await database.insert(seasons).values({ ...season, id: "july", version: 3 });
    const single = (await previewSeasonMapping(database)).plan;
    expect(single.groups[0]).toMatchObject({ season: { id: "july", version: 3 }, windows: [{ id: "blue-1" }, { id: "rasp-1" }] });

    await database.update(seasons).set({ status: "COMPLETED" }).where(eq(seasons.id, "july"));
    expect((await previewSeasonMapping(database)).plan.groups.every((group) => "create" in group.season)).toBe(true);
    await database.update(seasons).set({ status: "ACTIVE" }).where(eq(seasons.id, "july"));

    await database.insert(seasons).values({ ...season, id: "july-too" });
    const ambiguous = (await previewSeasonMapping(database)).plan;
    expect(ambiguous.groups.every((group) => "create" in group.season)).toBe(true);
  });

  it("refuses to confirm an unnamed season, a window listed twice, or another shop's plan", async () => {
    const { plan } = await previewSeasonMapping(database);
    const unnamed = { ...plan, groups: plan.groups.map((group) => ({ ...group, confirmed: true })) };
    const named = confirm(plan);
    for (const invalid of [unnamed, { ...named, leftOut: ["blue-1"] }, { ...named, shopId: "shop-other" }]) {
      await expect(applySeasonMapping(database, invalid, "owner")).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    }
  });
});

describe("season mapping apply (#480)", () => {
  it("maps confirmed groups only, keeps every original, and changes nothing on a repeated apply", async () => {
    const before = await everything();
    const plan = await reviewedPlan();
    const result = await applySeasonMapping(database, plan, "owner");
    const after = await everything();

    expect(result.results.map((group) => group.state)).toEqual(["APPLIED", "APPLIED"]);
    expect(result.after.counts).toEqual({ seasons: 2, windows: 4, mapped: 4, unmapped: 0 });
    expect(result.after.invariants).toEqual(result.before.invariants);
    expect(after.orders).toEqual(before.orders);
    expect(after.availability).toEqual(before.availability);
    expect(after.products).toEqual(before.products);
    const [first, second] = plan.groups.map((group) => group.season.id);
    const parents: Record<string, string> = { "blue-1": first, "rasp-1": first, "blue-2": second, "rasp-2": second };
    expect(after.windows).toEqual(before.windows.map((row) => row.id in parents ? { ...row, sharedSeasonId: parents[row.id], version: 2, updatedAt: expect.any(String) } : row));

    const mapped = after.audits.filter((entry) => entry.action === "harvest_season.mapped");
    expect(mapped).toHaveLength(4);
    expect(after.audits.filter((entry) => entry.action === "season.created")).toHaveLength(2);
    const blue = mapped.find((entry) => entry.entityId === "blue-1")!;
    expect(blue).toMatchObject({ actor: "owner", shopId: SHOP, entityType: "harvest_season" });
    expect(JSON.parse(blue.detailsJson)).toEqual({ productId: "blue", before: { sharedSeasonId: null, version: 1 }, after: { sharedSeasonId: first, version: 2 } });

    // Later edits to a mapped window do not make the retry fail or write again.
    await updateHarvestSeason(database, "blue-1", "blue", { notes: "Good year" }, "owner");
    const edited = await everything();
    const retry = await applySeasonMapping(database, plan, "owner");
    expect(retry.results.map((group) => group.state)).toEqual(["ALREADY_APPLIED", "ALREADY_APPLIED"]);
    expect(await everything()).toEqual(edited);
  });

  it("leaves unconfirmed groups alone", async () => {
    const plan = await reviewedPlan();
    plan.groups[0].confirmed = false;
    const result = await applySeasonMapping(database, plan, "owner");
    expect(result.results.map((group) => group.state)).toEqual(["NOT_CONFIRMED", "APPLIED"]);
    expect((await windowRows()).filter((row) => row.sharedSeasonId).map((row) => row.id)).toEqual(["blue-2", "rasp-2"]);
  });

  it("writes nothing when a window in the last group changed, or a window was created, after the review", async () => {
    const plan = await reviewedPlan();
    await updateHarvestSeason(database, "rasp-2", "rasp", { endDate: "2027-09-24" }, "owner");
    const changed = await everything();
    await expect(applySeasonMapping(database, plan, "owner")).rejects.toMatchObject({ code: "STALE_VERSION", detail: [{ kind: "WINDOW_CHANGED", id: "rasp-2", currentVersion: 2 }] });
    expect(await everything()).toEqual(changed);

    const second = await reviewedPlan();
    await database.insert(harvestSeasons).values(window("straw-late", "straw", "2027-07-01", "2027-07-20"));
    const created = await everything();
    await expect(applySeasonMapping(database, second, "owner")).rejects.toMatchObject({ code: "STALE_VERSION", detail: [{ kind: "WINDOW_NOT_REVIEWED", id: "straw-late" }] });
    expect(await everything()).toEqual(created);
    // Once the operator has seen it and leaves it out, the rest applies.
    const result = await applySeasonMapping(database, { ...second, leftOut: ["straw-late"] }, "owner");
    expect(result.after.counts).toMatchObject({ mapped: 4, unmapped: 1 });
  });

  it("rejects an existing season that changed since the review", async () => {
    await database.insert(seasons).values({ id: "july", shopId: SHOP, nameFi: "Kesä", nameEn: "Summer", startDate: "2027-07-01", endDate: "2027-08-31", createdAt: now, updatedAt: now });
    const plan = await reviewedPlan();
    await database.update(seasons).set({ version: 2 }).where(eq(seasons.id, "july"));
    await expect(applySeasonMapping(database, plan, "owner")).rejects.toMatchObject({ code: "STALE_VERSION", detail: [{ kind: "SEASON_CHANGED", id: "july" }] });
  });

  it("blocks a whole group with an overlapping blueberry and still applies the clean group", async () => {
    // Imported row: shares 15 August with blue-1.
    await database.insert(harvestSeasons).values(window("blue-import", "blue", "2027-08-15", "2027-08-25"));
    const preview = await previewSeasonMapping(database);
    expect(preview.inventory.overlappingWindows).toEqual([{ product: "blue", windowIds: ["blue-1", "blue-import"] }]);
    const result = await applySeasonMapping(database, confirm(preview.plan), "owner");

    const states = Object.fromEntries(preview.plan.groups.map((group, index) => [group.windows.map((row) => row.id).join(), result.results[index]]));
    expect(states["blue-1,rasp-1"]).toMatchObject({ state: "BLOCKED", conflicts: [{ code: "SEASON_WINDOW_CONFLICT", windowId: "blue-1", otherWindowId: "blue-import" }] });
    expect(states["blue-import"]).toMatchObject({ state: "BLOCKED" });
    expect(states["blue-2,rasp-2"]).toMatchObject({ state: "APPLIED" });
    // rasp-1 has no conflict of its own but stays with its group.
    expect((await windowRows()).filter((row) => row.sharedSeasonId).map((row) => row.id)).toEqual(["blue-2", "rasp-2"]);
    expect(await database.select().from(seasons)).toHaveLength(1);
  });

  it("blocks the same product twice, dates outside the season, and unfinished orders in a completed season", async () => {
    const plan = await reviewedPlan();
    const [first] = plan.groups;
    const create = { nameFi: "Kesä", nameEn: "Summer", startDate: "2027-07-02", endDate: "2027-09-30", status: "COMPLETED" as const };
    const wrong: SeasonMappingPlan = {
      ...plan,
      groups: [{ action: "MAP", confirmed: true, season: { id: first.season.id, create }, windows: [{ id: "blue-1", version: 1 }, { id: "blue-2", version: 1 }] }],
      leftOut: ["rasp-1", "rasp-2"],
    };
    const before = await everything();
    const result = await applySeasonMapping(database, wrong, "owner");
    expect(result.results[0].conflicts.map((conflict) => [conflict.code, conflict.windowId])).toEqual([
      ["SEASON_OUTSIDE_PARENT", "blue-1"], ["SEASON_HAS_UNFINISHED_ORDERS", "blue-1"], ["SEASON_ASSIGNMENT_EXISTS", "blue-2"],
    ]);
    expect(await everything()).toEqual(before);
  });

  it("undoes a run from its undo plan, but not after the cutover", async () => {
    const plan = await reviewedPlan();
    const before = await windowRows();
    await applySeasonMapping(database, plan, "owner");
    const confirmed = confirm(undoSeasonMapping(plan)!);
    // A harvest window created since does not stand in the way.
    await database.insert(harvestSeasons).values(window("straw-late", "straw", "2027-07-01", "2027-07-20"));

    process.env.SHARED_SEASONS_ENFORCED = "true";
    resetEnvForTests();
    expect((await applySeasonMapping(database, confirmed, "owner")).results.map((group) => group.state)).toEqual(["BLOCKED", "BLOCKED"]);
    delete process.env.SHARED_SEASONS_ENFORCED;
    resetEnvForTests();

    const result = await applySeasonMapping(database, confirmed, "owner");
    expect(result.results.map((group) => group.state)).toEqual(["APPLIED", "APPLIED"]);
    expect((await windowRows()).filter((row) => row.id !== "straw-late")).toEqual(before.map((row) => row.shopId === SHOP ? { ...row, version: 3, updatedAt: expect.any(String) } : row));
    const unmapped = await database.select().from(auditEntries).where(eq(auditEntries.action, "harvest_season.unmapped"));
    expect(unmapped).toHaveLength(4);
    // The original plan was reviewed at version 1, so it cannot map again by accident.
    await expect(applySeasonMapping(database, { ...plan, leftOut: ["straw-late"] }, "owner")).rejects.toMatchObject({ code: "STALE_VERSION" });
  });

  it("reports committed groups when a later group fails, and leaves nothing of the failed one", async () => {
    const plan = await reviewedPlan();
    await database.run(`CREATE TRIGGER stop_rasp BEFORE UPDATE ON harvest_seasons WHEN NEW.id = 'rasp-2' BEGIN SELECT RAISE(ABORT, 'interrupted'); END`);
    const interrupted = await applySeasonMapping(database, plan, "owner");
    expect(interrupted.results.map((group) => group.state)).toEqual(["APPLIED", "NOT_RUN"]);
    expect(interrupted.stopped).toMatchObject({ code: "UNEXPECTED", detail: expect.stringContaining("interrupted") });
    // The undo plan covers both groups; the one that never applied has nothing to reverse.
    const undone = await applySeasonMapping(database, confirm(undoSeasonMapping(plan)!), "owner");
    expect(undone.results.map((group) => group.state)).toEqual(["APPLIED", "ALREADY_APPLIED"]);
    // The failed group left neither its season nor its first window behind.
    expect(await database.select().from(seasons)).toHaveLength(1);
    expect((await windowRows()).find((row) => row.id === "blue-2")).toMatchObject({ sharedSeasonId: null, version: 1 });

    await database.run("DROP TRIGGER stop_rasp");
  });

  it("resumes the same plan after an interruption, and stops when a window appears between two groups", async () => {
    const plan = await reviewedPlan();
    await database.run(`CREATE TRIGGER legacy_create AFTER UPDATE ON harvest_seasons WHEN NEW.id = 'rasp-1' BEGIN
      INSERT INTO harvest_seasons (id, shop_id, product_id, name_fi, name_en, start_date, end_date, created_at, updated_at)
      VALUES ('straw-late', 'shop-main', 'straw', 'Kesä', 'Summer', '2027-07-01', '2027-07-20', '${now}', '${now}'); END`);
    const interrupted = await applySeasonMapping(database, plan, "owner");
    expect(interrupted.results.map((group) => group.state)).toEqual(["APPLIED", "NOT_RUN"]);
    expect(interrupted.stopped).toMatchObject({ code: "STALE_VERSION", detail: [{ kind: "WINDOW_NOT_REVIEWED", id: "straw-late" }] });

    const resumed = await applySeasonMapping(database, { ...plan, leftOut: ["straw-late"] }, "owner");
    expect(resumed.results.map((group) => group.state)).toEqual(["ALREADY_APPLIED", "APPLIED"]);
    expect(resumed.after.counts).toMatchObject({ mapped: 4, unmapped: 1 });
  });

  it("never moves a window out of its season or into an archived one", async () => {
    const season = { shopId: SHOP, nameFi: "Kesä", nameEn: "Summer", startDate: "2027-07-01", endDate: "2027-09-30", status: "COMPLETED" as const, createdAt: now, updatedAt: now };
    await database.insert(seasons).values([{ ...season, id: "taken" }, { ...season, id: "closed", archivedAt: now }]);
    await database.update(harvestSeasons).set({ sharedSeasonId: "taken" }).where(eq(harvestSeasons.id, "rasp-1"));
    const before = await everything();
    const result = await applySeasonMapping(database, {
      shopId: SHOP,
      groups: [
        { action: "MAP", confirmed: true, season: { id: "closed", version: 1 }, windows: [{ id: "rasp-2", version: 1 }] },
        { action: "MAP", confirmed: true, season: { id: "new", create: { nameFi: "Uusi", nameEn: "New", startDate: "2027-07-01", endDate: "2027-08-31", status: "ACTIVE" } }, windows: [{ id: "rasp-1", version: 1 }] },
      ],
      leftOut: ["blue-1", "blue-2"],
    }, "owner");
    expect(result.results.map((group) => group.conflicts.map((conflict) => conflict.code))).toEqual([["SEASON_ARCHIVED"], ["WINDOW_ALREADY_MAPPED"]]);
    expect(await everything()).toEqual(before);
  });
});

describe("season-mapping operator script", () => {
  it("previews to a new file, applies as a real staff user, and writes the undo plan", { timeout: 60_000 }, async () => {
    const run = (...args: string[]) => spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/season-mapping.ts", ...args], {
      encoding: "utf8", env: { ...process.env, NODE_ENV: "test", RELEASE_PREFLIGHT: "", TURSO_DATABASE_URL: databaseUrl, SHOP_ID: SHOP },
    });
    const folder = mkdtempSync(join(directory, "plan-"));
    const planFile = join(folder, "plan.json");

    const preview = run("--preview", `--write-plan=${planFile}`);
    expect(preview.stderr).toBe("");
    expect(JSON.parse(preview.stdout)).toMatchObject({ mode: "preview", shopId: SHOP, counts: { before: { unmapped: 4 } } });
    expect(run("--preview", `--write-plan=${planFile}`).status).not.toBe(0);

    writeFileSync(planFile, JSON.stringify(confirm(JSON.parse(readFileSync(planFile, "utf8")))));
    expect(run("--apply", `--plan=${planFile}`).status).not.toBe(0);
    expect(run("--apply", `--plan=${planFile}`, "--actor=nobody@example.com").status).not.toBe(0);
    expect((await windowRows()).every((row) => row.sharedSeasonId === null)).toBe(true);

    const applied = run("--apply", `--plan=${planFile}`, "--actor=owner@example.com");
    expect(applied.status).toBe(0);
    expect(JSON.parse(applied.stdout)).toMatchObject({ mode: "apply", after: { counts: { unmapped: 0 } } });
    const undoFile = readdirSync(folder).find((name) => name.includes(".undo-"))!;
    expect(JSON.parse(readFileSync(join(folder, undoFile), "utf8")).groups).toHaveLength(2);
    expect((await database.select().from(auditEntries)).every((entry) => entry.actor === "owner")).toBe(true);
  });
});
