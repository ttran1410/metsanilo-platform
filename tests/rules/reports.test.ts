import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as PHONE_ORDER } from "@/app/api/admin/orders/external/route";
import { POST as PAYMENT } from "@/app/api/admin/orders/[id]/payment/route";
import { POST as REFUND } from "@/app/api/admin/orders/[id]/refund/route";
import { POST as ORDER_STATUS } from "@/app/api/admin/orders/[id]/status/route";
import { GET as REPORT } from "@/app/api/admin/reports/[report]/route";
import { POST as CHAT_ORDER } from "@/app/api/public/chat/orders/route";
import { POST as WEB_ORDER } from "@/app/api/public/orders/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, harvestSeasons, orders, packages, pageVisitCounts, products, seasons, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

// What the reports say, as the owner approved it (#1513). REP-05, 07 and 09 are in the older tests. All people are made up.
const SHOP = "shop-main";
const MONDAY = "2027-08-02";
const FRIDAY = "2027-08-06";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-report-rules-"));
let database: Database;
let closeDatabase = () => {};
let count = 0;
let manager = "";

/** The shop's clock is three hours ahead in summer. The manager signs in again, because a sign-in ends when nobody works for a while. */
async function clock(day: string) {
  vi.setSystemTime(new Date(`${day}T10:00:00+03:00`));
  const id = `manager-${++count}`;
  manager = (await provisionAuthenticatedTestUser(database, { id, shopId: SHOP, role: "MANAGER", email: `${id}@example.com`, password: "Valid!pass123" })).headers.get("cookie")!;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const url = `file:${join(directory, `test-${++count}.db`)}`;
  Object.assign(process.env, { TURSO_DATABASE_URL: url, SHOP_ID: SHOP });
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, chatEnabled: true, chatStaffEnabled: true, chatOrdersEnabled: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info", pickupTime: "18:00" });
  await database.insert(products).values({ id: "bilberry", shopId: SHOP, code: "bilberry", slug: "bilberry", nameFi: "Mustikka", nameEn: "Bilberry", availableFrom: "2027-07-01", availableThrough: "2027-08-31" });
  await database.insert(packages).values({ id: "bilberry-5", shopId: SHOP, productId: "bilberry", labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 3500 });
  await database.insert(availability).values([MONDAY, FRIDAY].map((businessDate) => ({ id: businessDate, shopId: SHOP, productId: "bilberry", businessDate, capacityMl: 20_000, cutoffOverride: "OPEN" as const, updatedAt: "2027-07-01T09:00:00.000Z" })));
  await clock(MONDAY);
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); vi.useRealTimers(); });
afterAll(() => { resetEnvForTests(); rmSync(directory, { recursive: true, force: true }); });

const request = (path: string, body?: object) => new Request(`http://localhost/api/admin/${path}`, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", cookie: manager }, ...(body && { body: JSON.stringify(body) }) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
async function dataOf(answer: Promise<Response>) {
  const response = await answer;
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBeLessThan(300);
  return body.data;
}
const readReport = (report: string, query: string) => REPORT(request(`reports/${report}?${query}`), { params: Promise.resolve({ report }) });
const on = (report: string, from: string, to = from) => dataOf(readReport(report, `from=${from}&to=${to}`));

/** A confirmed order of 5 L for 35 €, for today. */
async function order(customerName: string, more: object = {}) {
  const today = new Date().toISOString().slice(0, 10);
  return (await dataOf(PHONE_ORDER(request("orders/external", { idempotencyKey: crypto.randomUUID(), productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: today, fulfillmentMethod: "PICKUP", customerName, mobile: `+35840555${String(++count).padStart(4, "0")}`, status: "CONFIRMED", source: "PHONE", ...more })))).id as string;
}
async function goOn(id: string, ...steps: string[]) {
  for (const status of steps) await dataOf(ORDER_STATUS(request(`orders/${id}/status`, { status, expectedVersion: (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!.version }), params(id)));
}
const money = (amountCents: number) => ({ idempotencyKey: crypto.randomUUID(), amountCents, method: "CASH" });
const pay = (id: string, amountCents: number) => dataOf(PAYMENT(request(`orders/${id}/payment`, money(amountCents)), params(id)));

it("[REP-01] An order is a sale when the customer has the berries, even if it is not paid yet", async () => {
  const sales = async () => (await on("sales", MONDAY)).sales;
  // Paid, but the berries are still in the shop.
  const anna = await order("Anna Laine");
  await pay(anna, 3500);
  await goOn(anna, "PICKING", "READY");
  const matti = await order("Matti Koski");
  await goOn(matti, "PICKING", "READY");
  expect(await sales()).toMatchObject({ fulfilledOrders: 0, fulfilledSalesCents: 0 });

  await goOn(matti, "PICKED_UP");
  expect(await sales()).toMatchObject({ fulfilledOrders: 1, fulfilledSalesCents: 3500 });
  expect((await on("payments", MONDAY)).payments).toMatchObject({ recordedPaymentsCents: 3500 });
  await goOn(anna, "PICKED_UP");
  expect(await sales()).toMatchObject({ fulfilledOrders: 2, fulfilledSalesCents: 7000 });
});

it("[REP-02] Anna pays 35 € on Monday and gets 5 € back on Friday. Monday's sales become 30 €, and Friday shows 5 € returned", async () => {
  const anna = await order("Anna Laine");
  await pay(anna, 3500);
  await goOn(anna, "PICKING", "READY", "PICKED_UP");
  expect((await on("sales", MONDAY)).sales.fulfilledSalesCents).toBe(3500);

  await clock(FRIDAY);
  await dataOf(REFUND(request(`orders/${anna}/refund`, { ...money(500), reason: "Some berries were soft" }), params(anna)));
  expect((await on("sales", MONDAY)).sales).toMatchObject({ fulfilledOrders: 1, fulfilledSalesCents: 3000 });
  expect((await on("sales", FRIDAY)).sales).toMatchObject({ fulfilledOrders: 0, fulfilledSalesCents: 0 });
  expect((await on("payments", MONDAY)).payments).toMatchObject({ recordedPaymentsCents: 3500, refundsCents: 0 });
  expect((await on("payments", FRIDAY)).payments).toMatchObject({ recordedPaymentsCents: 0, refundsCents: 500 });
});

it("[REP-03] The delivery fee is part of sales: 35 € + 9 € = 44 €", async () => {
  const anna = await order("Anna Laine", { fulfillmentMethod: "DELIVERY", streetAddress: "Testikatu 1", postalCode: "28100", city: "Pori", deliveryFeeCents: 900 });
  await goOn(anna, "PICKING", "READY", "OUT_FOR_DELIVERY", "DELIVERED");
  expect((await on("sales", MONDAY)).sales).toMatchObject({ fulfilledOrders: 1, fulfilledSalesCents: 4400, deliveryFeeCents: 900 });
});

it("[REP-04] 3–9 August is compared with the 7 days before. A season is not compared", async () => {
  // Anna bought on the last of the 7 days before.
  const sold = await order("Anna Laine");
  await goOn(sold, "PICKING", "READY", "PICKED_UP");
  await database.insert(seasons).values({ id: "summer", shopId: SHOP, nameFi: "Kesä", nameEn: "Summer", startDate: "2027-07-01", endDate: "2027-08-31", status: "ACTIVE", createdAt: "2027-06-01T09:00:00.000Z", updatedAt: "2027-06-01T09:00:00.000Z" });
  await database.insert(harvestSeasons).values({ id: "harvest", shopId: SHOP, productId: "bilberry", sharedSeasonId: "summer", nameFi: "Sato", nameEn: "Harvest", startDate: "2027-07-01", endDate: "2027-08-31", status: "ACTIVE", createdAt: "2027-06-01T09:00:00.000Z", updatedAt: "2027-06-01T09:00:00.000Z" });
  const [row] = await database.select().from(orders);
  for (const fulfillmentDate of ["2027-07-26", "2027-07-27", "2027-08-09", "2027-08-10"]) await database.insert(orders).values({ ...row, id: fulfillmentDate, publicReference: fulfillmentDate, idempotencyKey: fulfillmentDate, customerId: null, seasonId: "harvest", fulfillmentDate });

  const week = await on("sales", "2027-08-03", "2027-08-09");
  expect(week.sales.fulfilledOrders).toBe(1);
  expect(week.comparison).toMatchObject({ from: "2027-07-27", to: "2027-08-02", fulfilledOrders: 2, fulfilledSalesCents: 7000 });
  for (const report of ["sales", "capacity"]) {
    const season = await dataOf(readReport(report, "sharedSeasonId=summer"));
    expect(season.meta.season.nameEn).toBe("Summer");
    expect(season).not.toHaveProperty("comparison");
  }
});

it("[REP-06] 20 L planned and 5 L reserved: the report says 15 L left, 25 % used", async () => {
  await order("Anna Laine");
  expect((await on("capacity", MONDAY)).capacity).toMatchObject({ configuredMl: 20_000, reservedMl: 5000, remainingMl: 15_000, utilizationPercent: 25 });
});

it("[REP-08] Report files have no customer names or phone numbers", async () => {
  const anna = await order("Anna Laine", { mobile: "+358405557788", email: "anna@example.com", fulfillmentMethod: "DELIVERY", streetAddress: "Testikatu 1", postalCode: "28100", city: "Pori", deliveryFeeCents: 900 });
  await pay(anna, 4400);
  await goOn(anna, "PICKING", "READY", "OUT_FOR_DELIVERY", "DELIVERED");
  await database.insert(pageVisitCounts).values({ shopId: SHOP, day: MONDAY, page: "RESERVE", source: "SMS", productId: "bilberry", visits: 1 });
  for (const report of ["sales", "capacity", "payments", "customers", "visits"]) {
    const response = await readReport(report, `from=${MONDAY}&to=${MONDAY}&format=csv`);
    const file = await response.text();
    expect(response.headers.get("content-type"), report).toContain("text/csv");
    // The order is in the file; the person is not.
    expect(file.trim().split("\n").length, report).toBeGreaterThan(1);
    expect(file, report).not.toMatch(/Anna|Laine|5557788|example\.com|Testikatu/i);
  }
});

it("[REP-10] Visits count only reservations that customers made on the reservation page, not orders by staff or from the chat", async () => {
  const visitor = (path: string, customerName: string, more: object = {}) => new Request(`http://localhost/api/public/${path}`, {
    method: "POST", headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", "x-forwarded-for": `198.51.100.${++count % 250}` },
    body: JSON.stringify({ idempotencyKey: crypto.randomUUID(), locale: "en", productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: FRIDAY, fulfillmentMethod: "PICKUP", customerName, mobile: `+35840555${String(++count).padStart(4, "0")}`, ...more }),
  });
  await dataOf(WEB_ORDER(visitor("orders", "Anna Laine")));
  await dataOf(CHAT_ORDER(visitor("chat/orders", "Matti Koski", { shownSubtotalCents: 3500, shownVolumeMl: 5000 })));
  // Staff can say that an order came from the website.
  await order("Liisa Niemi", { source: "WEBSITE" });
  expect(await database.select().from(orders)).toHaveLength(3);
  expect((await on("visits", MONDAY)).visits.reservations).toBe(1);
});
