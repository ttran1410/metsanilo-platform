import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { inArray } from "drizzle-orm";
import { createDatabaseConnection, type Database } from "@/db/client";
import { customers, shops } from "@/db/schema";
import { createCustomer, listCustomers } from "@/domain/customers";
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

  it.each(["040 123", "40 123", "+358 40 123", "+358 (0)40 123", "00358 40 123", "358 40 123", "123.4567"])("finds a saved customer by the number typed as %s (#1157)", async (search) => {
    await createCustomer(database, { name: "Aino", mobile: "+358401234567" });
    await createCustomer(database, { name: "Matti", mobile: "+358445550101" });
    expect((await listCustomers(database, { search })).items.map(({ name }) => name)).toEqual(["Aino"]);
  });
});
