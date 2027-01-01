import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, expect, it } from "vitest";
import { GET as getPicker, PATCH as patchPicker } from "@/app/api/admin/pickers/[id]/route";
import { PUT as putAnswer } from "@/app/api/admin/picking-trips/[id]/answers/[pickerId]/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, pickers, pickingTripAnswers, pickingTrips, products, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { dateKeyInTimezone } from "@/lib/format";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

// A rule about pickers that the owner approved (#1495).
const SHOP = "shop-main";
const ZONE = "Europe/Helsinki";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-pickers-leaving-"));
let database: Database;
let closeDatabase = () => {};
let admin = "";

const at = "2026-08-01T08:00:00.000Z";
const day = (offset: number) => dateKeyInTimezone(ZONE, new Date(Date.now() + offset * 24 * 60 * 60 * 1000));
/** Every trip has one place, and Liisa has it. */
const trips = [
  { id: "coming", businessDate: day(7) },
  { id: "asked-again", businessDate: day(8) },
  { id: "started", businessDate: day(0), startTime: "00:00" },
  { id: "past", businessDate: day(-7) },
  { id: "cancelled", businessDate: day(7), status: "CANCELLED" as const, cancelledAt: at },
];

beforeAll(async () => {
  const url = `file:${join(directory, "test.db")}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: ZONE, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  await database.insert(products).values({ id: "blue", shopId: SHOP, code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2026-07-01", availableThrough: "2099-08-31" });
  await database.insert(pickers).values(["liisa", "mari"].map((id, index) => ({ id, shopId: SHOP, name: `${id} Example`, mobile: `+35840555010${index}`, town: "Pori", weekends: true, hasCar: false, experience: "OFTEN" as const, status: "TEAM" as const, createdAt: at, updatedAt: at })));
  await database.insert(pickingTrips).values(trips.map((trip) => ({ shopId: SHOP, productId: "blue", startTime: "09:00", endTime: "13:00", meetingPlace: "Market square", places: 1, cleanCents: 250, idempotencyKey: trip.id, createdBy: "admin", createdAt: at, updatedAt: at, ...trip })));
  await database.insert(pickingTripAnswers).values(trips.map(({ id, businessDate }) => ({ id: `liisa-${id}`, shopId: SHOP, tripId: id, pickerId: "liisa", answer: id === "asked-again" ? "ASKED_AGAIN" as const : "COMING" as const, answeredAt: at, agreedDate: businessDate, source: "STAFF" as const, recordedBy: "admin", createdAt: at, updatedAt: at })));
  admin = (await provisionAuthenticatedTestUser(database, { id: "admin", shopId: SHOP, role: "ADMIN", email: "admin@example.test", password: "Disposable-test-password-149!" })).headers.get("cookie")!;
});
afterAll(() => { closeDatabase(); resetDatabaseForTests(); rmSync(directory, { recursive: true, force: true }); });

const request = (path: string, method: string, body?: unknown) => new Request(`http://localhost/api/admin/${path}`, { method, headers: { cookie: admin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const move = async (status: string, expectedVersion: number) => (await patchPicker(request("pickers/liisa", "PATCH", { action: "status", status, expectedVersion }), { params: Promise.resolve({ id: "liisa" }) })).status;
const marisYes = async (trip: string) => (await putAnswer(request(`picking-trips/${trip}/answers/mari`, "PUT", { answer: "COMING", expectedVersion: 1 }), { params: Promise.resolve({ id: trip, pickerId: "mari" }) })).status;
const liisasAnswers = async () => Object.fromEntries((await database.select().from(pickingTripAnswers).where(eq(pickingTripAnswers.pickerId, "liisa"))).map(({ tripId, answer }) => [tripId, answer]));

it("[PICK-17] A picker leaves the team: their places on coming trips are free again", async () => {
  expect(await marisYes("coming")).toBe(409);
  // The question before it says how many places become free: not those of a trip that has started.
  const { data } = await (await getPicker(request("pickers/liisa", "GET"), { params: Promise.resolve({ id: "liisa" }) })).json();
  expect(data.comingTrips).toBe(2);
  expect(await move("DECLINED", 1)).toBe(200);
  const after = { coming: "NOT_COMING", "asked-again": "NOT_COMING", started: "COMING", past: "COMING", cancelled: "COMING" };
  expect(await liisasAnswers()).toEqual(after);
  expect(await marisYes("coming")).toBe(200);
  expect(await marisYes("asked-again")).toBe(200);

  const entries = await database.select().from(auditEntries).where(eq(auditEntries.action, "picking_trip.answer_recorded"));
  const ofLiisa = entries.map(({ actor, entityId, detailsJson }) => ({ actor, entityId, ...JSON.parse(detailsJson) })).filter(({ pickerId }) => pickerId === "liisa");
  expect(ofLiisa.toSorted((one, other) => one.entityId.localeCompare(other.entityId))).toEqual([
    { actor: "admin", entityId: "asked-again", pickerId: "liisa", from: "ASKED_AGAIN", to: "NOT_COMING", source: "LEFT_TEAM" },
    { actor: "admin", entityId: "coming", pickerId: "liisa", from: "COMING", to: "NOT_COMING", source: "LEFT_TEAM" },
  ]);

  // Back in the team, Liisa has to say yes again.
  expect(await move("TEAM", 2)).toBe(200);
  expect(await liisasAnswers()).toEqual(after);
});
