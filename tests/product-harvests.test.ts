import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { asc, eq } from "drizzle-orm";
import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, packages, products, seasons, shops } from "@/db/schema";
import { getPublicCatalog } from "@/domain/availability";
import { createProduct, listManagerProducts, updateProduct } from "@/domain/products";
import { syncProductLegacyWindow } from "@/domain/seasons";
import { resetEnvForTests } from "@/lib/env";

// #485: product groups, sale dates and edits when a product has several harvests.
const directory = mkdtempSync(join(tmpdir(), "metsanilo-product-harvests-"));
const now = "2027-01-01T00:00:00.000Z";
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;

const product = (id: string, sortOrder: number, values: Partial<typeof products.$inferInsert> = {}) => ({ id, shopId: "shop-main", code: id.toUpperCase(), slug: id, nameFi: id, nameEn: id, descriptionFi: "", descriptionEn: "", availableFrom: "2027-07-01", availableThrough: "2027-07-31", active: true, showOnHomepage: true, showOnReserve: true, sortOrder, ...values });
const harvest = (id: string, productId: string, startDate: string, endDate: string, values: Partial<typeof harvestSeasons.$inferInsert> = {}) => ({ id, shopId: "shop-main", productId, sharedSeasonId: "year", nameFi: id, nameEn: id, startDate, endDate, status: "ACTIVE" as const, createdAt: now, updatedAt: now, ...values });
const season = (id: string, values: Partial<typeof seasons.$inferInsert> = {}) => ({ id, shopId: "shop-main", nameFi: id, nameEn: id, startDate: "2027-06-01", endDate: "2027-10-31", status: "ACTIVE" as const, createdAt: now, updatedAt: now, ...values });
const day = (id: string, productId: string, seasonId: string, businessDate: string, reservedMl = 0) => ({ id, shopId: "shop-main", productId, seasonId, businessDate, capacityMl: 20_000, reservedMl, updatedAt: now });

function enforce(value: boolean) {
  process.env.SHARED_SEASONS_ENFORCED = String(value);
  resetEnvForTests();
}
function setToday(date: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${date}T09:00:00.000Z`));
}

beforeEach(async () => {
  testNumber += 1;
  const url = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-main";
  enforce(true);
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "", pickupInstructionsEn: "" });
  await database.insert(seasons).values([season("year"), season("autumn"), season("pending", { status: "UPCOMING" }), season("paused", { status: "PAUSED" }), season("done", { status: "COMPLETED" })]);
  await database.insert(products).values([
    product("two-harvests", 1), product("own-pause", 2), product("parent-pause", 3), product("pending", 4), product("unassigned", 5),
    product("unmapped", 6), product("season-done", 7), product("inactive", 8, { active: false }),
  ]);
  await database.insert(harvestSeasons).values([
    harvest("july", "two-harvests", "2027-07-01", "2027-07-31"),
    harvest("september", "two-harvests", "2027-09-01", "2027-09-30", { sharedSeasonId: "autumn" }),
    harvest("own-pause-h", "own-pause", "2027-07-01", "2027-07-31", { status: "PAUSED" }),
    harvest("parent-pause-h", "parent-pause", "2027-07-01", "2027-07-31", { sharedSeasonId: "paused" }),
    harvest("pending-h", "pending", "2027-07-01", "2027-07-31", { sharedSeasonId: "pending" }),
    harvest("unmapped-h", "unmapped", "2027-07-01", "2027-07-31", { sharedSeasonId: null }),
    harvest("done-h", "season-done", "2027-07-01", "2027-07-31", { sharedSeasonId: "done" }),
    harvest("inactive-h", "inactive", "2027-07-01", "2027-07-31"),
  ]);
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

const states = async () => Object.fromEntries((await listManagerProducts(database)).map((row) => [row.product.id, row.sales.state]));

describe("product groups", () => {
  it("puts every product in one group from its current or next harvest and its season", async () => {
    setToday("2027-07-15");
    expect(await states()).toEqual({
      "two-harvests": "IN_SEASON", "own-pause": "PAUSED", "parent-pause": "PAUSED", pending: "UPCOMING", unassigned: "NO_HARVEST",
      unmapped: "NO_HARVEST", "season-done": "NO_HARVEST", inactive: "ARCHIVED",
    });
  });

  it.each([
    ["2027-06-30", "UPCOMING", 2], ["2027-07-01", "IN_SEASON", 2], ["2027-07-31", "IN_SEASON", 2],
    ["2027-08-15", "UPCOMING", 1], ["2027-09-01", "IN_SEASON", 1], ["2027-10-01", "NO_HARVEST", 0],
  ])("follows July and September harvests with an August gap on %s", async (date, state, windows) => {
    setToday(date);
    const [row] = await listManagerProducts(database, ["two-harvests"]);
    expect(row.sales.state).toBe(state);
    expect(row.sales.windows).toHaveLength(windows);
  });

  it("follows the product's own sale dates while seasons do not control sales, except during a pause (#757)", async () => {
    enforce(false);
    setToday("2027-07-15");
    expect(await states()).toMatchObject({ "two-harvests": "IN_SEASON", "own-pause": "PAUSED", "parent-pause": "PAUSED", unassigned: "IN_SEASON", inactive: "ARCHIVED" });
    setToday("2027-08-15");
    expect(await states()).toMatchObject({ "two-harvests": "NO_HARVEST", unassigned: "NO_HARVEST" });
  });
});

describe("what customers see out of season (#1066)", () => {
  const berries = ["two-harvests", "own-pause", "parent-pause", "pending", "unassigned", "season-done"];
  /** The products on the public pages; the admin must say the same about each. */
  async function shown() {
    const seen = new Set((await getPublicCatalog(database))!.rows.map((row) => row.product.id));
    for (const { product, sales } of await listManagerProducts(database, berries)) expect(sales.hiddenOffSeason, product.id).toBe(!seen.has(product.id));
    return berries.filter((id) => seen.has(id));
  }
  beforeEach(async () => {
    await database.insert(packages).values(berries.map((id) => ({ id: `${id}-pack`, shopId: "shop-main", productId: id, labelFi: "5 l", labelEn: "5 l", volumeMl: 5_000, priceCents: 1_000 })));
  });
  const hide = () => database.update(products).set({ offSeasonDisplay: "HIDE" });

  it.each([true, false])("keeps showing every product by default (enforced: %s)", async (enforced) => {
    enforce(enforced);
    for (const date of ["2027-01-15", "2027-07-15", "2027-12-15"]) {
      setToday(date);
      expect(await shown()).toEqual(berries);
    }
  });

  it("[CAT-10] Out of season, a berry stays in the shop or is hidden, as the manager chose", async () => {
    setToday("2027-10-01");
    expect(await shown()).toEqual(berries);
    await hide();
    // Nobody has to do anything when a season starts or ends.
    setToday("2027-07-15");
    // No litres are planned: a product in season stays, and so does a paused one.
    expect(await shown()).toEqual(["two-harvests", "own-pause", "parent-pause"]);
    setToday("2027-10-01");
    expect(await shown()).toEqual([]);
  });

  it.each([
    ["ACTIVE", "ACTIVE", true], ["UPCOMING", "ACTIVE", false], ["ACTIVE", "UPCOMING", false], ["UPCOMING", "PAUSED", false], ["PAUSED", "UPCOMING", false],
  ] as const)("between two harvests, with the next one %s in a season %s, shows: %s", async (status, parent, visible) => {
    await hide();
    await database.update(harvestSeasons).set({ status }).where(eq(harvestSeasons.id, "september"));
    await database.update(seasons).set({ status: parent }).where(eq(seasons.id, "autumn"));
    setToday("2027-07-31");
    expect(await shown()).toContain("two-harvests");
    setToday("2027-08-01");
    expect((await shown()).includes("two-harvests")).toBe(visible);
  });

  it("follows the product's own sale dates, and then its next active harvest, while seasons do not control sales", async () => {
    enforce(false);
    await hide();
    // Before its first day a harvest shows its product only once it is started with its season; without a harvest the own dates decide.
    setToday("2027-06-15");
    expect(await shown()).toEqual(["two-harvests", "own-pause", "parent-pause", "unassigned"]);
    // On the sale dates themselves the product can be ordered, whatever its harvest says.
    setToday("2027-07-31");
    expect(await shown()).toEqual(berries);
    // Nobody saved a harvest since July, so the product still has July's dates.
    setToday("2027-08-01");
    expect(await shown()).toEqual(["two-harvests"]);
    await database.update(harvestSeasons).set({ status: "UPCOMING" }).where(eq(harvestSeasons.id, "september"));
    expect(await shown()).toEqual([]);
  });

  it.each([["UPCOMING", "ACTIVE"], ["ACTIVE", "UPCOMING"], ["UPCOMING", "PAUSED"]] as const)("stays hidden when staff save the next harvest %s in a season %s, which moves its sale dates there", async (status, parent) => {
    enforce(false);
    await hide();
    setToday("2027-08-01");
    await database.update(harvestSeasons).set({ status }).where(eq(harvestSeasons.id, "september"));
    await database.update(seasons).set({ status: parent }).where(eq(seasons.id, "autumn"));
    await syncProductLegacyWindow(database, "two-harvests");
    expect((await database.query.products.findFirst({ where: eq(products.id, "two-harvests") }))).toMatchObject({ availableFrom: "2027-09-01", availableThrough: "2027-09-30" });
    expect(await shown()).not.toContain("two-harvests");
    await database.update(harvestSeasons).set({ status: "ACTIVE" }).where(eq(harvestSeasons.id, "september"));
    await database.update(seasons).set({ status: "ACTIVE" }).where(eq(seasons.id, "autumn"));
    expect(await shown()).toContain("two-harvests");
  });

  it("shows a started harvest without a season ahead of its first day only while seasons do not control sales", async () => {
    await hide();
    setToday("2027-06-15");
    await database.update(harvestSeasons).set({ sharedSeasonId: null }).where(eq(harvestSeasons.productId, "two-harvests"));
    expect(await shown()).not.toContain("two-harvests");
    enforce(false);
    expect(await shown()).toContain("two-harvests");
    await database.update(harvestSeasons).set({ status: "UPCOMING" }).where(eq(harvestSeasons.productId, "two-harvests"));
    expect(await shown()).not.toContain("two-harvests");
  });

  it("never shows a product on a page whose own box is off", async () => {
    setToday("2027-07-15");
    await hide();
    await database.update(products).set({ showOnHomepage: false, showOnReserve: false }).where(eq(products.id, "two-harvests"));
    await database.update(products).set({ showOnReserve: false }).where(eq(products.id, "own-pause"));
    const rows = (await getPublicCatalog(database))!.rows.map((row) => row.product);
    expect(rows.map(({ id }) => id)).not.toContain("two-harvests");
    expect(rows.find(({ id }) => id === "own-pause")).toMatchObject({ showOnHomepage: true, showOnReserve: false });
  });

  it("saves the choice with the change in the audit log, and refuses one somebody else changed", async () => {
    const save = (value: "SHOW" | "HIDE", expected: "SHOW" | "HIDE") => updateProduct(database, "pending", { offSeasonDisplay: value }, "admin", undefined, { offSeasonDisplay: expected });
    expect((await save("HIDE", "SHOW")).product.offSeasonDisplay).toBe("HIDE");
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.entityId, "pending"));
    expect(JSON.parse(entry.detailsJson)).toMatchObject({ changedFields: ["offSeasonDisplay"], before: { offSeasonDisplay: "SHOW" }, after: { offSeasonDisplay: "HIDE" } });
    await expect(save("SHOW", "SHOW")).rejects.toMatchObject({ code: "STALE_VERSION", status: 409 });
    // An edit that leaves it out keeps it.
    expect((await updateProduct(database, "pending", { nameEn: "Renamed" }, "admin")).product.offSeasonDisplay).toBe("HIDE");
    await expect(updateProduct(database, "pending", { offSeasonDisplay: "SHOW" }, "admin", { canEditCopy: true, canEditProduct: false })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
  });
});

describe("product edits and harvests", () => {
  const rows = () => database.select().from(availability).orderBy(asc(availability.id));

  it.each([true, false])("leaves every harvest day alone when a product is renamed (enforced: %s)", async (enforced) => {
    enforce(enforced);
    await database.insert(availability).values([day("jul", "two-harvests", "july", "2027-07-10"), day("sep", "two-harvests", "september", "2027-09-10"), day("sep-reserved", "two-harvests", "september", "2027-09-11", 5_000)]);
    const before = { rows: await rows(), harvests: await database.select().from(harvestSeasons).orderBy(asc(harvestSeasons.id)) };

    const { product: saved } = await updateProduct(database, "two-harvests", { ...product("two-harvests", 1), nameEn: "Renamed" }, "admin");

    expect(saved.nameEn).toBe("Renamed");
    expect({ rows: await rows(), harvests: await database.select().from(harvestSeasons).orderBy(asc(harvestSeasons.id)) }).toEqual(before);
  });

  it("keeps sale dates read-only once a product has a harvest, and saves edits that leave them out", async () => {
    enforce(false);
    const { availableFrom, availableThrough, ...withoutDates } = product("two-harvests", 1);
    await expect(updateProduct(database, "two-harvests", { ...withoutDates, availableFrom, availableThrough: "2027-09-30" }, "admin")).rejects.toMatchObject({ code: "PRODUCT_DATES_MANAGED", status: 409 });
    expect((await updateProduct(database, "two-harvests", { ...withoutDates, showOnReserve: false }, "admin")).product).toMatchObject({ availableFrom, availableThrough, showOnReserve: false });

    // Without a harvest, or with only archived ones, the product's own dates are all it has before the cutover.
    await database.update(harvestSeasons).set({ archivedAt: now }).where(eq(harvestSeasons.id, "own-pause-h"));
    for (const id of ["unassigned", "own-pause"]) {
      expect(await updateProduct(database, id, { ...product(id, 1), availableThrough: "2027-08-15" }, "admin")).toMatchObject({ product: { availableThrough: "2027-08-15" }, sales: { datesEditable: true } });
    }
    enforce(true);
    await expect(updateProduct(database, "unassigned", product("unassigned", 5), "admin")).rejects.toMatchObject({ code: "PRODUCT_DATES_MANAGED" });
  });

  it.each([true, false])("creates a product without sale dates that cannot sell before it has a harvest (enforced: %s)", async (enforced) => {
    setToday("2027-07-15");
    enforce(enforced);
    const input = { ...product("new-berry", 9), availableFrom: undefined, availableThrough: undefined };
    const created = await createProduct(database, { ...input, packages: [{ labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 4000, active: true }] }, "admin");
    expect(created).toMatchObject({ sales: { state: "NO_HARVEST", windows: [], datesEditable: !enforced }, selling: false });
    expect(created.gaps).toEqual(expect.arrayContaining(["HARVEST", "CAPACITY"]));
  });

  it("sells only with litres from today on in its own harvest, and never while paused", async () => {
    await database.insert(packages).values(["two-harvests", "parent-pause", "pending"].map((productId) => ({ id: `package-${productId}`, shopId: "shop-main", productId, labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000, isDefault: true })));
    await database.insert(availability).values([
      day("jul", "two-harvests", "july", "2027-07-10"), day("wrong", "two-harvests", "july", "2027-09-11"), { ...day("empty", "two-harvests", "september", "2027-09-12"), capacityMl: 0 },
      day("paused", "parent-pause", "parent-pause-h", "2027-07-10"), day("waiting", "pending", "pending-h", "2027-07-10"),
    ]);
    const harvestPart = async (id: string) => {
      const [row] = await listManagerProducts(database, [id]);
      return { gaps: row.gaps.filter((gap) => gap === "HARVEST" || gap === "CAPACITY"), selling: row.selling };
    };
    setToday("2027-07-05");
    expect(await harvestPart("two-harvests")).toEqual({ gaps: [], selling: true });
    // A pause is staff's own choice, so nothing is missing.
    expect(await harvestPart("parent-pause")).toEqual({ gaps: [], selling: false });
    // The harvest has begun, but its season was never activated.
    expect(await harvestPart("pending")).toEqual({ gaps: ["HARVEST"], selling: false });
    setToday("2027-06-20");
    expect(await harvestPart("pending")).toEqual({ gaps: [], selling: false });
    setToday("2027-07-11");
    expect(await harvestPart("two-harvests")).toEqual({ gaps: ["CAPACITY"], selling: false });
    await database.insert(availability).values(day("sep", "two-harvests", "september", "2027-09-10"));
    // Customers can already order for September, unless that harvest is not active yet.
    expect(await harvestPart("two-harvests")).toEqual({ gaps: [], selling: true });
    await database.update(harvestSeasons).set({ status: "UPCOMING" }).where(eq(harvestSeasons.id, "september"));
    expect(await harvestPart("two-harvests")).toEqual({ gaps: [], selling: false });
  });
});
