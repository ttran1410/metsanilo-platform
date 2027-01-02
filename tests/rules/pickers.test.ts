import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { PATCH as patchPurchase } from "@/app/api/admin/berry-purchases/[id]/route";
import { POST as postPurchase } from "@/app/api/admin/berry-purchases/route";
import { POST as postLink } from "@/app/api/admin/pickers/[id]/link/route";
import { PATCH as patchPicker } from "@/app/api/admin/pickers/[id]/route";
import { GET as getPickers, POST as postPicker } from "@/app/api/admin/pickers/route";
import { PUT as putAnswer } from "@/app/api/admin/picking-trips/[id]/answers/[pickerId]/route";
import { POST as postLitres } from "@/app/api/admin/picking-trips/[id]/purchases/route";
import { GET as getTrip } from "@/app/api/admin/picking-trips/[id]/route";
import { POST as postTrip } from "@/app/api/admin/picking-trips/route";
import { POST as signUp } from "@/app/api/public/picker-applications/route";
import { GET as getOwnPage } from "@/app/api/public/picker/[token]/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, packages, pickerPrices, products, shops } from "@/db/schema";
import { getPublicCatalog } from "@/domain/availability";
import { resetEnvForTests } from "@/lib/env";
import { dateKeyInTimezone } from "@/lib/format";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

// The rules about pickers that the owner approved (#1496). Older tests in `tests/` prove the others and carry their IDs.
const SHOP = "shop-main";
const ZONE = "Europe/Helsinki";
const AT = "2026-08-01T08:00:00.000Z";
const TODAY = dateKeyInTimezone(ZONE, new Date());
const directory = mkdtempSync(join(tmpdir(), "metsanilo-pickers-rules-"));
let database: Database;
let closeDatabase = () => {};
let count = 0;
let manager = "";

beforeEach(async () => {
  const url = `file:${join(directory, `test-${++count}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: ZONE, active: true, pickersVisible: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  await database.insert(products).values({ id: "blue", shopId: SHOP, code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2026-07-01", availableThrough: "2099-08-31" });
  manager = (await provisionAuthenticatedTestUser(database, { id: "manager", shopId: SHOP, role: "MANAGER", email: "manager@example.test", password: "Disposable-test-password-496!" })).headers.get("cookie")!;
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const request = (path: string, method = "GET", body?: unknown) => new Request(`http://localhost/api/admin/${path}`, { method, headers: { cookie: manager, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const params = <T extends object>(values: T) => ({ params: Promise.resolve(values) });
async function answer(response: Promise<Response>) {
  const given = await response;
  return { status: given.status, body: await given.json() };
}
/** Made-up people, each with a number of their own. */
const person = (index: number) => ({ name: `Picker ${index}`, mobile: `+35840555${String(index).padStart(4, "0")}`, town: "Pori", weekdays: false, evenings: false, weekends: true, hasCar: false, experience: "NEVER", confirmedAdultInFinland: true });
const add = async (index: number) => (await answer(postPicker(request("pickers", "POST", person(index))))).body.data as { id: string; status: string; version: number };
const move = async (id: string, status: string, expectedVersion: number) => {
  const moved = await answer(patchPicker(request(`pickers/${id}`, "PATCH", { action: "status", status, expectedVersion }), params({ id })));
  expect(moved.status).toBe(200);
  return moved.body.data.version as number;
};
const link = (id: string) => answer(postLink(request(`pickers/${id}/link`, "POST", {}), params({ id })));
const tokenOf = async (id: string) => (await link(id)).body.data.path.split("/").at(-1) as string;
const opens = async (token: string) => (await getOwnPage(new Request(`http://localhost/api/public/picker/${token}`, { headers: { "x-forwarded-for": "198.51.100.7" } }), params({ token }))).status;
const plan = async (businessDate: string, places = 5) => (await answer(postTrip(request("picking-trips", "POST", { productId: "blue", businessDate, startTime: "09:00", endTime: "13:00", meetingPlace: "Market square", places, cleanCents: 250, needsCleaningCents: 150, idempotencyKey: `trip-of-${businessDate}` })))).body.data.id as string;
const peopleOn = async (id: string) => (await answer(getTrip(request(`picking-trips/${id}`), params({ id })))).body.data.people as Array<{ pickerId: string }>;
const yes = async (trip: string, pickerId: string) => (await putAnswer(request(`picking-trips/${trip}/answers/${pickerId}`, "PUT", { answer: "COMING", expectedVersion: 1 }), params({ id: trip, pickerId }))).status;

it("[PICK-13] The team can have any number of pickers", async () => {
  const trip = await plan("2099-08-01");
  // More than one page of the list, and more than the trip has places.
  for (let index = 0; index < 60; index++) {
    const { id, version } = await add(index);
    await move(id, "TEAM", version);
  }
  const { body } = await answer(getPickers(request("pickers?view=team")));
  expect(body.data).toMatchObject({ total: 60, summary: { team: 60 } });
  expect(await peopleOn(trip)).toHaveLength(60);
}, 30_000);

it("[PICK-14] Nobody joins the team by themselves: the manager decides, also for somebody who signed up in the shop", async () => {
  const sent = await signUp(new Request("http://localhost/api/public/picker-applications", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", "x-forwarded-for": "198.51.100.8" }, body: JSON.stringify({ ...person(1), language: "fi", idempotencyKey: "key-of-this-form-1", status: "TEAM" }) }));
  expect(sent.status).toBe(201);
  const added = await add(2);
  const { body } = await answer(getPickers(request("pickers")));
  const everybody = body.data.items as Array<{ id: string; name: string; status: string; version: number }>;
  expect(Object.fromEntries(everybody.map(({ name, status }) => [name, status]))).toEqual({ "Picker 1": "NEW", "Picker 2": "CALLED" });
  const trip = await plan("2099-08-01");
  for (const { id } of everybody) {
    expect((await link(id)).body.code).toBe("PICKER_NOT_IN_TEAM");
    expect(await yes(trip, id)).toBe(409);
  }
  expect(await peopleOn(trip)).toEqual([]);

  const applicant = everybody.find(({ id }) => id !== added.id)!;
  await move(applicant.id, "TEAM", applicant.version);
  expect((await link(applicant.id)).status).toBe(200);
  expect((await peopleOn(trip)).map(({ pickerId }) => pickerId)).toEqual([applicant.id]);
});

it("[PICK-18] A picker can come back to the team later, and then needs a new link", async () => {
  const { id, version } = await add(1);
  const inTeam = await move(id, "TEAM", version);
  const old = await tokenOf(id);
  expect(await opens(old)).toBe(200);
  const out = await move(id, "DECLINED", inTeam);
  expect(await opens(old)).toBe(404);

  await move(id, "TEAM", out);
  expect(await opens(old)).toBe(404);
  const fresh = await tokenOf(id);
  expect(fresh).not.toBe(old);
  expect(await opens(fresh)).toBe(200);
  expect(await opens(old)).toBe(404);
  expect(await yes(await plan("2099-08-01"), id)).toBe(200);
});

it("[LNK-32] The shop buys litres from a picker: the litres for sale do not change", async () => {
  await database.insert(packages).values({ id: "five", shopId: SHOP, productId: "blue", labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5_000, priceCents: 3_500 });
  await database.insert(availability).values({ id: "today", shopId: SHOP, productId: "blue", businessDate: TODAY, capacityMl: 20_000, reservedMl: 5_000, updatedAt: AT });
  const forSale = async () => ({ days: await database.select().from(availability), shop: await getPublicCatalog(database) });
  const before = await forSale();
  expect(JSON.stringify(before.shop)).toContain('"reservedMl":5000');

  const { id, version } = await add(1);
  await move(id, "TEAM", version);
  const trip = await plan(TODAY);
  const bought = await answer(postLitres(request(`picking-trips/${trip}/purchases`, "POST", { pickerId: id, cleanMl: 10_000, needsCleaningMl: 4_000, qualityPassed: true, expectedVersion: 1, idempotencyKey: "litres-of-today" }), params({ id: trip })));
  expect(bought.status).toBe(201);
  expect(await forSale()).toEqual(before);
  const purchase = bought.body.data.id as string;
  expect((await patchPurchase(request(`berry-purchases/${purchase}`, "PATCH", { action: "pay", method: "MOBILEPAY", paidOn: TODAY, expectedVersion: 1 }), params({ id: purchase }))).status).toBe(200);
  expect(await forSale()).toEqual(before);

  // The same for berries that somebody picked without a trip.
  await database.insert(pickerPrices).values({ id: "price", shopId: SHOP, productId: "blue", cleanCents: 250, needsCleaningCents: 150, createdAt: AT, updatedAt: AT });
  const alone = await postPurchase(request("berry-purchases", "POST", { pickerId: id, productId: "blue", businessDate: TODAY, priceVersion: 1, cleanMl: 3_000, needsCleaningMl: 0, qualityPassed: true, idempotencyKey: "litres-without-trip" }));
  expect(alone.status).toBe(201);
  expect(await forSale()).toEqual(before);
});
