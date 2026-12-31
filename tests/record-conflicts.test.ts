import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getCustomer, PATCH as patchCustomer } from "@/app/api/admin/customers/[id]/route";
import { DELETE as deleteProductHarvest, PATCH as patchProductHarvest } from "@/app/api/admin/products/[id]/seasons/[seasonId]/route";
import { DELETE as deleteSeason, GET as getSeason, PATCH as patchSeason } from "@/app/api/admin/seasons/[id]/route";
import { DELETE as deleteHarvest, PATCH as patchHarvest } from "@/app/api/admin/seasons/[id]/products/[productId]/route";
import { POST as addHarvests } from "@/app/api/admin/seasons/[id]/products/route";
import { POST as createSeason } from "@/app/api/admin/seasons/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { customers, products, shops, users } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #1118: a conflict about a season, a harvest or a customer names the person and the fields, as products do.
const SHOP = "shop-main";
const now = "2026-01-01T00:00:00.000Z";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-record-conflicts-test-"));
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;
let maija = "";
let ville = "";

async function signIn(id: string, displayName: string) {
  const { headers } = await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: `${id}@example.test`, password: "Valid!pass123", role: "ADMIN", id });
  await database.update(users).set({ displayName }).where(eq(users.id, id));
  return headers.get("cookie")!;
}

beforeEach(async () => {
  const url = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  await database.insert(products).values({ id: "blue", shopId: SHOP, code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", descriptionFi: "", descriptionEn: "", availableFrom: "2027-06-01", availableThrough: "2027-08-31" });
  await database.insert(customers).values([
    { id: "aino", shopId: SHOP, name: "Aino", mobile: "+358401234567", createdAt: now, updatedAt: now },
    { id: "double", shopId: SHOP, name: "Aino L", email: "aino@example.test", createdAt: now, updatedAt: now },
  ]);
  maija = await signIn("maija", "Maija Mäkinen");
  ville = await signIn("ville", "Ville Virtanen");
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => { resetEnvForTests(); rmSync(directory, { recursive: true, force: true }); });

type Handler<P> = (request: Request, context: { params: Promise<P> }) => Promise<Response>;
async function call<P>(handler: Handler<P>, cookie: string, method: string, params: P, body?: unknown, query = "") {
  // Two saves can share a millisecond in a test, never in the shop.
  await new Promise((resolve) => setTimeout(resolve, 3));
  const response = await handler(new Request(`http://localhost/api/admin/record${query}`, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), { params: Promise.resolve(params) });
  return { status: response.status, body: await response.json() };
}
const stale = (changedFields: string[], updatedBy: string | null = "Maija Mäkinen") => ({ status: 409, body: { code: "STALE_VERSION", detail: { changedFields, updatedBy, updatedAt: updatedBy && expect.any(String) } } });
type Loaded = { version: number; updatedAt: string };
const loadedOf = ({ version, updatedAt }: Loaded) => ({ expectedVersion: version, expectedUpdatedAt: updatedAt });
const queryOf = ({ version, updatedAt }: Loaded) => `expectedVersion=${version}&expectedUpdatedAt=${encodeURIComponent(updatedAt)}`;

describe("a customer that somebody else changed", () => {
  const params = { id: "aino" };
  const save = (cookie: string, body: object) => call(patchCustomer, cookie, "PATCH", params, body);
  const load = async () => (await call(getCustomer, ville, "GET", params)).body.data.customer as Loaded;

  it("names every field changed since it was loaded, without the values", async () => {
    await save(ville, { ...loadedOf(await load()), city: "Pori" });
    const loaded = await load();
    await save(maija, { ...loadedOf(loaded), action: "notes", notes: "Allergic to nuts" });
    await save(maija, { ...loadedOf(await load()), email: "new@example.test", marketingConsent: true, expectedConsentVersion: 1 });

    const refused = await save(ville, { ...loadedOf(loaded), name: "Aino K" });
    expect(refused).toMatchObject(stale(expect.arrayContaining(["notes", "contact", "marketingConsent"]) as never));
    expect(refused.body.detail.changedFields).toHaveLength(3);
    expect(JSON.stringify(refused.body)).not.toMatch(/nuts|new@example|maija@/);
    expect(await save(ville, { ...loadedOf(loaded), action: "notes", notes: "Mine" })).toMatchObject({ status: 409, body: { detail: { updatedBy: "Maija Mäkinen" } } });
  });

  it("names nobody when the client does not say what it loaded", async () => {
    await save(maija, { ...loadedOf(await load()), city: "Pori" });
    expect(await save(ville, { expectedVersion: 1, city: "Rauma" })).toMatchObject(stale([], null));
  });

  it("names the person before two profiles are joined, and after", async () => {
    const [aino, double] = [await load(), (await call(getCustomer, ville, "GET", { id: "double" })).body.data.customer as Loaded];
    const join = (cookie: string, one: Loaded, other: Loaded) => save(cookie, { action: "merge", duplicateId: "double", reason: "Same person", keepOtherName: true, primaryVersion: one.version, primaryUpdatedAt: one.updatedAt, duplicateVersion: other.version, duplicateUpdatedAt: other.updatedAt });
    const changed = await call(patchCustomer, maija, "PATCH", { id: "double" }, { ...loadedOf(double), city: "Pori" });
    expect(await join(ville, aino, double)).toMatchObject(stale(["city"]));
    expect(await join(maija, aino, changed.body.data)).toMatchObject({ status: 200 });
    expect(await save(ville, { ...loadedOf(aino), city: "Rauma" })).toMatchObject(stale(["contact", "secondNames"]));
  });
});

describe("a season or harvest that somebody else changed", () => {
  let season: Loaded & { id: string };
  let harvest: Loaded & { id: string };
  beforeEach(async () => {
    season = (await call(createSeason as Handler<object>, ville, "POST", {}, { nameFi: "Kesä", nameEn: "Summer", startDate: "2027-06-01", endDate: "2027-08-31", status: "ACTIVE" })).body.data;
    harvest = (await call(addHarvests, ville, "POST", { id: season.id }, { items: [{ productId: "blue", startDate: "2027-07-01", endDate: "2027-07-31" }] })).body.data[0];
  });
  const saveSeason = (cookie: string, body: object) => call(patchSeason, cookie, "PATCH", { id: season.id }, body);
  const saveHarvest = (cookie: string, body: object) => call(patchHarvest, cookie, "PATCH", { id: season.id, productId: "blue" }, { assignmentId: harvest.id, ...body });

  it("names the changed fields and state of the season for every command", async () => {
    const edited = (await saveSeason(maija, { action: "update", ...loadedOf(season), endDate: "2027-09-15" })).body.data;
    await saveSeason(maija, { action: "status", ...loadedOf(edited), status: "PAUSED", reason: "Rain" });

    expect(await saveSeason(ville, { action: "update", ...loadedOf(season), notes: "x" })).toMatchObject(stale(["status", "endDate"]));
    expect(await saveSeason(ville, { action: "status", ...loadedOf(edited), status: "COMPLETED" })).toMatchObject(stale(["status"]));
    expect(await saveSeason(ville, { action: "archive", ...loadedOf(edited) })).toMatchObject(stale(["status"]));
    expect(await call(deleteSeason, ville, "DELETE", { id: season.id }, undefined, `?${queryOf(edited)}`)).toMatchObject(stale(["status"]));
    expect(await saveSeason(ville, { action: "archive", expectedVersion: 1 })).toMatchObject(stale([], null));
    expect((await call(getSeason, ville, "GET", { id: season.id })).body.data.season).toMatchObject({ version: 3, notes: null });
  });

  it("names the changed fields of a harvest for every command, and its product through the season", async () => {
    await saveHarvest(maija, { action: "update", ...loadedOf(harvest), targetVolumeMl: 5000 });

    const old = loadedOf(harvest);
    expect(await saveHarvest(ville, { action: "update", ...old, notes: "x" })).toMatchObject(stale(["targetVolumeMl"]));
    expect(await saveHarvest(ville, { action: "archive", ...old })).toMatchObject(stale(["targetVolumeMl"]));
    expect(await call(deleteHarvest, ville, "DELETE", { id: season.id, productId: "blue" }, undefined, `?assignmentId=${harvest.id}&${queryOf(harvest)}`)).toMatchObject(stale(["targetVolumeMl"]));
    const own = { id: "blue", seasonId: harvest.id };
    expect(await call(patchProductHarvest, ville, "PATCH", own, { action: "update", ...old, notes: "x" })).toMatchObject(stale(["targetVolumeMl"]));
    expect(await call(deleteProductHarvest, ville, "DELETE", own, undefined, `?${queryOf(harvest)}`)).toMatchObject(stale(["targetVolumeMl"]));

    const moved = await saveSeason(ville, { action: "update", ...loadedOf(season), startDate: "2027-07-10", harvests: [{ assignmentId: harvest.id, startDate: "2027-07-10", endDate: "2027-07-31", ...old }] });
    expect(moved).toMatchObject(stale(["targetVolumeMl"]));
    expect(moved.body.detail).toMatchObject({ assignmentId: harvest.id, productId: "blue" });
  });
});
