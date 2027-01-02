import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET } from "@/app/api/admin/reports/[report]/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, orders, packages, pageVisitCounts, products, seasons, shops, userPermissions } from "@/db/schema";
import { submitOrder } from "@/domain/orders";
import { getVisitsReport, visitsCsv } from "@/domain/visits-report";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-visits-report-"));
let database: Database;
let close: () => void;
let cases = 0;

const shop = (id: string) => ({ id, slug: id, nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", visitCountingEnabled: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test" });
const berry = (id: string, nameEn: string, sortOrder: number, shopId = "shop-main") => ({ id, shopId, code: id, slug: id, nameFi: nameEn, nameEn, descriptionFi: "", descriptionEn: "", availableFrom: "2027-01-01", availableThrough: "2099-12-31", sortOrder });
type Count = typeof pageVisitCounts.$inferInsert;
const count = (day: string, page: Count["page"], source: Count["source"], visits: number, productId = "", shopId = "shop-main") => database.insert(pageVisitCounts).values({ shopId, day, page, source, productId, visits });
/** An order and its line in the history, as the intake writes them. */
async function reserve(id: string, madeAt: string, { productId = "bilberry", actor = "public", shopId = "shop-main", ...more }: Partial<typeof orders.$inferInsert> & { actor?: string } = {}) {
  await database.insert(orders).values({ id, shopId, publicReference: id, idempotencyKey: id, productId, packageId: `${productId}-1`, productNameFi: "Marja", productNameEn: "Berry", packageLabelFi: "1 L", packageLabelEn: "1 L", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, fulfillmentDate: "2027-09-01", fulfillmentMethod: "PICKUP", customerName: "Test", locale: "fi", status: "NEW", createdAt: madeAt, updatedAt: madeAt, ...more });
  await database.insert(auditEntries).values({ id: `audit-${id}`, shopId, actor, action: "order.created", entityType: "order", entityId: id, detailsJson: "{}", createdAt: madeAt });
}

/** Count visits is turned on or off, as Settings writes it. */
let turns = 0;
const turn = (on: boolean, at: string, shopId = "shop-main") => database.insert(auditEntries).values({ id: `switch-${++turns}`, shopId, actor: "user-1", action: "shop.settings_updated", entityType: "shop", entityId: shopId, detailsJson: JSON.stringify({ before: { visitCountingEnabled: !on }, after: { visitCountingEnabled: on } }), createdAt: at });

beforeEach(async () => {
  Object.assign(process.env, { TURSO_DATABASE_URL: `file:${join(directory, `${++cases}.db`)}`, SHOP_ID: "shop-main" });
  resetEnvForTests(); resetDatabaseForTests();
  ({ database, close } = createDatabaseConnection(process.env.TURSO_DATABASE_URL!));
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([shop("shop-other"), shop("shop-main")]);
  await database.insert(products).values([berry("bilberry", "Bilberry", 1), berry("lingonberry", "Lingonberry", 2), berry("elsewhere", "Elsewhere", 1, "shop-other")]);
  await database.insert(packages).values(["bilberry", "lingonberry", "elsewhere"].map((productId) => ({ id: `${productId}-1`, shopId: productId === "elsewhere" ? "shop-other" : "shop-main", productId, labelFi: "1 L", labelEn: "1 L", volumeMl: 1000, priceCents: 1000 })));
});
afterEach(() => { close(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const week = { from: "2027-08-03", to: "2027-08-09" };

describe("the visits report", () => {
  it("adds up openings by day, page, source and berry, with the reservations of the same days beside them", async () => {
    await turn(true, "2027-07-01T09:00:00.000Z");
    await count("2027-07-01", "HOME", "UNKNOWN", 1);
    // The seven days before, and one day too early.
    await count("2027-07-26", "HOME", "SMS", 500);
    await count("2027-07-27", "HOME", "SMS", 4);
    await count("2027-08-02", "RESERVE", "SMS", 8, "bilberry");
    await reserve("too-early", "2027-07-26T10:00:00.000Z");
    await reserve("earlier", "2027-08-02T10:00:00.000Z");
    await count("2027-08-03", "HOME", "FACEBOOK", 30);
    await count("2027-08-03", "RESERVE", "INSIDE", 12, "bilberry");
    await count("2027-08-05", "RESERVE", "WHATSAPP", 5, "lingonberry");
    await count("2027-08-05", "RESERVE", "INSIDE", 3);
    await count("2027-08-10", "HOME", "FACEBOOK", 99);
    await reserve("a", "2027-08-03T10:00:00.000Z");
    // Made is made: a cancelled and an archived one count too.
    await reserve("b", "2027-08-04T10:00:00.000Z", { status: "CANCELLED_BY_CUSTOMER", archived: true });
    await reserve("c", "2027-08-05T10:00:00.000Z", { productId: "lingonberry" });

    const { meta, visits, comparison } = await getVisitsReport(database, week);
    expect(meta).toMatchObject({ ...week, season: null, groupBy: "day", timezone: "Europe/Helsinki" });
    expect(visits).toEqual({
      counting: true, firstDay: "2027-07-01", lastDay: "2027-08-10", startedOn: "2027-07-01", whole: true,
      openings: 50, reservePageOpenings: 20, reservations: 3, reservationsPer100: 15,
      timeline: [{ date: "2027-08-03", openings: 42 }, { date: "2027-08-04", openings: 0 }, { date: "2027-08-05", openings: 8 }],
      byPage: [{ page: "HOME", openings: 30 }, { page: "RESERVE", openings: 20 }],
      // Going on inside the shop is not an arrival.
      bySource: [{ source: "FACEBOOK", openings: 30 }, { source: "WHATSAPP", openings: 5 }],
      byBerry: [{ productId: "bilberry", name: "Bilberry", openings: 12, reservations: 2 }, { productId: "lingonberry", name: "Lingonberry", openings: 5, reservations: 1 }],
      withoutBerry: 3,
    });
    expect(comparison).toEqual({ from: "2027-07-27", to: "2027-08-02", openings: 12, reservePageOpenings: 8, reservations: 1 });
    expect((await getVisitsReport(database, { ...week, groupBy: "month" })).visits.timeline).toEqual([{ date: "2027-08", openings: 50 }]);
  });

  it("counts a reservation on the shop's day it was made, around midnight", async () => {
    await count("2027-08-03", "HOME", "UNKNOWN", 1);
    // Midnight in Finland is 21.00 UTC in summer.
    await reserve("before", "2027-08-02T20:59:59.999Z");
    await reserve("first", "2027-08-02T21:00:00.000Z");
    await reserve("last", "2027-08-09T20:59:59.999Z");
    await reserve("after", "2027-08-09T21:00:00.000Z");
    expect((await getVisitsReport(database, week)).visits).toMatchObject({ reservations: 2 });
    const { csv } = await visitsCsv(database, week);
    expect(csv.split("\n").slice(1).map((row) => row.split(",")[0])).toEqual(['"2027-08-03"', '"2027-08-09"']);
  });

  describe("[REP-10] Visits count only reservations that customers made on the reservation page, not orders by staff or from the chat", () => {
    it("counts only what customers reserved themselves, not what staff added with the source Website", async () => {
      await reserve("own", "2027-08-04T10:00:00.000Z");
      await reserve("typed", "2027-08-04T10:00:00.000Z", { actor: "user-1", orderSource: "WEBSITE" });
      expect((await getVisitsReport(database, week)).visits.reservations).toBe(1);
    });

    it("leaves out orders from the website chat, everywhere (#1210)", async () => {
      await turn(true, "2027-07-01T09:00:00.000Z");
      await count("2027-07-01", "HOME", "UNKNOWN", 1);
      await count("2027-08-04", "RESERVE", "SMS", 10, "bilberry");
      for (const [id, madeAt] of [["page", "2027-08-04T10:00:00.000Z"], ["page-before", "2027-07-30T10:00:00.000Z"]]) {
        await reserve(id, madeAt);
        await reserve(`${id}-chat`, madeAt, { entryPoint: "CHAT" });
      }
      const { visits, comparison } = await getVisitsReport(database, week);
      expect([visits.reservations, visits.reservationsPer100, visits.byBerry[0].reservations, comparison!.reservations]).toEqual([1, 10, 1, 1]);
      const [header, ...rows] = (await visitsCsv(database, week)).csv.split("\n").map((row) => row.split(","));
      const column = header.findIndex((name) => /reservations/i.test(name));
      expect(rows.map((row) => row[column].replaceAll('"', ""))).toEqual(["1"]);
    });
  });

  it("knows a reservation that the web shop really made", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10); const to = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    await database.insert(availability).values({ id: "day", shopId: "shop-main", productId: "bilberry", businessDate: day, capacityMl: 10000, reservedMl: 0, updatedAt: `${today}T00:00:00.000Z` });
    await submitOrder(database, { idempotencyKey: "11111111-1111-4111-8111-111111111111", locale: "fi", productId: "bilberry", packageId: "bilberry-1", quantity: 1, fulfillmentDate: day, fulfillmentMethod: "PICKUP", customerName: "Testi Asiakas", mobile: "+358401234567" });
    expect((await getVisitsReport(database, { from, to })).visits.byBerry).toEqual([{ productId: "bilberry", name: "Bilberry", openings: 0, reservations: 1 }]);
  });

  it("stays inside its shop", async () => {
    await count("2027-07-01", "HOME", "UNKNOWN", 5, "", "shop-other");
    await count("2027-08-04", "RESERVE", "SMS", 7, "elsewhere", "shop-other");
    await reserve("theirs", "2027-08-04T10:00:00.000Z", { shopId: "shop-other", productId: "elsewhere" });
    expect((await getVisitsReport(database, week)).visits).toMatchObject({ firstDay: null, lastDay: null, openings: 0, reservations: 0, byBerry: [], bySource: [], byPage: [] });
  });

  it("keeps the totals of a berry that was deleted", async () => {
    await count("2027-08-04", "RESERVE", "SMS", 7, "gone");
    await count("2027-08-04", "RESERVE", "SMS", 2, "gone-too");
    expect((await getVisitsReport(database, week)).visits.byBerry).toEqual([{ productId: "deleted", name: "Deleted berry", openings: 9, reservations: 0 }]);
  });

  it("covers the days of a season, without a comparison", async () => {
    await database.insert(seasons).values({ id: "s27", shopId: "shop-main", nameFi: "Kesä", nameEn: "Summer", startDate: "2027-08-01", endDate: "2027-08-04", createdAt: "2027-01-01T00:00:00.000Z", updatedAt: "2027-01-01T00:00:00.000Z" });
    await turn(true, "2027-05-01T09:00:00.000Z");
    await count("2027-08-04", "HOME", "SMS", 4);
    await count("2027-08-05", "HOME", "SMS", 8);
    const report = await getVisitsReport(database, { ...week, sharedSeasonId: "s27" });
    expect(report.meta).toMatchObject({ from: "2027-08-01", to: "2027-08-04", season: { id: "s27", nameEn: "Summer" } });
    expect(report.visits.openings).toBe(4);
    expect(report).not.toHaveProperty("comparison");
    await expect(getVisitsReport(database, { ...week, sharedSeasonId: "none" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("days that were not counted", () => {
  const report = async (from: string, to: string) => { const { visits: { whole, reservationsPer100 }, comparison } = await getVisitsReport(database, { from, to }); return { whole, reservationsPer100, compared: Boolean(comparison) }; };
  const partly = { whole: false, reservationsPer100: null, compared: false };

  beforeEach(async () => {
    // 00.30 on 3 August in Finland. Only the hours after the switch were counted that day.
    await turn(true, "2027-08-02T21:30:00.000Z");
    await count("2027-08-04", "RESERVE", "SMS", 10);
    await count("2027-08-20", "RESERVE", "SMS", 10);
    await reserve("a", "2027-08-04T10:00:00.000Z");
  });

  it("gives no share and no comparison for a period in which counting started", async () => {
    expect(await report("2027-08-03", "2027-08-09")).toEqual(partly);
    expect(await report("2027-07-01", "2027-07-31")).toEqual(partly);
    expect(await report("2027-08-04", "2027-08-09")).toEqual({ whole: true, reservationsPer100: 10, compared: false });
    expect(await report("2027-08-06", "2027-08-07")).toEqual({ whole: true, reservationsPer100: null, compared: true });
  });

  it("nor for one in which it stopped, or was off for a while", async () => {
    await turn(false, "2027-08-10T09:00:00.000Z");
    expect(await report("2027-08-04", "2027-08-09")).toMatchObject({ whole: true });
    expect(await report("2027-08-04", "2027-08-10")).toEqual(partly);
    expect(await report("2027-08-11", "2027-08-12")).toEqual(partly);
    await turn(true, "2027-08-15T09:00:00.000Z");
    expect(await report("2027-08-04", "2027-08-20")).toEqual(partly);
    expect(await report("2027-08-11", "2027-08-12")).toEqual(partly);
    expect(await report("2027-08-16", "2027-08-20")).toEqual({ whole: true, reservationsPer100: 0, compared: false });
    expect((await getVisitsReport(database, { from: "2027-08-04", to: "2027-08-20" })).visits.startedOn).toBe("2027-08-15");
  });

  it("does not look at the switch of another shop, or at other settings", async () => {
    await turn(false, "2027-08-05T09:00:00.000Z", "shop-other");
    await database.insert(auditEntries).values({ id: "name", shopId: "shop-main", actor: "user-1", action: "shop.settings_updated", entityType: "shop", entityId: "shop-main", detailsJson: '{"after":{"nameEn":"New"}}', createdAt: "2027-08-05T09:00:00.000Z" });
    expect(await report("2027-08-04", "2027-08-09")).toMatchObject({ whole: true });
  });
});

describe("the file", () => {
  it("has a header row, one row for each day with something, and no formulas", async () => {
    await database.insert(products).values(berry("trick", '=HYPERLINK("x")', 3));
    await count("2027-08-03", "HOME", "FACEBOOK", 30);
    await count("2027-08-03", "RESERVE", "INSIDE", 12, "trick");
    await reserve("a", "2027-08-05T10:00:00.000Z");
    const { csv } = await visitsCsv(database, week);
    const [header, ...rows] = csv.split("\n").map((row) => row.slice(1, -1).split('","'));
    expect(rows).toHaveLength(2);
    const of = (row: string[]) => Object.fromEntries(header.map((name, index) => [name, row[index]]).filter(([, value]) => value !== "0"));
    expect(of(rows[0])).toEqual({ Date: "2027-08-03", "Page openings": "42", "Page: Home": "30", "Page: Reserve": "12", "From: Facebook": "30", "From: Another page of the shop": "12", 'Reservation page: =HYPERLINK(""x"")': "12" });
    expect(of(rows[1])).toEqual({ Date: "2027-08-05", "Web shop reservations": "1", "Reserved: Bilberry": "1" });
  });

  it("has only the header row when there is nothing", async () => {
    const { csv } = await visitsCsv(database, week);
    expect(csv.split("\n")).toHaveLength(1);
    expect(csv).toMatch(/^"Date","Page openings",/);
  });
});

describe("GET /api/admin/reports/visits", () => {
  const get = (query: string, cookie = "") => GET(new Request(`http://localhost/api/admin/reports/visits?${query}`, { headers: { cookie } }), { params: Promise.resolve({ report: "visits" }) });
  const days = "from=2027-08-03&to=2027-08-09";
  const signIn = async () => (await provisionAuthenticatedTestUser(database, { id: "reader", shopId: "shop-main", role: "CONTENT_CREATOR", email: "reader@example.test", password: "Disposable-test-password-1253!" })).headers.get("cookie")!;

  const allow = () => database.insert(userPermissions).values({ id: "allow", shopId: "shop-main", userId: "reader", permission: "reports.sales.read", granted: true, updatedAt: "2027-08-01T00:00:00.000Z" });

  it("needs a sign-in and the permission of the sales report", async () => {
    expect((await get(days)).status).toBe(401);
    const cookie = await signIn();
    for (const query of [days, `${days}&format=csv`]) expect((await get(query, cookie)).status).toBe(403);
    await allow();
    const response = await get(days, cookie);
    expect(response.status).toBe(200);
    expect(Object.keys((await response.json()).data)).toEqual(["meta", "visits"]);
    const file = await get(`${days}&format=csv`, cookie);
    expect(file.headers.get("content-disposition")).toBe('attachment; filename="metsanilo-visits-2027-08-03-2027-08-09.csv"');
    expect(await file.text()).toMatch(/^"Date",/);
  });

  it("refuses wrong dates", async () => {
    const cookie = await signIn();
    await allow();
    for (const [query, field] of [["from=2027-02-29&to=2027-03-01", "from"], ["from=2027-08-09&to=2027-08-03", "to"], [`${days}&groupBy=year`, "groupBy"]]) {
      const response = await get(query, cookie);
      expect(response.status).toBe(422);
      expect((await response.json()).fieldErrors).toHaveProperty(field);
    }
    expect((await get("sharedSeasonId=none", cookie)).status).toBe(404);
  });
});
