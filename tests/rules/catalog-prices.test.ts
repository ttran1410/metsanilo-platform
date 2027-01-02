import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { PATCH as patchPackage } from "@/app/api/admin/packages/[id]/route";
import { POST as postPackage } from "@/app/api/admin/products/[id]/packages/route";
import { POST as postProduct } from "@/app/api/admin/products/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, packages, products, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

// The price rule the owner approved (#1504). The form's side is in `tests/products-screen.test.tsx`.
const SHOP = "shop-main";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-price-rules-"));
let database: Database;
let closeDatabase = () => {};
let count = 0;
let cookie = "";

const size = { labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 4500 };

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
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  await database.insert(products).values({ id: "blue", shopId: SHOP, code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", descriptionFi: "", descriptionEn: "", availableFrom: "2027-07-01", availableThrough: "2027-08-31" });
  await database.insert(packages).values([
    { ...size, id: "five", shopId: SHOP, productId: "blue", isDefault: true },
    // Saved before the rule.
    { ...size, id: "free", shopId: SHOP, productId: "blue", volumeMl: 1000, priceCents: 0 },
  ]);
  const session = await provisionAuthenticatedTestUser(database, { id: "ADMIN", shopId: SHOP, role: "ADMIN", email: "admin@example.test", password: "Disposable-test-password-1504!" });
  cookie = session.headers.get("cookie")!;
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const request = (method: string, body: unknown) => new Request("http://localhost/api/admin/products", { method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
const byId = (id: string) => ({ params: Promise.resolve({ id }) });
async function answer(response: Promise<Response>) {
  const result = await response;
  return { status: result.status, ...(await result.json()) };
}
const newBerry = (priceCents: number) => answer(postProduct(request("POST", { nameFi: "Puolukka", nameEn: "Lingonberry", packages: [{ ...size, priceCents }] })));
const newSize = (priceCents: number) => answer(postPackage(request("POST", { ...size, priceCents }), byId("blue")));
const changeSize = (id: string, change: object) => answer(patchPackage(request("PATCH", { action: "update", package: change }), byId(id)));
const everything = async () => [await database.select().from(products).orderBy(asc(products.id)), await database.select().from(packages).orderBy(asc(packages.id)), await database.select().from(auditEntries)];

describe("[CAT-12] A price of 0 € cannot be saved", () => {
  it.each([["a new berry", () => newBerry(0)], ["a new size", () => newSize(0)], ["a changed price", () => changeSize("five", { priceCents: 0 })]])("refuses it for %s, at the price, and changes nothing", async (_, save) => {
    const before = await everything();
    expect(await save()).toMatchObject({ status: 422, code: "VALIDATION_ERROR", fieldErrors: { priceCents: "The price must be more than 0 €." } });
    expect(await everything()).toEqual(before);
  });

  it("takes the smallest price, 1 cent", async () => {
    expect([(await newBerry(1)).status, (await newSize(1)).status, (await changeSize("five", { priceCents: 1 })).status]).toEqual([201, 201, 200]);
  });

  it("still lets staff rename or hide a size that already costs 0 €, or give it a price, after which 0 € is refused", async () => {
    const free = async () => (await database.select().from(packages).where(eq(packages.id, "free")))[0];
    expect((await changeSize("free", { labelEn: "Taste", active: false })).status).toBe(200);
    expect(await free()).toMatchObject({ labelEn: "Taste", active: false, priceCents: 0 });
    expect((await changeSize("free", { priceCents: 300 })).status).toBe(200);
    expect((await changeSize("free", { priceCents: 0 })).status).toBe(422);
    expect(await free()).toMatchObject({ priceCents: 300 });
  });
});
