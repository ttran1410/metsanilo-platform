import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { GET as CUSTOMERS } from "@/app/api/admin/customers/route";
import { GET as LEVELS } from "@/app/api/admin/customers/level-counts/route";
import { GET as DASHBOARD } from "@/app/api/admin/dashboard/route";
import { GET as MENU } from "@/app/api/admin/navigation-summary/route";
import { POST as BATCH_DELETE } from "@/app/api/admin/orders/batch-delete/route";
import { GET as TABS } from "@/app/api/admin/orders/counts/route";
import { GET as ORDERS_CSV } from "@/app/api/admin/orders/export/route";
import { POST as NEW_ORDER } from "@/app/api/admin/orders/external/route";
import { POST as OLD_ORDER } from "@/app/api/admin/orders/historical/route";
import { GET as BOARD } from "@/app/api/admin/orders/queue/route";
import { GET as ORDERS } from "@/app/api/admin/orders/route";
import { PUT as CHANGE_CUSTOMER } from "@/app/api/admin/orders/[id]/customer/route";
import { POST as LINK } from "@/app/api/admin/orders/[id]/link/route";
import { POST as NOTE } from "@/app/api/admin/orders/[id]/notes/route";
import { POST as PAY } from "@/app/api/admin/orders/[id]/payment/route";
import { POST as GIVE_BACK } from "@/app/api/admin/orders/[id]/refund/route";
import { DELETE, PATCH as EDIT } from "@/app/api/admin/orders/[id]/route";
import { POST as MOVE } from "@/app/api/admin/orders/[id]/status/route";
import { GET as HARVESTS } from "@/app/api/admin/products/[id]/seasons/route";
import { GET as REPORT } from "@/app/api/admin/reports/[report]/route";
import { GET as REPORT_FILTERS } from "@/app/api/admin/reports/filters/route";
import { GET as BUYERS } from "@/app/api/admin/reviews/buyers/route";
import { POST as ADD_REVIEW } from "@/app/api/admin/reviews/route";
import { GET as SEASON } from "@/app/api/admin/seasons/[id]/route";
import { GET as SEASONS } from "@/app/api/admin/seasons/route";
import { GET as WAITING } from "@/app/api/admin/waiting-list/route";
import { POST as SEND_REVIEW } from "@/app/api/public/reviews/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, conversationOrders, customers, harvestSeasons, notifications, orderLinks, orderNotes, orderPayments, orders, orderSources, packages, products, reviews, seasons, shops, userPermissions, waitingListEntries } from "@/db/schema";
import { createCustomer, getCustomerProfile } from "@/domain/customers";
import { linkOrder, ordersToLink } from "@/domain/inbox/conversation-orders";
import { receiveCustomerMessage } from "@/domain/inbox/conversations";
import { getConversation } from "@/domain/inbox/views";
import { lookAtDetails } from "@/domain/order-customer";
import { readOrderLink } from "@/domain/order-links";
import { getProductUsage, synchronizeProductAvailabilityWindow } from "@/domain/products";
import { matchReviews } from "@/domain/review-matching";
import { checkSeasonCutover } from "@/domain/season-cutover";
import { previewSeasonMapping } from "@/domain/season-mapping";
import { applySeasonReconciliation, countOrdersToReview, previewSeasonReconciliation } from "@/domain/season-reconciliation";
import { sellHarvestAgain } from "@/domain/sell-again";
import { runAutomation } from "@/domain/operations";
import { resetEnvForTests } from "@/lib/env";
import { dateKeyInTimezone } from "@/lib/format";
import { PrivateLinkToken } from "@/lib/private-link";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

// The rules about test orders and about deleting an order (#1509). All people are made up.
const SHOP = "shop-main";
const ZONE = "Europe/Helsinki";
const TODAY = dateKeyInTimezone(ZONE, new Date());
const YEAR = TODAY.slice(0, 4);
const PEKKAS_NUMBER = "+358405550101";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-test-order-rules-"));
let database: Database;
let closeDatabase = () => {};
let count = 0;
let visitor = 0;
let admin = "";
let adminId = "";
let pekka: typeof customers.$inferSelect;

beforeEach(async () => {
  const url = `file:${join(directory, `test-${++count}.db`)}`;
  Object.assign(process.env, { TURSO_DATABASE_URL: url, SHOP_ID: SHOP });
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  const now = new Date().toISOString();
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: ZONE, active: true, orderPageVisible: true, reviewsVisible: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info", pickupTime: "20:00" });
  await database.insert(products).values({ id: "bilberry", shopId: SHOP, code: "bilberry", slug: "bilberry", nameFi: "Mustikka", nameEn: "Bilberry", availableFrom: "2026-07-01", availableThrough: "2099-08-31" });
  await database.insert(packages).values({ id: "bilberry-5", shopId: SHOP, productId: "bilberry", labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 3500 });
  await database.insert(seasons).values({ id: "season", shopId: SHOP, nameFi: "Kausi", nameEn: "Season", startDate: `${YEAR}-01-01`, endDate: `${YEAR}-12-31`, status: "ACTIVE", createdAt: now, updatedAt: now });
  await database.insert(harvestSeasons).values({ id: "harvest", shopId: SHOP, productId: "bilberry", sharedSeasonId: "season", nameFi: "Mustikka", nameEn: "Bilberry", startDate: `${YEAR}-01-01`, endDate: `${YEAR}-12-31`, status: "ACTIVE", targetVolumeMl: 500_000, createdAt: now, updatedAt: now });
  await database.insert(availability).values({ id: "today", shopId: SHOP, productId: "bilberry", seasonId: "harvest", businessDate: TODAY, capacityMl: 90_000, cutoffOverride: "OPEN", updatedAt: now });
  pekka = await createCustomer(database, { name: "Pekka Laine", mobile: PEKKAS_NUMBER });
  admin = await signIn("ADMIN");
  adminId = (await database.query.users.findFirst())!.id;
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function signIn(role: "ADMIN" | "MANAGER" | "STAFF", given?: string) {
  const id = `person-${++visitor}`;
  const cookie = (await provisionAuthenticatedTestUser(database, { id, shopId: SHOP, role, email: `${id}@example.test`, password: "Disposable-test-password-496!" })).headers.get("cookie")!;
  if (given) await database.insert(userPermissions).values({ id: `${id}-yes`, shopId: SHOP, userId: id, permission: given, granted: true, updatedAt: new Date().toISOString() });
  return cookie;
}
const request = (path: string, method = "GET", body?: object, cookie = admin) => new Request(`http://localhost/api/admin/${path}`, { method, headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", "x-forwarded-for": `198.51.100.${++visitor % 250}`, ...(cookie && { cookie }) }, ...(body && { body: JSON.stringify(body) }) });
const params = <Id extends string = "id">(id: string, name = "id" as Id) => ({ params: Promise.resolve({ [name]: id } as Record<Id, string>) });
type Route = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
/** Sends it and gives back what the shop answers. */
async function send(route: Route, id: string, body: object, { method = "POST", cookie = admin } = {}) {
  const response = await route(request(`orders/${id}`, method, body, cookie), params(id));
  return { status: response.status, ...(await response.json()) };
}

const pickup = { productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TODAY, fulfillmentMethod: "PICKUP", locale: "en", customerName: "Pekka Laine", mobile: PEKKAS_NUMBER, status: "NEW", source: "PHONE" };
const delivery = { ...pickup, fulfillmentMethod: "DELIVERY", streetAddress: "Tie 2", postalCode: "28100", city: "Pori", deliveryFeeCents: 500 };
async function tryOrder(body: object, cookie = admin) {
  const response = await NEW_ORDER(request("orders/external", "POST", { ...pickup, idempotencyKey: crypto.randomUUID(), ...body }, cookie));
  return { status: response.status, ...(await response.json()) };
}
async function makeOrder(body: object, cookie = admin) {
  const made = await tryOrder(body, cookie);
  expect(made, JSON.stringify(made)).toMatchObject({ status: 201 });
  return (await read(made.data.id))!;
}
const read = (id: string) => database.query.orders.findFirst({ where: eq(orders.id, id) });
async function move(id: string, ...steps: string[]) {
  for (const status of steps) {
    const { version } = (await read(id))!;
    const moved = await send(MOVE, id, { status, expectedVersion: version, ...(status === "CONFIRMED" ? { contactChannel: "PHONE" } : {}), ...(status === "CANCELLED" && { reason: "Changed plans" }) });
    expect(moved, JSON.stringify(moved)).toMatchObject({ status: 200 });
  }
}
async function pay(id: string, amountCents = 3500) {
  expect(await send(PAY, id, { idempotencyKey: crypto.randomUUID(), amountCents, method: "CASH" })).toMatchObject({ status: 201 });
}
async function giveBack(id: string, amountCents: number) {
  expect(await send(GIVE_BACK, id, { idempotencyKey: crypto.randomUUID(), amountCents, method: "CASH", reason: "Cancelled" })).toMatchObject({ status: 201 });
}
async function remove(id: string, cookie = admin) {
  return send(DELETE, id, { publicReference: (await read(id))!.publicReference, reason: "Made to try the shop" }, { method: "DELETE", cookie });
}
const reservedMl = async () => (await database.query.availability.findFirst({ where: eq(availability.id, "today") }))!.reservedMl;
const history = async (id: string, action: string) => (await database.select().from(auditEntries).where(eq(auditEntries.entityId, id))).filter((entry) => entry.action === action).map(({ actor, detailsJson }) => ({ actor, details: JSON.parse(detailsJson), text: detailsJson }));

/** Everything the shop counts or says about its customers, by the name of the place where staff see it. */
async function numbers() {
  const days = `from=${TODAY}&to=${TODAY}`;
  const places: Record<string, () => Promise<Response>> = {
    dashboard: () => DASHBOARD(request("dashboard")),
    menu: () => MENU(request("navigation-summary")),
    tabs: () => TABS(request("orders/counts")),
    "orders CSV": () => ORDERS_CSV(request("orders/export")),
    customers: () => CUSTOMERS(request("customers?page=1&pageSize=50")),
    "customer levels": () => LEVELS(request("customers/level-counts?periodMonths=all&vipMinOrders=2&vipMinVolumeMl=1000000&regularMinOrders=1")),
    sales: () => REPORT(request(`reports/sales?${days}`), params("sales", "report")),
    "sales CSV": () => REPORT(request(`reports/sales?${days}&format=csv`), params("sales", "report")),
    payments: () => REPORT(request(`reports/payments?${days}`), params("payments", "report")),
    "customers report": () => REPORT(request(`reports/customers?${days}`), params("customers", "report")),
    litres: () => REPORT(request(`reports/capacity?${days}`), params("capacity", "report")),
    "season report": () => REPORT(request("reports/sales?sharedSeasonId=season"), params("sales", "report")),
    seasons: () => SEASONS(request("seasons")),
    season: () => SEASON(request("seasons/season"), params("season")),
    product: () => HARVESTS(request("products/bilberry/seasons"), params("bilberry")),
    "waiting list": () => WAITING(request("waiting-list")),
    "buyers to review": () => BUYERS(request("reviews/buyers?q=Pekka")),
  };
  const seen: Record<string, string> = {};
  for (const [place, open] of Object.entries(places)) {
    const response = await open();
    const text = await response.text();
    expect(response.status, `${place}: ${text.slice(0, 300)}`).toBe(200);
    // Only when it was asked, and the support number.
    seen[place] = text.replace(/"(asOf|generatedAt|correlationId)":"[^"]*"/g, "");
  }
  const board = await (await BOARD(request(`orders/queue?${days}`))).json();
  seen["orders on the board"] = JSON.stringify(board.data.total);
  for (const [name, table] of Object.entries({ "saved customers": customers, "days and litres": availability, messages: notifications, "waiting places": waitingListEntries })) seen[name] = JSON.stringify(await database.select().from(table));
  return seen;
}
const changed = (before: Record<string, string>, after: Record<string, string>) => Object.fromEntries(Object.entries(after).filter(([place, text]) => text !== before[place]));
/** One order through every step: what the numbers were after each. */
async function live(body: object) {
  const after: Array<[string, Record<string, string>]> = [];
  const look = async (step: string) => { after.push([step, await numbers()]); };
  const evening = new Date(`${TODAY}T18:30:00Z`);
  const order = await makeOrder(body);
  await look("new");
  await database.update(orders).set({ createdAt: new Date(Date.now() - 20 * 60_000).toISOString() }).where(eq(orders.id, order.id));
  await runAutomation(database, evening);
  await look("new, after Run automation");
  await move(order.id, "CONFIRMED");
  await runAutomation(database, evening);
  await look("confirmed, after Run automation");
  const waits = (await read(order.id))!.status;
  await pay(order.id, 1500);
  await look("partly paid");
  if (waits === "CONFIRMED") await move(order.id, "PICKING");
  await runAutomation(database, evening);
  await look("picking, after Run automation");
  await move(order.id, "READY", "PICKED_UP");
  await look("handed over");
  await pay(order.id, 2000);
  await look("paid");
  await giveBack(order.id, 500);
  await look("some money back");
  const cancelled = await makeOrder({ ...delivery, ...body });
  await pay(cancelled.id, 4000);
  await move(cancelled.id, "CONFIRMED", "PICKING", "READY", "CANCELLED");
  await look("another one, for delivery, paid and cancelled");
  return { order, waits, after };
}

it("[ORD-16] A test order counts in no report, takes no litres and changes no customer", async () => {
  // Pekka waits for berries, so an order of his would also answer that.
  await database.insert(waitingListEntries).values({ id: "place", shopId: SHOP, productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TODAY, name: "Pekka Laine", phone: PEKKAS_NUMBER, language: "fi", source: "PHONE", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), idempotencyKey: "place-of-pekka" } as typeof waitingListEntries.$inferInsert);
  const waitingEntry = { id: "place", expectedVersion: 1 };
  // A source that the shop removed stays in the filter of the reports only while an order has it.
  const market = { id: "market", shopId: SHOP, key: "MARKET", labelFi: "Tori", labelEn: "Market", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const filters = async () => {
    await database.delete(orderSources);
    const text = await (await REPORT_FILTERS(request("reports/filters"))).text();
    await database.insert(orderSources).values(market);
    return text;
  };
  await database.insert(orderSources).values(market);
  const before = await numbers();
  expect(await tryOrder({ isTest: true, source: "MARKET", waitingEntry })).toMatchObject({ status: 422, code: "VALIDATION_ERROR" });
  const test = await live({ isTest: true, source: "MARKET" });
  for (const [step, after] of test.after) expect(changed(before, after), step).toEqual({});
  expect(test.waits).toBe("CONFIRMED");
  expect(await read(test.order.id)).toMatchObject({ isTest: true, customerId: null, seasonId: null });
  // A name and number that nobody has saves no customer either.
  const open = await makeOrder({ isTest: true, source: "MARKET", customerName: "Testi Tilaus", mobile: "+358405550199" });
  await move(open.id, "CONFIRMED", "PICKING", "READY");
  expect(changed(before, await numbers())).toEqual({});
  expect(await filters()).not.toContain("MARKET");

  // Staff do see it, with its mark.
  const list = await (await ORDERS(request("orders?page=1&pageSize=50"))).json();
  expect(list.data.items.map(({ isTest }: { isTest: boolean }) => isTest)).toEqual([true, true, true]);
  const board = await (await BOARD(request(`orders/queue?from=${TODAY}&to=${TODAY}`))).json();
  expect(board.data).toMatchObject({ total: 0, pickup: [{ id: open.id, isTest: true }] });

  // The same steps with a real order change every one of these numbers, so nothing above is equal by chance.
  const real = await live({ source: "MARKET", customerId: pekka.id });
  expect(real.waits).toBe("PICKING");
  await makeOrder({ source: "MARKET", customerId: pekka.id, waitingEntry });
  real.after.push(["an order for the waiting list", await numbers()]);
  expect(await filters()).toContain("MARKET");
  const unchanged = Object.keys(before).filter((place) => real.after.every(([, after]) => after[place] === before[place]));
  expect(unchanged).toEqual([]);
}, 60_000);

it("[ORD-17] Only an admin can make a test order, and the mark never changes", async () => {
  // Every other right does not help: it is about who somebody is.
  for (const cookie of [await signIn("MANAGER", "orders.delete"), await signIn("STAFF")]) {
    expect(await tryOrder({ isTest: true }, cookie)).toMatchObject({ status: 403, code: "FORBIDDEN" });
  }
  expect(await tryOrder({ isTest: true }, "")).toMatchObject({ status: 401 });
  expect(await tryOrder({ isTest: "yes" })).toMatchObject({ status: 422, code: "VALIDATION_ERROR" });
  expect(await database.$count(orders)).toBe(0);

  const idempotencyKey = crypto.randomUUID();
  const test = await makeOrder({ isTest: true, idempotencyKey });
  const real = await makeOrder({ customerId: pekka.id });
  expect([test.isTest, real.isTest]).toEqual([true, false]);
  // The same form sent twice gives the same order. It never turns into a real one.
  expect((await makeOrder({ isTest: true, idempotencyKey })).id).toBe(test.id);
  for (const isTest of [false, undefined]) expect(await tryOrder({ isTest, idempotencyKey })).toMatchObject({ status: 409, code: "IDEMPOTENCY_CONFLICT" });

  for (const [order, isTest] of [[test, false], [real, true]] as const) {
    const edited = await send(EDIT, order.id, { expectedVersion: order.version, quantity: 1, streetAddress: null, isTest }, { method: "PATCH" });
    expect(edited, JSON.stringify(edited)).toMatchObject({ status: 200 });
    await move(order.id, "CONFIRMED", "PICKING", "READY", "PICKED_UP");
    expect((await read(order.id))!.isTest).toBe(order.isTest);
  }
  // An order from the past is always real.
  const old = await OLD_ORDER(request("orders/historical", "POST", oldOrder({ isTest: true })));
  expect(old.status).toBe(201);
  expect((await read((await old.json()).data.id))!.isTest).toBe(false);
});

const oldOrder = (body: object = {}) => ({ idempotencyKey: crypto.randomUUID(), productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TODAY, fulfillmentMethod: "PICKUP", customerId: pekka.id, customerName: "Pekka Laine", mobile: PEKKAS_NUMBER, completedStatus: "PICKED_UP", completedAt: new Date(Date.now() - 1000).toISOString(), source: "PHONE", reason: "From the notebook", ...body });

/** Every table that still says something about the order, by its id, its number or the person. */
async function stays(id: string, ...words: string[]) {
  const { results } = await database.$client.execute("select name from sqlite_master where type = 'table'").then(({ rows }) => ({ results: rows.map(({ name }) => String(name)) }));
  const found: string[] = [];
  for (const table of results) {
    const { rows } = await database.$client.execute(`select * from "${table}"`);
    if (rows.some((row) => [id, ...words].some((word) => JSON.stringify(row).includes(word)))) found.push(table);
  }
  return found;
}

it("[ORD-18] An admin can delete a test order even after it was paid and handed over, and nothing of it stays except the history", async () => {
  const person = { customerName: "Testi Tilaus", mobile: "+358405550177", notes: "Message of the test" };
  const empty = await numbers();
  const test = await makeOrder({ ...delivery, ...person, isTest: true });
  await move(test.id, "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY", "DELIVERED");
  await pay(test.id, 4000);
  await giveBack(test.id, 1000);
  expect(await send(NOTE, test.id, { body: "Note of the test" })).toMatchObject({ status: 201 });
  // It can have the private link, but nobody reviews it or puts it under a customer.
  expect(await send(LINK, test.id, {})).toMatchObject({ status: 200, data: { link: { state: "OPEN" }, cannotAsk: "TEST_ORDER" } });
  expect(await send(LINK, test.id, { askForReview: true })).toMatchObject({ status: 409, code: "TEST_ORDER" });
  const { token } = (await database.query.orderLinks.findFirst())!;
  expect(await readOrderLink(database, PrivateLinkToken.read(token))).toMatchObject({ state: "OPEN", review: "HIDDEN" });
  const sent = await SEND_REVIEW(new Request("http://localhost/api/public/reviews", { method: "POST", body: JSON.stringify({ linkToken: token, displayName: "Testi", rating: 5, reviewText: "Very good berries indeed", publicationAcknowledgement: true, locale: "en" }) }));
  expect([sent.status, (await sent.json()).code]).toEqual([409, "REVIEWS_HIDDEN"]);
  const review = await ADD_REVIEW(request("reviews", "POST", { displayName: "Testi", rating: 5, originalText: "Very good berries indeed", orderId: test.id }));
  expect([review.status, (await review.json()).code]).toEqual([409, "TEST_ORDER"]);
  expect(await send(CHANGE_CUSTOMER, test.id, { expectedVersion: (await read(test.id))!.version, customerId: pekka.id, writeDetails: false }, { method: "PUT" })).toMatchObject({ status: 409, code: "TEST_ORDER" });
  for (const table of [orderPayments, orderNotes, orderLinks]) expect(await database.$count(table)).toBeGreaterThan(0);
  expect(await database.$count(reviews)).toBe(0);

  expect(await remove(test.id, await signIn("MANAGER"))).toMatchObject({ status: 403 });
  expect(await remove(test.id)).toMatchObject({ status: 200 });
  const numbered = test.publicReference;
  expect(await stays(test.id, numbered, "Testi Tilaus", "405550177", "Message of the test", "Note of the test")).toEqual(["audit_entries"]);
  expect(changed(empty, await numbers())).toEqual({});

  // The history says who made it, who deleted it and its amount, and nothing about the person.
  const [made, deleted] = [await history(test.id, "order.created"), await history(test.id, "order.permanently_deleted")];
  expect(made).toMatchObject([{ actor: adminId, details: { isTest: true, totalCents: 4000 } }]);
  expect(deleted).toMatchObject([{ actor: adminId, details: { isTest: true, publicReference: numbered, reason: "Made to try the shop" } }]);
  const everything = JSON.stringify(await database.select().from(auditEntries));
  for (const word of ["Testi", "405550177", "Tie 2", "of the test"]) expect(everything).not.toContain(word);

  // The same from the list.
  const second = await makeOrder({ isTest: true });
  await pay(second.id);
  const batch = await BATCH_DELETE(request("orders/batch-delete", "POST", { orders: [{ id: second.id, publicReference: second.publicReference }], reason: "Made to try the shop" }));
  expect((await batch.json()).data.outcomes).toEqual([{ id: second.id, status: "succeeded" }]);
});

it("[ORD-19] An admin can delete an unpaid order that was entered or handed over by mistake, and the day gets its litres back", async () => {
  const taken = await makeOrder({ customerId: pekka.id });
  expect(await reservedMl()).toBe(5000);
  for (const steps of [[], ["CONFIRMED", "PICKING", "READY", "PICKED_UP"]]) {
    const mistake = await makeOrder({ customerId: pekka.id });
    await move(mistake.id, ...steps);
    expect(await reservedMl()).toBe(10_000);
    expect(await remove(mistake.id, "")).toMatchObject({ status: 401 });
    expect(await remove(mistake.id, await signIn("MANAGER"))).toMatchObject({ status: 403 });
    expect(await send(DELETE, mistake.id, { publicReference: "R-0000000000", reason: "Mistake" }, { method: "DELETE" })).toMatchObject({ status: 422 });
    expect(await reservedMl()).toBe(10_000);
    expect(await remove(mistake.id)).toMatchObject({ status: 200 });
    expect(await read(mistake.id)).toBeUndefined();
    expect(await reservedMl()).toBe(5000);
    expect(await history(mistake.id, "order.permanently_deleted")).toMatchObject([{ actor: adminId, details: { returnedMl: 5000 } }]);
  }
  // A cancelled order gave them back before, and an order from the past never took any.
  const cancelled = await makeOrder({ customerId: pekka.id });
  await move(cancelled.id, "CANCELLED");
  const old = (await (await OLD_ORDER(request("orders/historical", "POST", oldOrder()))).json()).data;
  for (const id of [cancelled.id, old.id]) {
    expect(await remove(id)).toMatchObject({ status: 200 });
    expect(await reservedMl()).toBe(5000);
  }
  // Somebody paid this one, so it stays, and the shop says what to do instead.
  await pay(taken.id);
  expect(await remove(taken.id)).toMatchObject({ status: 400, code: "PAYMENT_EXISTS", message: expect.stringContaining("Cancel it instead") });
  await move(taken.id, "CONFIRMED", "PICKING", "READY", "PICKED_UP");
  expect(await remove(taken.id)).toMatchObject({ status: 400, code: "PAYMENT_EXISTS", message: expect.stringContaining("Archive it instead") });
  expect(await read(taken.id)).toBeDefined();
  expect(await reservedMl()).toBe(5000);
});

// Most of these places find orders by their customer or harvest, and a test order has neither. So that one that got them
// by a later change stays out too, this test order has both.
it("keeps a test order out of every other place that looks for orders", async () => {
  const test = await makeOrder({ isTest: true });
  const context = { actor: { id: adminId, shopId: SHOP, role: "ADMIN" as const, active: true }, shop: { id: SHOP } };
  const { conversationId } = await receiveCustomerMessage(database, { visitorKey: "visitor-key-number-1-0123456789", body: "Onko mustikoita?", idempotencyKey: crypto.randomUUID(), provider: "FAKE", name: "Pekka Laine", phone: PEKKAS_NUMBER });
  const linked = (await database.query.conversations.findFirst())!;
  await database.$client.execute({ sql: "update channel_contacts set customer_id = ? where id = ?", args: [pekka.id, linked.contactId] });
  const everyRight = { canReadCustomers: true, canReadOrders: true, canReply: true, canManage: true };
  const answer = async (ask: () => Promise<unknown>) => JSON.stringify(await ask().then((value) => value ?? "nothing", (error: Error) => error.message));
  const details = { shopId: SHOP, name: "Liisa Laine", mobile: PEKKAS_NUMBER, email: null, facebookProfile: null, canReadCustomers: true };
  // Each undoes what it did, so every place is asked about the same shop.
  class Undo extends Error {}
  const dryRun = (act: (tx: Database) => Promise<unknown>) => answer(async () => {
    let said: unknown;
    await database.transaction(async (tx) => { said = await act(tx as unknown as Database).then(() => "done", (error: Error) => error.message); throw new Undo(); }).catch((error) => { if (!(error instanceof Undo)) throw error; });
    return said;
  });
  const withSeasonSwitch = async <Value>(ask: () => Promise<Value>) => {
    process.env.SHARED_SEASONS_ENFORCED = "true";
    resetEnvForTests();
    try { return await ask(); } finally { delete process.env.SHARED_SEASONS_ENFORCED; resetEnvForTests(); }
  };
  const look = async (): Promise<Record<string, string>> => ({
    "a review that names the phone number": await answer(async () => [...(await matchReviews(database, SHOP, [{ id: "asked", contact: PEKKAS_NUMBER, createdAt: new Date().toISOString() }])).values()].map(({ match }) => match.kind)),
    "a review that names the order number": await answer(async () => [...(await matchReviews(database, SHOP, [{ id: "asked", contact: test.publicReference, createdAt: new Date().toISOString() }])).values()].map(({ match }) => match.kind)),
    "orders to link to a chat": await answer(async () => (await ordersToLink(database, context, conversationId, true)).length),
    "link to a chat by number": await dryRun((tx) => linkOrder(tx, context, conversationId, { publicReference: test.publicReference })),
    "orders beside a chat": await answer(async () => (await getConversation(database, context, conversationId, everyRight)).openOrders),
    "orders of a saved customer, in the question who it is for": await answer(async () => { const { people, show } = await lookAtDetails(database, details); return show(people); }),
    "customer page": await answer(() => getCustomerProfile(database, pekka.id)),
    "open orders of a berry, when it is archived": await answer(async () => (await getProductUsage(database, "bilberry", SHOP)).openOrders),
    "dates of a product": await dryRun((tx) => synchronizeProductAvailabilityWindow(tx, "bilberry", "2099-01-01", "2099-08-31")),
    "orders without a season": await answer(() => countOrdersToReview(database)),
    "season review": await answer(async () => (await previewSeasonReconciliation(database, { group: "SUGGESTED", page: 1 })).counts),
    "season review, saved": await dryRun((tx) => applySeasonReconciliation(tx, { reason: "Delivery list", choices: [{ orderId: test.id, expectedVersion: test.version, assignmentId: null }] }, adminId)),
    "season cutover": await answer(async () => { const { blockers, warnings } = await checkSeasonCutover(database); return [...blockers, ...warnings]; }),
    "season mapping": await answer(() => previewSeasonMapping(database)),
    "sell again": await withSeasonSwitch(() => dryRun((tx) => sellHarvestAgain(tx, "season", "bilberry", { assignmentId: "harvest", expectedVersion: 1, capacityMl: 5000, dates: [TODAY] }, adminId))),
    "seasons": (await numbers()).season,
  });
  const set = (values: Partial<typeof orders.$inferInsert>) => database.update(orders).set(values).where(eq(orders.id, test.id));
  const before = await look();
  const kept = (await read(test.id))!;
  await database.delete(orders);
  const without = await look();
  // The messages that name the order say the same when it is not there at all.
  expect(before).toEqual(without);
  await database.insert(orders).values(kept);

  await set({ customerId: pekka.id, seasonId: "harvest", reportingAssignmentId: "harvest" });
  expect(await look()).toEqual(without);
  await set({ isTest: false });
  const real = await look();
  const missed = Object.keys(without).filter((place) => real[place] === without[place]);
  await set({ seasonId: null, reportingAssignmentId: null });
  const noSeason = await look();
  expect(missed.filter((place) => noSeason[place] === without[place])).toEqual([]);

  // A link that somehow exists does not show it either.
  await database.insert(conversationOrders).values({ id: "link", shopId: SHOP, conversationId, orderId: test.id, linkedBy: adminId, createdAt: new Date().toISOString() });
  const beside = async () => JSON.stringify(await getConversation(database, context, conversationId, everyRight)).includes(test.publicReference);
  await set({ customerId: null });
  expect(await beside()).toBe(true);
  await set({ isTest: true });
  expect(await beside()).toBe(false);
}, 60_000);
