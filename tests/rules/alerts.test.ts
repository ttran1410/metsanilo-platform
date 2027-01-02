import { globSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as RUN_AUTOMATION } from "@/app/api/admin/automation/run/route";
import { GET as DASHBOARD } from "@/app/api/admin/dashboard/route";
import { GET as MENU } from "@/app/api/admin/navigation-summary/route";
import { GET as ALERTS } from "@/app/api/admin/notifications/route";
import { POST as ARCHIVE } from "@/app/api/admin/orders/batch-archive/route";
import { POST as PHONE_ORDER } from "@/app/api/admin/orders/external/route";
import { POST as KEEP_ORDER } from "@/app/api/admin/orders/[id]/keep/route";
import { POST as ORDER_LINK } from "@/app/api/admin/orders/[id]/link/route";
import { DELETE as DELETE_ORDER } from "@/app/api/admin/orders/[id]/route";
import { POST as ORDER_STATUS } from "@/app/api/admin/orders/[id]/status/route";
import { POST as ASK_TO_CANCEL } from "@/app/api/public/orders/cancel-request/route";
import { POST as WEB_ORDER } from "@/app/api/public/orders/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, channelAccounts, channelContacts, conversations, notifications, orderLinks, orders, packages, products, shops, userPermissions } from "@/db/schema";
import { NEW_CONVERSATION } from "@/domain/inbox/inbox-values";
import { NEW_PICKER } from "@/domain/notifications";
import { WAITING_LIST_FREE } from "@/domain/waiting-list-values";
import { resetEnvForTests } from "@/lib/env";
import type { Permission, Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

// The dashboard and its alerts, as the owner approved them (#1505, #1509, #1513). ALERT-02 and ALERT-10 are in the older tests, ALERT-06 is in mark-all-read.test.tsx. All people are made up.
const SHOP = "shop-main";
const TODAY = "2027-07-05";
const TOMORROW = "2027-07-06";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-alerts-"));
let database: Database;
let closeDatabase = () => {};
let staff = "";
let visitor = 0;
let count = 0;

/** The shop's clock is three hours ahead in summer. Staff sign in again, because a sign-in ends when nobody works for a while. */
async function clock(time: string, day = TODAY) {
  vi.setSystemTime(new Date(`${day}T${time}:00+03:00`));
  staff = await signIn("STAFF");
}
async function signIn(role: Role, ...rights: Permission[]) {
  const id = `person-${++count}`;
  const { headers } = await provisionAuthenticatedTestUser(database, { id, shopId: SHOP, role, email: `${id}@example.com`, password: "Valid!pass123" });
  for (const permission of rights) await database.insert(userPermissions).values({ id: `${id}-${permission}`, shopId: SHOP, userId: id, permission, granted: true, updatedAt: new Date().toISOString() });
  return headers.get("cookie")!;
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
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, orderPageVisible: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info", pickupTime: "18:00" });
  await database.insert(products).values({ id: "bilberry", shopId: SHOP, code: "bilberry", slug: "bilberry", nameFi: "Mustikka", nameEn: "Bilberry", availableFrom: "2027-07-01", availableThrough: "2027-08-31" });
  await database.insert(packages).values({ id: "bilberry-5", shopId: SHOP, productId: "bilberry", labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 3500 });
  await database.insert(availability).values([TODAY, TOMORROW].map((businessDate) => ({ id: businessDate, shopId: SHOP, productId: "bilberry", businessDate, capacityMl: 60_000, cutoffOverride: "OPEN" as const, updatedAt: new Date().toISOString() })));
  await clock("09:45");
});
afterEach(() => {
  closeDatabase();
  resetDatabaseForTests();
  vi.useRealTimers();
});
afterAll(() => {
  resetEnvForTests();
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
/** A new order from the website for pickup, today unless a test asks for another day. */
async function reserve(customerName: string, fulfillmentDate = TODAY) {
  const { publicReference } = await dataOf(WEB_ORDER(request("public/orders", "POST", { idempotencyKey: crypto.randomUUID(), locale: "en", productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate, fulfillmentMethod: "PICKUP", customerName, mobile: `+35840555${String(++visitor).padStart(4, "0")}` }, "")), 201);
  return (await database.query.orders.findFirst({ where: eq(orders.publicReference, publicReference) }))!.id;
}
async function confirmed(customerName: string, fulfillmentDate = TODAY) {
  const id = await reserve(customerName, fulfillmentDate);
  await move(id, "CONFIRMED", { contactChannel: "PHONE" });
  return id;
}
async function askToCancel(id: string) {
  const { token } = (await database.query.orderLinks.findFirst({ where: eq(orderLinks.orderId, id) }))!;
  await dataOf(ASK_TO_CANCEL(request("public/orders/cancel-request", "POST", { linkToken: token }, "")));
}
const runAutomation = () => dataOf(RUN_AUTOMATION(request("admin/automation/run", "POST")));
const asking = async () => (await dataOf(DASHBOARD(request("admin/dashboard", "GET")))).needsAction.items.filter(({ reason }: { reason: string }) => reason === "CANCEL_REQUEST").map(({ customerName }: { customerName: string }) => customerName).sort();

const needsAction = async () => (await dataOf(DASHBOARD(request("admin/dashboard", "GET")))).needsAction.items.map(({ customerName }: { customerName: string }) => customerName).sort();
type Alert = { id: string; category: string; readAt: string | null; order: { customerName: string } | null };
const alerts = async (state = "ALL", cookie = staff): Promise<Alert[]> => (await dataOf(ALERTS(request(`admin/notifications?state=${state}`, "GET", undefined, cookie)))).items;

it("[ALERT-01] A new order that needs confirming makes one alert. An order that staff save as confirmed makes none", async () => {
  const byPhone = async (customerName: string, status: string) => dataOf(PHONE_ORDER(request("admin/orders/external", "POST", { idempotencyKey: crypto.randomUUID(), productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TODAY, fulfillmentMethod: "PICKUP", customerName, mobile: `+35840555${String(++visitor).padStart(4, "0")}`, status, source: "PHONE" })), 201);
  await byPhone("Liisa", "CONFIRMED");
  expect(await alerts()).toEqual([]);
  await reserve("Anna");
  await byPhone("Matti", "NEW");
  expect((await alerts()).map(({ category, order }) => [category, order?.customerName]).sort()).toEqual([["NEW_ORDER", "Anna"], ["NEW_ORDER", "Matti"]]);
});

it("[ALERT-03] Confirming the order does not mark its alert as read", async () => {
  await confirmed("Anna");
  expect((await alerts("UNREAD")).map(({ category, order }) => [category, order?.customerName])).toEqual([["NEW_ORDER", "Anna"]]);
});

it("[ALERT-04] Alerts are not deleted, not even when the order is. A test order makes no alert", async () => {
  // In the evening, because an order still being picked gets its reminder from 19:00.
  await clock("19:00");
  const admin = await signIn("ADMIN");
  /** One order through every step that alerts staff: new, left waiting, asked to cancel, still being picked in the evening. */
  const live = async (isTest: boolean) => {
    const { id } = await dataOf(PHONE_ORDER(request("admin/orders/external", "POST", { idempotencyKey: crypto.randomUUID(), productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TODAY, fulfillmentMethod: "PICKUP", locale: "en", customerName: "Testi Tilaus", mobile: "+358405550188", status: "NEW", source: "PHONE", isTest }, admin)), 201);
    await database.update(orders).set({ createdAt: new Date(`${TODAY}T08:00:00+03:00`).toISOString() }).where(eq(orders.id, id));
    await runAutomation();
    await dataOf(ORDER_LINK(request(`admin/orders/${id}/link`, "POST", {}, admin), params(id)));
    await askToCancel(id);
    await move(id, "CONFIRMED", { contactChannel: "PHONE" });
    await move(id, "PICKING");
    await runAutomation();
    return id;
  };
  const remove = async (id: string) => dataOf(DELETE_ORDER(request(`admin/orders/${id}`, "DELETE", { publicReference: (await saved(id)).publicReference, reason: "Entered by mistake" }, admin), params(id)));
  const rows = async () => (await database.select().from(notifications)).sort((one, other) => one.category.localeCompare(other.category));
  await remove(await live(true));
  expect(await rows()).toEqual([]);

  // The same steps with a real order make four alerts. All of them stay, and staff still see them.
  const real = await live(false);
  const before = await rows();
  expect(before.map(({ category, orderId }) => [category, orderId])).toEqual(["CANCEL_ASKED", "NEW_ORDER", "NEW_ORDER_OVERDUE", "READY_REVIEW"].map((category) => [category, real]));
  await remove(real);
  expect(await saved(real)).toBeUndefined();
  expect(await rows()).toEqual(before);
  expect((await alerts()).map(({ id }) => id).sort()).toEqual(before.map(({ id }) => id).sort());
});

it("[ALERT-05] Alerts about pickers, the waiting list and the chat reach only people who may open those pages", async () => {
  const kinds: [string, Permission][] = [[NEW_PICKER, "pickers.read"], [WAITING_LIST_FREE, "waiting_list.read"], [NEW_CONVERSATION, "inbox.read"]];
  await database.insert(notifications).values(kinds.map(([category]) => ({ id: category, shopId: SHOP, eventKey: category, category, title: category, body: "Somebody is waiting", createdAt: new Date().toISOString() })));
  // The inbox is in the menu from its first conversation.
  const now = new Date().toISOString();
  await database.insert(channelAccounts).values({ id: "web", shopId: SHOP, channel: "WEB_CHAT", provider: "OWN", externalId: "web", displayName: "Website chat", createdAt: now, updatedAt: now });
  await database.insert(channelContacts).values({ id: "visitor", shopId: SHOP, channelAccountId: "web", externalId: "visitor", createdAt: now, updatedAt: now });
  await database.insert(conversations).values({ id: "chat", shopId: SHOP, contactId: "visitor", lastMessageAt: now, createdAt: now, updatedAt: now });
  const bell = async (cookie: string) => (await dataOf(MENU(request("admin/navigation-summary", "GET", undefined, cookie)))).unreadCount;
  const nobody = await signIn("CONTENT_CREATOR", "notifications.read");
  expect([await alerts("ALL", nobody), await bell(nobody)]).toEqual([[], 0]);
  for (const [category, right] of kinds) {
    const person = await signIn("CONTENT_CREATOR", "notifications.read", right);
    expect((await alerts("ALL", person)).map((alert) => alert.category), right).toEqual([category]);
    expect(await bell(person), right).toBe(1);
  }
});

it("[ALERT-07] Nothing runs by itself at a set time. \"Run automation\" never confirms or cancels an order", async () => {
  // The only way in is the button's own request: Vercel has no timer, and no GitHub workflow calls it.
  expect(JSON.parse(readFileSync("vercel.json", "utf8"))).not.toHaveProperty("crons");
  for (const file of readdirSync(".github/workflows")) expect(readFileSync(join(".github/workflows", file), "utf8"), file).not.toMatch(/automation\/run/);
  const callers = globSync(["src/**/*.{ts,tsx}", "scripts/**/*.{ts,mjs,js}"]).filter((file) => /import \{[^}]*\brun(Admin)?Automation\b/.test(readFileSync(file, "utf8"))).sort();
  expect(callers).toEqual(["src/app/api/admin/automation/run/route.ts", "src/domain/admin-automation-actions.ts"]);

  const anna = await reserve("Anna");
  const matti = await confirmed("Matti");
  const eino = await confirmed("Eino", TOMORROW);
  for (const [time, day] of [["09:59", TODAY], ["10:00", TODAY], ["19:00", TODAY], ["23:59", TODAY], ["19:00", TOMORROW]]) {
    await clock(time, day);
    await runAutomation();
    expect(await statusOf(anna), `${day} ${time}`).toBe("NEW");
    expect(await statusOf(matti), `${day} ${time}`).toBe(time === "09:59" ? "CONFIRMED" : "PICKING");
    expect(await statusOf(eino), `${day} ${time}`).toBe(day === TODAY ? "CONFIRMED" : "PICKING");
  }
});

it("[ALERT-08] \"Run automation\" at 19:00 or later: each of today's orders still being picked gets one reminder", async () => {
  const [anna, matti, liisa, eino] = [await confirmed("Anna"), await confirmed("Matti"), await confirmed("Liisa"), await confirmed("Eino", TOMORROW)];
  for (const id of [anna, matti, liisa, eino]) await move(id, "PICKING");
  await move(liisa, "READY");
  const reminded = async () => (await alerts()).filter(({ category }) => category === "READY_REVIEW").map(({ order }) => order?.customerName).sort();
  await clock("18:59");
  await runAutomation();
  expect(await reminded()).toEqual([]);
  for (const time of ["19:00", "19:00", "21:30"]) {
    await clock(time);
    await runAutomation();
    expect(await reminded()).toEqual(["Anna", "Matti"]);
  }
});

it("[ALERT-09] A no-show stays under \"Needs you now\" until somebody archives it", async () => {
  const anna = await confirmed("Anna");
  await move(anna, "PICKING");
  await move(anna, "READY");
  await move(anna, "NO_SHOW", { reason: "Nobody came" });
  expect(await needsAction()).toEqual(["Anna"]);
  await clock("12:00", "2027-07-20");
  expect(await needsAction()).toEqual(["Anna"]);
  const manager = await signIn("MANAGER");
  await dataOf(ARCHIVE(request("admin/orders/batch-archive", "POST", { ids: [anna], action: "archive" }, manager)));
  expect(await needsAction()).toEqual([]);
});

it("[ALERT-11] Run automation skips an order whose customer asked to cancel, until staff decide", async () => {
  const [anna, eino, liisa] = [await confirmed("Anna"), await confirmed("Eino"), await confirmed("Liisa")];
  await askToCancel(anna);
  await askToCancel(liisa);

  await clock("10:00");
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
