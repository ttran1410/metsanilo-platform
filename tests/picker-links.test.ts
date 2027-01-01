import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as LINK } from "@/app/api/admin/pickers/[id]/link/route";
import { GET as GET_PICKER, PATCH as PATCH_PICKER } from "@/app/api/admin/pickers/[id]/route";
import { PATCH as PATCH_TRIP } from "@/app/api/admin/picking-trips/[id]/route";
import { GET as PAGE } from "@/app/api/public/picker/[token]/route";
import { PUT as ANSWER } from "@/app/api/public/picker/[token]/trips/[id]/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, pickers, pickingTripAnswers, pickingTrips, products, shops } from "@/db/schema";
import { listOldPickers } from "@/domain/pickers";
import { addCalendarDays } from "@/lib/calendar-date";
import { resetEnvForTests } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

/** The picker's private link and own page (#1190). Every person, phone and place here is made up. */

const directory = mkdtempSync(join(tmpdir(), "metsanilo-picker-links-test-"));
let database: Database;
let closeDatabase: () => void;
const cookies = { admin: "", staff: "" };
let testNumber = 0;
const at = "2026-08-01T08:00:00.000Z";
const LATER = "2027-08-07";
/** Each test gets its own connection, so the request limits of one never reach another. */
let address = "";

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-31T10:00:00Z"));
  const databaseUrl = `file:${join(directory, `test-${++testNumber}.db`)}`;
  address = `192.0.2.${testNumber}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values(["shop-main", "shop-other"].map((id) => ({ id, slug: id, nameFi: `Kauppa ${id}`, nameEn: `Shop ${id}`, timezone: "Europe/Helsinki", active: true, pickupNameFi: "T", pickupNameEn: "T", pickupAddress: "T", pickupInstructionsFi: "T", pickupInstructionsEn: "T", pickupTime: "20:00" })));
  await database.insert(products).values({ id: "blue", shopId: "shop-main", code: "blue", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2027-07-01", availableThrough: "2027-08-31" });
  const person = (id: string, name: string, mobile: string, extra: Partial<typeof pickers.$inferInsert> = {}) => ({ id, shopId: "shop-main", name, mobile, town: "Ulvila", weekends: true, hasCar: false, experience: "NEVER" as const, status: "TEAM" as const, note: "Secret note about them", message: "Hello from the form", createdAt: at, updatedAt: at, ...extra });
  await database.insert(pickers).values([
    person("mari", "Mari Salo", "+358405550132", { language: "fi" }),
    person("juha", "Juha Lehto", "+358405550141", { language: "en" }),
    person("olli", "Olli Ranta", "+358405550144", { status: "CALLED" }),
  ]);
  for (const role of ["admin", "staff"] as const) {
    cookies[role] = (await provisionAuthenticatedTestUser(database, { id: role, shopId: "shop-main", role: role === "admin" ? "ADMIN" : "STAFF", email: `${role}@example.test`, password: "Disposable-test-password-349!" })).headers.get("cookie")!;
  }
});
afterEach(() => { vi.useRealTimers(); closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const answer = async (response: Response) => ({ status: response.status, body: await response.json(), headers: response.headers });
const link = async (id: string, body: object = {}, cookie = cookies.admin) => answer(await LINK(new Request(`http://localhost/api/admin/pickers/${id}/link`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) }));
const secretOf = async (id: string) => (await link(id)).body.data.path.split("/").at(-1) as string;
const open = async (token: string, from = address) => answer(await PAGE(new Request(`http://localhost/api/public/picker/${token}`, { headers: { "x-forwarded-for": from } }), { params: Promise.resolve({ token }) }));
const say = async (token: string, id: string, body: object, from = address) => answer(await ANSWER(new Request(`http://localhost/api/public/picker/${token}/trips/${id}`, {
  method: "PUT", headers: { "content-type": "application/json", origin: "http://localhost", "x-forwarded-for": from }, body: JSON.stringify(body),
}), { params: Promise.resolve({ token, id }) }));
const takeOut = async (id: string) => {
  const [{ version }] = await database.select({ version: pickers.version }).from(pickers).where(eq(pickers.id, id));
  return answer(await PATCH_PICKER(new Request(`http://localhost/api/admin/pickers/${id}`, { method: "PATCH", headers: { cookie: cookies.admin, "content-type": "application/json" }, body: JSON.stringify({ action: "status", status: "DECLINED", expectedVersion: version }) }), { params: Promise.resolve({ id }) }));
};

let trips = 0;
async function plan(values: Partial<typeof pickingTrips.$inferInsert> = {}) {
  const id = `trip-${++trips}`;
  await database.insert(pickingTrips).values({ id, shopId: "shop-main", productId: "blue", businessDate: LATER, startTime: "09:00", endTime: "13:00", meetingPlace: "Porin tori", places: 2, cleanCents: 250, needsCleaningCents: 200, idempotencyKey: `key-${id}`, createdAt: at, updatedAt: at, ...values });
  return id;
}
const tripOf = (body: { data: { trips: Array<{ id: string }> } }, id: string) => body.data.trips.find((trip) => trip.id === id) as Record<string, unknown> | undefined;
const changeTrip = async (id: string, body: object) => answer(await PATCH_TRIP(new Request(`http://localhost/api/admin/picking-trips/${id}`, { method: "PATCH", headers: { cookie: cookies.admin, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) }));

describe("staff get and renew the link", () => {
  it("needs pickers.manage, and only people in the team have a link", async () => {
    expect((await link("mari", {}, cookies.staff)).status).toBe(403);
    expect((await link("mari", {}, "")).status).toBe(401);
    expect(await link("olli")).toMatchObject({ status: 409, body: { code: "PICKER_NOT_IN_TEAM" } });
    expect((await link("nobody")).status).toBe(404);
  });

  it("gives the same link again, in the picker's language, and never shows the secret anywhere else", async () => {
    const first = await link("juha");
    expect(first.body.data).toMatchObject({ locale: "en", shopName: "Shop shop-main" });
    expect(first.body.data.path).toMatch(/^\/en\/picker\/[0-9a-f]{32}$/);
    expect((await link("juha")).body.data.path).toBe(first.body.data.path);
    const secret = first.body.data.path.split("/").at(-1);
    const picker = await answer(await GET_PICKER(new Request("http://localhost/api/admin/pickers/juha", { headers: { cookie: cookies.admin } }), { params: Promise.resolve({ id: "juha" }) }));
    expect(JSON.stringify(picker.body)).not.toContain(secret);
    expect(picker.body.data).not.toHaveProperty("linkToken");
    const audit = await database.select().from(auditEntries).where(eq(auditEntries.action, "picker.link_created"));
    expect(audit.map(({ detailsJson }) => JSON.parse(detailsJson))).toEqual([{ renewed: false }]);
    expect(JSON.stringify(audit)).not.toContain(secret);
  });

  it("gives two people who ask at the same moment the same, first link", async () => {
    const both = await Promise.all([link("mari"), link("mari"), link("mari")]);
    expect(new Set(both.map(({ body }) => body.data.path)).size).toBe(1);
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "picker.link_created"))).toHaveLength(1);
  });

  it("[PICK-04] Only people in the team have a private link. When somebody leaves, it stops at once", async () => {
    for (const status of ["NEW", "CALLED", "DECLINED"] as const) {
      await database.update(pickers).set({ status }).where(eq(pickers.id, "olli"));
      expect(await link("olli"), status).toMatchObject({ status: 409, body: { code: "PICKER_NOT_IN_TEAM" } });
    }
    const old = await secretOf("mari");
    const renewed = (await link("mari", { renew: true })).body.data.path.split("/").at(-1);
    expect(renewed).not.toBe(old);
    expect((await open(old)).status).toBe(404);
    expect((await open(renewed)).status).toBe(200);
    expect((await takeOut("mari")).status).toBe(200);
    expect((await open(renewed)).status).toBe(404);
    // Back in the team, the old link stays dead: they need a new one.
    const [{ version }] = await database.select({ version: pickers.version }).from(pickers).where(eq(pickers.id, "mari"));
    await database.update(pickers).set({ status: "TEAM", version: version + 1 }).where(eq(pickers.id, "mari"));
    expect((await open(renewed)).status).toBe(404);
    expect(await secretOf("mari")).not.toBe(renewed);
  });
});

describe("the picker's own page", () => {
  it("answers every link that does not work the same way, without asking the database for a wrong shape", async () => {
    const working = await secretOf("mari");
    const answers = await Promise.all(["short", "0".repeat(32), working.toUpperCase(), `${working}0`].map((token) => open(token)));
    for (const refused of answers) {
      expect(refused.status).toBe(404);
      expect({ ...refused.body, correlationId: undefined }).toEqual({ ...answers[0].body, correlationId: undefined });
      expect(refused.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("holds no surname, phone, town, note, message or other person", async () => {
    const trip = await plan();
    const juha = await secretOf("juha");
    expect((await say(juha, trip, { answer: "COMING", tripVersion: 1 })).status).toBe(200);
    const { status, body, headers } = await open(await secretOf("mari"));
    expect(status).toBe(200);
    expect(headers.get("cache-control")).toBe("no-store");
    expect(body.data.firstName).toBe("Mari");
    const text = JSON.stringify(body);
    for (const hidden of ["Salo", "0132", "Ulvila", "Secret note", "Hello from the form", "Juha", "Lehto", "0141", "juha", "mari", juha]) expect(text).not.toContain(hidden);
    expect(tripOf(body, trip)).toMatchObject({ berry: { fi: "Mustikka", en: "Blueberry" }, meetingPlace: "Porin tori", cleanCents: 250, needsCleaningCents: 200, answer: null, free: 1, state: "OPEN" });
  });

  it("refuses an answer to an old price, and shows the new one with the old beside it", async () => {
    const trip = await plan();
    const mari = await secretOf("mari");
    expect((await say(mari, trip, { answer: "COMING", tripVersion: 1 })).body.data.trips[0]).toMatchObject({ answer: "COMING", before: null });
    expect((await changeTrip(trip, { action: "prices", cleanCents: 220, needsCleaningCents: 200, expectedVersion: 1 })).status).toBe(200);
    // The page still showed the old price: the answer is refused, and the page shows the new one.
    expect(await say(mari, trip, { answer: "COMING", tripVersion: 1 })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(tripOf((await open(mari)).body, trip)).toMatchObject({ answer: "ASKED_AGAIN", version: 2, cleanCents: 220, before: { cleanCents: 250 } });
    expect(tripOf((await say(mari, trip, { answer: "COMING", tripVersion: 2 })).body, trip)).toMatchObject({ answer: "COMING", before: null });
    // A higher price asks nothing: the page shows it, and the yes stays.
    expect((await changeTrip(trip, { action: "prices", cleanCents: 300, needsCleaningCents: 200, expectedVersion: 2 })).status).toBe(200);
    expect(tripOf((await open(mari)).body, trip)).toMatchObject({ answer: "COMING", cleanCents: 300, before: null });
  });

  it("shows the old day and place after a move, and only what changed", async () => {
    const trip = await plan();
    const mari = await secretOf("mari");
    await say(mari, trip, { answer: "COMING", tripVersion: 1 });
    expect((await changeTrip(trip, { action: "change", businessDate: "2027-08-08", startTime: "09:00", endTime: "13:00", meetingPlace: "Kauppatori", places: 2, expectedVersion: 1 })).status).toBe(200);
    expect(tripOf((await open(mari)).body, trip)).toMatchObject({ answer: "ASKED_AGAIN", businessDate: "2027-08-08", before: { businessDate: LATER, meetingPlace: "Porin tori" } });
    expect(Object.keys(tripOf((await open(mari)).body, trip)!.before as object).sort()).toEqual(["businessDate", "meetingPlace"]);
  });

  it("[PICK-06] Two pickers want the last place at the same moment: only one gets it", async () => {
    const trip = await plan({ places: 1 });
    const [mari, juha] = [await secretOf("mari"), await secretOf("juha")];
    const both = await Promise.all([say(mari, trip, { answer: "COMING", tripVersion: 1 }), say(juha, trip, { answer: "COMING", tripVersion: 1 }, "198.51.100.7")]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(both.find(({ status }) => status === 409)!.body.code).toBe("TRIP_FULL");
    expect(await database.select().from(pickingTripAnswers).where(eq(pickingTripAnswers.answer, "COMING"))).toHaveLength(1);
  });

  it("takes no answer once the trip has started, by the shop's clock, but still shows it", async () => {
    const today = todayInTimezone("Europe/Helsinki");
    const started = await plan({ businessDate: today, startTime: "00:00", endTime: "23:59" });
    const tomorrow = await plan({ businessDate: addCalendarDays(today, 1), startTime: "00:00" });
    const mari = await secretOf("mari");
    expect(await say(mari, started, { answer: "COMING", tripVersion: 1 })).toMatchObject({ status: 409, body: { code: "TRIP_STARTED" } });
    const page = (await open(mari)).body;
    expect(tripOf(page, started)).toMatchObject({ state: "STARTED" });
    expect(tripOf(page, tomorrow)).toMatchObject({ state: "OPEN" });
  });

  it("shows a cancelled trip only to those who held a place", async () => {
    const trip = await plan();
    const [mari, juha] = [await secretOf("mari"), await secretOf("juha")];
    await say(mari, trip, { answer: "COMING", tripVersion: 1 });
    await say(juha, trip, { answer: "NOT_COMING", tripVersion: 1 });
    expect((await changeTrip(trip, { action: "cancel", expectedVersion: 1 })).status).toBe(200);
    expect(tripOf((await open(mari)).body, trip)).toMatchObject({ state: "CANCELLED" });
    expect(tripOf((await open(juha)).body, trip)).toBeUndefined();
    expect(await say(mari, trip, { answer: "NOT_COMING", tripVersion: 2 })).toMatchObject({ status: 409, body: { code: "TRIP_CANCELLED" } });
  });

  it("refuses an answer from another site, a wrong body and a link that stopped", async () => {
    const trip = await plan();
    const mari = await secretOf("mari");
    const foreign = await ANSWER(new Request(`http://localhost/api/public/picker/${mari}/trips/${trip}`, { method: "PUT", headers: { "content-type": "application/json", origin: "https://example.invalid" }, body: JSON.stringify({ answer: "COMING", tripVersion: 1 }) }), { params: Promise.resolve({ token: mari, id: trip }) });
    expect(foreign.status).toBe(403);
    expect(await say(mari, trip, { answer: "ASKED_AGAIN", tripVersion: 1 })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    await link("mari", { renew: true });
    expect(await say(mari, trip, { answer: "COMING", tripVersion: 1 })).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect(await database.select().from(pickingTripAnswers)).toHaveLength(0);
  });

  it("limits the tries of one connection: 120 opens and 30 answers in 15 minutes", async () => {
    const trip = await plan();
    const mari = await secretOf("mari");
    for (let count = 0; count < 30; count++) expect((await say(mari, trip, { answer: "NOT_COMING", tripVersion: 1 })).status).toBe(200);
    expect(await say(mari, trip, { answer: "NOT_COMING", tripVersion: 1 })).toMatchObject({ status: 429, body: { code: "TOO_MANY_REQUESTS" } });
    for (let count = 0; count < 120; count++) expect((await open("0".repeat(32))).status).toBe(404);
    expect((await open(mari)).status).toBe(429);
    expect((await open(mari, "198.51.100.9")).status).toBe(200);
  });
});

describe("old pickers", () => {
  it("counts the 24 months from the last trip they answered when it is later than leaving the team", async () => {
    const trip = await plan({ businessDate: "2027-03-01" });
    await database.insert(pickingTripAnswers).values({ id: "a1", shopId: "shop-main", tripId: trip, pickerId: "mari", answer: "NOT_COMING", answeredAt: at, source: "STAFF", createdAt: at, updatedAt: at });
    await database.update(pickers).set({ status: "DECLINED" }).where(eq(pickers.id, "mari"));
    const move = (id: string, from: string, to: string, createdAt: string) => ({ id, shopId: "shop-main", actor: "admin", action: "picker.status_changed", entityType: "picker", entityId: "mari", detailsJson: JSON.stringify({ from, to }), createdAt });
    await database.insert(auditEntries).values([move("joined", "CALLED", "TEAM", at), move("left", "TEAM", "DECLINED", "2027-01-15T10:00:00.000Z")]);
    const context = { actor: { id: "admin", shopId: "shop-main" }, shop: { id: "shop-main" } } as Parameters<typeof listOldPickers>[1];
    const old = async (now: string) => (await listOldPickers(database, context, { now: new Date(now) })).items.filter(({ id }) => id === "mari");
    // 24 months after leaving, but not after the trip on 1 March 2027.
    expect(await old("2029-02-01T10:00:00Z")).toEqual([]);
    expect(await old("2029-03-01T10:00:00Z")).toEqual([]);
    expect(await old("2029-03-02T10:00:00Z")).toMatchObject([{ reason: "LAST_TRIP", since: "2027-03-01" }]);
  });
});
