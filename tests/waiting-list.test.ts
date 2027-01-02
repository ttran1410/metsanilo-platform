import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, between, eq, lt, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as ORDER } from "@/app/api/admin/orders/external/route";
import { DELETE, GET as GET_ONE, PATCH } from "@/app/api/admin/waiting-list/[id]/route";
import { GET as OTHER_DAYS } from "@/app/api/admin/waiting-list/[id]/other-days/route";
import { GET as DAYS } from "@/app/api/admin/waiting-list/days/route";
import { GET, POST } from "@/app/api/admin/waiting-list/route";
import { POST as JOIN } from "@/app/api/public/waiting-list/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, customers, harvestSeasons, notifications, orders, packages, products, seasons, shops, waitingListEntries } from "@/db/schema";
import { getAdminNavigationSummary } from "@/domain/admin-navigation-actions";
import { getAuditSeverity } from "@/domain/audit";
import { planAvailability, planAvailabilityBatch, updateAvailability } from "@/domain/availability";
import { anonymizeCustomer, createCustomer } from "@/domain/customers";
import { getDashboard } from "@/domain/dashboard";
import { cleanUpOldData } from "@/domain/data-cleanup";
import { listNotifications } from "@/domain/notifications";
import { submitOrder, transitionOrder } from "@/domain/orders";
import { updateAdminPackage } from "@/domain/admin-products-actions";
import { deletePackage, deleteProduct } from "@/domain/products";
import { createHarvestSeason, deleteHarvestSeason, updateHarvestSeason } from "@/domain/seasons";
import { sellHarvestAgain } from "@/domain/sell-again";
import { assignProductsToSeason, setSharedSeasonStatus } from "@/domain/shared-seasons";
import { joinWaitingList } from "@/domain/waiting-list";
import { resetEnvForTests } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { addCalendarDays } from "@/lib/calendar-date";
import { authenticatedTestRequest, provisionAuthenticatedTestUser, setTestPermission } from "./auth-fixture";
import { withoutRandomDigits } from "./without-random-digits";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-waiting-list-test-"));
let database: Database;
let closeDatabase: () => void;
const cookies: Record<"admin" | "staff" | "content", string> = { admin: "", staff: "", content: "" };
let testNumber = 0;
let visitor = 0;
const today = () => todayInTimezone("Europe/Helsinki");

/** Days of the blueberry. Litres left: none, 5 L, 20 L but sold out by hand, 20 L, closed. */
const NONE_LEFT = "2099-08-10";
const FIVE_LEFT = "2099-08-11";
const SOLD_OUT = "2099-08-12";
const ROOM = "2099-08-13";
const CLOSED = "2099-08-14";
const FULL_DAYS = ["2099-08-15", "2099-08-16", "2099-08-17", "2099-08-18", "2099-08-19", "2099-08-20"];

beforeEach(async () => {
  const databaseUrl = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values(["shop-main", "shop-other"].map((id) => ({ id, slug: id, nameFi: id, nameEn: id, timezone: "Europe/Helsinki", active: true, pickupNameFi: "T", pickupNameEn: "T", pickupAddress: "T", pickupInstructionsFi: "T", pickupInstructionsEn: "T", pickupTime: "20:00", waitingListVisible: id === "shop-main" })));
  const berry = { shopId: "shop-main", descriptionFi: "", descriptionEn: "", availableFrom: "2000-01-01", availableThrough: "2099-12-31", active: true, showOnHomepage: true, sortOrder: 1 };
  await database.insert(products).values([
    { ...berry, id: "blue", code: "blue", slug: "blue", nameFi: "Mustikka", nameEn: "Bilberry", showOnReserve: true },
    { ...berry, id: "staff-only", code: "staff-only", slug: "staff-only", nameFi: "Puolukka", nameEn: "Lingonberry", showOnReserve: false },
  ]);
  await database.insert(packages).values([
    { id: "five", shopId: "shop-main", productId: "blue", labelFi: "5 l", labelEn: "5 L", volumeMl: 5000, priceCents: 2000, isDefault: true },
    { id: "ten", shopId: "shop-main", productId: "blue", labelFi: "10 l", labelEn: "10 L", volumeMl: 10000, priceCents: 3500, sortOrder: 1 },
    { id: "staff-ten", shopId: "shop-main", productId: "staff-only", labelFi: "10 l", labelEn: "10 L", volumeMl: 10000, priceCents: 3000, isDefault: true },
  ]);
  const day = (productId: string, businessDate: string, values: Partial<typeof availability.$inferInsert> = {}) => ({ id: `${productId}-${businessDate}`, shopId: "shop-main", productId, businessDate, capacityMl: 20000, reservedMl: 20000, acceptsOrders: true, manualSoldOut: false, updatedAt: "2026-01-01T00:00:00.000Z", ...values });
  await database.insert(availability).values([
    day("blue", NONE_LEFT),
    day("blue", FIVE_LEFT, { reservedMl: 15000 }),
    day("blue", SOLD_OUT, { reservedMl: 0, manualSoldOut: true }),
    day("blue", ROOM, { reservedMl: 0 }),
    day("blue", CLOSED, { acceptsOrders: false }),
    day("blue", "2000-01-03"),
    day("blue", today()),
    ...FULL_DAYS.map((date) => day("blue", date)),
    day("staff-only", NONE_LEFT),
  ]);
  const roles = { admin: "ADMIN", staff: "STAFF", content: "CONTENT_CREATOR" } as const;
  for (const [key, role] of Object.entries(roles) as Array<[keyof typeof roles, (typeof roles)[keyof typeof roles]]>) {
    cookies[key] = (await provisionAuthenticatedTestUser(database, { id: key, shopId: "shop-main", role, email: `${key}@example.test`, password: "Disposable-test-password-349!" })).headers.get("cookie")!;
  }
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const answer = async (response: Response) => ({ status: response.status, body: await response.json() });
const kaisa = { productId: "blue", packageId: "five", quantity: 1, fulfillmentDate: NONE_LEFT, name: "Kaisa Esimerkki", phone: "040 555 0101", language: "fi" };

/** The shop's form, from a new connection each time unless one is given. */
async function joinList(body: object, { origin = "http://localhost" as string | null, address = `198.51.100.${++visitor % 250}`, raw }: { origin?: string | null; address?: string; raw?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": address, host: "localhost" };
  if (origin) headers.origin = origin;
  return answer(await JOIN(new Request("http://localhost/api/public/waiting-list", { method: "POST", headers, body: raw ?? JSON.stringify({ idempotencyKey: `key-${Math.random().toString(36).slice(2)}-${Date.now()}`, ...body }) })));
}

const base = "http://localhost/api/admin/waiting-list";
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const send = (url: string, method: string, body: unknown, cookie: string) => new Request(url, { method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
const list = async (query = "", cookie = cookies.admin) => answer(await GET(new Request(`${base}${query}`, { headers: { cookie } })));
const add = async (body: object, cookie = cookies.admin) => answer(await POST(send(base, "POST", { source: "PHONE", idempotencyKey: `staff-key-${Math.random().toString(36).slice(2)}`, ...body }, cookie)));
const change = async (id: string, body: object, cookie = cookies.admin) => answer(await PATCH(send(`${base}/${id}`, "PATCH", body, cookie), params(id)));
const remove = async (id: string, body: object, cookie = cookies.admin) => answer(await DELETE(send(`${base}/${id}`, "DELETE", body, cookie), params(id)));
const getOne = async (id: string, cookie = cookies.admin) => answer(await GET_ONE(new Request(`${base}/${id}`, { headers: { cookie } }), params(id)));
const places = () => database.select().from(waitingListEntries);
const freeLitres = (date: string, freeMl: number) => database.update(availability).set({ reservedMl: 20000 - freeMl }).where(eq(availability.id, `blue-${date}`));
const webOrder = (date: string, key: string) => submitOrder(database, { shopId: "shop-main", locale: "fi", productId: "blue", packageId: "five", quantity: 1, fulfillmentDate: date, fulfillmentMethod: "PICKUP", customerName: "Muu Asiakas", mobile: "040 555 0999", idempotencyKey: `web-order-${key}-key-123` });

describe("who may wait: a full day, decided on the server", () => {
  it("takes a day with no litres left and a day with fewer litres than wanted", async () => {
    expect(await joinList(kaisa)).toMatchObject({ status: 201, body: { data: { received: true } } });
    expect(await joinList({ ...kaisa, packageId: "ten", fulfillmentDate: FIVE_LEFT })).toMatchObject({ status: 201 });
    expect((await places()).map(({ fulfillmentDate, phone, source, createdBy }) => ({ fulfillmentDate, phone, source, createdBy }))).toEqual([
      { fulfillmentDate: NONE_LEFT, phone: "+358405550101", source: "WEBSITE", createdBy: null },
      { fulfillmentDate: FIVE_LEFT, phone: "+358405550101", source: "WEBSITE", createdBy: null },
    ]);
  });

  it("refuses a day with room, a day sold out by hand that still has litres, a closed, past or today's day after the cutoff", async () => {
    await database.update(shops).set({ sameDayCutoffEnabled: true, sameDayCutoffTime: "00:00" }).where(eq(shops.id, "shop-main"));
    expect(await joinList({ ...kaisa, fulfillmentDate: ROOM })).toMatchObject({ status: 409, body: { code: "DAY_HAS_ROOM" } });
    expect(await joinList({ ...kaisa, fulfillmentDate: FIVE_LEFT })).toMatchObject({ status: 409, body: { code: "DAY_HAS_ROOM" } });
    expect(await joinList({ ...kaisa, fulfillmentDate: SOLD_OUT })).toMatchObject({ status: 409, body: { code: "DATE_CLOSED" } });
    expect(await joinList({ ...kaisa, fulfillmentDate: CLOSED })).toMatchObject({ status: 409, body: { code: "DATE_CLOSED" } });
    expect(await joinList({ ...kaisa, fulfillmentDate: "2000-01-03" })).toMatchObject({ status: 409, body: { code: "DATE_CLOSED" } });
    expect(await joinList({ ...kaisa, fulfillmentDate: today() })).toMatchObject({ status: 409, body: { code: "SAME_DAY_CUTOFF" } });
    expect(await add({ ...kaisa, fulfillmentDate: SOLD_OUT })).toMatchObject({ status: 409, body: { code: "DATE_CLOSED" } });
    expect(await add({ ...kaisa, fulfillmentDate: ROOM })).toMatchObject({ status: 409, body: { code: "DAY_HAS_ROOM" } });
    expect(await places()).toEqual([]);
  });

  it("keeps orders as they were: none left and sold out by hand are sold out", async () => {
    await expect(webOrder(NONE_LEFT, "none")).rejects.toMatchObject({ code: "SOLD_OUT" });
    await expect(webOrder(SOLD_OUT, "sold-out")).rejects.toMatchObject({ code: "SOLD_OUT" });
  });

  it("calls a day without litres closed for a customer's order and wish, while staff can still save a place (#1521)", async () => {
    await database.update(availability).set({ capacityMl: 0, reservedMl: 0 }).where(eq(availability.id, `blue-${NONE_LEFT}`));
    await expect(webOrder(NONE_LEFT, "no-litres")).rejects.toMatchObject({ code: "DATE_CLOSED" });
    expect(await joinList(kaisa)).toMatchObject({ status: 409, body: { code: "DATE_CLOSED" } });
    expect(await places()).toEqual([]);
    expect(await add(kaisa)).toMatchObject({ status: 201 });
  });

  it("lets customers wait only for what the shop sells them, and staff also while the shop is paused or for a berry only staff sell", async () => {
    const lingonberry = { ...kaisa, productId: "staff-only", packageId: "staff-ten" };
    expect(await joinList(lingonberry)).toMatchObject({ status: 404, body: { code: "NOT_AVAILABLE" } });
    expect(await add(lingonberry, cookies.staff)).toMatchObject({ status: 201 });
    await database.update(shops).set({ active: false }).where(eq(shops.id, "shop-main"));
    expect(await joinList(kaisa)).toMatchObject({ status: 409, body: { code: "SHOP_PAUSED" } });
    const added = await add(kaisa, cookies.staff);
    expect(added).toMatchObject({ status: 201, body: { data: { view: "waiting", dayOpen: true } } });
    await freeLitres(NONE_LEFT, 5000);
    expect((await list("?view=to_contact")).body.data.items.map(({ id }: { id: string }) => id)).toEqual([added.body.data.id]);
  });

  it("refuses customers when the season is over, by the product's dates and by the shared seasons (#1196)", async () => {
    await database.update(products).set({ availableThrough: "2099-08-01" }).where(eq(products.id, "blue"));
    expect(await joinList(kaisa)).toMatchObject({ status: 409, body: { code: "DATE_CLOSED" } });
    await database.update(products).set({ availableThrough: "2099-12-31" }).where(eq(products.id, "blue"));

    const now = new Date().toISOString();
    await database.insert(seasons).values({ id: "summer", shopId: "shop-main", nameFi: "Kesä", nameEn: "Summer", startDate: "2099-06-01", endDate: "2099-08-31", status: "ACTIVE", createdAt: now, updatedAt: now });
    await database.insert(harvestSeasons).values({ id: "blue-august", shopId: "shop-main", productId: "blue", sharedSeasonId: "summer", nameFi: "Mustikka", nameEn: "Bilberry", startDate: "2099-08-01", endDate: "2099-08-31", status: "ACTIVE", createdAt: now, updatedAt: now });
    await database.update(availability).set({ seasonId: "blue-august" }).where(eq(availability.id, `blue-${NONE_LEFT}`));
    process.env.SHARED_SEASONS_ENFORCED = "true";
    resetEnvForTests();
    try {
      expect(await joinList(kaisa)).toMatchObject({ status: 201 });
      await database.update(harvestSeasons).set({ status: "COMPLETED" }).where(eq(harvestSeasons.id, "blue-august"));
      await database.update(seasons).set({ status: "COMPLETED" }).where(eq(seasons.id, "summer"));
      expect(await joinList({ ...kaisa, phone: "040 555 0102" })).toMatchObject({ status: 409, body: { code: "DATE_CLOSED" } });
    } finally {
      delete process.env.SHARED_SEASONS_ENFORCED;
      resetEnvForTests();
    }
    expect(await places()).toHaveLength(1);
  });

  it("is closed to customers until the shop turns it on", async () => {
    await database.update(shops).set({ waitingListVisible: false }).where(eq(shops.id, "shop-main"));
    expect(await joinList(kaisa)).toMatchObject({ status: 404, body: { code: "NOT_AVAILABLE" } });
    expect((await add(kaisa)).status).toBe(201);
  });
});

describe("the shop's form tells nobody who waits", () => {
  it("rejects a stale season and even one free small size, then accepts a full berry without a day", async () => {
    const wish = { ...kaisa, packageId: "ten", fulfillmentDate: null, waitWindow: "dates:2000-01-01:2099-12-31" };
    expect(await joinList({ ...wish, waitWindow: "dates:2000-01-01:2099-11-30" })).toMatchObject({ status: 409, body: { code: "DATE_CLOSED" } });
    await freeLitres(ROOM, 0);
    expect(await joinList(wish)).toMatchObject({ status: 409, body: { code: "DAY_HAS_ROOM" } });
    await freeLitres(FIVE_LEFT, 0);
    expect((await joinList(wish)).status).toBe(201);
    expect((await joinList({ ...wish, quantity: 2 })).status).toBe(201);
    expect(await places()).toMatchObject([{ fulfillmentDate: null, quantity: 2 }]);
  });

  it("answers the same for a new place, the same number again, a repeated key and a sixth day, and saves the change only", async () => {
    const shape = ({ status, body }: { status: number; body: { data: unknown } }) => ({ status, data: body.data });
    const first = shape(await joinList(kaisa));
    // The same number, berry and day, typed another way: the first place changes and keeps its turn.
    const again = shape(await joinList({ ...kaisa, phone: "+358 40 555 0101", packageId: "ten", quantity: 2, name: "Kaisa E", language: "en" }));
    const repeated = { ...kaisa, fulfillmentDate: FULL_DAYS[0], idempotencyKey: "repeated-key-0000001" };
    const sent = shape(await joinList(repeated));
    const resent = shape(await joinList(repeated));
    for (const date of FULL_DAYS.slice(1, 4)) await joinList({ ...kaisa, fulfillmentDate: date });
    const sixth = shape(await joinList({ ...kaisa, fulfillmentDate: FULL_DAYS[4] }));
    for (const answered of [again, sent, resent, sixth]) expect(answered).toEqual(first);
    const saved = await places();
    expect(saved).toHaveLength(5);
    expect(saved.find(({ fulfillmentDate }) => fulfillmentDate === NONE_LEFT)).toMatchObject({ packageId: "ten", quantity: 2, name: "Kaisa E", language: "en", version: 2 });
    expect(saved.some(({ fulfillmentDate }) => fulfillmentDate === FULL_DAYS[4])).toBe(false);
    // Staff are told.
    expect(await add({ ...kaisa, fulfillmentDate: FULL_DAYS[4] })).toMatchObject({ status: 409, body: { code: "TOO_MANY_PLACES" } });
    // Another wish under a used key answers the same too, whether or not the key made a place.
    const updateKey = { ...kaisa, idempotencyKey: "update-path-key-00001" };
    for (const answered of [shape(await joinList({ ...repeated, name: "Somebody Else" })), shape(await joinList(updateKey)), shape(await joinList({ ...updateKey, name: "Somebody Else" }))]) expect(answered).toEqual(first);
    expect(await places()).toHaveLength(5);
    expect(await add({ ...kaisa, fulfillmentDate: FULL_DAYS[4], idempotencyKey: "repeated-key-0000001" })).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_CONFLICT" } });
  });

  it("counts only open places towards the 5, and checks them again when one is put back", async () => {
    const ids: string[] = [];
    for (const date of FULL_DAYS.slice(0, 5)) ids.push((await add({ ...kaisa, fulfillmentDate: date })).body.data.id);
    const archived = (await change(ids[0], { action: "ARCHIVE", expectedVersion: 1 })).body.data;
    // A place whose day has passed is not open either.
    await database.insert(waitingListEntries).values({ id: "passed", shopId: "shop-main", productId: "blue", packageId: "five", quantity: 1, fulfillmentDate: addCalendarDays(today(), -1), name: "Kaisa Esimerkki", phone: "+358405550101", language: "fi", source: "PHONE", idempotencyKey: "passed-place-key", createdAt: "2000-01-01T08:00:00.000Z", updatedAt: "2000-01-01T08:00:00.000Z" });
    expect((await add({ ...kaisa, fulfillmentDate: FULL_DAYS[5] })).status).toBe(201);
    expect(await change(ids[0], { action: "PUT_BACK", expectedVersion: archived.version })).toMatchObject({ status: 409, body: { code: "TOO_MANY_PLACES" } });
    expect(await change("passed", { action: "ARCHIVE", expectedVersion: 1 })).toMatchObject({ status: 200 });
    expect(await change("passed", { action: "PUT_BACK", expectedVersion: 2 })).toMatchObject({ status: 409, body: { code: "DATE_CLOSED" } });
    // The same number, berry and day is open again under a new place.
    await change(ids[1], { action: "ARCHIVE", expectedVersion: 1 });
    const replaced = await add({ ...kaisa, fulfillmentDate: FULL_DAYS[1] });
    expect(replaced.status).toBe(201);
    expect(await change(ids[1], { action: "PUT_BACK", expectedVersion: 2 })).toMatchObject({ status: 409, body: { code: "WAITING_PLACE_TAKEN" } });
    await change(replaced.body.data.id, { action: "ARCHIVE", expectedVersion: 1 });
    expect(await change(ids[1], { action: "PUT_BACK", expectedVersion: 2 })).toMatchObject({ status: 200, body: { data: { view: "waiting", archivedAt: null } } });
  });

  it("refuses a body over 16 KB, another website, no origin, and the sixth send in an hour", async () => {
    expect(await joinList(kaisa, { raw: JSON.stringify({ ...kaisa, idempotencyKey: "big-body-key-000001", name: "x".repeat(17_000) }) })).toMatchObject({ status: 413 });
    expect(await joinList(kaisa, { origin: "https://example.invalid" })).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    expect(await joinList(kaisa, { origin: null })).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    for (let send = 0; send < 5; send++) expect((await joinList({ ...kaisa, fulfillmentDate: FULL_DAYS[send] }, { address: "203.0.113.9" })).status).toBe(201);
    expect(await joinList({ ...kaisa, fulfillmentDate: FULL_DAYS[5] }, { address: "203.0.113.9" })).toMatchObject({ status: 429, body: { code: "TOO_MANY_REQUESTS" } });
    expect(await places()).toHaveLength(5);
  });
});

describe("a size that staff change while somebody waits for it (#1369)", () => {
  const alerts = () => database.select().from(notifications).where(eq(notifications.category, "WAITING_LIST_FREE"));
  const litresNow = (volumeMl: number) => updateAdminPackage(database, { actor: { id: "admin", role: "ADMIN", shopId: "shop-main" }, shop: { id: "shop-main" } }, "ten", { volumeMl });
  const two = { ...kaisa, packageId: "ten", quantity: 2 };

  it("keeps the litres the person asked for, and counts who fits in the size as it is now", async () => {
    expect((await joinList({ ...two, shownVolumeMl: 20000 })).status).toBe(201);
    await litresNow(8000);
    expect((await list()).body.data.items).toMatchObject([{ requestedMl: 20000, wantedMl: 16000, quantity: 2, view: "waiting" }]);
    expect((await places()).map(({ requestedMl }) => requestedMl)).toEqual([20000]);
  });

  it("takes the new litres when the same number asks for the same day again", async () => {
    await joinList(two);
    await litresNow(8000);
    await joinList({ ...kaisa, packageId: "five", shownVolumeMl: 5000 });
    expect((await list()).body.data.items).toMatchObject([{ requestedMl: 5000, wantedMl: 5000 }]);
  });

  it("rings the bell when a smaller size lets somebody in line fit a day, and not for a larger one", async () => {
    await freeLitres(NONE_LEFT, 9000);
    await joinList({ ...kaisa, packageId: "ten" });
    await litresNow(12000);
    expect(await alerts()).toEqual([]);
    await litresNow(8000);
    expect((await alerts()).map(({ body }) => body)).toEqual([expect.stringContaining("1 person on the waiting list can get bilberry for")]);
    expect((await list("?view=to_contact")).body.data.items).toMatchObject([{ requestedMl: 10000, wantedMl: 8000 }]);
  });

  it("rings the bell when a larger size passes the person ahead, and the one behind now fits", async () => {
    await freeLitres(NONE_LEFT, 4000);
    await joinList({ ...kaisa, packageId: "ten" });
    await joinList({ ...kaisa, phone: "040 555 0102", name: "Olavi Esimerkki" });
    await freeLitres(NONE_LEFT, 10000);
    expect((await list("?view=to_contact")).body.data.items).toMatchObject([{ name: "Kaisa Esimerkki" }]);
    await litresNow(12000);
    expect((await list("?view=to_contact")).body.data.items).toMatchObject([{ name: "Olavi Esimerkki" }]);
    expect(await alerts()).toHaveLength(1);
  });

  it("saves nothing when the shop's form showed other litres than the size has now", async () => {
    await litresNow(8000);
    expect(await joinList({ ...two, quantity: 1, shownVolumeMl: 10000 })).toMatchObject({ status: 409, body: { code: "PACKAGE_CHANGED" } });
    // Only a 10 litre size is taken in a number, so a form from before says the same.
    expect(await joinList({ ...two, shownVolumeMl: 20000 })).toMatchObject({ status: 422, body: { code: "INVALID_QUANTITY" } });
    await freeLitres(FIVE_LEFT, 0);
    await freeLitres(ROOM, 0);
    const anyDay = { ...kaisa, packageId: "ten", fulfillmentDate: null, waitWindow: "dates:2000-01-01:2099-12-31", shownVolumeMl: 10000 };
    expect(await joinList(anyDay)).toMatchObject({ status: 409, body: { code: "PACKAGE_CHANGED" } });
    expect(await places()).toEqual([]);
  });
});

describe("first in line, worked out on reading", () => {
  /** Timo wants 20 L, Kaisa 5 L and Liisa 10 L of the same full day, in that order. */
  async function threeWait() {
    const timo = (await add({ ...kaisa, packageId: "ten", quantity: 2, name: "Timo Esimerkki", phone: "040 555 0102" })).body.data;
    const kaisaPlace = (await add(kaisa)).body.data;
    const liisa = (await add({ ...kaisa, packageId: "ten", name: "Liisa Esimerkki", phone: "040 555 0103" })).body.data;
    for (const [index, { id }] of [timo, kaisaPlace, liisa].entries()) await database.update(waitingListEntries).set({ createdAt: `2026-12-0${index + 1}T08:00:00.000Z` }).where(eq(waitingListEntries.id, id));
    return { timo, kaisa: kaisaPlace, liisa };
  }
  const line = async () => Object.fromEntries((await list()).body.data.items.map((row: { name: string; view: string; place: number; fits: boolean; passedOver: Array<{ name: string }> }) => [row.name.split(" ")[0], { view: row.view, place: row.place, fits: row.fits, passedOver: row.passedOver.map(({ name }) => name.split(" ")[0]) }]));

  it("reads the day's litres also when the first person's size is no longer sold", async () => {
    const { kaisa: second } = await threeWait();
    await database.update(packages).set({ active: false }).where(eq(packages.id, "ten"));
    await freeLitres(NONE_LEFT, 5000);
    expect((await line()).Kaisa).toEqual({ view: "to_contact", place: 2, fits: true, passedOver: ["Timo"] });
    expect((await getOne(second.id)).body.data).toMatchObject({ dayOpen: true, freeMl: 5000 });
  });

  it("passes over a person who wants more than is free, and says so to the one who fits", async () => {
    await threeWait();
    expect(await line()).toEqual({
      Timo: { view: "waiting", place: 1, fits: false, passedOver: [] },
      Kaisa: { view: "waiting", place: 2, fits: false, passedOver: [] },
      Liisa: { view: "waiting", place: 3, fits: false, passedOver: [] },
    });
    await freeLitres(NONE_LEFT, 10000);
    expect(await line()).toEqual({
      Timo: { view: "waiting", place: 1, fits: false, passedOver: [] },
      Kaisa: { view: "to_contact", place: 2, fits: true, passedOver: ["Timo"] },
      // Kaisa's 5 L leave 5 L, fewer than Liisa wants.
      Liisa: { view: "waiting", place: 3, fits: false, passedOver: [] },
    });
  });

  it("lets somebody who was asked keep the offer, and puts somebody who did not answer after those not asked", async () => {
    const { kaisa: asked, liisa } = await threeWait();
    await freeLitres(NONE_LEFT, 10000);
    await change(liisa.id, { action: "ASKED", via: "TEXT", expectedVersion: 1 });
    expect(await line()).toEqual({
      Liisa: { view: "contacted", place: 1, fits: true, passedOver: [] },
      Timo: { view: "waiting", place: 2, fits: false, passedOver: [] },
      Kaisa: { view: "waiting", place: 3, fits: false, passedOver: [] },
    });
    await change(liisa.id, { action: "NO_ANSWER", expectedVersion: 2 });
    expect(await line()).toEqual({
      Timo: { view: "waiting", place: 1, fits: false, passedOver: [] },
      Kaisa: { view: "to_contact", place: 2, fits: true, passedOver: ["Timo"] },
      Liisa: { view: "contacted", place: 3, fits: false, passedOver: [] },
    });
    // Freed litres are not held: anybody can still reserve them in the shop.
    await change(asked.id, { action: "ASKED", via: "WHATSAPP", expectedVersion: 1 });
    await webOrder(NONE_LEFT, "taken-while-asked-1");
    await webOrder(NONE_LEFT, "taken-while-asked-2");
    expect((await line()).Kaisa).toEqual({ view: "contacted", place: 1, fits: false, passedOver: [] });
  });

  it("puts the exact day before 'any new day', and brings back somebody offered another day when their own day frees up", async () => {
    const { timo } = await threeWait();
    await database.insert(waitingListEntries).values({ id: "any-day", shopId: "shop-main", productId: "blue", packageId: "five", quantity: 1, fulfillmentDate: null, waitsThrough: "2099-12-31", name: "Aino Esimerkki", phone: "+358405550104", language: "fi", source: "PHONE", idempotencyKey: "any-new-day-key", createdAt: "2026-11-01T08:00:00.000Z", updatedAt: "2026-11-01T08:00:00.000Z" });
    await change(timo.id, { action: "ASKED", via: "PHONE", otherDay: true, expectedVersion: 1 });
    expect((await line()).Timo).toMatchObject({ view: "contacted" });
    await freeLitres(NONE_LEFT, 20000);
    const read = await line();
    expect(read.Timo).toEqual({ view: "to_contact", place: 1, fits: true, passedOver: [] });
    expect(read.Kaisa).toMatchObject({ view: "waiting", fits: false });
    // Timo's 20 L leave nothing on his day, so the next day with 5 L is found.
    expect(read.Aino).toMatchObject({ view: "to_contact", fits: true });
    expect((await getOne("any-day")).body.data).toMatchObject({ suggestedDate: FIVE_LEFT });
  });
});

describe("staff's work with a place", () => {
  it("says the price at today's price and the saved customer only to a reader of customers", async () => {
    await createCustomer(database, { name: "Kaisa Esimerkki", mobile: "+358405550101" });
    const { id } = (await add({ ...kaisa, packageId: "ten", quantity: 2 })).body.data;
    await database.update(packages).set({ priceCents: 4000 }).where(eq(packages.id, "ten"));
    const [saved] = await database.select({ id: customers.id }).from(customers);
    expect((await getOne(id)).body.data).toMatchObject({ priceCents: 8000, wantedMl: 20000, savedCustomerId: saved.id });
    expect((await getOne(id, cookies.staff)).body.data).toMatchObject({ savedCustomerId: saved.id });
    await database.update(customers).set({ mobile: null });
    expect((await getOne(id)).body.data.savedCustomerId).toBe(saved.id);
  });

  it("refuses a request without a session, without the right, with wrong input, with an old version, and another shop's place", async () => {
    const { id } = (await add(kaisa)).body.data;
    expect((await list("", "")).status).toBe(401);
    expect((await add(kaisa, "")).status).toBe(401);
    expect((await change(id, { action: "ARCHIVE", expectedVersion: 1 }, "")).status).toBe(401);
    for (const refused of [await list("", cookies.content), await add(kaisa, cookies.content), await getOne(id, cookies.content), await change(id, { action: "ARCHIVE", expectedVersion: 1 }, cookies.content), await remove(id, { expectedVersion: 1, reason: "Asked" }, cookies.content)]) {
      expect(refused).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    }
    expect((await add({ ...kaisa, quantity: 0 })).status).toBe(422);
    expect(await add({ ...kaisa, phone: "040" })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect((await change(id, { action: "ASKED", expectedVersion: 1 })).status).toBe(422);
    expect((await change(id, { action: "SHOUT", expectedVersion: 1 })).status).toBe(422);
    expect((await list("?view=everyone")).status).toBe(422);
    expect(await change(id, { action: "ARCHIVE", expectedVersion: 7 })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    await database.insert(waitingListEntries).values({ ...(await places())[0], id: "other-shop", shopId: "shop-other", idempotencyKey: "other-shop-key" });
    expect((await getOne("other-shop")).status).toBe(404);
    expect((await change("other-shop", { action: "ARCHIVE", expectedVersion: 1 })).status).toBe(404);
    expect((await remove("other-shop", { expectedVersion: 1, reason: "Asked" })).status).toBe(404);
    expect((await list()).body.data.total).toBe(1);
  });

  it("deletes only from the Archive, with a reason that the audit log keeps, and never the name or number", async () => {
    const { id } = (await add(kaisa)).body.data;
    expect(await remove(id, { expectedVersion: 1, reason: "Asked us to" })).toMatchObject({ status: 409, body: { code: "INVALID_TRANSITION" } });
    await change(id, { action: "ARCHIVE", expectedVersion: 1 });
    expect(await remove(id, { expectedVersion: 2, reason: " " })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect(await remove(id, { expectedVersion: 2, reason: "Asked us to" })).toMatchObject({ status: 200, body: { data: { deleted: true, id } } });
    expect(await places()).toEqual([]);
    const entries = await database.select().from(auditEntries).where(eq(auditEntries.entityType, "waiting_list_entry"));
    expect(entries.map(({ action, actor }) => [action, actor])).toEqual([["waiting_list.created", "admin"], ["waiting_list.archived", "admin"], ["waiting_list.deleted", "admin"]]);
    expect(JSON.parse(entries[2].detailsJson!)).toMatchObject({ reason: "Asked us to" });
    for (const { detailsJson } of entries) expect(withoutRandomDigits(detailsJson)).not.toMatch(/Kaisa|555|0101/);
    expect(getAuditSeverity("waiting_list.deleted")).toBe("HIGH");
    expect(getAuditSeverity("data.cleaned_up")).toBe("STANDARD");
  });

  it("keeps a product or size that somebody waits for", async () => {
    await add(kaisa);
    await expect(deletePackage(database, "five", "admin")).rejects.toMatchObject({ code: "PACKAGE_IN_USE" });
    await expect(deleteProduct(database, "blue", "admin")).rejects.toMatchObject({ code: "PRODUCT_IN_USE", detail: { waitingPlaces: 1 } });
  });

  it("does not import the inbox", () => {
    expect(readFileSync(join(process.cwd(), "src/domain/waiting-list.ts"), "utf8")).not.toMatch(/from "[^"]*inbox/);
  });
});

describe("[LNK-12] An order that staff make from the waiting list closes that place together with the order", () => {
  const order = async (body: object, cookie = cookies.admin) => answer(await ORDER(send("http://localhost/api/admin/orders/external", "POST", {
    productId: "blue", packageId: "five", quantity: 1, fulfillmentDate: ROOM, fulfillmentMethod: "PICKUP", customerName: "Kaisa Esimerkki", mobile: "040 555 0101",
    status: "NEW", source: "PHONE", idempotencyKey: `staff-order-${Math.random().toString(36).slice(2)}`, ...body,
  }, cookie)));

  it("closes the place with the order, on another day than the one wanted", async () => {
    const { id } = (await add(kaisa)).body.data;
    const made = await order({ waitingEntry: { id, expectedVersion: 1 } });
    expect(made.status).toBe(201);
    expect((await getOne(id)).body.data).toMatchObject({ view: "archive", orderId: made.body.data.id, version: 2 });
    const [entry] = await database.select().from(auditEntries).where(and(eq(auditEntries.action, "waiting_list.ordered"), eq(auditEntries.entityId, id)));
    expect(JSON.parse(entry.detailsJson!)).toEqual({ orderId: made.body.data.id });
  });

  it("saves no order when the place changed, and keeps the place open when the question who orders is not answered", async () => {
    const { id } = (await add(kaisa)).body.data;
    expect(await order({ waitingEntry: { id, expectedVersion: 9 } })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    await createCustomer(database, { name: "Aino Esimerkki", mobile: "+358405550101" });
    expect(await order({ customerName: "Pekka Esimerkki", waitingEntry: { id, expectedVersion: 1 } })).toMatchObject({ status: 409, body: { code: "CUSTOMER_QUESTION_OPEN" } });
    expect(await database.select().from(orders)).toEqual([]);
    expect((await getOne(id)).body.data).toMatchObject({ archivedAt: null, orderId: null, version: 1 });
    expect(await database.select().from(availability).where(eq(availability.id, `blue-${ROOM}`))).toMatchObject([{ reservedMl: 0 }]);
  });
});

/** Two harvests of the bilberry, one after the other, each in its own season: 10 to 14 and 15 to 20 August. */
async function twoHarvests() {
  const now = new Date().toISOString();
  for (const [id, startDate, endDate] of [["early", NONE_LEFT, CLOSED], ["late", FULL_DAYS[0], FULL_DAYS[5]]]) {
    await database.insert(seasons).values({ id: `${id}-season`, shopId: "shop-main", nameFi: id, nameEn: id, startDate, endDate, status: "ACTIVE", createdAt: now, updatedAt: now });
    await database.insert(harvestSeasons).values({ id, shopId: "shop-main", productId: "blue", sharedSeasonId: `${id}-season`, nameFi: id, nameEn: id, startDate, endDate, status: "ACTIVE", createdAt: now, updatedAt: now });
    await database.update(availability).set({ seasonId: id }).where(and(eq(availability.productId, "blue"), between(availability.businessDate, startDate, endDate)));
  }
}

describe("[LNK-08] A customer's own order closes their place on the waiting list when it gives them what they wait for", () => {
  let sent = 0;
  /** Kaisa reserves in the shop, with her number typed in another way than on the list. */
  const reserve = (wish: object = {}) => submitOrder(database, { shopId: "shop-main", locale: "fi", productId: "blue", packageId: "five", quantity: 1, fulfillmentDate: NONE_LEFT, fulfillmentMethod: "PICKUP", customerName: "K. Esimerkki", mobile: "+358 40 555 0101", idempotencyKey: `own-order-${++sent}-key-1234`, ...wish });
  const waits = async (wish: object = {}) => { await database.update(availability).set({ reservedMl: 20000 }).where(eq(availability.productId, "blue")); expect((await joinList({ ...kaisa, ...wish })).status).toBe(201); };
  const free = (date: string) => freeLitres(date, 20_000);
  const place = async (cookie = cookies.admin) => { const [{ id }] = await places(); return (await getOne(id, cookie)).body.data; };
  const made = async () => (await database.select().from(orders)).at(-1)!;

  it("closes the place for the same number, berry and day with at least the litres they wait for, and shows the order", async () => {
    await waits();
    await free(NONE_LEFT);
    const receipt = await reserve({ packageId: "ten" });
    const order = await made();
    expect(await place()).toMatchObject({ view: "archive", orderId: order.id, version: 2 });
    const entries = await database.select().from(auditEntries).where(eq(auditEntries.entityType, "waiting_list_entry"));
    expect(entries.map(({ action, actor, detailsJson }) => [action, actor, JSON.parse(detailsJson!)]).at(-1)).toEqual(["waiting_list.reserved_by_customer", "public", { orderId: order.id }]);
    // What the customer reads is the same as without a place.
    await free(ROOM);
    expect(Object.keys(receipt).sort()).toEqual(Object.keys(await reserve({ mobile: "040 555 0999", fulfillmentDate: ROOM })).sort());
  });

  it("closes a place that waits for any new day, in its own harvest", async () => {
    await database.insert(waitingListEntries).values({ id: "any", shopId: "shop-main", productId: "blue", packageId: "ten", quantity: 1, fulfillmentDate: null, waitsThrough: ROOM, name: "Kaisa", phone: "+358405550101", language: "fi", source: "WEBSITE", idempotencyKey: "any-new-day-key", createdAt: "2026-12-01T08:00:00.000Z", updatedAt: "2026-12-01T08:00:00.000Z" });
    await free(FULL_DAYS[0]);
    await free(ROOM);
    // Fewer litres, and a day after the harvest they wait in.
    await reserve({ fulfillmentDate: ROOM });
    await reserve({ packageId: "ten", fulfillmentDate: FULL_DAYS[0] });
    expect((await place()).orderId).toBeNull();
    await reserve({ packageId: "ten", fulfillmentDate: ROOM });
    expect(await place()).toMatchObject({ view: "archive", orderId: (await made()).id });
  });

  it.each([true, false])("closes a place that waits for any new day of a harvest, not with an order in the next one (shared seasons enforced: %s)", async (enforced) => {
    await twoHarvests();
    process.env.SHARED_SEASONS_ENFORCED = String(enforced);
    resetEnvForTests();
    try {
      await waits({ fulfillmentDate: null, waitWindow: "harvest:early" });
      await free(FULL_DAYS[0]);
      await free(ROOM);
      await reserve({ fulfillmentDate: FULL_DAYS[0] });
      expect(await place()).toMatchObject({ orderId: null, version: 1 });
      await reserve({ fulfillmentDate: ROOM });
      expect(await place()).toMatchObject({ view: "archive", orderId: (await made()).id });
    } finally {
      delete process.env.SHARED_SEASONS_ENFORCED;
      resetEnvForTests();
    }
  });

  it.each([["another day", {}, { fulfillmentDate: ROOM }, 5000], ["fewer litres", { packageId: "ten" }, {}, 5000], ["fewer buckets", { packageId: "ten", quantity: 2 }, { packageId: "ten" }, 10_000]])("keeps the place for %s, and staff see the order on it", async (_, wish, order, volumeMl) => {
    await waits(wish);
    await free(ROOM);
    await free(NONE_LEFT);
    await reserve(order);
    const { id, fulfillmentDate } = await made();
    expect(await place()).toMatchObject({ orderId: null, version: 1, alsoOrdered: [{ orderId: id, fulfillmentDate, volumeMl }] });
    expect((await list()).body.data.items[0].alsoOrdered).toHaveLength(1);
    // Cancelled, it is no longer something they have.
    await transitionOrder(database, { actor: "admin", orderId: id, status: "CUSTOMER_DECLINED", reason: "Cannot come", expectedVersion: 1 });
    expect((await place()).alsoOrdered).toEqual([]);
  });

  it("shows the order only to somebody who may read orders", async () => {
    await waits();
    await free(ROOM);
    await reserve({ fulfillmentDate: ROOM });
    expect((await place(cookies.staff)).alsoOrdered).toHaveLength(1);
    await setTestPermission(database, { userId: "staff", permission: "orders.read", granted: false });
    // A changed right signs the person out.
    cookies.staff = (await authenticatedTestRequest(database, "staff@example.test", "Disposable-test-password-349!")).headers.get("cookie")!;
    expect(await place(cookies.staff)).not.toHaveProperty("alsoOrdered");
    expect((await list("", cookies.staff)).body.data.items[0]).not.toHaveProperty("alsoOrdered");
  });

  it("does nothing for another berry or another number", async () => {
    await database.insert(products).values({ id: "rasp", shopId: "shop-main", code: "rasp", slug: "rasp", nameFi: "Vadelma", nameEn: "Raspberry", descriptionFi: "", descriptionEn: "", availableFrom: "2000-01-01", availableThrough: "2099-12-31", active: true, showOnReserve: true });
    await database.insert(packages).values({ id: "rasp-five", shopId: "shop-main", productId: "rasp", labelFi: "5 l", labelEn: "5 L", volumeMl: 5000, priceCents: 2000, isDefault: true });
    await database.insert(availability).values({ id: "rasp-day", shopId: "shop-main", productId: "rasp", businessDate: NONE_LEFT, capacityMl: 20000, updatedAt: new Date().toISOString() });
    await waits();
    await free(NONE_LEFT);
    await reserve({ productId: "rasp", packageId: "rasp-five" });
    await reserve({ mobile: "040 555 0999" });
    expect(await place()).toMatchObject({ orderId: null, version: 1, alsoOrdered: [] });
  });

  it("closes once when the same order is sent twice, and not at all when the order is refused", async () => {
    await waits();
    await expect(reserve()).rejects.toMatchObject({ code: "SOLD_OUT" });
    expect(await place()).toMatchObject({ orderId: null, version: 1 });
    await free(NONE_LEFT);
    await Promise.all([1, 2].map(() => reserve({ idempotencyKey: "pressed-twice-key-1234" })));
    await reserve({ idempotencyKey: "pressed-twice-key-1234" });
    expect(await place()).toMatchObject({ orderId: (await made()).id, version: 2 });
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "waiting_list.reserved_by_customer"))).toHaveLength(1);
  });

  it("stays closed when that order is cancelled, and the customer can join again", async () => {
    await waits();
    await free(NONE_LEFT);
    await reserve();
    await transitionOrder(database, { actor: "admin", orderId: (await made()).id, status: "CUSTOMER_DECLINED", reason: "Cannot come", expectedVersion: 1 });
    expect(await place()).toMatchObject({ view: "archive" });
    await waits();
    expect((await places()).map(({ orderId }) => !!orderId)).toEqual([true, false]);
  });
});

describe("erasing and the cleanup", () => {
  it("erases the places with the customer's number and leaves the others", async () => {
    const customer = await createCustomer(database, { name: "Kaisa Esimerkki", mobile: "+358405550101" });
    await add(kaisa);
    await add({ ...kaisa, name: "Timo Esimerkki", phone: "040 555 0102" });
    await anonymizeCustomer(database, customer.id, "admin");
    expect((await places()).map(({ name }) => name)).toEqual(["Timo Esimerkki"]);
  });

  it("deletes a place 7 days after it moved to the Archive, and never shows it after that", async () => {
    const stored = (id: string, values: Partial<typeof waitingListEntries.$inferInsert>) => database.insert(waitingListEntries).values({ id, shopId: "shop-main", productId: "blue", packageId: "five", quantity: 1, fulfillmentDate: FULL_DAYS[0], name: "Vanha Esimerkki", phone: `+35840555${id.length}${id.charCodeAt(0)}`, language: "fi", source: "PHONE", idempotencyKey: `${id}-key`, createdAt: "2026-01-01T08:00:00.000Z", updatedAt: "2026-01-01T08:00:00.000Z", ...values });
    const daysAgo = (days: number) => addCalendarDays(today(), -days);
    await stored("archived-8", { archivedAt: `${daysAgo(8)}T09:00:00.000Z` });
    await stored("archived-6", { archivedAt: `${daysAgo(6)}T09:00:00.000Z` });
    // Moved to the Archive the day after the day it waited for.
    await stored("day-8", { fulfillmentDate: daysAgo(8) });
    await stored("day-6", { fulfillmentDate: daysAgo(6) });
    expect(await cleanUpOldData(database, "DASHBOARD", { dryRun: true })).toMatchObject({ waitingPlaces: 2 });
    // Before any cleanup has run.
    expect((await getOne("archived-8")).status).toBe(404);
    expect(await change("day-8", { action: "PUT_BACK", expectedVersion: 1 })).toMatchObject({ status: 404 });
    // Opening the list starts the cleanup (#1197).
    const shown = (await list()).body.data.items.map(({ id }: { id: string }) => id).sort();
    expect(shown).toEqual(["archived-6", "day-6"]);
    expect((await places()).map(({ id }) => id).sort()).toEqual(["archived-6", "day-6"]);
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "data.cleaned_up"));
    expect(JSON.parse(entry.detailsJson!)).toEqual({ startedBy: "WAITING_LIST", waitingPlaces: 2 });
  });
});

describe("what the admin screen reads (#1197)", () => {
  const set = (id: string, values: Partial<typeof waitingListEntries.$inferInsert>) => database.update(waitingListEntries).set(values).where(eq(waitingListEntries.id, id));
  const menuCount = async () => (await getAdminNavigationSummary(database, { actor: { id: "admin", role: "ADMIN", shopId: "shop-main" }, shop: { id: "shop-main" } }, { orders: true, notifications: false, reviews: false, duplicates: false, endingCustomers: false, products: false, pickers: false, purchases: false, waitingList: true, inbox: false })).waitingListToContactCount;

  it("says why a day cannot be asked for, and when two hours have passed since the question", async () => {
    const { id } = (await add(kaisa)).body.data;
    expect((await getOne(id)).body.data).toMatchObject({ view: "waiting", dayOpen: true, dayClosedBecause: null, noAnswerDue: false });
    await database.update(availability).set({ manualSoldOut: true, reservedMl: 0 }).where(eq(availability.id, `blue-${NONE_LEFT}`));
    expect((await getOne(id)).body.data).toMatchObject({ view: "waiting", dayOpen: false, dayClosedBecause: "SOLD_OUT_BY_HAND" });
    await database.update(availability).set({ manualSoldOut: false, acceptsOrders: false }).where(eq(availability.id, `blue-${NONE_LEFT}`));
    expect((await getOne(id)).body.data).toMatchObject({ dayClosedBecause: "CLOSED" });
    await database.update(products).set({ active: false }).where(eq(products.id, "blue"));
    expect((await getOne(id)).body.data).toMatchObject({ dayClosedBecause: "NOT_SOLD" });

    await set(id, { askedAt: new Date(Date.now() - 119 * 60_000).toISOString(), askedVia: "TEXT" });
    expect((await getOne(id)).body.data).toMatchObject({ view: "contacted", noAnswerDue: false });
    await set(id, { askedAt: new Date(Date.now() - 121 * 60_000).toISOString() });
    expect((await getOne(id)).body.data).toMatchObject({ noAnswerDue: true });
    await set(id, { noAnswerAt: new Date().toISOString() });
    expect((await getOne(id)).body.data).toMatchObject({ noAnswerDue: false });
  });

  it("offers only other days in the next two weeks with enough litres for the whole wish", async () => {
    const { id } = (await add({ ...kaisa, packageId: "ten" })).body.data;
    const ahead = (days: number) => addCalendarDays(today(), days);
    const day = (date: string, values: Partial<typeof availability.$inferInsert>) => ({ id: `blue-${date}`, shopId: "shop-main", productId: "blue", businessDate: date, capacityMl: 20000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, updatedAt: "2026-01-01T00:00:00.000Z", ...values });
    await database.insert(availability).values([
      day(ahead(1), { reservedMl: 10000 }), // 10 L free: fits exactly
      day(ahead(2), { reservedMl: 15000 }), // 5 L: too few
      day(ahead(3), { manualSoldOut: true }),
      day(ahead(4), { acceptsOrders: false }),
      day(ahead(13), {}),
      day(ahead(14), {}), // beyond two weeks
    ]);
    const otherDays = async (place: string, cookie = cookies.staff) => answer(await OTHER_DAYS(new Request(`${base}/${place}/other-days`, { headers: { cookie } }), params(place)));
    expect(await otherDays(id)).toMatchObject({ status: 200, body: { data: { days: [{ date: ahead(1), freeMl: 10000 }, { date: ahead(13), freeMl: 20000 }] } } });
    expect((await otherDays(id, cookies.content)).status).toBe(403);
    expect((await otherDays(id, "")).status).toBe(401);
    expect((await otherDays("nobody")).status).toBe(404);
    await change(id, { action: "ARCHIVE", expectedVersion: 1 });
    expect((await otherDays(id)).body.data).toEqual({ days: [] });
  });

  it("gives the menu the same number as To contact, and none without the right", async () => {
    expect(await menuCount()).toBe(0);
    const timo = (await add({ ...kaisa, packageId: "ten", quantity: 2, name: "Timo Esimerkki", phone: "040 555 0102" })).body.data;
    const second = (await add(kaisa)).body.data;
    const asked = (await add({ ...kaisa, name: "Liisa Esimerkki", phone: "040 555 0103" })).body.data;
    const otherDay = (await add({ ...kaisa, name: "Olli Esimerkki", phone: "040 555 0104", fulfillmentDate: FULL_DAYS[0] })).body.data;
    for (const [index, { id }] of [timo, second, asked, otherDay].entries()) await set(id, { createdAt: `2026-12-0${index + 1}T08:00:00.000Z` });
    expect(await menuCount()).toBe(0);
    // 10 L: Timo is passed over, Kaisa fits; Liisa was asked, so she keeps her offer before Kaisa.
    await change(asked.id, { action: "ASKED", via: "PHONE", expectedVersion: 1 });
    await freeLitres(NONE_LEFT, 10000);
    // Olli was offered another day, and his own day now has room: he is to be contacted again.
    await change(otherDay.id, { action: "ASKED", via: "TEXT", otherDay: true, expectedVersion: 1 });
    await freeLitres(FULL_DAYS[0], 5000);
    const { summary } = (await list()).body.data;
    expect(summary.to_contact).toBe(2);
    expect(await menuCount()).toBe(2);
    await database.update(availability).set({ manualSoldOut: true }).where(eq(availability.id, `blue-${FULL_DAYS[0]}`));
    expect(await menuCount()).toBe((await list()).body.data.summary.to_contact);
    expect(await menuCount()).toBe(1);
    const counts = (orders: boolean, waitingList: boolean) => getAdminNavigationSummary(database, { actor: { id: "admin", role: "ADMIN", shopId: "shop-main" }, shop: { id: "shop-main" } }, { orders, notifications: false, reviews: false, duplicates: false, endingCustomers: false, products: false, pickers: false, purchases: false, waitingList, inbox: false });
    // A phone's menu has the list also for somebody who reads no orders (#1211).
    expect(await counts(false, true)).toMatchObject({ waitingListToContactCount: 1 });
    expect(await counts(true, false)).not.toHaveProperty("waitingListToContactCount");
  });
});

describe("when litres come free for somebody in line (#1197)", () => {
  /** ROOM holds 5 L, all of it taken by one order, and Kaisa waits for 5 L. */
  async function fullDay() {
    await database.update(availability).set({ capacityMl: 5000, reservedMl: 0 }).where(eq(availability.id, `blue-${ROOM}`));
    await webOrder(ROOM, "full");
    const [order] = await database.select().from(orders).where(eq(orders.fulfillmentDate, ROOM));
    const place = (await add({ ...kaisa, fulfillmentDate: ROOM })).body.data;
    return { order, place };
  }
  const alerts = () => database.select().from(notifications).where(eq(notifications.category, "WAITING_LIST_FREE"));

  it("[LNK-14] Cancelling an order on a full day tells staff that somebody on the waiting list can get berries", async () => {
    const { order } = await fullDay();
    expect(await alerts()).toEqual([]);
    await transitionOrder(database, { orderId: order.id, status: "CANCELLED", expectedVersion: order.version, reason: "Customer called", actor: "admin" });
    const [alert] = await alerts();
    expect(alert).toMatchObject({ title: "Litres free for the waiting list", body: "1 person on the waiting list can get bilberry for Thu 13 Aug." });
    // The end of the number in any form: a random ID can hold "555" alone.
    expect(JSON.stringify(alert)).not.toMatch(/Kaisa|555 ?0101/);
    const [day] = await database.select().from(availability).where(eq(availability.id, `blue-${ROOM}`));
    await updateAvailability(database, { id: day.id, operation: "CAPACITY", capacityMl: 10000, expectedVersion: day.version, actor: "admin" });
    expect(await alerts()).toHaveLength(1);
  });

  it("rings when more litres are planned, and shows the bell and the dashboard rows only to a reader of the list", async () => {
    const { place } = await fullDay();
    const [day] = await database.select().from(availability).where(eq(availability.id, `blue-${ROOM}`));
    await updateAvailability(database, { id: day.id, operation: "CAPACITY", capacityMl: 10000, expectedVersion: day.version, actor: "admin" });
    expect(await alerts()).toHaveLength(1);
    const bell = async (canReadWaitingList: boolean) => (await listNotifications(database, { state: "ALL" }, { actorId: "admin", canReadWaitingList })).items.map(({ category }) => category);
    expect(await bell(true)).toContain("WAITING_LIST_FREE");
    expect(await bell(false)).not.toContain("WAITING_LIST_FREE");

    const access = { canReadOrders: true, canReadPayments: true };
    expect((await getDashboard(database, { ...access, canReadWaitingList: true })).waitingList).toEqual([{ id: place.id, name: "Kaisa Esimerkki", productId: "blue", productNameEn: "Bilberry", wantedMl: 5000, fulfillmentDate: ROOM }]);
    expect(await getDashboard(database, access)).not.toHaveProperty("waitingList");
  });

  it("alerts for the wish a customer sent from the shop, and only for its corrected form (#1196)", async () => {
    await database.update(availability).set({ capacityMl: 5000, reservedMl: 0 }).where(eq(availability.id, `blue-${ROOM}`));
    await webOrder(ROOM, "full");
    const [order] = await database.select().from(orders).where(eq(orders.fulfillmentDate, ROOM));
    expect((await joinList({ ...kaisa, fulfillmentDate: ROOM })).status).toBe(201);
    // The same number, berry and day again: 10 L now, so the freed 5 L fit nobody.
    expect((await joinList({ ...kaisa, fulfillmentDate: ROOM, phone: "+358 40 555 0101", packageId: "ten" })).status).toBe(201);
    const [place] = await places();
    expect(await places()).toHaveLength(1);
    await transitionOrder(database, { orderId: order.id, status: "CANCELLED", expectedVersion: order.version, reason: "Customer called", actor: "admin" });
    expect(await alerts()).toEqual([]);
    const days = async () => (await answer(await DAYS(new Request(`${base}/days?from=${ROOM}&to=${ROOM}`, { headers: { cookie: cookies.staff } })))).body.data.days;
    expect(await days()).toEqual([expect.objectContaining({ people: 1, wantedMl: 10000, toContact: 0, freeMl: 5000 })]);

    const [day] = await database.select().from(availability).where(eq(availability.id, `blue-${ROOM}`));
    await updateAvailability(database, { id: day.id, operation: "CAPACITY", capacityMl: 10000, expectedVersion: day.version, actor: "admin" });
    expect((await alerts()).map(({ body }) => body)).toEqual(["1 person on the waiting list can get bilberry for Thu 13 Aug."]);
    expect(await days()).toEqual([expect.objectContaining({ people: 1, wantedMl: 10000, toContact: 1, freeMl: 10000 })]);
    expect((await getDashboard(database, { canReadOrders: true, canReadPayments: true, canReadWaitingList: true })).waitingList).toEqual([{ id: place.id, name: "Kaisa Esimerkki", productId: "blue", productNameEn: "Bilberry", wantedMl: 10000, fulfillmentDate: ROOM }]);
  });

  it("tells Availability who waits on each day, and refuses no session, no right and a wrong range", async () => {
    const days = async (query: string, cookie = cookies.staff) => answer(await DAYS(new Request(`${base}/days?${query}`, { headers: { cookie } })));
    await fullDay();
    expect((await add({ ...kaisa, fulfillmentDate: ROOM, packageId: "ten", name: "Timo Esimerkki", phone: "040 555 0102" })).status).toBe(201);
    await database.update(availability).set({ reservedMl: 0 }).where(eq(availability.id, `blue-${ROOM}`));
    // 5 L free: Timo's 10 L do not fit, Kaisa's 5 L do.
    expect(await days(`from=${ROOM}&to=${ROOM}`)).toMatchObject({ status: 200, body: { data: { days: [{ productId: "blue", date: ROOM, people: 2, wantedMl: 15000, toContact: 1, freeMl: 5000 }] } } });
    expect((await days(`from=${NONE_LEFT}&to=${FIVE_LEFT}`)).body.data).toEqual({ days: [], waiting: [{ productId: "blue", people: 2 }] });
    expect((await days(`from=${ROOM}&to=${ROOM}&productId=staff-only`)).body.data).toEqual({ days: [], waiting: [] });
    expect((await days(`from=${ROOM}&to=${ROOM}`, "")).status).toBe(401);
    expect((await days(`from=${ROOM}&to=${ROOM}`, cookies.content)).status).toBe(403);
    expect((await days(`from=${ROOM}&to=${NONE_LEFT}`)).status).toBe(422);
    expect((await days(`from=2099-01-01&to=2099-03-15`)).status).toBe(422);
    expect((await days("from=tomorrow&to=2099-01-01")).status).toBe(422);
  });
});

describe("the last litres of a day and the waiting list (#1444)", () => {
  const timo = { ...kaisa, name: "Timo Esimerkki", phone: "040 555 0102" };
  const views = async () => Object.fromEntries((await list()).body.data.items.map(({ name, view }: { name: string; view: string }) => [name.split(" ")[0], view]));
  const alerts = () => database.select().from(notifications).where(eq(notifications.category, "WAITING_LIST_FREE"));
  const editDay = async (values: { operation: "CAPACITY"; capacityMl: number } | { operation: "SOLD_OUT"; manualSoldOut: boolean; soldOutReason?: string }) => {
    const [day] = await database.select().from(availability).where(eq(availability.id, `blue-${NONE_LEFT}`));
    await updateAvailability(database, { ...values, id: day.id, expectedVersion: day.version, actor: "admin" } as Parameters<typeof updateAvailability>[1]);
  };

  it("[LNK-15] Customers can wait only for a full day. If the day has enough litres, they are told to reserve", async () => {
    expect((await joinList(kaisa)).status).toBe(201);
    expect((await joinList({ ...kaisa, packageId: "ten", fulfillmentDate: FIVE_LEFT })).status).toBe(201);
    // 5 L are left that day, and Timo wants 5 L.
    expect(await joinList({ ...timo, fulfillmentDate: FIVE_LEFT })).toMatchObject({ status: 409, body: { code: "DAY_HAS_ROOM" } });
    expect((await places()).map(({ name }) => name)).toEqual(["Kaisa Esimerkki", "Kaisa Esimerkki"]);
    await webOrder(FIVE_LEFT, "reserves-instead");
    expect((await joinList({ ...timo, fulfillmentDate: FIVE_LEFT })).status).toBe(201);
  });

  it("[LNK-16] The first in line is asked first. If she wants 10 L and only 5 L are free, the next person who fits is asked", async () => {
    await joinList({ ...kaisa, packageId: "ten" });
    await database.update(waitingListEntries).set({ createdAt: "2026-12-01T08:00:00.000Z" });
    await joinList(timo);
    expect(await views()).toEqual({ Kaisa: "waiting", Timo: "waiting" });
    await freeLitres(NONE_LEFT, 5000);
    expect(await views()).toEqual({ Kaisa: "waiting", Timo: "to_contact" });
    await freeLitres(NONE_LEFT, 10_000);
    expect(await views()).toEqual({ Kaisa: "to_contact", Timo: "waiting" });
  });

  it("[LNK-17] The same number, berry and day again changes the old place. One number can wait for at most 5 days", async () => {
    await joinList(kaisa);
    await joinList({ ...kaisa, phone: "+358 40 555 0101", packageId: "ten" });
    expect(await places()).toMatchObject([{ fulfillmentDate: NONE_LEFT, packageId: "ten" }]);
    for (const date of FULL_DAYS.slice(0, 5)) await joinList({ ...kaisa, fulfillmentDate: date });
    expect((await places()).map(({ fulfillmentDate }) => fulfillmentDate).sort()).toEqual([NONE_LEFT, ...FULL_DAYS.slice(0, 4)]);
    // Another number has its own five.
    await joinList({ ...timo, fulfillmentDate: FULL_DAYS[4] });
    expect(await places()).toHaveLength(6);
  });

  /** The three ways staff change a day: the day itself, the plan of one berry, and the plan of several. */
  const ways: Record<string, (to: { capacityMl: number; opens: boolean }) => Promise<unknown>> = {
    "the day": ({ capacityMl, opens }) => editDay(opens ? { operation: "SOLD_OUT", manualSoldOut: false } : { operation: "CAPACITY", capacityMl }),
    "a plan": async (to) => planAvailability(database, await plan(to)),
    "a plan of several berries": async (to) => planAvailabilityBatch(database, { plans: [await plan(to)] }),
  };
  const plan = async ({ capacityMl, opens }: { capacityMl: number; opens: boolean }) => {
    const [{ id, version }] = await database.select().from(availability).where(eq(availability.id, `blue-${NONE_LEFT}`));
    return { productId: "blue", frequency: "DAY" as const, startDate: NONE_LEFT, endDate: NONE_LEFT, capacityMl, ...(opens && { manualSoldOut: false }), expectedRows: [{ date: NONE_LEFT, availabilityId: id, version }] };
  };
  it.each(Object.keys(ways).flatMap((way) => [[way, "more litres"], [way, "a closed day opens"]]))("[LNK-18] Staff add litres or open a closed day: they are told who can get berries now: %s, %s", async (way, how) => {
    const opens = how === "a closed day opens";
    await joinList({ ...kaisa, packageId: "ten" });
    if (opens) {
      await editDay({ operation: "SOLD_OUT", manualSoldOut: true, soldOutReason: "Storm" });
      await editDay({ operation: "CAPACITY", capacityMl: 30_000 });
    }
    expect(await alerts()).toEqual([]);
    expect(await views()).toEqual({ Kaisa: "waiting" });
    await ways[way]({ capacityMl: 30_000, opens });
    expect((await alerts()).map(({ body }) => body)).toEqual(["1 person on the waiting list can get bilberry for Mon 10 Aug."]);
    expect(await views()).toEqual({ Kaisa: "to_contact" });
  });

  it("[LNK-19] Free litres are not kept for the waiting list: whoever reserves first gets them", async () => {
    await joinList(kaisa);
    await freeLitres(NONE_LEFT, 5000);
    expect(await views()).toEqual({ Kaisa: "to_contact" });
    // Also not after staff asked her.
    const [{ id, version }] = await places();
    expect((await change(id, { action: "ASKED", via: "TEXT", expectedVersion: version })).status).toBe(200);
    await webOrder(NONE_LEFT, "was-faster");
    expect(await database.select().from(orders)).toMatchObject([{ customerName: "Muu Asiakas", fulfillmentDate: NONE_LEFT }]);
    // She stays in line for the next time.
    expect(await views()).toEqual({ Kaisa: "contacted" });
  });
});

describe("any new day of one harvest (#1209)", () => {
  const anyDay = { ...kaisa, fulfillmentDate: null };
  const alerts = () => database.select().from(notifications).where(eq(notifications.category, "WAITING_LIST_FREE"));
  const only = async () => { const { items } = (await list()).body.data; expect(items).toHaveLength(1); return items[0]; };
  const enforce = (on: boolean) => { if (on) process.env.SHARED_SEASONS_ENFORCED = "true"; else delete process.env.SHARED_SEASONS_ENFORCED; resetEnvForTests(); };
  afterEach(() => enforce(false));

  /** Every day full. */
  beforeEach(async () => { await database.update(availability).set({ reservedMl: 20000 }).where(eq(availability.productId, "blue")); });

  const place = (id: string, values: Partial<typeof waitingListEntries.$inferInsert> = {}) => ({ id, shopId: "shop-main", productId: "blue", packageId: "five", quantity: 1, fulfillmentDate: null, name: `${id} Esimerkki`, phone: `+3584055502${id.length}${id.charCodeAt(0) % 10}`, language: "fi" as const, source: "WEBSITE" as const, idempotencyKey: `${id}-place-key`, createdAt: "2026-12-01T08:00:00.000Z", updatedAt: "2026-12-01T08:00:00.000Z", ...values });

  it.each([true, false])("waits in the harvest the page showed and never moves to the next (shared seasons enforced: %s)", async (enforced) => {
    await twoHarvests();
    enforce(enforced);
    expect(await joinList({ ...anyDay, waitWindow: "harvest:late" })).toMatchObject({ status: 409, body: { code: "DATE_CLOSED" } });
    expect((await joinList(anyDay)).status).toBe(422);
    expect((await joinList({ ...anyDay, waitWindow: "harvest:early" })).status).toBe(201);
    expect(await places()).toMatchObject([{ harvestId: "early", waitsThrough: null, fulfillmentDate: null }]);
    await freeLitres(FULL_DAYS[0], 20000);
    expect(await only()).toMatchObject({ view: "waiting", fits: false, suggestedDate: null, dayClosedBecause: null });
    await freeLitres(ROOM, 5000);
    await freeLitres(FIVE_LEFT, 5000);
    expect(await only()).toMatchObject({ view: "to_contact", fits: true, suggestedDate: FIVE_LEFT, freeMl: 5000 });
  });

  it("gives a day to who wants exactly that day first, then in turn, and only a whole wish", async () => {
    await twoHarvests();
    await database.insert(waitingListEntries).values([
      place("any-first", { harvestId: "early", packageId: "ten", createdAt: "2026-11-01T08:00:00.000Z" }),
      place("any-next", { harvestId: "early", createdAt: "2026-11-02T08:00:00.000Z" }),
      place("exact", { fulfillmentDate: ROOM, createdAt: "2026-12-05T08:00:00.000Z" }),
    ]);
    const suggested = async () => Object.fromEntries((await list()).body.data.items.map((row: { id: string; fits: boolean; suggestedDate: string | null; passedOver: Array<{ id: string }> }) => [row.id, [row.fits, row.suggestedDate, row.passedOver.map(({ id }) => id)]]));
    await freeLitres(ROOM, 5000);
    expect(await suggested()).toEqual({ exact: [true, null, []], "any-first": [false, null, []], "any-next": [false, null, []] });
    await freeLitres(ROOM, 10000);
    expect(await suggested()).toEqual({ exact: [true, null, []], "any-first": [false, null, []], "any-next": [true, ROOM, ["any-first"]] });
    await freeLitres(CLOSED, 20000);
    await freeLitres(ROOM, 20000);
    expect(await suggested()).toEqual({ exact: [true, null, []], "any-first": [true, ROOM, []], "any-next": [true, ROOM, []] });
  });

  it("tells the bell, the dashboard, Availability and the filter the day found, and counts everybody without a day", async () => {
    await twoHarvests();
    await joinList({ ...anyDay, waitWindow: "harvest:early" });
    const days = async (from: string, to: string) => (await answer(await DAYS(new Request(`${base}/days?from=${from}&to=${to}`, { headers: { cookie: cookies.staff } })))).body.data;
    expect(await days(ROOM, ROOM)).toEqual({ days: [], waiting: [{ productId: "blue", people: 1 }] });
    const plan = async (date: string, capacityMl: number) => {
      const [day] = await database.select().from(availability).where(eq(availability.id, `blue-${date}`));
      await updateAvailability(database, { id: day.id, operation: "CAPACITY", capacityMl, expectedVersion: day.version, actor: "admin" });
    };
    await plan(FULL_DAYS[1], 40000);
    expect(await alerts()).toEqual([]);
    await plan(ROOM, 30000);
    expect((await alerts()).map(({ body }) => body)).toEqual(["1 person on the waiting list can get bilberry for Thu 13 Aug."]);
    expect(await days(ROOM, ROOM)).toEqual({ days: [{ productId: "blue", date: ROOM, people: 1, wantedMl: 5000, toContact: 1, freeMl: 10000 }], waiting: [{ productId: "blue", people: 1 }] });
    expect((await days(NONE_LEFT, FIVE_LEFT)).days).toEqual([]);
    expect((await getDashboard(database, { canReadOrders: true, canReadPayments: true, canReadWaitingList: true })).waitingList).toMatchObject([{ fulfillmentDate: ROOM }]);
    expect((await list(`?date=${ROOM}`)).body.data.total).toBe(1);
    expect((await list(`?date=${NONE_LEFT}`)).body.data.total).toBe(0);
  });

  it("counts a place without a day towards the 5, and answers the same for a sixth", async () => {
    await twoHarvests();
    for (const date of FULL_DAYS.slice(0, 4)) await joinList({ ...kaisa, fulfillmentDate: date });
    const fifth = await joinList({ ...anyDay, waitWindow: "harvest:early" });
    const sixth = await joinList({ ...kaisa, fulfillmentDate: FULL_DAYS[4] });
    expect({ status: sixth.status, data: sixth.body.data }).toEqual({ status: fifth.status, data: fifth.body.data });
    expect(await places()).toHaveLength(5);
    // Another number is not limited by this one, and a sixth without a day is not saved either.
    for (const date of FULL_DAYS.slice(0, 5)) await joinList({ ...kaisa, phone: "040 555 0102", fulfillmentDate: date });
    expect(await joinList({ ...anyDay, phone: "040 555 0102", waitWindow: "harvest:early" })).toMatchObject({ status: 201, body: { data: { received: true } } });
    expect((await places()).filter(({ fulfillmentDate }) => !fulfillmentDate)).toHaveLength(1);
  });

  // SQLite lets one write at a time: on a local file the others are refused before any check, so only the end state counts.
  it("never saves two places without a day when the same number sends twice at once", async () => {
    await twoHarvests();
    const sends = await Promise.allSettled(["one", "two", "three"].map((key) => joinWaitingList(database, { ...kaisa, language: "fi", fulfillmentDate: null, waitWindow: "harvest:early", idempotencyKey: `together-${key}-00001` })));
    expect(sends.some(({ status }) => status === "fulfilled")).toBe(true);
    expect(await places()).toHaveLength(1);
  });

  it("keeps one place for each number and harvest, also when an old one is put back", async () => {
    await twoHarvests();
    await joinList({ ...anyDay, waitWindow: "harvest:early" });
    await joinList({ ...anyDay, waitWindow: "harvest:early", packageId: "ten" });
    const first = await only();
    expect(first).toMatchObject({ packageId: "ten", version: 2 });
    await database.insert(waitingListEntries).values(place("next-harvest", { harvestId: "late", phone: "+358405550101" }));
    await change(first.id, { action: "ARCHIVE", expectedVersion: 2 });
    await joinList({ ...anyDay, waitWindow: "harvest:early" });
    expect(await places()).toHaveLength(3);
    expect(await change(first.id, { action: "PUT_BACK", expectedVersion: 3 })).toMatchObject({ status: 409, body: { code: "WAITING_PLACE_TAKEN" } });
    const replaced = (await places()).find(({ id, harvestId }) => harvestId === "early" && id !== first.id)!;
    await change(replaced.id, { action: "ARCHIVE", expectedVersion: 1 });
    expect(await change(first.id, { action: "PUT_BACK", expectedVersion: 3 })).toMatchObject({ status: 200, body: { data: { view: "waiting" } } });
  });

  it.each(["harvest", "season"])("deletes the places when the %s is completed, archived ones too, and no other harvest's", async (which) => {
    await twoHarvests();
    await database.insert(waitingListEntries).values([place("open", { harvestId: "early" }), place("archived", { harvestId: "early", archivedAt: new Date().toISOString() }), place("late", { harvestId: "late" }), place("exact", { fulfillmentDate: ROOM })]);
    enforce(true);
    if (which === "harvest") await updateHarvestSeason(database, "early", "blue", { status: "COMPLETED" }, "admin");
    else await setSharedSeasonStatus(database, "early-season", { expectedVersion: 1, status: "COMPLETED" }, "admin");
    expect((await places()).map(({ id }) => id).sort()).toEqual(["exact", "late"]);
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "data.cleaned_up"));
    expect(JSON.parse(entry.detailsJson!)).toEqual({ startedBy: "SEASON_COMPLETED", waitingPlaces: 2 });
  });

  it("goes with a deleted harvest, and rings the bell when a harvest with free days starts", async () => {
    await twoHarvests();
    enforce(true);
    await database.update(harvestSeasons).set({ status: "UPCOMING" }).where(eq(harvestSeasons.id, "early"));
    await database.insert(waitingListEntries).values([place("open", { harvestId: "early" }), place("late", { harvestId: "late" })]);
    await freeLitres(ROOM, 5000);
    expect((await getOne("open")).body.data).toMatchObject({ view: "waiting", suggestedDate: null });
    await updateHarvestSeason(database, "early", "blue", { status: "ACTIVE" }, "admin");
    expect(await alerts()).toHaveLength(1);
    expect((await getOne("open")).body.data).toMatchObject({ view: "to_contact", suggestedDate: ROOM });

    await database.update(availability).set({ capacityMl: 0, reservedMl: 0 }).where(eq(availability.seasonId, "late"));
    await deleteHarvestSeason(database, "late", "blue", "admin");
    expect((await places()).map(({ id }) => id)).toEqual(["open"]);
  });

  it("rings once when a harvest is sold again, only for days on sale (#1401)", async () => {
    await twoHarvests();
    enforce(true);
    await freeLitres(ROOM, 5000);
    await webOrder(ROOM, "sold");
    await database.update(availability).set({ reservedMl: sql`${availability.capacityMl}` }).where(eq(availability.seasonId, "early"));
    await database.insert(waitingListEntries).values([place("any", { harvestId: "early" }), place("exact", { fulfillmentDate: ROOM }), place("shut", { fulfillmentDate: CLOSED })]);
    const again = { assignmentId: "early", expectedVersion: 1, capacityMl: 40000, dates: [ROOM, CLOSED] };
    await sellHarvestAgain(database, "early-season", "blue", again, "admin");
    expect((await alerts()).map(({ body }) => body)).toEqual(["2 people on the waiting list can get bilberry for Thu 13 Aug."]);
    await expect(sellHarvestAgain(database, "early-season", "blue", again, "admin")).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect(await alerts()).toHaveLength(1);
  });

  it.each([["ACTIVE", ["1 person on the waiting list can get lingonberry for Thu 13 Aug."]], ["UPCOMING", []]] as const)("rings when a berry is added to a season with litres only if its harvest sells: %s (#1401)", async (status, rung) => {
    await twoHarvests();
    enforce(true);
    await database.insert(waitingListEntries).values(place("exact", { productId: "staff-only", packageId: "staff-ten", fulfillmentDate: ROOM }));
    await assignProductsToSeason(database, "early-season", [{ productId: "staff-only", startDate: ROOM, endDate: CLOSED, status, litres: { capacityMl: 20000, dates: [ROOM, CLOSED] } }], "admin");
    expect((await alerts()).map(({ body }) => body)).toEqual(rung);
  });

  it("keeps a wish from before the berry had a harvest: its end stays, its days match, and the number gets no second place", async () => {
    await database.delete(availability).where(lt(availability.businessDate, NONE_LEFT));
    await database.update(products).set({ availableFrom: NONE_LEFT, availableThrough: FULL_DAYS[1] }).where(eq(products.id, "blue"));
    expect((await joinList({ ...anyDay, waitWindow: `dates:${NONE_LEFT}:${FULL_DAYS[1]}` })).status).toBe(201);
    expect(await places()).toMatchObject([{ harvestId: null, waitsThrough: FULL_DAYS[1] }]);
    // A longer harvest is added, which copies its dates to the berry, and then the switch is turned on.
    const now = new Date().toISOString();
    await database.insert(seasons).values({ id: "summer", shopId: "shop-main", nameFi: "Kesä", nameEn: "Summer", startDate: NONE_LEFT, endDate: FULL_DAYS[5], status: "ACTIVE", createdAt: now, updatedAt: now });
    await createHarvestSeason(database, { productId: "blue", sharedSeasonId: "summer", nameFi: "Mustikka", nameEn: "Bilberry", startDate: NONE_LEFT, endDate: FULL_DAYS[5], status: "ACTIVE" }, "admin");
    const [harvest] = await database.select().from(harvestSeasons);
    await database.update(availability).set({ seasonId: harvest.id }).where(and(eq(availability.productId, "blue"), between(availability.businessDate, NONE_LEFT, FULL_DAYS[5])));
    for (const enforced of [false, true]) {
      enforce(enforced);
      await freeLitres(FULL_DAYS[1], 0);
      await freeLitres(FULL_DAYS[2], 0);
      expect((await joinList({ ...anyDay, waitWindow: `harvest:${harvest.id}` })).status).toBe(201);
      expect(await places()).toMatchObject([{ harvestId: null, waitsThrough: FULL_DAYS[1] }]);
      await freeLitres(FULL_DAYS[2], 20000);
      expect(await only()).toMatchObject({ suggestedDate: null });
      await freeLitres(FULL_DAYS[1], 5000);
      expect(await only()).toMatchObject({ suggestedDate: FULL_DAYS[1] });
    }
    // Its own end deletes it, although the harvest goes on.
    await database.update(waitingListEntries).set({ waitsThrough: addCalendarDays(today(), -1) });
    expect((await list()).body.data.total).toBe(0);
    expect(await places()).toEqual([]);
  });

  it("offers instead of the day found only days of its harvest with litres left after the line", async () => {
    const ahead = (days: number) => addCalendarDays(today(), days);
    const now = new Date().toISOString();
    await database.insert(harvestSeasons).values({ id: "now", shopId: "shop-main", productId: "blue", nameFi: "Nyt", nameEn: "Now", startDate: today(), endDate: ahead(3), status: "ACTIVE", createdAt: now, updatedAt: now });
    await database.insert(availability).values([1, 2, 3, 4].map((offset) => ({ id: `blue-${ahead(offset)}`, shopId: "shop-main", productId: "blue", seasonId: offset < 4 ? "now" : null, businessDate: ahead(offset), capacityMl: offset === 2 ? 5000 : 10000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, updatedAt: now })));
    await database.insert(waitingListEntries).values([place("any", { harvestId: "now" }), place("exact", { fulfillmentDate: ahead(2) })]);
    expect((await getOne("any")).body.data).toMatchObject({ suggestedDate: ahead(1) });
    expect((await answer(await OTHER_DAYS(new Request(`${base}/any/other-days`, { headers: { cookie: cookies.staff } }), params("any")))).body.data).toEqual({ days: [{ date: ahead(3), freeMl: 10000 }] });
  });
});
