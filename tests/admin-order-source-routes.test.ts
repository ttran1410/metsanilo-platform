import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { and, eq } from "drizzle-orm";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { orderSources, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { createAdminOrderSource } from "@/domain/admin-order-source-actions";
import { GET as listOrderSources, POST as createOrderSource } from "@/app/api/admin/order-sources/route";
import { DELETE as deleteOrderSource, PATCH as updateOrderSource } from "@/app/api/admin/order-sources/[id]/route";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-order-source-test-"));
let database: Database;
let closeDatabase = () => {};
let cookie = "";
let testNumber = 0;

function shopValues(id: string, slug: string) {
  return {
    id, slug, nameFi: "Testikauppa", nameEn: "Test shop", timezone: "Europe/Helsinki", active: true,
    pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00",
  };
}

function jsonRequest(url: string, method: string, body?: unknown) {
  return new Request(url, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
}

const qaSource = { key: "QA_SRC", labelFi: "QA lähde", labelEn: "QA source" };

beforeEach(async () => {
  testNumber += 1;
  const url = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([shopValues("shop-main", "main"), shopValues("shop-other", "other")]);
  const signedIn = await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "admin@example.com", password: "Admin!pass123", role: "ADMIN", id: "admin-user" });
  cookie = signedIn.headers.get("cookie")!;
});
afterEach(() => closeDatabase());
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function listedKeys() {
  const { data } = await (await listOrderSources(jsonRequest("http://localhost/api/admin/order-sources", "GET"))).json();
  return (data as Array<{ key: string }>).map((source) => source.key).sort();
}

describe("order source seeding (#666)", () => {
  it("seeds the defaults when a source is created before the first list", async () => {
    expect((await createOrderSource(jsonRequest("http://localhost/api/admin/order-sources", "POST", qaSource))).status).toBe(201);

    expect(await listedKeys()).toEqual(["FACEBOOK", "OTHER", "PHONE", "QA_SRC", "SMS", "WEBSITE", "WHATSAPP"]);
  });

  it("restores WEBSITE for a shop that has sources, without restoring other deleted defaults", async () => {
    const now = new Date().toISOString();
    await database.insert(orderSources).values({ id: "qa-src", shopId: "shop-main", ...qaSource, active: true, sortOrder: 0, createdAt: now, updatedAt: now });

    expect(await listedKeys()).toEqual(["QA_SRC", "WEBSITE"]);
  });
});

describe("order source conflicts (#525)", () => {
  it("returns 409 CONFLICT with a key field error when creating a duplicate key", async () => {
    expect((await createOrderSource(jsonRequest("http://localhost/api/admin/order-sources", "POST", qaSource))).status).toBe(201);

    const duplicate = await createOrderSource(jsonRequest("http://localhost/api/admin/order-sources", "POST", qaSource));
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toMatchObject({ code: "CONFLICT", fieldErrors: { key: expect.any(String) } });
    expect(await database.select().from(orderSources).where(and(eq(orderSources.shopId, "shop-main"), eq(orderSources.key, "QA_SRC")))).toHaveLength(1);
  });

  it("allows the same key in another shop", async () => {
    await createAdminOrderSource(database, { actor: { id: "other-admin", role: "ADMIN", shopId: "shop-other" }, shop: { id: "shop-other" } }, { ...qaSource, active: true, sortOrder: 0 });
    expect((await createOrderSource(jsonRequest("http://localhost/api/admin/order-sources", "POST", qaSource))).status).toBe(201);
  });

  it("returns 409 CONFLICT when renaming a source to an existing key, and allows keeping its own key", async () => {
    await createOrderSource(jsonRequest("http://localhost/api/admin/order-sources", "POST", qaSource));
    const created = await createOrderSource(jsonRequest("http://localhost/api/admin/order-sources", "POST", { key: "OTHER_SRC", labelFi: "Toinen", labelEn: "Other" }));
    const { data: other } = await created.json();

    const rename = await updateOrderSource(jsonRequest(`http://localhost/api/admin/order-sources/${other.id}`, "PATCH", { key: "QA_SRC" }), { params: Promise.resolve({ id: other.id }) });
    expect(rename.status).toBe(409);
    expect(await rename.json()).toMatchObject({ code: "CONFLICT", fieldErrors: { key: expect.any(String) } });
    expect((await database.query.orderSources.findFirst({ where: eq(orderSources.id, other.id) }))?.key).toBe("OTHER_SRC");

    const sameKey = await updateOrderSource(jsonRequest(`http://localhost/api/admin/order-sources/${other.id}`, "PATCH", { key: "OTHER_SRC", labelEn: "Other channel" }), { params: Promise.resolve({ id: other.id }) });
    expect(sameKey.status).toBe(200);
  });

  it("refuses to delete a core source with 409 CONFLICT", async () => {
    const { data: sources } = await (await listOrderSources(jsonRequest("http://localhost/api/admin/order-sources", "GET"))).json();
    const website = (sources as Array<{ id: string; key: string }>).find((source) => source.key === "WEBSITE")!;

    const response = await deleteOrderSource(jsonRequest(`http://localhost/api/admin/order-sources/${website.id}`, "DELETE"), { params: Promise.resolve({ id: website.id }) });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "CONFLICT" });
    expect(await database.query.orderSources.findFirst({ where: eq(orderSources.id, website.id) })).toBeDefined();
  });

  it("deletes a custom source keyed MANUAL or HISTORICAL, which are entry types rather than core sources (#677)", async () => {
    for (const key of ["MANUAL", "HISTORICAL"]) {
      const { data: created } = await (await createOrderSource(jsonRequest("http://localhost/api/admin/order-sources", "POST", { ...qaSource, key }))).json();

      const response = await deleteOrderSource(jsonRequest(`http://localhost/api/admin/order-sources/${created.id}`, "DELETE"), { params: Promise.resolve({ id: created.id }) });
      expect(response.status).toBe(200);
      expect(await database.query.orderSources.findFirst({ where: eq(orderSources.id, created.id) })).toBeUndefined();
    }
  });
});
