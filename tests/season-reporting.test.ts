import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, harvestSeasons, orderCustomerIdentityReviews, orderPayments, orders, packages, products, reviews, seasons, shops, userPermissions } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { GET as getReport } from "@/app/api/admin/reports/[report]/route";
import { GET as getReportFilters } from "@/app/api/admin/reports/filters/route";
import { GET as getOrders } from "@/app/api/admin/orders/route";
import { GET as getOrderFilters } from "@/app/api/admin/orders/filters/route";
import { GET as exportOrders } from "@/app/api/admin/orders/export/route";
import { GET as getQueue } from "@/app/api/admin/orders/queue/route";
import { GET as getSeason } from "@/app/api/admin/seasons/[id]/route";
import { GET as getProductSeason } from "@/app/api/admin/products/[id]/seasons/[seasonId]/route";
import { GET as getReviews } from "@/app/api/admin/reviews/route";
import { getManagerReviewDetail } from "@/domain/reviews";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #488: reports, order filters, season metrics and review context share one rule for which season an order counts towards.
const SHOP = "shop-main";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-season-reporting-test-"));
let database: Database;
let closeDatabase = () => {};
let cookie = "";
let testNumber = 0;
const now = "2027-01-01T00:00:00.000Z";

const request = (path: string, as = cookie) => new Request(`http://localhost/api/admin/${path}`, { headers: { cookie: as } });
async function data(response: Response) {
  expect(response.status).toBe(200);
  return (await response.json()).data;
}
const report = (key: string, query: string) => getReport(request(`reports/${key}?${query}`), { params: Promise.resolve({ report: key }) });
async function list(query: string) {
  const result = await data(await getOrders(request(`orders?page=1&pageSize=50&${query}`)));
  return { total: result.total, ids: result.items.map((order: { id: string }) => order.id).sort() };
}

type OrderValues = Partial<typeof orders.$inferInsert>;
function order(id: string, values: OrderValues = {}): typeof orders.$inferInsert {
  const productId = values.productId ?? "blue";
  return {
    id, shopId: SHOP, publicReference: id, idempotencyKey: id, productId, packageId: `package-${productId}`, seasonId: "blue-early",
    productNameFi: productId, productNameEn: productId, packageLabelFi: "1 l", packageLabelEn: "1 l", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, finalTotalCents: 1000,
    fulfillmentDate: "2027-07-10", fulfillmentMethod: "PICKUP", customerName: "Aino", locale: "fi", status: "PICKED_UP", createdAt: now, updatedAt: now, ...values,
  };
}

beforeEach(async () => {
  testNumber += 1;
  const url = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  for (const id of [SHOP, "shop-other"]) await database.insert(shops).values({ id, slug: id, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  for (const [id, shopId] of [["blue", SHOP], ["rasp", SHOP], ["foreign", "shop-other"]]) {
    await database.insert(products).values({ id, shopId, code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2027-06-01", availableThrough: "2027-09-30" });
    await database.insert(packages).values({ id: `package-${id}`, shopId, productId: id, labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
  }
  const season = (id: string, startDate: string, endDate: string, shopId = SHOP, archivedAt: string | null = null) => ({ id, shopId, nameFi: "Kausi", nameEn: "Season", startDate, endDate, archivedAt, createdAt: now, updatedAt: now });
  // Two seasons of one year with the same name whose dates overlap, so neither year nor date can tell them apart.
  await database.insert(seasons).values([season("early", "2027-06-01", "2027-08-15"), season("late", "2027-07-01", "2027-09-30"), season("empty", "2026-06-01", "2026-06-30", SHOP, now), season("foreign-season", "2027-06-01", "2027-09-30", "shop-other")]);
  const harvest = (id: string, productId: string, sharedSeasonId: string, startDate: string, endDate: string, targetVolumeMl: number | null) => ({ id, shopId: SHOP, productId, sharedSeasonId, nameFi: id, nameEn: id, startDate, endDate, targetVolumeMl, createdAt: now, updatedAt: now });
  await database.insert(harvestSeasons).values([
    harvest("blue-early", "blue", "early", "2027-07-01", "2027-07-31", 10000), harvest("rasp-early", "rasp", "early", "2027-07-01", "2027-07-31", null),
    harvest("blue-late", "blue", "late", "2027-08-01", "2027-08-31", 1000),
  ]);
  const day = (id: string, businessDate: string, seasonId: string | null, reservedMl: number) => ({ id, shopId: SHOP, productId: "blue", businessDate, seasonId, capacityMl: 20000, reservedMl, updatedAt: now });
  // A day left outside the harvest's dates and a day from before seasons belong to no season's capacity.
  await database.insert(availability).values([day("in", "2027-07-10", "blue-early", 1000), day("outside", "2027-08-20", "blue-early", 500), day("legacy", "2027-07-11", null, 300)]);
  await database.insert(orders).values([
    order("picked", { volumeMl: 5000 }),
    order("delivered", { productId: "rasp", seasonId: "rasp-early", status: "DELIVERED", volumeMl: 3000 }),
    order("linked", { seasonId: null, reportingAssignmentId: "blue-early", historicalEntry: true, archived: true, volumeMl: 2000 }),
    order("open", { status: "CONFIRMED" }),
    order("cancelled", { status: "CANCELLED" }), order("customer-cancelled", { status: "CANCELLED_BY_CUSTOMER" }), order("rejected", { status: "REJECTED" }),
    order("declined", { status: "CUSTOMER_DECLINED" }), order("no-show", { status: "NO_SHOW" }), order("refunded", { status: "REFUNDED" }),
    order("moved", { reportingAssignmentId: "blue-late", fulfillmentDate: "2027-08-02", volumeMl: 4000 }),
    order("unassigned", { seasonId: null, volumeMl: 700 }),
    order("other-shop", { shopId: "shop-other", productId: "foreign", seasonId: null }),
  ]);
  cookie = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "admin@example.com", password: "Valid!pass123", role: "ADMIN", id: "admin" })).headers.get("cookie")!;
});
afterEach(() => closeDatabase());
afterAll(() => {
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

const EARLY = ["cancelled", "customer-cancelled", "declined", "delivered", "linked", "no-show", "open", "picked", "refunded", "rejected"];

describe("reports for a season", () => {
  it("counts payments and refunds only of orders with the chosen outcome (#774)", async () => {
    const paid = (orderId: string, amountCents: number, kind: "PAYMENT" | "REFUND" = "PAYMENT") => ({ id: `${orderId}-${kind}`, shopId: SHOP, orderId, amountCents, kind, method: "CASH", recordedAt: "2027-07-10T09:00:00.000Z", actor: "admin" } as const);
    await database.insert(orderPayments).values([
      paid("picked", 1000), paid("picked", 300, "REFUND"), paid("delivered", 400), paid("delivered", 100, "REFUND"), paid("refunded", 700), paid("refunded", 700, "REFUND"),
      paid("moved", 5000), paid("unassigned", 60), { ...paid("other-shop", 9000), shopId: "shop-other" },
    ]);
    // By dates the money counts on its own day, so "moved", an order for August, is in it.
    const all = [7160, 1100, 5, 3], early = [2100, 1100, 3, 3], picked = [1000, 300, 1, 1], none = [0, 0, 0, 0];
    const dates = "from=2027-07-10&to=2027-07-10";
    // Total paid, total refunded, number of payments, number of refunds.
    for (const [query, expected] of [
      [dates, all], [`${dates}&outcome=PICKED_UP`, [6060, 300, 3, 1]], [`${dates}&outcome=DELIVERED`, [400, 100, 1, 1]], [`${dates}&outcome=REFUNDED`, [700, 700, 1, 1]], [`${dates}&outcome=NEW`, none],
      ["sharedSeasonId=early", early], ["sharedSeasonId=early&outcome=PICKED_UP", picked], ["sharedSeasonId=late&outcome=PICKED_UP", [5000, 0, 1, 0]],
      ["sharedSeasonId=early&outcome=DELIVERED&productId=rasp&method=PICKUP", [400, 100, 1, 1]], ["sharedSeasonId=early&outcome=DELIVERED&productId=blue", none],
    ] as const) {
      const { payments } = await data(await report("payments", query));
      expect([payments.recordedPaymentsCents, payments.refundsCents, payments.events.filter(({ kind }: { kind: string }) => kind === "PAYMENT").length, payments.refundCount], query).toEqual(expected);
      expect(payments.netCashCents, query).toBe(expected[0] - expected[1]);
      expect(payments.events, query).toHaveLength(expected[2] + expected[3]);
      const csv = (await (await report("payments", `${query}&format=csv`)).text()).trim().split("\n");
      expect(csv, query).toHaveLength(1 + payments.events.length);
    }
  });

  it("count exactly the season's orders, linked history included, whatever dates are sent, without a comparison", async () => {
    const early = await data(await report("sales", "sharedSeasonId=early&from=2027-08-02&to=2027-08-02"));
    expect(early.sales).toMatchObject({ fulfilledOrders: 4, fulfilledLitresMl: 11000 });
    expect(early.meta).toMatchObject({ from: "2027-06-01", to: "2027-08-15", season: { id: "early", nameEn: "Season" } });
    expect(early).not.toHaveProperty("comparison");
    expect((await data(await report("sales", "sharedSeasonId=late"))).sales).toMatchObject({ fulfilledOrders: 1, fulfilledLitresMl: 4000 });
    expect((await data(await report("sales", "sharedSeasonId=early&productId=rasp"))).sales.fulfilledLitresMl).toBe(3000);
    expect((await data(await report("sales", "sharedSeasonId=empty"))).sales).toMatchObject({ fulfilledOrders: 0, averageOrderValueCents: 0, timeline: [] });
    // Date reports keep their own rule.
    expect((await data(await report("sales", "from=2027-07-10&to=2027-07-10"))).sales.fulfilledLitresMl).toBe(11700);
  });

  it("count the season's own capacity days inside each harvest", async () => {
    const early = await data(await report("capacity", "sharedSeasonId=early"));
    expect(early.capacity).toMatchObject({ configuredMl: 20000, reservedMl: 1000, utilizationPercent: 5 });
    expect(early).not.toHaveProperty("comparison");
    expect((await data(await report("capacity", "sharedSeasonId=empty"))).capacity).toMatchObject({ rows: [], utilizationPercent: 0 });
    expect((await data(await report("capacity", "from=2027-07-01&to=2027-08-31"))).capacity.reservedMl).toBe(1800);
  });

  it("export the season, and refuse one this shop does not have", async () => {
    const csv = await report("sales", "sharedSeasonId=early&groupBy=month&format=csv");
    expect(csv.headers.get("content-disposition")).toContain("metsanilo-sales-season-2027-06-01-2027-08-15.csv");
    expect((await csv.text()).split("\n")[1]).toBe('"2027-07","4","11","30.00","0.00"');
    for (const id of ["foreign-season", "missing", "UNASSIGNED"]) expect((await report("sales", `sharedSeasonId=${id}`)).status).toBe(404);
  });

  it("offer this shop's seasons, newest first and archived ones too", async () => {
    expect((await data(await getReportFilters(request("reports/filters")))).seasons.map((season: { id: string }) => season.id)).toEqual(["late", "early", "empty"]);
  });
});

describe("season filter in Orders", () => {
  it("uses the reviewed link while seasonId keeps meaning the harvest an order was sold from", async () => {
    expect(await list("sharedSeasonId=early")).toEqual({ total: 10, ids: EARLY });
    expect(await list("sharedSeasonId=late")).toEqual({ total: 1, ids: ["moved"] });
    expect(await list("sharedSeasonId=UNASSIGNED")).toEqual({ total: 1, ids: ["unassigned"] });
    expect(await list("sharedSeasonId=foreign-season")).toEqual({ total: 0, ids: [] });
    expect(await list("seasonId=blue-early")).toEqual({ total: 9, ids: [...EARLY.filter((id) => id !== "linked" && id !== "delivered"), "moved"].sort() });
    expect(await list("sharedSeasonId=early&archived=false&status=FULFILLED")).toEqual({ total: 3, ids: ["delivered", "picked", "refunded"] });
  });

  it("applies before paging and totals, also past the last page", async () => {
    const page = await data(await getOrders(request("orders?page=2&pageSize=4&sharedSeasonId=early")));
    expect(page).toMatchObject({ total: 10, totalPages: 3, hasNextPage: true });
    expect(page.items).toHaveLength(4);
    expect(await data(await getOrders(request("orders?page=9&pageSize=4&sharedSeasonId=early")))).toMatchObject({ total: 10, items: [] });
  });

  it.each(["unpaid", "triage", "identityReview"])("narrows the %s view by product, harvest and season", async (view) => {
    if (view === "identityReview") {
      await database.insert(orders).values([order("rasp-open", { productId: "rasp", seasonId: "rasp-early", status: "CONFIRMED" }), order("late-open", { seasonId: "blue-late", status: "CONFIRMED", fulfillmentDate: "2027-08-02" })]);
      await database.insert(orderCustomerIdentityReviews).values(["open", "rasp-open", "late-open"].map((orderId) => ({ id: orderId, shopId: SHOP, orderId, reason: "CONFLICT", candidateIdsJson: "[]", createdAt: now })));
    }
    const all = await list(`${view}=true`);
    const productOf = (id: string) => ["delivered", "rasp-open"].includes(id) ? "rasp" : "blue";
    const rasp = all.ids.filter((id: string) => productOf(id) === "rasp");
    expect(rasp.length).toBeGreaterThan(0);
    expect(all.ids.length).toBeGreaterThan(rasp.length);
    expect(await list(`${view}=true&productId=rasp`)).toEqual({ total: rasp.length, ids: rasp });
    expect(await list(`${view}=true&seasonId=rasp-early`)).toEqual({ total: rasp.length, ids: rasp });
    const late = all.ids.filter((id: string) => id === "moved" || id === "late-open");
    expect(late.length).toBeGreaterThan(0);
    expect(await list(`${view}=true&sharedSeasonId=late`)).toEqual({ total: late.length, ids: late });
  });

  it("narrows the work queue only when asked", async () => {
    expect((await data(await getQueue(request("orders/queue")))).total).toBe(1);
    expect((await data(await getQueue(request("orders/queue?sharedSeasonId=early")))).picking.map((item: { id: string }) => item.id)).toEqual(["open"]);
    expect((await data(await getQueue(request("orders/queue?sharedSeasonId=late")))).total).toBe(0);
  });

  it("lists seasons for order readers without catalog access, and refuses others", async () => {
    const reader = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "reader@example.com", password: "Valid!pass123", role: "CONTENT_CREATOR", id: "reader" })).headers.get("cookie")!;
    expect((await getOrderFilters(request("orders/filters", ""))).status).toBe(401);
    expect((await getOrderFilters(request("orders/filters", reader))).status).toBe(403);
    await database.insert(userPermissions).values([["orders.read", true], ["catalog.product.read", false]].map(([permission, granted]) => ({ id: String(permission), shopId: SHOP, userId: "reader", permission: String(permission), granted: Boolean(granted), updatedAt: now })));
    expect((await data(await getOrderFilters(request("orders/filters", reader)))).seasons[1]).toEqual({ id: "early", nameFi: "Kausi", nameEn: "Season", startDate: "2027-06-01", endDate: "2027-08-15" });
  });
});

describe("orders CSV export", () => {
  async function exported(query: string, as = cookie) {
    const response = await exportOrders(request(`orders/export?${query}`, as));
    expect(response.status).toBe(200);
    const [header, ...rows] = (await response.text()).split("\n").map((line) => line.split(",").map((cell) => cell.replaceAll('"', "")));
    return { ids: rows.map((row) => row[0]), payment: Object.fromEntries(rows.map((row) => [row[0], row[header.indexOf("Payment Status")]])) };
  }
  async function listed(query: string, as = cookie) {
    return (await data(await getOrders(request(`orders?page=1&pageSize=100&${query}`, as)))).items.map((item: { id: string }) => item.id);
  }

  it.each([
    "archived=false", "archived=true", "q=no-show", "status=FULFILLED&sort=ref&direction=asc", "status=PICKED_UP,NO_SHOW", "productId=rasp", "sharedSeasonId=early&sort=status&direction=asc", "sharedSeasonId=UNASSIGNED",
    "historicalEntry=true", "from=2027-08-01&to=2027-08-31", "fulfillmentMethod=DELIVERY", "source=PHONE", "unpaid=true&productId=rasp", "triage=true", "identityReview=true",
  ])("holds the orders the list shows, in its order, for %s", async (query) => {
    await database.insert(orders).values(order("phone-delivery", { fulfillmentMethod: "DELIVERY", orderSource: "PHONE" }));
    expect((await exported(query)).ids).toEqual(await listed(query));
  });

  it("covers every page, ignores paging, and keeps to the selection when there is one", async () => {
    await database.insert(orders).values(Array.from({ length: 130 }, (_, index) => order(`bulk-${index}`, { status: "NEW", customerName: "Bulk" })));
    expect((await exported("q=Bulk&page=2&pageSize=10")).ids).toHaveLength(130);
    expect((await exported("ids=picked,linked&archived=false&q=Bulk")).ids.sort()).toEqual(["linked", "picked"]);
    expect((await exported("ids=other-shop")).ids).toEqual([]);
    expect((await exported("")).ids).not.toContain("other-shop");
    expect((await exportOrders(request("orders/export?sort=nonsense"))).status).toBe(422);
  });

  it("matches the list of staff without payment access and still states the true payment status", async () => {
    await database.insert(orderPayments).values({ id: "paid", shopId: SHOP, orderId: "picked", amountCents: 1000, method: "CASH", recordedAt: now, actor: "admin" } as const);
    const reader = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "exporter@example.com", password: "Valid!pass123", role: "CONTENT_CREATOR", id: "exporter" })).headers.get("cookie")!;
    await database.insert(userPermissions).values(["orders.read", "orders.export"].map((permission) => ({ id: permission, shopId: SHOP, userId: "exporter", permission, granted: true, updatedAt: now })));
    expect((await exported("triage=true", reader)).ids).toEqual(await listed("triage=true", reader));
    expect((await exported("status=FULFILLED", reader)).payment).toMatchObject({ picked: "PAID", delivered: "UNPAID" });
  });
});

describe("season and harvest metrics", () => {
  const season = async (id: string) => data(await getSeason(request(`seasons/${id}`), { params: Promise.resolve({ id }) }));

  it("separate reserved, ordered and fulfilled litres, and compare only harvests that have a target", async () => {
    const early = await season("early");
    const byId = Object.fromEntries(early.assignments.map((row: { id: string }) => [row.id, row]));
    expect(byId["blue-early"]).toMatchObject({ reservedVolumeMl: 1000, orderMetrics: { orderCount: 4, orderedVolumeMl: 9000, fulfilledVolumeMl: 8000 } });
    expect(byId["rasp-early"]).toMatchObject({ reservedVolumeMl: 0, orderMetrics: { orderCount: 1, orderedVolumeMl: 3000, fulfilledVolumeMl: 3000 } });
    expect(early.totals).toEqual({ harvestCount: 2, targetCount: 1, targetVolumeMl: 10000, reservedVolumeMl: 1000, orderMetrics: { orderCount: 5, orderedVolumeMl: 12000, fulfilledVolumeMl: 11000, fulfilledTowardsTargetMl: 8000 } });
    // The Sales report and the season page agree.
    expect((await data(await report("sales", "sharedSeasonId=early"))).sales.fulfilledLitresMl).toBe(early.totals.orderMetrics.fulfilledVolumeMl);
    expect((await season("late")).totals).toMatchObject({ targetVolumeMl: 1000, orderMetrics: { orderedVolumeMl: 4000, fulfilledTowardsTargetMl: 4000 } });
    expect((await season("empty")).totals).toMatchObject({ harvestCount: 0, targetCount: 0, targetVolumeMl: 0 });
  });

  it("match the product's own harvest totals", async () => {
    const summary = await data(await getProductSeason(request("products/blue/seasons/blue-early"), { params: Promise.resolve({ id: "blue", seasonId: "blue-early" }) }));
    expect(summary).toMatchObject({ availabilityDays: 1, plannedVolumeMl: 20000, reservedVolumeMl: 1000, remainingVolumeMl: 19000, orderCount: 4, orderedVolumeMl: 9000, fulfilledVolumeMl: 8000 });
  });

  it("withhold order figures, not capacity, from staff who cannot read orders", async () => {
    cookie = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "viewer@example.com", password: "Valid!pass123", role: "CONTENT_CREATOR", id: "viewer" })).headers.get("cookie")!;
    expect(await season("early")).toMatchObject({ totals: { reservedVolumeMl: 1000, orderMetrics: null }, assignments: [{ orderMetrics: null }, { orderMetrics: null }] });
    expect(await data(await getProductSeason(request("products/blue/seasons/blue-early"), { params: Promise.resolve({ id: "blue", seasonId: "blue-early" }) }))).toMatchObject({ orderCount: null, orderedVolumeMl: null, fulfilledVolumeMl: null });
  });
});

describe("review context", () => {
  it("names the season the reviewed order counts towards", async () => {
    await database.insert(reviews).values(["moved", "unassigned", null].map((orderId) => ({ id: `r-${orderId}`, shopId: SHOP, orderId, displayName: "Aino", rating: 5, originalText: "Good berries", createdAt: now, updatedAt: now })));
    const { items } = await data(await getReviews(request("reviews?page=1&pageSize=10")));
    const seasonOf = Object.fromEntries(items.map((item: { id: string; season: unknown }) => [item.id, item.season]));
    const late = { id: "late", nameFi: "Kausi", nameEn: "Season", startDate: "2027-07-01", endDate: "2027-09-30" };
    expect(seasonOf).toEqual({ "r-moved": late, "r-unassigned": null, "r-null": null });
    expect((await getManagerReviewDetail(database, "r-moved", { customers: false, orders: false })).season).toEqual(late);
  });
});
