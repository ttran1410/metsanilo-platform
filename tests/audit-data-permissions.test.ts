import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { GET as list } from "@/app/api/admin/audit/route";
import { GET as exportAudit } from "@/app/api/admin/audit/export/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, customers, shops, userPermissions } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import type { Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #1051: the audit log shows customer and order data only to people who may see it elsewhere.
const SHOP = "shop-main";
const now = "2027-01-01T00:00:00.000Z";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-audit-data-test-"));
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;

const ENTRIES = [
  { id: "of-customer", action: "customer.merged", entityType: "customer", entityId: "customer-1", detailsJson: JSON.stringify({ reason: "alpha reason" }) },
  // Rows written by older code can differ in case.
  { id: "of-old-order", action: "order.note_added", entityType: "Order", entityId: "order-old", detailsJson: JSON.stringify({ reason: "beta old" }) },
  { id: "of-order", action: "order.permanently_deleted", entityType: "order", entityId: "order-1", detailsJson: JSON.stringify({ publicReference: "REF-1", customerName: "Beta Buyer", totalCents: 4321 }) },
  { id: "of-product", action: "product.updated", entityType: "product", entityId: "product-1", detailsJson: JSON.stringify({ reason: "gamma reason" }) },
];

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
  await database.insert(customers).values({ id: "customer-1", shopId: SHOP, name: "Alpha Buyer", createdAt: now, updatedAt: now });
  await database.insert(auditEntries).values(ENTRIES.map((entry) => ({ ...entry, shopId: SHOP, actor: "system", createdAt: now })));
});
afterEach(() => closeDatabase());
afterAll(() => {
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

async function signIn(role: Role, overrides: Record<string, boolean> = {}) {
  const signedIn = await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "auditor@example.com", password: "Valid!pass123", role, id: "auditor" });
  for (const [permission, granted] of Object.entries(overrides)) await database.insert(userPermissions).values({ id: permission, shopId: SHOP, userId: "auditor", permission, granted, updatedAt: now });
  return signedIn.headers.get("cookie")!;
}
const request = (path: string, cookie: string) => new Request(`http://localhost/api/admin/audit${path}`, { headers: { cookie } });
type Item = { id: string; detailsJson: string; targetInfo: { label: string }; diff: { summary: string; reason?: string; rawPayload?: unknown } };
async function read(cookie: string, query = "") {
  const response = await list(request(`?limit=50${query}`, cookie));
  expect(response.status).toBe(200);
  const { items } = (await response.json()).data as { items: Item[] };
  return { ids: items.map(({ id }) => id).sort(), text: JSON.stringify(items), item: (id: string) => items.find((entry) => entry.id === id)! };
}
const ALL = ENTRIES.map(({ id }) => id).sort();
const AUDITOR = { "audit.read": true, "audit.export": true };

describe("customer and order data in the audit log", () => {
  it.each<[string, Record<string, boolean>, string[], string[]]>([
    ["neither", {}, [], ["Alpha", "alpha", "Beta", "beta", "4321"]],
    ["only customers.read", { "customers.read": true }, ["Alpha Buyer", "alpha reason"], ["Beta", "beta", "4321"]],
    ["only orders.read", { "orders.read": true }, ["Beta Buyer", "4321", "beta old"], ["Alpha", "alpha"]],
    ["both", { "customers.read": true, "orders.read": true }, ["Alpha Buyer", "alpha reason", "Beta Buyer", "4321"], ["Details are hidden"]],
  ])("follows the reader's permissions: %s", async (_name, granted, shown, hidden) => {
    const cookie = await signIn("CONTENT_CREATOR", { ...AUDITOR, ...granted });
    const { ids, text } = await read(cookie);
    const [csv, json] = await Promise.all(["csv", "json"].map(async (format) => (await exportAudit(request(`/export?format=${format}`, cookie))).text()));
    expect(ids).toEqual(ALL);
    for (const [place, answer] of Object.entries({ text, json })) for (const word of shown) expect(answer, `${place}: ${word}`).toContain(word);
    for (const [place, answer] of Object.entries({ text, csv, json })) for (const word of hidden) expect(answer, `${place}: ${word}`).not.toContain(word);
    // Entries about anything else are the same for everybody.
    for (const answer of [text, csv, json]) expect(answer).toContain("gamma reason");
  });

  it("refuses the list and the export, in every view, to a person without the permission (#959)", async () => {
    const reader = await signIn("MANAGER");
    for (const view of ["all", "money", "permissions", "personal"]) expect((await list(request(`?view=${view}`, reader))).status, view).toBe(200);
    await database.insert(userPermissions).values({ id: "no-audit", shopId: SHOP, userId: "auditor", permission: "audit.read", granted: false, updatedAt: now });
    for (const view of ["all", "money", "permissions", "personal"]) {
      for (const response of [await list(request(`?view=${view}`, reader)), await exportAudit(request(`/export?format=csv&view=${view}`, reader))]) {
        expect(response.status, view).toBe(403);
        const body = await response.json();
        expect(body).toMatchObject({ code: "FORBIDDEN", correlationId: expect.any(String) });
        expect(JSON.stringify(body)).not.toMatch(/reason|REF-1/);
      }
    }
  });

  it("still says who did what to which record, and which permission shows the rest", async () => {
    const { item } = await read(await signIn("CONTENT_CREATOR", AUDITOR));
    expect(item("of-customer")).toMatchObject({ action: "customer.merged", entityId: "customer-1", targetInfo: { label: "Customer customer" }, detailsJson: "{}", diff: { summary: "Details are hidden. They need the permission “See customers and their history”." } });
    expect(item("of-order")).toMatchObject({ action: "order.permanently_deleted", targetInfo: { label: "REF-1" }, detailsJson: "{}", diff: { summary: "Details are hidden. They need the permission “See orders”." } });
  });

  it("does not find hidden details by searching for them", async () => {
    const cookie = await signIn("CONTENT_CREATOR", AUDITOR);
    for (const words of ["beta", "4321", "alpha"]) {
      expect((await read(cookie, `&q=${words}`)).ids).toEqual([]);
      expect(await (await exportAudit(request(`/export?format=json&q=${words}`, cookie))).json()).toEqual([]);
    }
    expect((await read(cookie, "&q=order-1")).ids).toEqual(["of-order"]);
    expect((await read(cookie, "&q=gamma")).ids).toEqual(["of-product"]);
  });

  it("is unchanged for a manager, search included", async () => {
    const cookie = await signIn("MANAGER");
    expect((await read(cookie, "&q=beta")).ids).toEqual(["of-old-order", "of-order"]);
    expect((await read(cookie, "&q=alpha")).ids).toEqual(["of-customer"]);
    expect((await read(cookie)).item("of-order").detailsJson).toBe(ENTRIES[2].detailsJson);
  });
});
