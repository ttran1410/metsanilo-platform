import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as FORM } from "@/app/api/admin/berry-purchases/form/route";
import { GET as GET_ONE, PATCH } from "@/app/api/admin/berry-purchases/[id]/route";
import { GET as LIST, POST as BUY } from "@/app/api/admin/berry-purchases/route";
import { GET as SUMMARY } from "@/app/api/admin/navigation-summary/route";
import { POST as RECORD } from "@/app/api/admin/picking-trips/[id]/purchases/route";
import { GET as GET_TRIP, PATCH as PATCH_TRIP } from "@/app/api/admin/picking-trips/[id]/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, berryPurchases, pickerPrices, pickers, pickingTripAnswers, pickingTrips, products, shops, userPermissions } from "@/db/schema";
import { recordPurchaseWithoutTrip, recordTripPurchase } from "@/domain/berry-purchases";
import { purchaseCents, purchaseProblems } from "@/domain/berry-purchase-values";
import { deleteOldPickers, deletePicker, listOldPickers } from "@/domain/pickers";
import { deleteProduct } from "@/domain/products";
import { readPickerPage } from "@/domain/picker-links";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

/** Litres and payments (#1191). Every person, phone and price here is made up. */

const directory = mkdtempSync(join(tmpdir(), "metsanilo-purchases-test-"));
let database: Database;
let closeDatabase: () => void;
type Who = "admin" | "manager" | "staff" | "writer" | "payer";
const cookies: Record<Who, string> = { admin: "", manager: "", staff: "", writer: "", payer: "" };
let testNumber = 0;
const at = "2026-08-01T08:00:00.000Z";
const TODAY = "2027-08-08";
const SECRET = "0123456789abcdef".repeat(2);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T10:00:00Z`));
  const databaseUrl = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values(["shop-main", "shop-other"].map((id) => ({ id, slug: id, nameFi: id, nameEn: id, timezone: "Europe/Helsinki", active: true, pickupNameFi: "T", pickupNameEn: "T", pickupAddress: "T", pickupInstructionsFi: "T", pickupInstructionsEn: "T", pickupTime: "20:00" })));
  const berry = (id: string, nameEn: string, extra: Partial<typeof products.$inferInsert> = {}) => ({ id, shopId: "shop-main", code: id, slug: id, nameFi: nameEn, nameEn, availableFrom: "2027-07-01", availableThrough: "2027-08-31", ...extra });
  await database.insert(products).values([berry("blue", "Blueberry"), berry("rasp", "Raspberry"), berry("lingon", "Lingonberry"), berry("old", "Cloudberry", { active: false }), berry("elsewhere", "Other", { shopId: "shop-other" })]);
  await database.insert(pickerPrices).values([
    { id: "p1", shopId: "shop-main", productId: "blue", cleanCents: 260, needsCleaningCents: 210, version: 3, createdAt: at, updatedAt: at },
    { id: "p2", shopId: "shop-main", productId: "rasp", cleanCents: 400, needsCleaningCents: null, createdAt: at, updatedAt: at },
    { id: "p3", shopId: "shop-main", productId: "old", cleanCents: 400, needsCleaningCents: null, createdAt: at, updatedAt: at },
  ]);
  const person = (id: string, name: string, mobile: string, extra: Partial<typeof pickers.$inferInsert> = {}) => ({ id, shopId: "shop-main", name, mobile, town: "Pori", weekends: true, hasCar: false, experience: "NEVER" as const, status: "TEAM" as const, createdAt: at, updatedAt: at, ...extra });
  await database.insert(pickers).values([
    person("mari", "Mari Salo", "+358405550132", { linkToken: SECRET }), person("juha", "Juha Lehto", "+358405550141"),
    person("left", "Liisa Laine", "+358405550142", { status: "DECLINED" }), person("stranger", "Olli Ranta", "+358405550144", { status: "DECLINED" }),
    person("other", "Other Shop", "+358405550145", { shopId: "shop-other" }),
  ]);
  const roles = { admin: "ADMIN", manager: "MANAGER", staff: "STAFF", writer: "STAFF", payer: "STAFF" } as const;
  for (const [key, role] of Object.entries(roles) as Array<[Who, (typeof roles)[Who]]>) {
    cookies[key] = (await provisionAuthenticatedTestUser(database, { id: key, shopId: "shop-main", role, email: `${key}@example.test`, password: "Disposable-test-password-349!" })).headers.get("cookie")!;
  }
  const grant = (userId: string, permission: string) => ({ id: `${userId}-${permission}`, shopId: "shop-main", userId, permission, granted: true, updatedAt: at });
  await database.insert(userPermissions).values([grant("writer", "picking.read"), grant("writer", "picking.write"), grant("payer", "picking.pay")]);
});
afterEach(() => { vi.useRealTimers(); closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const answer = async (response: Response) => ({ status: response.status, body: await response.json() });
const base = "http://localhost/api/admin";
const request = (path: string, who: Who | "", method = "GET", body?: unknown) => new Request(`${base}${path}`, { method, headers: { cookie: who && cookies[who], "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
const params = <T extends object>(values: T) => ({ params: Promise.resolve(values) });

let ids = 0;
async function plan(values: Partial<typeof pickingTrips.$inferInsert> = {}) {
  const id = `trip-${++ids}`;
  await database.insert(pickingTrips).values({ id, shopId: "shop-main", productId: "blue", businessDate: "2027-08-07", startTime: "09:00", endTime: "13:00", meetingPlace: "Market square", places: 5, cleanCents: 250, needsCleaningCents: 200, idempotencyKey: `trip-key-${id}`, createdAt: at, updatedAt: at, ...values });
  return id;
}
const answered = (tripId: string, pickerId: string) => database.insert(pickingTripAnswers).values({ id: `${tripId}-${pickerId}`, shopId: "shop-main", tripId, pickerId, answer: "COMING", answeredAt: at, source: "STAFF", createdAt: at, updatedAt: at });
const litres = { cleanMl: 10_000, needsCleaningMl: 8_000, qualityPassed: true };
const record = async (tripId: string, values: object = {}, who: Who | "" = "admin") => answer(await RECORD(request(`/picking-trips/${tripId}/purchases`, who, "POST", { pickerId: "mari", ...litres, expectedVersion: 1, idempotencyKey: `key-${++ids}-xxxxxxxx`, ...values }), params({ id: tripId })));
const buy = async (values: object = {}, who: Who | "" = "admin") => answer(await BUY(request("/berry-purchases", who, "POST", { pickerId: "mari", productId: "blue", businessDate: TODAY, priceVersion: 3, ...litres, idempotencyKey: `key-${++ids}-xxxxxxxx`, ...values })));
const list = async (query = "", who: Who | "" = "admin") => answer(await LIST(request(`/berry-purchases${query}`, who)));
const change = async (id: string, body: object, who: Who | "" = "admin") => answer(await PATCH(request(`/berry-purchases/${id}`, who, "PATCH", body), params({ id })));
const pay = (id: string, values: object = {}, who: Who | "" = "admin") => change(id, { action: "pay", method: "MOBILEPAY", paidOn: TODAY, expectedVersion: 1, ...values }, who);
const cancel = (id: string, values: object = {}, who: Who | "" = "admin") => change(id, { action: "cancel", reason: "Wrong litres", expectedVersion: 1, ...values }, who);
const changeTrip = async (id: string, body: object) => answer(await PATCH_TRIP(request(`/picking-trips/${id}`, "admin", "PATCH", { expectedVersion: 1, ...body }), params({ id })));
const rows = () => database.select().from(berryPurchases);
const context = { actor: { id: "admin", shopId: "shop-main" }, shop: { id: "shop-main" } } as Parameters<typeof deletePicker>[1];

describe("the sum", () => {
  it("rounds each level to a whole cent, half a cent up, and adds the two", () => {
    expect(purchaseCents({ cleanMl: 10_000, needsCleaningMl: 8_000 }, { cleanPriceCents: 250, needsCleaningPriceCents: 200 })).toBe(4100);
    // 308,5 and 497,5 cents: 309 + 498. Rounding only the sum would give 806.
    expect(purchaseCents({ cleanMl: 1_234, needsCleaningMl: 2_500 }, { cleanPriceCents: 250, needsCleaningPriceCents: 199 })).toBe(807);
    // 0,249 stays down.
    expect(purchaseCents({ cleanMl: 1_001, needsCleaningMl: 0 }, { cleanPriceCents: 249, needsCleaningPriceCents: null })).toBe(249);
  });

  it("takes up to 500 litres of a level, and needs something worth a cent", () => {
    const prices = { cleanPriceCents: 250, needsCleaningPriceCents: 200 };
    const wrong = (cleanMl: number, needsCleaningMl: number) => Object.keys(purchaseProblems({ cleanMl, needsCleaningMl, qualityPassed: true }, prices));
    expect(wrong(500_000, 500_000)).toEqual([]);
    expect(wrong(500_001, 0)).toEqual(["cleanMl"]);
    expect(wrong(0, 500_001)).toEqual(["needsCleaningMl"]);
    expect(wrong(0, 0)).toEqual(["cleanMl"]);
    expect(wrong(1, 0)).toEqual(["cleanMl"]);
    expect(wrong(2, 0)).toEqual([]);
  });
});

describe("who may do what", () => {
  it("asks for the permission before anything else", async () => {
    const trip = await plan();
    const { body } = await record(trip);
    const id = body.data.id;
    const calls: Record<string, (who: Who | "") => Promise<{ status: number }>> = {
      record: (who) => record(trip, { pickerId: "juha" }, who), list: (who) => list("", who), buy: (who) => buy({}, who), pay: (who) => pay(id, {}, who), cancel: (who) => cancel(id, {}, who),
      one: async (who) => answer(await GET_ONE(request(`/berry-purchases/${id}`, who), params({ id }))),
      form: async (who) => answer(await FORM(request("/berry-purchases/form", who))),
    };
    for (const [name, call] of Object.entries(calls)) {
      expect((await call("")).status, `${name}, signed out`).toBe(401);
      expect((await call("staff")).status, `${name}, staff`).toBe(403);
      if (name !== "record") expect((await call("writer")).status, `${name}, picking.write`).toBe(403);
    }
    expect((await calls.record("payer")).status).toBe(403);
    // Before the record: a missing one says nothing to somebody without the permission.
    expect((await pay("missing", {}, "writer")).status).toBe(403);
    expect((await calls.record("writer")).status).toBe(201);
    for (const name of ["list", "one", "form", "buy", "pay"]) expect((await calls[name]("payer")).status, `${name}, picking.pay`).toBeLessThan(300);
    expect((await calls.list("manager")).status).toBe(200);
  });

  it("lets picking.write record litres, but not mark them as paid or see what is owed", async () => {
    const trip = await plan();
    expect((await record(trip, { paidMethod: "CASH" }, "writer")).status).toBe(403);
    expect(await rows()).toHaveLength(0);
    const recorded = await record(trip, {}, "writer");
    expect(recorded.status).toBe(201);
    const opened = await answer(await GET_TRIP(request(`/picking-trips/${trip}`, "writer"), params({ id: trip })));
    expect(opened.body.data.people.find(({ pickerId }: { pickerId: string }) => pickerId === "mari").litres).toEqual({ cleanMl: 10_000, needsCleaningMl: 8_000 });
    const summary = await answer(await SUMMARY(request("/navigation-summary", "writer")));
    expect(summary.body.data).not.toHaveProperty("purchasesToPayCount");
    for (const { body } of [recorded, opened]) expect(JSON.stringify(body)).not.toMatch(/total|paid|owed|toPay|4100/i);
    expect((await answer(await SUMMARY(request("/navigation-summary", "payer")))).body.data.purchasesToPayCount).toBe(1);
  });

  it("gives the form names without phone numbers", async () => {
    const { body } = await answer(await FORM(request("/berry-purchases/form", "payer")));
    expect(body.data.team).toEqual([{ id: "juha", name: "Juha Lehto" }, { id: "mari", name: "Mari Salo" }]);
    expect(body.data.berries.map(({ productId }: { productId: string }) => productId).toSorted()).toEqual(["blue", "rasp"]);
    expect(body.data).toMatchObject({ today: TODAY, firstDay: "2027-07-08" });
  });
});

describe("litres on a trip", () => {
  it("takes the price from the trip, and keeps it whatever changes later", async () => {
    const trip = await plan();
    const { status, body } = await record(trip, { totalCents: 1, cleanPriceCents: 1 });
    expect(status).toBe(201);
    expect(body.data).toMatchObject({ number: "2027-001", created: true });
    await database.update(pickingTrips).set({ cleanCents: 900, needsCleaningCents: null });
    await database.update(pickers).set({ name: "Mari Uusi" }).where(eq(pickers.id, "mari"));
    const { body: later } = await list();
    expect(later.data.items[0]).toMatchObject({ sellerName: "Mari Salo", businessDate: "2027-08-07", cleanPriceCents: 250, needsCleaningPriceCents: 200, totalCents: 4100, recordedBy: expect.any(String), paidOn: null });
    expect(later.data).toMatchObject({ total: 1, totalCents: 4100, summary: { toPay: 1, paid: 0, cancelled: 0 } });
  });

  it("is refused by the server without the quality check", async () => {
    const trip = await plan();
    for (const qualityPassed of [false, undefined]) {
      expect(await record(trip, { qualityPassed })).toMatchObject({ status: 422, body: { fieldErrors: { qualityPassed: expect.any(String) } } });
      expect(await buy({ qualityPassed })).toMatchObject({ status: 422, body: { fieldErrors: { qualityPassed: expect.any(String) } } });
    }
    expect(await rows()).toHaveLength(0);
  });

  it.each([[{ cleanMl: 1.5 }, "cleanMl"], [{ cleanMl: 0, needsCleaningMl: 0 }, "cleanMl"], [{ cleanMl: -1 }, "cleanMl"], [{ paidMethod: "CARD" }, "paidMethod"], [{ idempotencyKey: "x" }, "idempotencyKey"]])("refuses %o", async (values, field) => {
    const { status, body } = await record(await plan(), values);
    expect(status).toBe(422);
    expect(Object.keys(body.fieldErrors)).toEqual([field]);
  });

  it("does not buy Needs cleaning on a trip for clean berries only", async () => {
    const trip = await plan({ needsCleaningCents: null });
    expect(await record(trip)).toMatchObject({ status: 422, body: { fieldErrors: { needsCleaningMl: expect.any(String) } } });
    expect((await record(trip, { needsCleaningMl: 0 })).status).toBe(201);
  });

  it("starts on the trip's day by the shop's clock, and has no last day", async () => {
    // 22:30 in Helsinki on the 7th is the 7th; an hour and a half later in Helsinki it is the 8th, still the 7th in UTC.
    const trip = await plan({ businessDate: "2027-08-08" });
    vi.setSystemTime(new Date("2027-08-07T19:30:00Z"));
    expect(await record(trip)).toMatchObject({ status: 409, body: { code: "TRIP_NOT_YET" } });
    vi.setSystemTime(new Date("2027-08-07T21:00:00Z"));
    expect((await record(trip)).status).toBe(201);
    vi.setSystemTime(new Date("2028-02-01T10:00:00Z"));
    // The session of the test ended long ago, so this asks the domain itself.
    expect(await recordTripPurchase(database, context, trip, { pickerId: "juha", ...litres, expectedVersion: 1, idempotencyKey: "much-later-key" })).toMatchObject({ created: true });
  });

  it("takes the team and who answered the trip, and nobody else", async () => {
    const trip = await plan();
    await answered(trip, "left");
    expect((await record(trip, { pickerId: "left" })).status).toBe(201);
    expect(await record(trip, { pickerId: "stranger" })).toMatchObject({ status: 409, body: { code: "PICKER_NOT_IN_TEAM" } });
    expect((await record(trip, { pickerId: "other" })).status).toBe(404);
    expect((await record("missing")).status).toBe(404);
    expect((await record(await plan({ shopId: "shop-other", productId: "elsewhere" }))).status).toBe(404);
    expect(await record(await plan({ status: "CANCELLED" }))).toMatchObject({ status: 409, body: { code: "TRIP_CANCELLED" } });
  });

  it("refuses the prices of an older version of the trip", async () => {
    const trip = await plan({ version: 2 });
    expect(await record(trip)).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect((await record(trip, { expectedVersion: 2 })).status).toBe(201);
  });
});

describe("saving twice", () => {
  it("records once with one key, also when the trip changed or somebody paid meanwhile", async () => {
    const trip = await plan();
    const idempotencyKey = "same-key-123";
    const [first, second] = await Promise.all([record(trip, { idempotencyKey }), record(trip, { idempotencyKey })]);
    expect(first.body.data.id).toBe(second.body.data.id);
    await database.update(pickingTrips).set({ version: 2, cleanCents: 100, needsCleaningCents: 100 });
    vi.setSystemTime(new Date(`${TODAY}T10:05:00Z`));
    expect((await pay(first.body.data.id)).status).toBe(200);
    expect((await record(trip, { idempotencyKey })).body.data).toEqual({ id: first.body.data.id, number: "2027-001", created: false });
    expect(await rows()).toHaveLength(1);
    expect((await database.select().from(auditEntries).where(eq(auditEntries.action, "berry_purchase.recorded")))).toHaveLength(1);
  });

  it.each([[{ cleanMl: 9_000 }], [{ pickerId: "juha" }], [{ paidMethod: "CASH" }]])("refuses the same key with %o", async (other) => {
    const trip = await plan();
    const idempotencyKey = "same-key-456";
    await record(trip, { idempotencyKey });
    expect(await record(trip, { idempotencyKey, ...other })).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_CONFLICT" } });
    expect(await rows()).toHaveLength(1);
  });

  it("takes one record that is not cancelled for each picker and trip", async () => {
    const trip = await plan();
    const both = await Promise.all([record(trip), record(trip, { cleanMl: 5_000 }, "manager")]);
    expect(both.map(({ status }) => status).toSorted()).toEqual([201, 409]);
    expect(both.find(({ status }) => status === 409)!.body.code).toBe("PURCHASE_EXISTS");
    expect((await record(trip, { pickerId: "juha" })).status).toBe(201);
    // The same person can sell on another trip.
    expect((await record(await plan())).status).toBe(201);
    const [{ id }] = (await rows()).filter(({ tripId, pickerId }) => tripId === trip && pickerId === "mari");
    expect((await cancel(id)).status).toBe(200);
    expect((await record(trip, { cleanMl: 9_000 })).status).toBe(201);
  });

  it("never uses a number again, starts again each year, and gives two at once two numbers", async () => {
    const first = await buy();
    await cancel(first.body.data.id);
    const [second, third] = await Promise.all([buy(), buy({ pickerId: "juha" })]);
    expect([second.body.data.number, third.body.data.number].toSorted()).toEqual(["2027-002", "2027-003"]);
    // New Year in Helsinki, still 2027 in UTC.
    vi.setSystemTime(new Date("2027-12-31T22:30:00Z"));
    const nextYear = await recordPurchaseWithoutTrip(database, context, { pickerId: "mari", productId: "blue", businessDate: "2027-12-31", priceVersion: 3, ...litres, idempotencyKey: "next-year-key" });
    expect(nextYear.number).toBe("2028-001");
  });
});

describe("berries without a trip", () => {
  it("uses the usual price the person saw, for the team only", async () => {
    expect((await buy()).status).toBe(201);
    expect((await rows())[0]).toMatchObject({ tripId: null, cleanPriceCents: 260, needsCleaningPriceCents: 210, totalCents: 4280, sellerName: "Mari Salo" });
    expect(await buy({ priceVersion: 2 })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(await buy({ pickerId: "left" })).toMatchObject({ status: 409, body: { code: "PICKER_NOT_IN_TEAM" } });
    expect(await buy({ productId: "lingon", priceVersion: 1 })).toMatchObject({ status: 409, body: { code: "PRICE_MISSING" } });
    expect(await buy({ productId: "old", priceVersion: 1 })).toMatchObject({ status: 409, body: { code: "PRODUCT_ARCHIVED" } });
    expect((await buy({ productId: "elsewhere" })).status).toBe(404);
    expect((await buy({ pickerId: "other" })).status).toBe(404);
  });

  it.each([["2027-08-09", 422], [TODAY, 201], ["2027-07-08", 201], ["2027-07-07", 422], ["2027-02-30", 422]])("for the day %s answers %i", async (businessDate, status) => {
    expect((await buy({ businessDate })).status).toBe(status);
  });
});

describe("paying and cancelling", () => {
  const bought = async (values: object = {}) => (await buy(values)).body.data.id as string;

  it("keeps the way, the day and the person, and lets nobody mark it in another way", async () => {
    const id = await bought({ businessDate: "2027-08-06" });
    const both = await Promise.all([pay(id, { method: "CASH", paidOn: "2027-08-07" }, "manager"), pay(id)]);
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409]);
    const lost = both.find(({ status }) => status === 409)!;
    expect(lost.body.code).toBe("PURCHASE_PAID");
    const [row] = await rows();
    expect(row.paidBy).toBe(row.paidMethod === "CASH" ? "manager" : "admin");
    expect(row.paidOn).toBe(row.paidMethod === "CASH" ? "2027-08-07" : TODAY);
    const { body } = await list("?view=paid");
    expect(body.data).toMatchObject({ total: 1, totalCents: 4280, summary: { toPay: 0, paid: 1, cancelled: 0 } });
  });

  it("answers the same person again after a lost answer, and refuses a wrong day or version", async () => {
    const id = await bought({ businessDate: "2027-08-06" });
    for (const paidOn of ["2027-08-05", "2027-08-09", "yesterday"]) expect(await pay(id, { paidOn })).toMatchObject({ status: 422, body: { fieldErrors: { paidOn: expect.any(String) } } });
    expect(await pay(id, { method: "OTHER" })).toMatchObject({ status: 422 });
    expect(await pay(id, { expectedVersion: 7 })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect((await pay(id)).status).toBe(200);
    expect((await pay(id)).body.data).toMatchObject({ id, created: false });
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "berry_purchase.paid"))).toHaveLength(1);
    expect((await pay("missing")).status).toBe(404);
  });

  it("marks litres as paid at once with picking.pay", async () => {
    await record(await plan(), { paidMethod: "BANK_TRANSFER" });
    expect((await rows())[0]).toMatchObject({ paidMethod: "BANK_TRANSFER", paidOn: TODAY, paidBy: "admin" });
  });

  it("takes a cancelled record out of every sum and keeps it with its reason", async () => {
    const [kept, wrong] = [await bought(), await bought({ pickerId: "juha", cleanMl: 1_000, needsCleaningMl: 0 })];
    expect(await cancel(wrong, { reason: "  " })).toMatchObject({ status: 422, body: { fieldErrors: { reason: expect.any(String) } } });
    expect((await cancel(wrong)).status).toBe(200);
    expect((await cancel(wrong)).body.data).toMatchObject({ created: false });
    expect(await cancel(wrong, {}, "manager")).toMatchObject({ status: 409, body: { code: "PURCHASE_CANCELLED" } });
    expect(await pay(wrong, { expectedVersion: 2 })).toMatchObject({ status: 409, body: { code: "PURCHASE_CANCELLED" } });
    expect((await list()).body.data).toMatchObject({ total: 1, totalCents: 4280, items: [{ id: kept }] });
    expect((await list("?view=cancelled")).body.data).toMatchObject({ total: 1, items: [{ id: wrong, number: "2027-002", cancelReason: "Wrong litres" }] });
  });

  it("shows that money moved before a paid record can be cancelled, and keeps the payment on it", async () => {
    const id = await bought();
    await pay(id);
    expect(await cancel(id)).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect((await cancel(id, { expectedVersion: 2 })).status).toBe(200);
    expect((await rows())[0]).toMatchObject({ paidMethod: "MOBILEPAY", paidBy: "admin", cancelledBy: "admin" });
  });

  it("finds a name and a berry, counts the whole shop on the tabs, and never shows another shop", async () => {
    await bought();
    await bought({ pickerId: "juha", productId: "rasp", priceVersion: 1, needsCleaningMl: 0, businessDate: "2027-08-01" });
    const now = "2027-08-08T10:00:00.000Z";
    await database.insert(berryPurchases).values({ id: "foreign", shopId: "shop-other", recordYear: 2027, recordNumber: 1, pickerId: "other", sellerName: "Other Shop", productId: "elsewhere", businessDate: TODAY, cleanMl: 1000, needsCleaningMl: 0, cleanPriceCents: 100, totalCents: 100, recordedBy: "x", idempotencyKey: "foreign-key", createdAt: now, updatedAt: now });
    // Who has waited longest comes first.
    expect((await list()).body.data.items.map(({ sellerName }: { sellerName: string }) => sellerName)).toEqual(["Juha Lehto", "Mari Salo"]);
    expect((await list("?q=SALO")).body.data).toMatchObject({ total: 1, totalCents: 4280, summary: { toPay: 2 } });
    expect((await list("?berry=rasp")).body.data).toMatchObject({ total: 1, totalCents: 4000 });
    expect((await list("?view=nothing")).status).toBe(422);
    expect((await pay("foreign")).status).toBe(404);
    expect((await cancel("foreign")).status).toBe(404);
  });

  it("writes who did what in the audit log, without the name, phone or reason", async () => {
    const id = await bought();
    await pay(id, {}, "manager");
    await cancel(id, { reason: "Mari Salo called", expectedVersion: 2 });
    const entries = (await database.select().from(auditEntries).where(eq(auditEntries.entityId, id)));
    expect(Object.fromEntries(entries.map(({ action, actor }) => [action, actor]))).toEqual({ "berry_purchase.recorded": "admin", "berry_purchase.paid": "manager", "berry_purchase.cancelled": "admin" });
    expect(JSON.stringify(entries)).not.toMatch(/Mari|Salo|555|called/);
  });
});

describe("what purchases hold in place", () => {
  it("lets only the places of the trip change until its records are cancelled", async () => {
    const trip = await plan({ businessDate: TODAY });
    const { body } = await record(trip);
    const details = { action: "change", businessDate: TODAY, startTime: "09:00", endTime: "13:00", meetingPlace: "Market square", places: 5 };
    for (const values of [{ ...details, businessDate: "2027-08-09" }, { ...details, startTime: "10:00" }, { ...details, meetingPlace: "Harbour" }, { action: "prices", cleanCents: 300, needsCleaningCents: 200 }, { action: "cancel" }]) {
      expect(await changeTrip(trip, values)).toMatchObject({ status: 409, body: { code: "TRIP_HAS_PURCHASES" } });
    }
    expect((await changeTrip(trip, { ...details, places: 6 })).status).toBe(200);
    await cancel(body.data.id);
    expect((await changeTrip(trip, { action: "prices", cleanCents: 300, needsCleaningCents: 200, expectedVersion: 2 })).status).toBe(200);
  });

  it("never deletes a picker with a purchase, one by one or among the old ones, also when it was cancelled", async () => {
    // Added in 2024 and never in the team: old by the privacy notice.
    await database.update(pickers).set({ createdAt: "2024-01-01T10:00:00.000Z" });
    const seen = (id: string) => ({ id, expectedVersion: 1 });
    expect((await listOldPickers(database, context)).items.map(({ id }) => id).toSorted()).toEqual(["left", "stranger"]);
    const trip = await plan();
    await answered(trip, "left");
    const { body } = await record(trip, { pickerId: "left" });
    await cancel(body.data.id);
    await expect(deletePicker(database, context, "left", { expectedVersion: 1 })).rejects.toMatchObject({ code: "PICKER_HAS_PURCHASES", status: 409 });
    expect((await listOldPickers(database, context)).items.map(({ id }) => id)).toEqual(["stranger"]);
    // The dialog was open with both when the litres were saved: nothing is deleted.
    await expect(deleteOldPickers(database, context, { pickers: [seen("left"), seen("stranger")] })).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect(await database.select().from(pickingTripAnswers)).toHaveLength(1);
    expect(await deleteOldPickers(database, context, { pickers: [seen("stranger")] })).toEqual({ deleted: 1 });
    // The database refuses too, whatever the code forgets.
    await expect(database.delete(pickers).where(eq(pickers.id, "left"))).rejects.toThrow();
  });

  it("keeps a berry that was bought", async () => {
    await buy({ productId: "rasp", priceVersion: 1, needsCleaningMl: 0 });
    await expect(deleteProduct(database, "rasp", "admin")).rejects.toMatchObject({ code: "PRODUCT_IN_USE", detail: { berryPurchases: 1 } });
  });
});

describe("the picker's own page", () => {
  it("shows this year's purchases and older unpaid ones, and counts the calendar year without cancelled ones", async () => {
    vi.setSystemTime(new Date("2026-12-30T10:00:00Z"));
    const older = await buy({ businessDate: "2026-12-29", cleanMl: 1_000, needsCleaningMl: 0 });
    const olderPaid = await buy({ businessDate: "2026-12-28" });
    await pay(olderPaid.body.data.id, { paidOn: "2026-12-30" });
    vi.setSystemTime(new Date(`${TODAY}T10:00:00Z`));
    await record(await plan(), { paidMethod: "CASH" });
    const wrong = await buy({ cleanMl: 3_000 });
    await cancel(wrong.body.data.id, { reason: "Private reason" });
    await buy({ pickerId: "juha" });
    const page = (await readPickerPage(database, SECRET))!;
    expect(page.purchases.items.map(({ number, state }) => [number, state])).toEqual([["2027-002", "CANCELLED"], ["2027-001", "PAID"], [older.body.data.number, "TO_PAY"]]);
    expect(page.purchases.year).toEqual({ key: "2027", ml: 18_000, cents: 4100 });
    expect(JSON.stringify(page)).not.toMatch(/Private|Salo|CASH|Juha|admin/);
  });
});
