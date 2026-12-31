import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET, PATCH } from "@/app/api/admin/customers/[id]/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, customers, customerSecondNames, shops, userPermissions } from "@/db/schema";
import { isSameName, searchedName } from "@/domain/customer-search";
import { mergeCustomers, updateCustomer } from "@/domain/customers";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-second-names-test-"));
let database: Database;
let closeDatabase: () => void;
let admin: string;
let reader: string;
let testNumber = 0;
const at = "2026-08-01T08:00:00.000Z";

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
  await database.insert(customers).values([
    { id: "matti", shopId: "shop-main", name: "Matti Virtanen", mobile: "+358405550121", createdAt: at, updatedAt: at },
    { id: "sari", shopId: "shop-main", name: "Sari Virtanen", mobile: "+358405550121", createdAt: at, updatedAt: at },
    { id: "foreign", shopId: "shop-other", name: "Foreign Person", mobile: "+358405550199", createdAt: at, updatedAt: at },
  ]);
  const cookieOf = async (id: string, role: "ADMIN" | "STAFF") => (await provisionAuthenticatedTestUser(database, { id, shopId: "shop-main", role, email: `${id}@example.test`, password: "Disposable-test-password-349!" })).headers.get("cookie")!;
  admin = await cookieOf("admin", "ADMIN");
  reader = await cookieOf("reader", "STAFF");
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const params = (id: string) => ({ params: Promise.resolve({ id }) });
async function patch(id: string, body: object, cookie = admin) {
  const response = await PATCH(new Request(`http://localhost/api/admin/customers/${id}`, { method: "PATCH", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }), params(id));
  return { status: response.status, body: await response.json() };
}
const profile = async (id: string) => (await (await GET(new Request(`http://localhost/api/admin/customers/${id}`, { headers: { cookie: admin } }), params(id))).json()).data;
const namesOf = async (id: string) => (await database.select({ name: customerSecondNames.name }).from(customerSecondNames).where(eq(customerSecondNames.customerId, id))).map(({ name }) => name).sort();
const add = (customerId: string, ...names: string[]) => database.insert(customerSecondNames).values(names.map((name) => ({ shopId: customerId === "foreign" ? "shop-other" : "shop-main", customerId, name, createdAt: at })));
const audits = async (action: string) => (await database.select().from(auditEntries).where(eq(auditEntries.action, action))).map(({ actor, detailsJson }) => ({ actor, details: JSON.parse(detailsJson) }));

describe("changing the second names", () => {
  it("adds, corrects and removes them, each with a new version, and never writes a name in the audit log", async () => {
    expect(await patch("matti", { secondNames: [" Sari Virtanne ", "Olli Laine"], expectedVersion: 1 })).toMatchObject({ status: 200, body: { data: { version: 2 } } });
    expect((await profile("matti")).customer).toMatchObject({ name: "Matti Virtanen", secondNames: ["Olli Laine", "Sari Virtanne"] });
    expect((await patch("matti", { secondNames: ["Sari Virtanen", "Olli Laine"], expectedVersion: 2 })).status).toBe(200);
    expect(await namesOf("matti")).toEqual(["Olli Laine", "Sari Virtanen"]);
    expect((await patch("matti", { secondNames: [], expectedVersion: 3 })).status).toBe(200);
    expect(await namesOf("matti")).toEqual([]);
    const entries = await audits("customer.updated");
    expect(entries.map(({ details }) => details)).toEqual(Array(3).fill({ changedFields: ["secondNames"] }));
    expect(entries.every(({ actor }) => actor === "admin")).toBe(true);
  });

  it("keeps them, and the version, when nothing about them changes", async () => {
    await add("matti", "Sari Virtanen");
    expect((await patch("matti", { secondNames: ["Sari Virtanen"], expectedVersion: 1 })).body.data.version).toBe(1);
    expect((await patch("matti", { city: "Pori", expectedVersion: 1 })).body.data.version).toBe(2);
    expect(await namesOf("matti")).toEqual(["Sari Virtanen"]);
  });

  it("never saves the same name twice, whatever its capital letters, dots and spaces", async () => {
    await patch("matti", { secondNames: ["Päivi Mäkelä", "paivi  MAKELA", "MATTI virtanen"], expectedVersion: 1 });
    expect(await namesOf("matti")).toEqual(["Päivi Mäkelä"]);
    // The first name can become the one that was second.
    await patch("matti", { name: "Paivi Makela", expectedVersion: 2 });
    expect(await namesOf("matti")).toEqual([]);
    expect((await audits("customer.updated")).at(-1)!.details).toEqual({ changedFields: ["name", "secondNames"] });
  });

  it("refuses an old version and says that the names changed", async () => {
    await patch("matti", { secondNames: ["Sari Virtanen"], expectedVersion: 1 });
    expect(await patch("matti", { secondNames: ["Somebody Else"], expectedVersion: 1, expectedUpdatedAt: at })).toMatchObject({ status: 409, body: { code: "STALE_VERSION", detail: { changedFields: ["secondNames"] } } });
    expect(await namesOf("matti")).toEqual(["Sari Virtanen"]);
  });

  it.each([[["S"]], [["x".repeat(121)]], [["  "]], [Array.from({ length: 21 }, (_, index) => `Person ${index}`)], ["Sari"], [[1]], [null]])("refuses %j", async (secondNames) => {
    expect(await patch("matti", { secondNames, expectedVersion: 1 })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect(await namesOf("matti")).toEqual([]);
  });

  it("needs a signed-in person who may change customers, and a customer of this shop", async () => {
    const change = { secondNames: ["Sari Virtanen"], expectedVersion: 1 };
    expect((await patch("matti", change, "")).status).toBe(401);
    await database.insert(userPermissions).values(([["customers.read", true], ["customers.write", false]] as const).map(([permission, granted]) => ({ id: permission, shopId: "shop-main", userId: "reader", permission, granted, updatedAt: at })));
    expect((await patch("matti", change, reader)).status).toBe(403);
    expect((await patch("foreign", change)).status).toBe(404);
    expect(await database.select().from(customerSecondNames)).toEqual([]);
  });

  it("does not show the names of another shop", async () => {
    await add("foreign", "Foreign Partner");
    await database.insert(customerSecondNames).values({ shopId: "shop-other", customerId: "matti", name: "Wrong Shop", createdAt: at });
    expect((await profile("matti")).customer.secondNames).toEqual([]);
  });
});

describe("joining two profiles", () => {
  const join = (body: object = {}) => patch("matti", { action: "merge", duplicateId: "sari", reason: "They are a couple", primaryVersion: 1, duplicateVersion: 1, ...body });

  it("asks whether the other name stays, and changes nothing without the answer", async () => {
    expect(await join()).toMatchObject({ status: 422, body: { fieldErrors: { keepOtherName: "REQUIRED" } } });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "sari") })).toBeDefined();
  });

  it.each([[true, ["Liisa Laine", "Olli Laine", "Sari Virtanen"]], [false, ["Liisa Laine", "Olli Laine"]]])("keeps the other name: %s, and always the second names of both", async (keepOtherName, names) => {
    await add("matti", "Olli Laine");
    await add("sari", "OLLI laine", "Liisa Laine", "matti virtanen");
    expect((await join({ keepOtherName })).status).toBe(200);
    expect(await namesOf("matti")).toEqual(names);
    expect(await namesOf("sari")).toEqual([]);
    const [{ actor, details }] = await audits("customer.merged");
    expect(actor).toBe("admin");
    expect(details.addedSecondNames).toBe(names.length - 1);
    expect(JSON.stringify(details)).not.toMatch(/Liisa|Olli|Sari/);
  });

  it("asks nothing when the name is on the profile already", async () => {
    await add("matti", "sari VIRTANEN");
    expect((await join()).status).toBe(200);
    expect(await namesOf("matti")).toEqual(["sari VIRTANEN"]);
  });

  it("changes no name when the join fails", async () => {
    await add("sari", "Liisa Laine");
    await expect(mergeCustomers(database, "matti", "sari", "admin", "Couple", { keepOtherName: true, primaryVersion: 1, duplicateVersion: 9 })).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect([await namesOf("matti"), await namesOf("sari")]).toEqual([[], ["Liisa Laine"]]);
  });
});

it("lets only one of two people change the names at the same time", async () => {
  const results = await Promise.allSettled(["Sari A", "Sari B"].map((name) => updateCustomer(database, "matti", { secondNames: [name], expectedVersion: 1 }, "admin")));
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  expect(await namesOf("matti")).toHaveLength(1);
});

it("knows which of the names was searched for, and which names are the same", () => {
  const couple = { name: "Matti Virtanen", secondNames: ["Sari Virtanen", "Anna Laine"] };
  expect(["sari", "virtanen", "vir sari", "040 555", "anna", ""].map((query) => searchedName(query, couple, "FI"))).toEqual(["Sari Virtanen", "Matti Virtanen", "Sari Virtanen", "Matti Virtanen", "Anna Laine", "Matti Virtanen"]);
  expect(searchedName("anna", { name: "Hanna Salo", secondNames: ["Anna Salo"] }, "FI")).toBe("Anna Salo");
  expect([isSameName("Päivi Mäkelä", " paivi  makela "), isSameName("Sari", "Sari V")]).toEqual([true, false]);
});
