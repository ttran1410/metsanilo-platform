import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as RUN_AUTOMATION } from "@/app/api/admin/automation/run/route";
import { GET as DASHBOARD } from "@/app/api/admin/dashboard/route";
import { POST as PHONE_ORDER } from "@/app/api/admin/orders/external/route";
import { POST as KEEP_ORDER } from "@/app/api/admin/orders/[id]/keep/route";
import { POST as ORDER_LINK } from "@/app/api/admin/orders/[id]/link/route";
import { DELETE as DELETE_ORDER } from "@/app/api/admin/orders/[id]/route";
import { POST as ORDER_STATUS } from "@/app/api/admin/orders/[id]/status/route";
import { POST as ASK_TO_CANCEL } from "@/app/api/public/orders/cancel-request/route";
import { POST as WEB_ORDER } from "@/app/api/public/orders/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, notifications, orderLinks, orders, packages, products, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

// What the dashboard does with an order that needs staff, as the owner approved it (#1505). All people are made up.
const SHOP = "shop-main";
const TODAY = "2027-07-05";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-alerts-"));
let database: Database;
let closeDatabase = () => {};
let staff = "";
let visitor = 0;

/** The shop's clock is three hours ahead in summer. */
const clock = (time: string) => vi.setSystemTime(new Date(`${TODAY}T${time}:00+03:00`));

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Shortly before the run, because a sign-in ends when nobody works for a while.
  clock("09:45");
  const url = `file:${join(directory, "test.db")}`;
  Object.assign(process.env, { TURSO_DATABASE_URL: url, SHOP_ID: SHOP });
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, orderPageVisible: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info", pickupTime: "18:00" });
  await database.insert(products).values({ id: "bilberry", shopId: SHOP, code: "bilberry", slug: "bilberry", nameFi: "Mustikka", nameEn: "Bilberry", availableFrom: "2027-07-01", availableThrough: "2027-08-31" });
  await database.insert(packages).values({ id: "bilberry-5", shopId: SHOP, productId: "bilberry", labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 3500 });
  await database.insert(availability).values({ id: "today", shopId: SHOP, productId: "bilberry", businessDate: TODAY, capacityMl: 60_000, cutoffOverride: "OPEN", updatedAt: new Date().toISOString() });
  staff = (await provisionAuthenticatedTestUser(database, { id: "staff", shopId: SHOP, role: "STAFF", email: "staff@example.com", password: "Valid!pass123" })).headers.get("cookie")!;
});
afterAll(() => {
  closeDatabase();
  resetDatabaseForTests();
  resetEnvForTests();
  vi.useRealTimers();
  rmSync(directory, { recursive: true, force: true });
});

const request = (path: string, method: string, body?: object, cookie = staff) => new Request(`http://localhost/api/${path}`, {
  method, headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", "x-forwarded-for": `198.51.100.${++visitor}`, ...(cookie && { cookie }) }, ...(body && { body: JSON.stringify(body) }),
});
async function dataOf(answer: Promise<Response>, status = 200) {
  const response = await answer;
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  return body.data;
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const saved = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
const statusOf = async (id: string) => (await saved(id)).status;
const move = async (id: string, status: string, more: object = {}) => dataOf(ORDER_STATUS(request(`admin/orders/${id}/status`, "POST", { status, expectedVersion: (await saved(id)).version, ...more }), params(id)));
/** A confirmed order for pickup today. */
async function confirmed(customerName: string) {
  const { publicReference } = await dataOf(WEB_ORDER(request("public/orders", "POST", { idempotencyKey: crypto.randomUUID(), locale: "en", productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TODAY, fulfillmentMethod: "PICKUP", customerName, mobile: `+35840555${String(++visitor).padStart(4, "0")}` }, "")), 201);
  const { id } = (await database.query.orders.findFirst({ where: eq(orders.publicReference, publicReference) }))!;
  await move(id, "CONFIRMED", { contactChannel: "PHONE" });
  return id;
}
async function askToCancel(id: string) {
  const { token } = (await database.query.orderLinks.findFirst({ where: eq(orderLinks.orderId, id) }))!;
  await dataOf(ASK_TO_CANCEL(request("public/orders/cancel-request", "POST", { linkToken: token }, "")));
}
const runAutomation = () => dataOf(RUN_AUTOMATION(request("admin/automation/run", "POST")));
const asking = async () => (await dataOf(DASHBOARD(request("admin/dashboard", "GET")))).needsAction.items.filter(({ reason }: { reason: string }) => reason === "CANCEL_REQUEST").map(({ customerName }: { customerName: string }) => customerName).sort();

it("[ALERT-11] Run automation skips an order whose customer asked to cancel, until staff decide", async () => {
  const [anna, eino, liisa] = [await confirmed("Anna"), await confirmed("Eino"), await confirmed("Liisa")];
  await askToCancel(anna);
  await askToCancel(liisa);

  clock("10:00");
  expect(await runAutomation()).toMatchObject({ picking: 1, askedToCancel: 2, notMoved: [] });
  expect(await statusOf(eino)).toBe("PICKING");
  for (const id of [anna, liisa]) expect(await statusOf(id)).toBe("CONFIRMED");
  expect(await asking()).toEqual(["Anna", "Liisa"]);

  // Staff keep Anna's order, so the next run moves it.
  await dataOf(KEEP_ORDER(request(`admin/orders/${anna}/keep`, "POST", { expectedVersion: (await saved(anna)).version, contactChannel: "PHONE" }), params(anna)));
  expect(await runAutomation()).toMatchObject({ picking: 1, askedToCancel: 1, notMoved: [] });
  expect(await statusOf(anna)).toBe("PICKING");
  expect(await statusOf(liisa)).toBe("CONFIRMED");

  // Staff can still start picking by hand. The request stays.
  await move(liisa, "PICKING");
  expect(await statusOf(liisa)).toBe("PICKING");
  expect(await asking()).toEqual(["Liisa"]);
});

it("[ALERT-04] Alerts are not deleted, not even when the order is. A test order makes no alert", async () => {
  // In the evening, because a picking order gets its reminder from 19:00.
  clock("19:00");
  const admin = (await provisionAuthenticatedTestUser(database, { id: "admin", shopId: SHOP, role: "ADMIN", email: "admin@example.com", password: "Valid!pass123" })).headers.get("cookie")!;
  const alertsOf = async (id: string) => (await database.select().from(notifications).where(eq(notifications.orderId, id))).sort((one, other) => one.category.localeCompare(other.category));
  /** One order through every step that alerts staff: new, left waiting, asked to cancel, still being picked in the evening. */
  const live = async (isTest: boolean) => {
    const { id } = await dataOf(PHONE_ORDER(request("admin/orders/external", "POST", { idempotencyKey: crypto.randomUUID(), productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TODAY, fulfillmentMethod: "PICKUP", locale: "en", customerName: "Testi Tilaus", mobile: "+358405550188", status: "NEW", source: "PHONE", isTest }, admin)), 201);
    await database.update(orders).set({ createdAt: new Date(`${TODAY}T08:00:00+03:00`).toISOString() }).where(eq(orders.id, id));
    await dataOf(RUN_AUTOMATION(request("admin/automation/run", "POST", undefined, admin)));
    await dataOf(ORDER_LINK(request(`admin/orders/${id}/link`, "POST", {}, admin), params(id)));
    await askToCancel(id);
    for (const status of ["CONFIRMED", "PICKING"]) await dataOf(ORDER_STATUS(request(`admin/orders/${id}/status`, "POST", { status, expectedVersion: (await saved(id)).version, contactChannel: "PHONE" }, admin), params(id)));
    await dataOf(RUN_AUTOMATION(request("admin/automation/run", "POST", undefined, admin)));
    return id;
  };
  const remove = async (id: string) => dataOf(DELETE_ORDER(request(`admin/orders/${id}`, "DELETE", { publicReference: (await saved(id)).publicReference, reason: "Entered by mistake" }, admin), params(id)));

  const real = await live(false);
  const before = await alertsOf(real);
  expect(before.map(({ category }) => category)).toEqual(["CANCEL_ASKED", "NEW_ORDER", "NEW_ORDER_OVERDUE", "READY_REVIEW"]);
  await remove(real);
  expect(await saved(real)).toBeUndefined();
  expect(await alertsOf(real)).toEqual(before);

  const all = await database.$count(notifications);
  const test = await live(true);
  await remove(test);
  expect(await database.$count(notifications)).toBe(all);
});
