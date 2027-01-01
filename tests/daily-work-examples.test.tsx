import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BatchPackingSlip } from "@/app/admin/orders/list/batch-packing-slip";
import { loadDayOrders, OrderDayBoard } from "@/app/admin/orders/list/order-day-board";
import { POST as RUN_AUTOMATION } from "@/app/api/admin/automation/run/route";
import { GET as DASHBOARD } from "@/app/api/admin/dashboard/route";
import { POST as PAYMENT } from "@/app/api/admin/orders/[id]/payment/route";
import { PATCH as EDIT_ORDER } from "@/app/api/admin/orders/[id]/route";
import { POST as ORDER_STATUS } from "@/app/api/admin/orders/[id]/status/route";
import { GET as EXPORT_ORDERS } from "@/app/api/admin/orders/export/route";
import { GET as ORDERS } from "@/app/api/admin/orders/route";
import { GET as REPORT } from "@/app/api/admin/reports/[report]/route";
import { POST as ASK_TO_CANCEL } from "@/app/api/public/orders/cancel-request/route";
import { POST as WEB_ORDER } from "@/app/api/public/orders/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, notifications, orderLinks, orders, packages, products, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import type { Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// The daily work as the owner approved it (#1478): the real screens, on top of the same requests as in the admin.
// Today is Monday 5 July 2027, 9:00 in the shop. All people are made up.
// Only the page comes from happy-dom. Its own Request and Headers drop the cookies that the sign-in needs.
await vi.hoisted(async () => {
  const { Window } = await import("happy-dom");
  const window = new Window({ url: "http://localhost/admin", width: 1280, height: 800 });
  Object.assign(globalThis, { window, self: window, document: window.document, HTMLElement: window.HTMLElement, localStorage: window.localStorage, sessionStorage: window.sessionStorage });
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

const SHOP = "shop-main";
const TODAY = "2027-07-05";
const TOMORROW = "2027-07-06";
/** The day after, for a test that has gone on to tomorrow. */
const LATER = "2027-07-07";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-daily-work-examples-"));
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;
let visitor = 0;
let staff = "";
let root: Root | undefined;

/** The shop's clock is three hours ahead in summer. Staff sign in again, because a sign-in ends when nobody works for a while. */
async function clock(date: string, time: string) {
  vi.setSystemTime(new Date(`${date}T${time}:00+03:00`));
  staff = await signIn("STAFF");
}
const answer = async (response: Response) => { const body = await response.json(); return { status: response.status, data: body.data }; };
/** The admin's own sign-in; `cookie` is empty for a customer. */
const request = (path: string, method = "GET", body?: object, cookie = staff) => new Request(`http://localhost/api/${path}`, {
  method, headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", "x-forwarded-for": `198.51.100.${++visitor % 250}`, ...(cookie && { cookie }) }, ...(body && { body: JSON.stringify(body) }),
});
const params = (id: string) => ({ params: Promise.resolve({ id }) });
async function signIn(role: Role) {
  const id = `person-${++visitor}`;
  return (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: `${id}@example.com`, password: "Valid!pass123", role, id })).headers.get("cookie")!;
}

const orderRow = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
/** A new order from the website: 5 L for 35 €, for pickup today. */
async function reserve(customerName: string, more: object = {}) {
  const mobile = `+35840555${String(++visitor).padStart(4, "0")}`;
  const { status, data } = await answer(await WEB_ORDER(request("public/orders", "POST", { idempotencyKey: crypto.randomUUID(), locale: "en", productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TODAY, fulfillmentMethod: "PICKUP", customerName, mobile, ...more }, "")));
  expect(status).toBe(201);
  return (await database.query.orders.findFirst({ where: eq(orders.publicReference, data.publicReference) }))!;
}
const move = async (id: string, status: string, more: object = {}) => expect((await answer(await ORDER_STATUS(request(`admin/orders/${id}/status`, "POST", { status, expectedVersion: (await orderRow(id)).version, ...more }), params(id)))).status, status).toBe(200);
const STEPS = ["CONFIRMED", "PICKING", "READY", "PICKED_UP"] as const;
/** Every step up to this one. */
async function bringTo(id: string, last: (typeof STEPS)[number]) {
  const done = STEPS.indexOf((await orderRow(id)).status as (typeof STEPS)[number]);
  for (const status of STEPS.slice(done + 1, STEPS.indexOf(last) + 1)) await move(id, status, status === "CONFIRMED" ? { contactChannel: "PHONE" } : {});
}
const pay = async (id: string) => expect((await answer(await PAYMENT(request(`admin/orders/${id}/payment`, "POST", { idempotencyKey: crypto.randomUUID(), amountCents: 3500, method: "CASH" }), params(id)))).status).toBe(201);
const cancel = (id: string) => move(id, "CANCELLED", { reason: "Cannot come" });

const dashboard = async () => (await answer(await DASHBOARD(request("admin/dashboard")))).data;
/** "Needs you now", from top to bottom: who and why. */
const needsYouNow = async () => (await dashboard()).needsAction.items.map(({ customerName, reason }: { customerName: string; reason: string }) => `${customerName}: ${reason}`);
const runAutomation = async () => (await answer(await RUN_AUTOMATION(request("admin/automation/run", "POST")))).data;
const report = async (name: string, day: string, cookie?: string) => answer(await REPORT(request(`admin/reports/${name}?from=${day}&to=${day}`, "GET", undefined, cookie), { params: Promise.resolve({ report: name }) }));

async function show(screen: ReactElement) {
  await act(async () => root?.unmount());
  const place = document.body.appendChild(document.createElement("div"));
  root = createRoot(place);
  await act(async () => root!.render(screen));
  return place;
}
async function board(mode: "KANBAN" | "TERMINAL") {
  const nothing = () => undefined;
  const place = await show(<OrderDayBoard mode={mode} products={[]} methods={["CASH"]} canTransition canUpdate canRecordPayment openId="" onOpen={nothing} onPrint={nothing} onAsk={nothing} />);
  for (let wait = 0; place.querySelector(".ui-board-loading") && wait < 1000; wait += 1) await act(async () => { await new Promise((done) => setTimeout(done, 5)); });
  // The title of the list: it is there only when the orders are.
  expect(place.querySelector("h2")).not.toBeNull();
  return place;
}
/** What Packing shows: "To pick today", and who is in each of the three columns. */
async function packing() {
  const place = await board("KANBAN");
  const names = (column: string) => [...place.querySelectorAll(`[aria-label="${column}"] li > p`)].map((line) => line.firstChild!.textContent);
  return {
    toPick: [...place.querySelectorAll(".ui-board-pick li")].map((line) => line.textContent),
    confirmed: names("Confirmed"), picking: names("Picking"), ready: names("Ready"),
  };
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // Before the sign-in below, so that stays valid.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T09:00:00+03:00`));
  const url = `file:${join(directory, `test-${++testNumber}.db`)}`;
  Object.assign(process.env, { TURSO_DATABASE_URL: url, SHOP_ID: SHOP });
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, orderPageVisible: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Ring the bell", pickupTime: "18:00" });
  for (const [id, nameEn] of [["bilberry", "Bilberry"], ["lingonberry", "Lingonberry"]]) {
    await database.insert(products).values({ id, shopId: SHOP, code: id, slug: id, nameFi: nameEn, nameEn, availableFrom: "2027-07-01", availableThrough: "2027-08-31" });
    await database.insert(packages).values({ id: `${id}-5`, shopId: SHOP, productId: id, labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 3500 });
    await database.insert(availability).values([TODAY, TOMORROW, LATER].map((businessDate) => ({ id: `${id}-${businessDate}`, shopId: SHOP, productId: id, businessDate, capacityMl: 60_000, cutoffOverride: "OPEN" as const, updatedAt: new Date().toISOString() })));
  }
  staff = await signIn("STAFF");
  // The screens ask the shop for the orders of the day.
  vi.stubGlobal("fetch", (path: string) => ORDERS(request(path.replace("/api/", ""))));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  closeDatabase();
  vi.useRealTimers();
});
afterAll(() => {
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

describe("packing and pickup (#1478)", () => {
  it("[DAY-01] Packing shows only today's confirmed orders, and the ones being picked or ready", async () => {
    await bringTo((await reserve("Aino Yesterday")).id, "CONFIRMED");
    await clock(TOMORROW, "09:00");
    const today = { fulfillmentDate: TOMORROW };
    await reserve("Nobody Confirmed", today);
    await bringTo((await reserve("Anna Confirmed", today)).id, "CONFIRMED");
    await bringTo((await reserve("Eino Picking", today)).id, "PICKING");
    await bringTo((await reserve("Liisa Ready", today)).id, "READY");
    await bringTo((await reserve("Matti Gone", today)).id, "PICKED_UP");
    await cancel((await reserve("Pekka Cancelled", today)).id);
    await bringTo((await reserve("Aino Later", { fulfillmentDate: LATER })).id, "CONFIRMED");
    expect(await packing()).toEqual({ toPick: ["Bilberry 10 L"], confirmed: ["Anna Confirmed"], picking: ["Eino Picking"], ready: ["Liisa Ready"] });
  });

  it('[DAY-02] "Still to pick" counts the litres per berry, and goes down when an order is ready', async () => {
    const anna = await reserve("Anna");
    await bringTo(anna.id, "CONFIRMED");
    await bringTo((await reserve("Eino")).id, "PICKING");
    await bringTo((await reserve("Liisa", { productId: "lingonberry", packageId: "lingonberry-5" })).id, "CONFIRMED");
    expect((await packing()).toPick.sort()).toEqual(["Bilberry 10 L", "Lingonberry 5 L"]);
    await bringTo(anna.id, "PICKING");
    expect((await packing()).toPick.sort()).toEqual(["Bilberry 10 L", "Lingonberry 5 L"]);
    await bringTo(anna.id, "READY");
    expect((await packing()).toPick.sort()).toEqual(["Bilberry 5 L", "Lingonberry 5 L"]);
  });

  it("[DAY-03] The pickup desk finds today's pickup by name, order number or part of the phone number", async () => {
    // The same person, but not a pickup of today.
    const sameNumber = { mobile: "+358401112233" };
    await bringTo((await reserve("Anna Aalto", sameNumber)).id, "READY");
    await clock(TOMORROW, "09:00");
    await bringTo((await reserve("Anna Aalto", { ...sameNumber, fulfillmentDate: LATER })).id, "READY");
    const anna = await reserve("Anna Aalto", { ...sameNumber, fulfillmentDate: TOMORROW });
    await bringTo(anna.id, "READY");
    await bringTo((await reserve("Eino Eskola", { mobile: "+358409998877", fulfillmentDate: TOMORROW })).id, "READY");
    const desk = await board("TERMINAL");
    const found = () => [...desk.querySelectorAll(".ui-desk-list li strong:first-child")].map((name) => name.textContent).filter((name) => /^(Anna|Eino)/.test(name));
    expect(found().sort()).toEqual(["Anna Aalto", "Eino Eskola"]);
    const search = desk.querySelector<HTMLInputElement>("input[type=search]")!;
    for (const text of ["aalto", anna.publicReference, "2233", "040 111"]) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(search, text);
        search.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      expect(found(), text).toEqual(["Anna Aalto"]);
    }
  });

  it("[DAY-04] The packing slip leaves out orders that are handed over or cancelled", async () => {
    await bringTo((await reserve("Anna")).id, "CONFIRMED");
    await bringTo((await reserve("Eino")).id, "PICKED_UP");
    await cancel((await reserve("Liisa")).id);
    const slip = await show(<BatchPackingSlip orders={await loadDayOrders(TODAY)} date={TODAY} onClose={() => undefined} />);
    expect(slip.textContent).toContain("1 order, 5 L");
    expect(slip.textContent).toContain("Anna");
    expect(slip.textContent).not.toMatch(/Eino|Liisa/);
  });
});

describe("the dashboard (#1478)", () => {
  it('[DAY-05] An order from an earlier day that is not finished stays under "Needs you now"', async () => {
    const order = await reserve("Anna");
    await bringTo(order.id, "READY");
    await pay(order.id);
    expect(await needsYouNow()).toEqual([]);
    await clock(TOMORROW, "09:00");
    expect(await needsYouNow()).toEqual(["Anna: OVERDUE"]);
    await bringTo(order.id, "PICKED_UP");
    expect(await needsYouNow()).toEqual([]);
  });

  it('[DAY-06] Berries handed over without payment stay under "Needs you now" until the customer pays', async () => {
    const order = await reserve("Anna");
    await bringTo(order.id, "PICKED_UP");
    expect(await needsYouNow()).toEqual(["Anna: READY_UNPAID"]);
    await clock(TOMORROW, "09:00");
    expect(await needsYouNow()).toEqual(["Anna: READY_UNPAID"]);
    await pay(order.id);
    expect(await needsYouNow()).toEqual([]);
  });

  it("[DAY-07] A customer who asks to cancel comes before all other orders", async () => {
    await bringTo((await reserve("Eino")).id, "CONFIRMED");
    await clock(TOMORROW, "09:00");
    await reserve("Liisa", { fulfillmentDate: TOMORROW });
    const unpaid = await reserve("Matti", { fulfillmentDate: TOMORROW });
    await bringTo(unpaid.id, "PICKED_UP");
    const anna = await reserve("Anna", { fulfillmentDate: TOMORROW });
    await bringTo(anna.id, "CONFIRMED");
    expect(await needsYouNow()).toEqual(["Eino: OVERDUE", "Liisa: NEW", "Matti: READY_UNPAID"]);
    const { token } = (await database.query.orderLinks.findFirst({ where: eq(orderLinks.orderId, anna.id) }))!;
    expect((await answer(await ASK_TO_CANCEL(request("public/orders/cancel-request", "POST", { linkToken: token }, "")))).status).toBe(200);
    expect(await needsYouNow()).toEqual(["Anna: CANCEL_REQUEST", "Eino: OVERDUE", "Liisa: NEW", "Matti: READY_UNPAID"]);
  });
});

describe('the "Run automation" button (#1478)', () => {
  it("[DAY-08] After 10:00, it moves today's confirmed orders to picking. Before 10:00, it moves none", async () => {
    const yesterday = await reserve("Matti");
    await bringTo(yesterday.id, "CONFIRMED");
    await clock(TOMORROW, "09:00");
    const today = await reserve("Anna", { fulfillmentDate: TOMORROW });
    const unconfirmed = await reserve("Eino", { fulfillmentDate: TOMORROW });
    const later = await reserve("Liisa", { fulfillmentDate: LATER });
    for (const { id } of [today, later]) await bringTo(id, "CONFIRMED");
    await clock(TOMORROW, "09:59");
    expect(await runAutomation()).toMatchObject({ picking: 0 });
    expect((await orderRow(today.id)).status).toBe("CONFIRMED");
    await clock(TOMORROW, "10:00");
    expect(await runAutomation()).toMatchObject({ picking: 1, notMoved: [] });
    expect((await orderRow(today.id)).status).toBe("PICKING");
    expect((await orderRow(unconfirmed.id)).status).toBe("NEW");
    for (const { id } of [yesterday, later]) expect((await orderRow(id)).status).toBe("CONFIRMED");
  });

  it("[DAY-09] It reminds staff of new orders older than 15 minutes, once for each order", async () => {
    const reminders = async () => (await database.select().from(notifications).where(eq(notifications.category, "NEW_ORDER_OVERDUE"))).map(({ orderId }) => orderId);
    const anna = await reserve("Anna");
    await bringTo((await reserve("Liisa")).id, "CONFIRMED");
    await clock(TODAY, "09:14");
    await runAutomation();
    expect(await reminders()).toEqual([]);
    const eino = await reserve("Eino");
    await clock(TODAY, "09:16");
    await runAutomation();
    await runAutomation();
    expect(await reminders()).toEqual([anna.id]);
    await clock(TODAY, "09:30");
    await runAutomation();
    expect((await reminders()).sort()).toEqual([anna.id, eino.id].sort());
  });
});

describe("reports (#1478)", () => {
  it("[DAY-10] Staff see the capacity report, but not sales. They cannot export orders", async () => {
    await reserve("Anna");
    expect(await report("capacity", TODAY)).toMatchObject({ status: 200, data: { capacity: { rows: expect.arrayContaining([expect.objectContaining({ productId: "bilberry", reservedMl: 5000 })]) } } });
    expect((await report("sales", TODAY)).status).toBe(403);
    expect((await EXPORT_ORDERS(request("admin/orders/export"))).status).toBe(403);
    // A manager can do both, so nothing else refuses it.
    const manager = await signIn("MANAGER");
    expect((await report("sales", TODAY, manager)).status).toBe(200);
    expect((await EXPORT_ORDERS(request("admin/orders/export", "GET", undefined, manager))).status).toBe(200);
  });
});

describe("what one thing does to another (#1478)", () => {
  it("[LNK-27] Anna pays today for berries she got yesterday: the money counts today, the sale counts yesterday", async () => {
    const order = await reserve("Anna");
    await bringTo(order.id, "PICKED_UP");
    await clock(TOMORROW, "09:00");
    await pay(order.id);
    const manager = await signIn("MANAGER");
    const money = async (day: string) => (await report("payments", day, manager)).data.payments.recordedPaymentsCents;
    const sales = async (day: string) => (await report("sales", day, manager)).data.sales.fulfilledSalesCents;
    expect([await money(TODAY), await money(TOMORROW)]).toEqual([0, 3500]);
    expect([await sales(TODAY), await sales(TOMORROW)]).toEqual([3500, 0]);
  });

  it('[LNK-28] An order for today is cancelled: its litres leave "still to pick", and its money leaves "still to collect"', async () => {
    const anna = await reserve("Anna");
    await bringTo(anna.id, "CONFIRMED");
    await bringTo((await reserve("Eino")).id, "CONFIRMED");
    expect((await packing()).toPick).toEqual(["Bilberry 10 L"]);
    expect((await dashboard()).financials.outstandingCents).toBe(7000);
    await cancel(anna.id);
    expect((await packing()).toPick).toEqual(["Bilberry 5 L"]);
    expect((await dashboard()).financials.outstandingCents).toBe(3500);
  });

  it("[LNK-29] An order moves from today to tomorrow: it leaves today's Packing", async () => {
    const order = await reserve("Anna");
    await bringTo(order.id, "CONFIRMED");
    expect(await packing()).toMatchObject({ toPick: ["Bilberry 5 L"], confirmed: ["Anna"] });
    expect((await answer(await EDIT_ORDER(request(`admin/orders/${order.id}`, "PATCH", { expectedVersion: (await orderRow(order.id)).version, fulfillmentDate: TOMORROW }), params(order.id)))).status).toBe(200);
    expect(await packing()).toEqual({ toPick: [], confirmed: [], picking: [], ready: [] });
    await clock(TOMORROW, "09:00");
    expect(await packing()).toMatchObject({ toPick: ["Bilberry 5 L"], confirmed: ["Anna"] });
  });
});
