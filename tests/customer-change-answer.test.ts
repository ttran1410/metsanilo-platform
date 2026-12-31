import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { PATCH } from "@/app/api/admin/customers/[id]/route";
import { POST } from "@/app/api/admin/customers/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { customers, shops, userPermissions } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import type { Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #1050: a change to a customer answers the profile only to people who may read customers.
const SHOP = "shop-main";
const now = "2027-01-01T00:00:00.000Z";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-customer-answer-test-"));
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;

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
  await database.insert(customers).values([
    { id: "aino", shopId: SHOP, name: "Aino", mobile: "+358401234567", email: "aino@example.test", notes: "private note", createdAt: now, updatedAt: now },
    { id: "double", shopId: SHOP, name: "Aino", createdAt: now, updatedAt: now },
  ]);
});
afterEach(() => closeDatabase());
afterAll(() => {
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

async function signIn(role: Role, overrides: Record<string, boolean> = {}) {
  const signedIn = await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "person@example.com", password: "Valid!pass123", role, id: "person" });
  for (const [permission, granted] of Object.entries(overrides)) await database.insert(userPermissions).values({ id: permission, shopId: SHOP, userId: "person", permission, granted, updatedAt: now });
  return signedIn.headers.get("cookie")!;
}
const send = (method: string, cookie: string, body: unknown) => new Request("http://localhost/api/admin/customers", { method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
async function change(cookie: string, body: unknown) {
  const response = await PATCH(send("PATCH", cookie, body), { params: Promise.resolve({ id: "aino" }) });
  expect(response.status).toBe(200);
  return (await response.json()).data;
}
const MERGE = { action: "merge", duplicateId: "double", reason: "Same person", keepOtherName: false, confirmProfilePrecedence: true, primaryVersion: 1, duplicateVersion: 1 };

describe("the answer to a customer change", () => {
  it("has no profile for a person who may only write, not even when nothing changed", async () => {
    const cookie = await signIn("STAFF", { "customers.read": false });
    expect(await change(cookie, { action: "update", expectedVersion: 1 })).toEqual({ id: "aino", version: 1, consentVersion: 1 });
    expect(await change(cookie, { action: "notes", expectedVersion: 1, notes: "private note" })).toEqual({ id: "aino", version: 1, consentVersion: 1 });
    expect(await change(cookie, { action: "update", expectedVersion: 1, city: "Pori" })).toEqual({ id: "aino", version: 2, consentVersion: 1 });
    expect(await change(cookie, { action: "notes", expectedVersion: 2, notes: "new" })).toEqual({ id: "aino", version: 3, consentVersion: 1 });
  });

  it("has no profile for a person who may only join customers", async () => {
    const answer = await change(await signIn("CONTENT_CREATOR", { "customers.identity.resolve": true }), MERGE);
    expect(answer).toEqual({ id: "aino", version: expect.any(Number), consentVersion: expect.any(Number) });
  });

  it("has no profile for a person who may only add customers", async () => {
    const response = await POST(send("POST", await signIn("STAFF", { "customers.read": false }), { name: "Eero", mobile: "0407654321" }));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ id: expect.any(String), version: 1, consentVersion: 1 });
  });

  it("stays the whole profile for people who may read customers", async () => {
    const cookie = await signIn("MANAGER");
    expect(await change(cookie, { action: "update", expectedVersion: 1, city: "Pori" })).toMatchObject({ id: "aino", version: 2, name: "Aino", city: "Pori", mobile: "+358401234567", notes: "private note" });
    expect(await change(cookie, { ...MERGE, primaryVersion: 2 })).toMatchObject({ id: "aino", name: "Aino", notes: "private note" });
    expect((await (await POST(send("POST", cookie, { name: "Eero", mobile: "0407654321" }))).json()).data).toMatchObject({ name: "Eero", mobile: "+358407654321" });
  });
});
