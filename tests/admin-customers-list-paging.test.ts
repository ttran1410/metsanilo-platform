import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { inArray } from "drizzle-orm";
import { createDatabaseConnection, type Database } from "@/db/client";
import { customers, customerSecondNames, orders, packages, products, shops } from "@/db/schema";
import type { CustomerSearchField } from "@/domain/customer-search";
import { anonymizeCustomer, createCustomer, listCustomers } from "@/domain/customers";
import { resetEnvForTests } from "@/lib/env";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-customer-paging-test-"));
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;

beforeEach(async () => {
  testNumber += 1;
  const databaseUrl = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-default";
  process.env.ADMIN_AUTH_TOKEN = "secret-token";
  resetEnvForTests();

  const conn = createDatabaseConnection(databaseUrl);
  database = conn.database;
  closeDatabase = conn.close;
  await migrate(database, { migrationsFolder: "./drizzle" });

  await database.insert(shops).values({
    id: "shop-default",
    slug: "main",
    nameFi: "Metsänilö Test",
    nameEn: "Metsanilo Test",
    timezone: "Europe/Helsinki",
    pickupAddress: "Torikatu 1",
    pickupInstructionsFi: "Nouto torilta",
    pickupInstructionsEn: "Pickup at market",
    pickupNameFi: "Pori Tori",
    pickupNameEn: "Pori Market",
    pickupTime: "10:00 - 14:00",
  });
});

afterAll(() => {
  if (closeDatabase) closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

describe("listCustomers paging", () => {
  it("sorts the whole shop before slicing a page and reports shop-wide summary counts", async () => {
    // Created out of alphabetical order so a page that only sorted its own slice
    // would differ from one sorted across the shop.
    const names = ["Eeva", "Antti", "Daniel", "Bertta", "Cecilia"];
    const created: Record<string, string> = {};
    for (const [index, name] of names.entries()) {
      const customer = await createCustomer(database, { name, mobile: `+35840100000${index}` });
      created[name] = customer.id;
    }
    // Saved before contacts were checked, so two profiles have one address.
    await database.update(customers).set({ email: "yhteinen@example.test" }).where(inArray(customers.id, [created.Daniel, created.Antti]));

    const pageTwo = await listCustomers(database, { sort: "name_asc", page: 2, limit: 2 });
    expect(pageTwo.items.map((item) => item.name)).toEqual(["Cecilia", "Daniel"]);
    expect(pageTwo).toMatchObject({ total: 5, page: 2, limit: 2, totalPages: 3 });
    expect(pageTwo.summary).toMatchObject({ totalCustomers: 5, duplicateCount: 2 });

    const conflicts = await listCustomers(database, { view: "duplicates", sort: "name_asc", page: 1, limit: 2 });
    expect(conflicts.items.map((item) => item.id)).toEqual([created.Antti, created.Daniel]);
    expect(conflicts.total).toBe(2);
    // Chip counts describe the shop, not the filtered result.
    expect(conflicts.summary.totalCustomers).toBe(5);
  });

  it.each(["040 123", "040–123", "040\u2011123", "\u202a040 123\u202c", "40 123", "+358 40 123", "+358 (0)40 123", "00358 40 123", "358 40 123", "123.4567"])("finds a saved customer by the number typed as %s (#1157)", async (search) => {
    await createCustomer(database, { name: "Aino", mobile: "+358401234567" });
    await createCustomer(database, { name: "Matti", mobile: "+358445550101" });
    expect((await listCustomers(database, { search })).items.map(({ name }) => name)).toEqual(["Aino"]);
  });
});

describe("finding a customer from an order form (#1174)", () => {
  const at = "2026-08-01T10:00:00.000Z";
  /** The people of the design, with the day of their last order. */
  const people: Array<[name: string, mobile: string | null, lastOrder: string, contacts?: { email?: string; facebookProfile?: string; notes?: string }]> = [
    ["Anna Laine", "+358405550111", "2026-08-03", { email: "anna.laine@example.com" }],
    ["Matti Virtanen", "+358405550121", "2026-08-07"],
    ["Päivi Mäkelä", "+358405550131", "2026-08-01", { email: "pm@example.com" }],
    ["Liisa Korhonen", null, "2026-07-29", { facebookProfile: "Lissu Marjanen" }],
    ["James Carter", "+358505550148", "2026-07-20", { email: "james.carter@example.com", notes: "Knows Anna and Bo" }],
    ["Hanna Koski", "+358405550112", "2026-08-08"],
    ["Hanna Salo", "+358445550113", "2026-08-09", { email: "hanna.salo@example.com" }],
    ["Johanna Niemi", "+358405550114", "2026-08-06"],
    ["Marianna Lehto", "+358505550115", "2026-08-05"],
    ["Susanna Ranta", "+358405550116", "2026-08-04"],
    ["Bo Lund", "+358405550161", "2026-07-31"],
  ];
  beforeEach(async () => {
    await database.insert(products).values({ id: "berry", shopId: "shop-default", code: "B", slug: "b", nameFi: "Marja", nameEn: "Berry", availableFrom: "2020-01-01", availableThrough: "2099-12-31" });
    await database.insert(packages).values({ id: "pack", shopId: "shop-default", productId: "berry", labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
    await database.insert(customers).values(people.map(([name, mobile, , contacts]) => ({ id: name, shopId: "shop-default", name, mobile, ...contacts, createdAt: at, updatedAt: at })));
    await database.insert(orders).values(people.map(([name, , fulfillmentDate]) => ({
      id: name, shopId: "shop-default", publicReference: name, idempotencyKey: name, productId: "berry", packageId: "pack", customerId: name, productNameFi: "Marja", productNameEn: "Berry", packageLabelFi: "1 l", packageLabelEn: "1 l",
      quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, fulfillmentDate, fulfillmentMethod: "PICKUP" as const, customerName: name, locale: "fi" as const, status: "PICKED_UP" as const, createdAt: at, updatedAt: at,
    })));
  });
  const find = async (search: string, field: CustomerSearchField = "name") => (await listCustomers(database, { search, field })).items.map(({ name }) => name);

  it("puts a whole word first, then the start of one, then the middle, and then the latest order", async () => {
    expect(await find("anna")).toEqual(["Anna Laine", "Hanna Salo", "Hanna Koski", "Johanna Niemi", "Marianna Lehto", "Susanna Ranta"]);
    expect(await find("ma")).toEqual(["Matti Virtanen", "Marianna Lehto", "Päivi Mäkelä", "Liisa Korhonen"]);
    expect(await listCustomers(database, { search: "anna", field: "name", sort: "name_asc", limit: 2 })).toMatchObject({ total: 6, items: [{ name: "Anna Laine" }, { name: "Hanna Salo" }] });
  });

  it("counts the field in use most", async () => {
    await database.update(customers).set({ facebookProfile: "Berry Matti" }).where(inArray(customers.id, ["Bo Lund"]));
    expect(await find("matti", "name")).toEqual(["Matti Virtanen", "Bo Lund"]);
    expect(await find("matti", "facebookProfile")).toEqual(["Bo Lund", "Matti Virtanen"]);
    // The middle of a word in this field comes before the start of one in another, also with an older order.
    await database.update(customers).set({ facebookProfile: "Yrmatti" }).where(inArray(customers.id, ["Bo Lund"]));
    expect(await find("matt", "facebookProfile")).toEqual(["Bo Lund", "Matti Virtanen"]);
  });

  it.each<[string, CustomerSearchField, string[]]>([
    ["virtanen matti", "name", ["Matti Virtanen"]], ["makela", "name", ["Päivi Mäkelä"]], ["MÄKELÄ pä", "name", ["Päivi Mäkelä"]], ["bo", "name", ["Bo Lund"]], ["matti laine", "name", []],
    ["lissu", "facebookProfile", ["Liisa Korhonen"]], ["james", "email", ["James Carter"]], ["pm@example.com", "email", ["Päivi Mäkelä"]], ["040–555–0111", "mobile", ["Anna Laine"]], ["anna 040 555", "mobile", ["Anna Laine", "Hanna Koski", "Johanna Niemi", "Susanna Ranta"]],
    ["040 555 011", "mobile", ["Hanna Koski", "Johanna Niemi", "Susanna Ranta", "Anna Laine"]], ["40 555 0111", "mobile", ["Anna Laine"]], ["+358 40 555 0111", "mobile", ["Anna Laine"]], ["0111", "mobile", ["Anna Laine"]],
    ["%", "name", []], ["knows", "name", []],
  ])("finds “%s” from %s", async (search, field, names) => {
    expect(await find(search, field)).toEqual(names);
  });

  it("finds a customer by a second name, which counts like the first one (#1175)", async () => {
    await database.insert(customerSecondNames).values([["Matti Virtanen", "Sari Mäkelä"], ["Bo Lund", "Anna Lund"]].map(([customerId, name]) => ({ shopId: "shop-default", customerId, name, createdAt: at })));
    expect([await find("sari"), await find("makela sari"), await find("sari", "mobile"), await find("makela")]).toEqual([["Matti Virtanen"], ["Matti Virtanen"], ["Matti Virtanen"], ["Matti Virtanen", "Päivi Mäkelä"]]);
    expect((await find("anna")).slice(0, 2)).toEqual(["Anna Laine", "Bo Lund"]);
    expect((await listCustomers(database, { search: "sari" })).items).toMatchObject([{ name: "Matti Virtanen", secondNames: ["Sari Mäkelä"] }]);
    await anonymizeCustomer(database, "Matti Virtanen", "admin-1");
    expect((await listCustomers(database, { search: "sari" })).total).toBe(0);
  });

  it("never offers an erased customer, whom the customers list still shows", async () => {
    await anonymizeCustomer(database, "Bo Lund", "admin-1");
    expect([await find("bo"), await find("anonymized"), await find("0161", "mobile")]).toEqual([[], [], []]);
    expect((await listCustomers(database, { search: "anonymized" })).total).toBe(1);
  });

  it("lets the customers list find more, and still what stands in a note", async () => {
    const list = async (search: string) => (await listCustomers(database, { search, sort: "name_asc" })).items.map(({ name }) => name);
    expect([await list("makela paivi"), await list("knows anna"), await list("Virtanen +35840555"), await list("knows matti")]).toEqual([["Päivi Mäkelä"], ["James Carter"], ["Matti Virtanen"], []]);
  });
});
