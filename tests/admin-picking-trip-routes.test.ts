import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as GET_PICKER } from "@/app/api/admin/pickers/[id]/route";
import { PUT as PUT_PRICE } from "@/app/api/admin/picker-prices/[productId]/route";
import { PUT as ANSWER } from "@/app/api/admin/picking-trips/[id]/answers/[pickerId]/route";
import { GET as GET_ONE, PATCH } from "@/app/api/admin/picking-trips/[id]/route";
import { GET, POST } from "@/app/api/admin/picking-trips/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, pickers, pickingTripAnswers, pickingTrips, products, shops, userPermissions } from "@/db/schema";
import { deletePicker, deleteOldPickers } from "@/domain/pickers";
import { deleteProduct, setProductActive } from "@/domain/products";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-trips-test-"));
let database: Database;
let closeDatabase: () => void;
const cookies: Record<"admin" | "manager" | "staff" | "looker" | "caller", string> = { admin: "", manager: "", staff: "", looker: "", caller: "" };
let testNumber = 0;
const at = "2026-08-01T08:00:00.000Z";
const DAY = "2027-08-07";

const berry = (id: string, nameEn: string, extra: Partial<typeof products.$inferInsert> = {}) => ({ id, shopId: "shop-main", code: id, slug: id, nameFi: nameEn, nameEn, availableFrom: "2027-07-01", availableThrough: "2027-08-31", ...extra });
/** People in the team, made up. */
const team = ["juha", "mari", "pekka", "sanna"];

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
  await database.insert(shops).values(["shop-main", "shop-other"].map((id) => ({ id, slug: id, nameFi: id, nameEn: id, timezone: "Europe/Helsinki", active: true, pickupNameFi: "T", pickupNameEn: "T", pickupAddress: "T", pickupInstructionsFi: "T", pickupInstructionsEn: "T", pickupTime: "20:00" })));
  await database.insert(products).values([berry("blue", "Blueberry"), berry("old", "Cloudberry", { active: false }), { ...berry("elsewhere", "Other"), shopId: "shop-other", code: "e2", slug: "e2" }]);
  await database.insert(pickers).values([...team.map((id, index) => ({ id, shopId: "shop-main", name: `Picker ${index}`, mobile: `+35840555010${index}`, town: "Pori", weekends: true, hasCar: false, experience: "NEVER" as const, status: "TEAM" as const, createdAt: at, updatedAt: at })),
    { id: "applicant", shopId: "shop-main", name: "Applicant", mobile: "+358405550199", town: "Pori", weekends: true, hasCar: false, experience: "NEVER", status: "NEW", createdAt: at, updatedAt: at }]);
  const roles = { admin: "ADMIN", manager: "MANAGER", staff: "STAFF", looker: "STAFF", caller: "STAFF" } as const;
  for (const [key, role] of Object.entries(roles) as Array<[keyof typeof roles, (typeof roles)[keyof typeof roles]]>) {
    cookies[key] = (await provisionAuthenticatedTestUser(database, { id: key, shopId: "shop-main", role, email: `${key}@example.test`, password: "Disposable-test-password-349!" })).headers.get("cookie")!;
  }
  const grant = (userId: string, permission: string) => ({ id: `${userId}-${permission}`, shopId: "shop-main", userId, permission, granted: true, updatedAt: at });
  await database.insert(userPermissions).values([grant("looker", "picking.read"), grant("caller", "picking.read"), grant("caller", "picking.write")]);
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const base = "http://localhost/api/admin/picking-trips";
const answer = async (response: Response) => ({ status: response.status, body: await response.json() });
const send = (url: string, method: string, body: unknown, cookie: string) => new Request(url, { method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
const list = async (cookie = cookies.admin) => answer(await GET(new Request(base, { headers: { cookie } })));
const getOne = async (id: string, cookie = cookies.admin) => answer(await GET_ONE(new Request(`${base}/${id}`, { headers: { cookie } }), { params: Promise.resolve({ id }) }));
const patch = async (id: string, body: object, cookie = cookies.admin) => answer(await PATCH(send(`${base}/${id}`, "PATCH", body, cookie), { params: Promise.resolve({ id }) }));
const say = async (id: string, pickerId: string, body: object, cookie = cookies.admin) => answer(await ANSWER(send(`${base}/${id}/answers/${pickerId}`, "PUT", body, cookie), { params: Promise.resolve({ id, pickerId }) }));

const trip = { productId: "blue", businessDate: DAY, startTime: "09:00", endTime: "13:00", meetingPlace: "Market square", places: 2, cleanCents: 250, needsCleaningCents: 200 };
let keys = 0;
const create = async (values: object = {}, cookie = cookies.admin) => answer(await POST(send(base, "POST", { ...trip, idempotencyKey: `key-${++keys}-xxxxxxxx`, ...values }, cookie)));
async function planned(values: object = {}) {
  const { status, body } = await create(values);
  expect(status).toBe(201);
  return body.data.id as string;
}
const version = async (id: string) => (await database.select({ version: pickingTrips.version }).from(pickingTrips).where(eq(pickingTrips.id, id)))[0].version;
const answers = async (id: string) => Object.fromEntries((await database.select().from(pickingTripAnswers).where(eq(pickingTripAnswers.tripId, id))).map((row) => [row.pickerId, row.answer]));
const yes = (id: string, pickerId: string, expectedVersion = 1, cookie = cookies.admin) => say(id, pickerId, { answer: "COMING", expectedVersion }, cookie);

describe("who may see and change trips", () => {
  it("lets picking.read look, picking.write answer and pickers.manage plan, and refuses everybody else", async () => {
    expect(await create({}, "")).toMatchObject({ status: 401 });
    for (const cookie of [cookies.staff, cookies.looker, cookies.caller]) expect((await create({}, cookie)).status).toBe(403);
    expect((await create({}, cookies.manager)).status).toBe(201);
    const [{ id }] = await database.select({ id: pickingTrips.id }).from(pickingTrips);
    expect((await list(cookies.staff)).status).toBe(403);
    expect((await getOne(id, cookies.staff)).status).toBe(403);
    expect((await list("")).status).toBe(401);
    expect((await list(cookies.looker)).status).toBe(200);
    expect((await getOne(id, cookies.looker)).status).toBe(200);
    expect((await yes(id, "juha", 1, cookies.looker)).status).toBe(403);
    expect((await yes(id, "juha", 1, cookies.caller)).status).toBe(200);
    expect((await patch(id, { action: "cancel", expectedVersion: 1 }, cookies.caller)).status).toBe(403);
    expect((await yes(id, "juha", 1, "")).status).toBe(401);
    // The permission comes before the record.
    expect((await getOne("missing", cookies.staff)).status).toBe(403);
  });
});

describe("planning a trip", () => {
  it("copies the prices, keeps them when the usual price changes later, and makes one trip from one key", async () => {
    await answer(await PUT_PRICE(send("http://localhost/api/admin/picker-prices/blue", "PUT", { cleanCents: 260, needsCleaningCents: 210, expectedVersion: 0 }, cookies.admin), { params: Promise.resolve({ productId: "blue" }) }));
    const first = await create({ idempotencyKey: "same-key-123" });
    const again = await create({ idempotencyKey: "same-key-123" });
    expect(again.body.data.id).toBe(first.body.data.id);
    await answer(await PUT_PRICE(send("http://localhost/api/admin/picker-prices/blue", "PUT", { cleanCents: 300, needsCleaningCents: 100, expectedVersion: 1 }, cookies.admin), { params: Promise.resolve({ productId: "blue" }) }));
    const { body } = await getOne(first.body.data.id);
    expect(body.data).toMatchObject({ cleanCents: 250, needsCleaningCents: 200, usual: { cleanCents: 300, needsCleaningCents: 100 }, berry: "Blueberry", places: 2 });
    expect(body.data.people.map((person: { pickerId: string }) => person.pickerId)).toEqual(["juha", "mari", "pekka", "sanna"]);
    expect(await database.select().from(pickingTrips)).toHaveLength(1);
  });

  it("refuses the same key with another day, so a second save never reports a trip that was not made", async () => {
    await create({ idempotencyKey: "same-key-456" });
    const again = await create({ idempotencyKey: "same-key-456", businessDate: "2027-08-09" });
    expect(again).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_CONFLICT" } });
    expect((await database.select().from(pickingTrips)).map(({ businessDate }) => businessDate)).not.toContain("2027-08-09");
  });

  it.each([
    [{ endTime: "09:00" }, "endTime"], [{ businessDate: "2020-01-01" }, "businessDate"], [{ places: 0 }, "places"], [{ places: 100 }, "places"],
    [{ needsCleaningCents: 251 }, "needsCleaningCents"], [{ cleanCents: null }, "cleanCents"], [{ meetingPlace: " " }, "meetingPlace"], [{ startTime: "9.00" }, "startTime"],
  ])("refuses %o and names %s", async (values, field) => {
    const { status, body } = await create(values);
    expect(status).toBe(422);
    expect(Object.keys(body.fieldErrors)).toEqual([field]);
  });

  it("refuses an archived berry and another shop's berry", async () => {
    expect(await create({ productId: "old" })).toMatchObject({ status: 409, body: { code: "PRODUCT_ARCHIVED" } });
    expect((await create({ productId: "elsewhere" })).status).toBe(404);
  });
});

describe("answers", () => {
  it("[PICK-16] The manager can write a yes or a no for a picker who answers by phone", async () => {
    const id = await planned();
    expect((await yes(id, "juha")).status).toBe(200);
    expect((await yes(id, "mari")).status).toBe(200);
    expect(await yes(id, "pekka")).toMatchObject({ status: 409, body: { code: "TRIP_FULL" } });
    // A yes again from somebody who has a place is no new place.
    expect((await yes(id, "juha")).status).toBe(200);
    expect((await say(id, "mari", { answer: "NOT_COMING", expectedVersion: 1 })).status).toBe(200);
    expect((await yes(id, "pekka")).status).toBe(200);
    expect(await answers(id)).toEqual({ juha: "COMING", mari: "NOT_COMING", pekka: "COMING" });
    const { body } = await getOne(id);
    expect(body.data.people.find((person: { pickerId: string }) => person.pickerId === "juha")).toMatchObject({ answer: "COMING", byPhone: true, inTeam: true });
    expect(body.data.people.find((person: { pickerId: string }) => person.pickerId === "mari")).toMatchObject({ answer: "NOT_COMING", byPhone: true });
    // The manager writes them too.
    expect((await say(id, "pekka", { answer: "NOT_COMING", expectedVersion: 1 }, cookies.manager)).status).toBe(200);
    expect((await yes(id, "sanna", 1, cookies.manager)).status).toBe(200);
    expect(await answers(id)).toMatchObject({ pekka: "NOT_COMING", sanna: "COMING" });
  });

  it("does not raise the trip's version, so two people writing answers for two pickers do not refuse each other", async () => {
    const id = await planned({ places: 5 });
    const [first, second] = await Promise.all([yes(id, "juha", 1, cookies.admin), yes(id, "mari", 1, cookies.caller)]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(await version(id)).toBe(1);
  });

  it("gives the last place to only one of two yeses at the same moment", async () => {
    const id = await planned({ places: 1 });
    const results = await Promise.all([yes(id, "juha"), yes(id, "mari", 1, cookies.caller)]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(results.find(({ status }) => status === 409)!.body.code).toBe("TRIP_FULL");
    expect(Object.values(await answers(id))).toEqual(["COMING"]);
  });

  it("takes only a no from somebody out of the team, and nothing from somebody without an answer", async () => {
    const id = await planned();
    expect(await yes(id, "applicant")).toMatchObject({ status: 409, body: { code: "PICKER_NOT_IN_TEAM" } });
    expect(await yes(id, "juha")).toMatchObject({ status: 200 });
    await database.update(pickers).set({ status: "DECLINED" }).where(eq(pickers.id, "juha"));
    const { body } = await getOne(id);
    expect(body.data.people.find((person: { pickerId: string }) => person.pickerId === "juha")).toMatchObject({ answer: "COMING", inTeam: false });
    expect(await yes(id, "juha")).toMatchObject({ status: 409, body: { code: "PICKER_NOT_IN_TEAM" } });
    expect((await say(id, "juha", { answer: "NOT_COMING", expectedVersion: 1 })).status).toBe(200);
    expect((await say(id, "missing", { answer: "NOT_COMING", expectedVersion: 1 })).status).toBe(404);
    expect((await say(id, "juha", { answer: "MAYBE", expectedVersion: 1 })).status).toBe(422);
  });
});

describe("when something changes after people said yes", () => {
  async function withYes(values: object = {}) {
    const id = await planned({ places: 3, ...values });
    await yes(id, "juha");
    await yes(id, "mari");
    await say(id, "pekka", { answer: "NOT_COMING", expectedVersion: 1 });
    return id;
  }

  it("[PICK-08] A higher price: nobody is asked again", async () => {
    const id = await withYes();
    expect(await patch(id, { action: "prices", cleanCents: 300, needsCleaningCents: 200, expectedVersion: 1 })).toMatchObject({ status: 200, body: { data: { askedAgain: 0 } } });
    expect(await answers(id)).toEqual({ juha: "COMING", mari: "COMING", pekka: "NOT_COMING" });
    // Needs cleaning added where there was none is up too.
    const only = await withYes({ needsCleaningCents: null });
    expect((await patch(only, { action: "prices", cleanCents: 250, needsCleaningCents: 100, expectedVersion: 1 })).body.data.askedAgain).toBe(0);
  });

  it.each([
    ["lower Clean", { action: "prices", cleanCents: 240, needsCleaningCents: 200 }],
    ["lower Needs cleaning", { action: "prices", cleanCents: 250, needsCleaningCents: 190 }],
    ["one up and one down", { action: "prices", cleanCents: 300, needsCleaningCents: 150 }],
    ["Needs cleaning no longer bought", { action: "prices", cleanCents: 250, needsCleaningCents: null }],
    ["another day", { action: "change", ...trip, places: 3, businessDate: "2027-08-08" }],
    ["another time", { action: "change", ...trip, places: 3, startTime: "10:00" }],
    ["another place", { action: "change", ...trip, places: 3, meetingPlace: "Station" }],
  ])("[PICK-07] A lower price, or another day, time or place: everybody who said yes is asked again, and keeps the place: %s", async (_name, change) => {
    const id = await withYes();
    expect(await patch(id, { ...change, expectedVersion: 1 })).toMatchObject({ status: 200, body: { data: { askedAgain: 2 } } });
    expect(await answers(id)).toEqual({ juha: "ASKED_AGAIN", mari: "ASKED_AGAIN", pekka: "NOT_COMING" });
    // Their places are kept: one is left.
    expect((await yes(id, "sanna", 2)).status).toBe(200);
    expect(await yes(id, "pekka", 2)).toMatchObject({ status: 409, body: { code: "TRIP_FULL" } });
    // Somebody asked again can say yes on a full trip.
    expect((await yes(id, "juha", 2)).status).toBe(200);
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, change.action === "prices" ? "picking_trip.prices_changed" : "picking_trip.changed"));
    expect(JSON.parse(entry.detailsJson)).toMatchObject({ askedAgain: 2 });
  });

  it.each([["day", { businessDate: "2027-08-08" }], ["time", { endTime: "14:00" }], ["place", { meetingPlace: "Station" }]])("another %s: the same as a lower price", async (_name, values) => {
    const id = await withYes();
    expect(await patch(id, { action: "change", ...trip, places: 3, ...values, expectedVersion: 1 })).toMatchObject({ status: 200, body: { data: { askedAgain: 2 } } });
    expect(await answers(id)).toEqual({ juha: "ASKED_AGAIN", mari: "ASKED_AGAIN", pekka: "NOT_COMING" });
  });

  it("more places: nobody is asked; fewer than people holding one: refused", async () => {
    const id = await withYes();
    expect(await patch(id, { action: "change", ...trip, places: 5, expectedVersion: 1 })).toMatchObject({ status: 200, body: { data: { askedAgain: 0 } } });
    expect(await answers(id)).toMatchObject({ juha: "COMING", mari: "COMING" });
    expect(await patch(id, { action: "change", ...trip, places: 1, expectedVersion: 2 })).toMatchObject({ status: 409, body: { code: "TOO_FEW_PLACES", fieldErrors: { places: "Use at least 2." } } });
    expect((await patch(id, { action: "change", ...trip, places: 2, expectedVersion: 2 })).status).toBe(200);
  });

  it("cancelled: nobody can answer, and the trip cannot change", async () => {
    const id = await withYes();
    expect((await patch(id, { action: "cancel", expectedVersion: 1 })).status).toBe(200);
    expect(await yes(id, "sanna", 2)).toMatchObject({ status: 409, body: { code: "TRIP_CANCELLED" } });
    expect(await patch(id, { action: "prices", cleanCents: 100, needsCleaningCents: null, expectedVersion: 2 })).toMatchObject({ status: 409, body: { code: "TRIP_CANCELLED" } });
    expect(await answers(id)).toMatchObject({ juha: "COMING", mari: "COMING" });
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "picking_trip.cancelled"));
    expect(JSON.parse(entry.detailsJson)).toEqual({ coming: 2 });
  });

  it("refuses a yes to an old price, and a change from an old version, naming who changed what", async () => {
    const id = await withYes();
    const { body } = await getOne(id);
    await patch(id, { action: "prices", cleanCents: 200, needsCleaningCents: 150, expectedVersion: 1 }, cookies.manager);
    expect(await yes(id, "sanna", 1)).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    const stale = await patch(id, { action: "change", ...trip, places: 4, expectedVersion: 1, expectedUpdatedAt: body.data.updatedAt });
    expect(stale).toMatchObject({ status: 409, body: { code: "STALE_VERSION", detail: { changedFields: ["cleanCents", "needsCleaningCents"] } } });
  });

  it("a price down and a yes at the same moment never leave a yes to the old price", async () => {
    const id = await withYes({ places: 4 });
    const [lowered, said] = await Promise.all([patch(id, { action: "prices", cleanCents: 200, needsCleaningCents: 150, expectedVersion: 1 }), yes(id, "sanna", 1)]);
    expect(lowered.status).toBe(200);
    const rows = await database.select().from(pickingTripAnswers).where(and(eq(pickingTripAnswers.tripId, id), eq(pickingTripAnswers.answer, "COMING")));
    // Either the yes came first and was asked again, or it was refused.
    expect(rows).toEqual([]);
    expect([200, 409]).toContain(said.status);
  });

  it("keeps a trip that has passed as it is", async () => {
    const id = await planned();
    await database.update(pickingTrips).set({ businessDate: "2026-01-01" }).where(eq(pickingTrips.id, id));
    expect(await yes(id, "juha")).toMatchObject({ status: 409, body: { code: "TRIP_PAST" } });
    expect(await patch(id, { action: "cancel", expectedVersion: 1 })).toMatchObject({ status: 409, body: { code: "TRIP_PAST" } });
  });
});

describe("what a trip does elsewhere", () => {
  it("lists trips with their counts, only of this shop", async () => {
    const id = await planned();
    await yes(id, "juha");
    await database.insert(pickingTrips).values({ id: "other-trip", shopId: "shop-other", productId: "elsewhere", businessDate: DAY, startTime: "09:00", endTime: "10:00", meetingPlace: "X", places: 2, cleanCents: 100, idempotencyKey: "other-key", createdAt: at, updatedAt: at });
    const { body } = await list();
    expect(body.data.items).toEqual([expect.objectContaining({ id, berry: "Blueberry", coming: 1, askedAgain: 0, places: 2, status: "PLANNED" })]);
    expect((await getOne("other-trip")).status).toBe(404);
  });

  it("[LNK-35] A berry that has a trip cannot be deleted, only archived", async () => {
    await planned();
    await expect(deleteProduct(database, "blue", "admin")).rejects.toMatchObject({ code: "PRODUCT_IN_USE", detail: { pickingTrips: 1 } });
    await setProductActive(database, "blue", false, "admin");
    expect((await database.select({ active: products.active }).from(products).where(eq(products.id, "blue")))[0].active).toBe(false);
    expect((await list()).body.data.items).toHaveLength(1);
  });

  it("deletes a picker's answers with the picker, also without the foreign key, and counts their coming trips first", async () => {
    const id = await planned({ places: 3 });
    await yes(id, "juha");
    await yes(id, "mari");
    const picker = await answer(await GET_PICKER(new Request("http://localhost/api/admin/pickers/juha", { headers: { cookie: cookies.admin } }), { params: Promise.resolve({ id: "juha" }) }));
    expect(picker.body.data.comingTrips).toBe(1);
    await database.run(sql`PRAGMA foreign_keys = OFF`);
    const context = { actor: { id: "admin", role: "ADMIN" as const, shopId: "shop-main" }, shop: { id: "shop-main" } };
    await deletePicker(database, context, "juha", { expectedVersion: 1 });
    expect(await answers(id)).toEqual({ mari: "COMING" });
    // Somebody who left the team long ago, with an answer.
    await database.update(pickers).set({ status: "DECLINED", createdAt: "2020-01-01T00:00:00.000Z" }).where(eq(pickers.id, "mari"));
    expect(await deleteOldPickers(database, context, { pickers: [{ id: "mari", expectedVersion: 1 }] })).toEqual({ deleted: 1 });
    expect(await answers(id)).toEqual({});
    const entries = await database.select({ action: auditEntries.action, detailsJson: auditEntries.detailsJson }).from(auditEntries).where(eq(auditEntries.entityType, "picker"));
    expect(entries.map(({ action, detailsJson }) => [action, JSON.parse(detailsJson).tripAnswers])).toEqual([["picker.deleted", 1], ["picker.old_deleted", 1]]);
  });

  it("writes the audit log with picker IDs only", async () => {
    const id = await planned();
    await yes(id, "juha");
    const rows = await database.select().from(auditEntries).where(eq(auditEntries.entityType, "picking_trip"));
    expect(rows.map(({ action, actor }) => [action, actor])).toEqual([["picking_trip.created", "admin"], ["picking_trip.answer_recorded", "admin"]]);
    expect(JSON.parse(rows[1].detailsJson)).toEqual({ pickerId: "juha", from: null, to: "COMING", source: "STAFF" });
    expect(rows.map(({ detailsJson }) => detailsJson).join()).not.toMatch(/Picker 0|\+358/);
  });
});
