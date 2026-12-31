import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { PUT as PUT_PRICE } from "@/app/api/admin/picker-prices/[productId]/route";
import { GET as GET_LEVELS, PUT as PUT_LEVELS } from "@/app/api/admin/picker-prices/levels/route";
import { GET } from "@/app/api/admin/picker-prices/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, pickerPrices, products, shops, userPermissions } from "@/db/schema";
import { deleteProduct } from "@/domain/products";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-picker-prices-test-"));
let database: Database;
let closeDatabase: () => void;
const cookies: Record<"admin" | "manager" | "reader" | "staff", string> = { admin: "", manager: "", reader: "", staff: "" };
let testNumber = 0;

const berry = (id: string, nameEn: string, sortOrder: number, extra: Partial<typeof products.$inferInsert> = {}) => ({ id, shopId: "shop-main", code: id, slug: id, nameFi: nameEn, nameEn, availableFrom: "2027-07-01", availableThrough: "2027-08-31", sortOrder, ...extra });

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
  await database.insert(products).values([
    berry("lingon", "Lingonberry", 2), berry("blue", "Blueberry", 1), berry("old", "Cloudberry", 0, { active: false }), berry("hidden", "Raspberry", 3, { showOnReserve: false, showOnHomepage: false }),
    { ...berry("elsewhere", "Other shop's berry", 0), shopId: "shop-other", code: "elsewhere-2", slug: "elsewhere-2" },
  ]);
  const roles = { admin: "ADMIN", manager: "MANAGER", reader: "MANAGER", staff: "STAFF" } as const;
  for (const [key, role] of Object.entries(roles) as Array<[keyof typeof roles, (typeof roles)[keyof typeof roles]]>) {
    cookies[key] = (await provisionAuthenticatedTestUser(database, { id: key, shopId: "shop-main", role, email: `${key}@example.test`, password: "Disposable-test-password-349!" })).headers.get("cookie")!;
  }
  // A manager who may look at pickers but not change them.
  await database.insert(userPermissions).values({ id: "reader-manage", shopId: "shop-main", userId: "reader", permission: "pickers.manage", granted: false, updatedAt: new Date().toISOString() });
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const base = "http://localhost/api/admin/picker-prices";
const answer = async (response: Response) => ({ status: response.status, body: await response.json() });
const send = (url: string, body: unknown, cookie: string) => new Request(url, { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
const list = async (cookie = cookies.admin) => answer(await GET(new Request(base, { headers: { cookie } })));
const save = async (productId: string, body: object, cookie = cookies.admin) => answer(await PUT_PRICE(send(`${base}/${productId}`, body, cookie), { params: Promise.resolve({ productId }) }));
const levels = async (cookie = cookies.admin) => answer(await GET_LEVELS(new Request(`${base}/levels`, { headers: { cookie } })));
const saveLevels = async (body: object, cookie = cookies.admin) => answer(await PUT_LEVELS(send(`${base}/levels`, body, cookie)));
const audits = () => database.select().from(auditEntries).where(eq(auditEntries.shopId, "shop-main"));

describe("who may see and change picker prices", () => {
  it("lets Admin and Manager change, a reader only read, and refuses Staff and a request without a session", async () => {
    expect((await list(cookies.manager)).status).toBe(200);
    expect((await save("blue", { cleanCents: 250, needsCleaningCents: null, expectedVersion: 0 }, cookies.manager)).status).toBe(200);
    expect((await list(cookies.reader)).status).toBe(200);
    expect((await levels(cookies.reader)).status).toBe(200);
    expect(await save("blue", { cleanCents: 300, needsCleaningCents: null, expectedVersion: 1 }, cookies.reader)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    expect((await saveLevels({ cleanEn: "Clean." }, cookies.reader)).status).toBe(403);
    for (const cookie of [cookies.staff, ""]) {
      const status = cookie ? 403 : 401;
      expect((await list(cookie)).status).toBe(status);
      expect((await levels(cookie)).status).toBe(status);
      expect((await save("blue", { cleanCents: 300, needsCleaningCents: null, expectedVersion: 1 }, cookie)).status).toBe(status);
      expect((await saveLevels({ cleanEn: "Clean." }, cookie)).status).toBe(status);
    }
    expect((await database.select().from(pickerPrices))[0]).toMatchObject({ cleanCents: 250, version: 1 });
  });
});

describe("usual prices", () => {
  it("starts with every price empty and lists only this shop's berries that are not archived, hidden ones too, in the products' order", async () => {
    const { status, body } = await list();
    expect(status).toBe(200);
    expect(body.data.map((row: { productId: string }) => row.productId)).toEqual(["blue", "lingon", "hidden"]);
    expect(body.data[0]).toMatchObject({ nameEn: "Blueberry", cleanCents: null, needsCleaningCents: null, version: 0, updatedAt: null });
    expect(await database.select().from(pickerPrices)).toEqual([]);
  });

  it("saves whole cents, audits the old and the new price, and keeps the row and its version when both are emptied", async () => {
    const first = await save("blue", { cleanCents: 250, needsCleaningCents: 200, expectedVersion: 0 });
    expect(first).toMatchObject({ status: 200, body: { data: { productId: "blue", cleanCents: 250, needsCleaningCents: 200, version: 1 } } });
    const second = await save("blue", { cleanCents: 260, needsCleaningCents: 200, expectedVersion: 1, expectedUpdatedAt: first.body.data.updatedAt });
    expect(second.body.data).toMatchObject({ cleanCents: 260, version: 2 });
    const emptied = await save("blue", { cleanCents: null, needsCleaningCents: null, expectedVersion: 2 });
    expect(emptied.body.data).toMatchObject({ cleanCents: null, needsCleaningCents: null, version: 3 });
    expect(await database.select({ version: pickerPrices.version }).from(pickerPrices)).toEqual([{ version: 3 }]);
    // Saving the same values again changes nothing.
    expect((await save("blue", { cleanCents: null, needsCleaningCents: null, expectedVersion: 3 })).body.data.version).toBe(3);
    const entries = (await audits()).filter(({ action }) => action === "picker_price.changed");
    expect(entries.map(({ actor, entityType, entityId, detailsJson }) => ({ actor, entityType, entityId, details: JSON.parse(detailsJson) }))).toEqual([
      { actor: "admin", entityType: "picker_price", entityId: "blue", details: { nameEn: "Blueberry", before: { cleanCents: null, needsCleaningCents: null }, after: { cleanCents: 250, needsCleaningCents: 200 } } },
      { actor: "admin", entityType: "picker_price", entityId: "blue", details: { nameEn: "Blueberry", before: { cleanCents: 250 }, after: { cleanCents: 260 } } },
      { actor: "admin", entityType: "picker_price", entityId: "blue", details: { nameEn: "Blueberry", before: { cleanCents: 260, needsCleaningCents: 200 }, after: { cleanCents: null, needsCleaningCents: null } } },
    ].map((entry) => expect.objectContaining(entry)));
  });

  it.each([
    [{ cleanCents: 0, needsCleaningCents: null }, "cleanCents"],
    [{ cleanCents: 10001, needsCleaningCents: null }, "cleanCents"],
    [{ cleanCents: 250, needsCleaningCents: 251 }, "needsCleaningCents"],
    [{ cleanCents: null, needsCleaningCents: 200 }, "needsCleaningCents"],
    [{ cleanCents: 250, needsCleaningCents: 0 }, "needsCleaningCents"],
  ])("refuses %o and names %s", async (values, field) => {
    const { status, body } = await save("blue", { ...values, expectedVersion: 0 });
    expect(status).toBe(422);
    expect(body).toMatchObject({ code: "VALIDATION_ERROR" });
    expect(Object.keys(body.fieldErrors)).toEqual([field]);
    expect(await database.select().from(pickerPrices)).toEqual([]);
  });

  it("accepts the limits: 1 cent, 100 € and Needs cleaning equal to Clean", async () => {
    expect((await save("blue", { cleanCents: 10000, needsCleaningCents: 10000, expectedVersion: 0 })).status).toBe(200);
    expect((await save("lingon", { cleanCents: 1, needsCleaningCents: null, expectedVersion: 0 })).status).toBe(200);
  });

  it("refuses wrong input: cents that are not whole, text, a missing version", async () => {
    for (const body of [{ cleanCents: 2.5, needsCleaningCents: null, expectedVersion: 0 }, { cleanCents: "2,50", needsCleaningCents: null, expectedVersion: 0 }, { cleanCents: 250, needsCleaningCents: null }]) {
      expect(await save("blue", body)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    }
  });

  it("refuses an archived berry and another shop's berry, and keeps the other shop untouched", async () => {
    expect((await save("old", { cleanCents: 250, needsCleaningCents: null, expectedVersion: 0 })).status).toBe(404);
    expect((await save("elsewhere", { cleanCents: 250, needsCleaningCents: null, expectedVersion: 0 })).status).toBe(404);
    expect(await database.select().from(pickerPrices)).toEqual([]);
  });

  it("refuses a save made from an old version and names who changed what", async () => {
    const first = await save("blue", { cleanCents: 250, needsCleaningCents: null, expectedVersion: 0 }, cookies.manager);
    // Somebody else, who also saw no price yet.
    const late = await save("blue", { cleanCents: 300, needsCleaningCents: null, expectedVersion: 0 });
    expect(late).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    await save("blue", { cleanCents: 250, needsCleaningCents: 200, expectedVersion: 1, expectedUpdatedAt: first.body.data.updatedAt }, cookies.manager);
    const stale = await save("blue", { cleanCents: 300, needsCleaningCents: null, expectedVersion: 1, expectedUpdatedAt: first.body.data.updatedAt });
    expect(stale).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(stale.body.detail).toMatchObject({ changedFields: ["needsCleaningCents"] });
    expect((await database.select().from(pickerPrices))[0]).toMatchObject({ cleanCents: 250, needsCleaningCents: 200, version: 2 });
  });
});

describe("what the levels mean", () => {
  it("starts with the prototype's texts, saves a changed one with an audit entry, and refuses an empty or too long text", async () => {
    expect((await levels()).body.data).toEqual({
      cleanFi: "Kypsiä ja ehjiä, ei juuri lehtiä.", cleanEn: "Ripe and whole, almost no leaves.",
      needsCleaningFi: "Hyviä marjoja, mukana lehtiä tai raakoja marjoja.", needsCleaningEn: "Good berries, with some leaves or unripe ones.",
    });
    const saved = await saveLevels({ cleanEn: "  Ripe, whole, no leaves.  ", expected: { cleanEn: "Ripe and whole, almost no leaves." } });
    expect(saved).toMatchObject({ status: 200, body: { data: { cleanEn: "Ripe, whole, no leaves.", cleanFi: "Kypsiä ja ehjiä, ei juuri lehtiä." } } });
    const [entry] = (await audits()).filter(({ action }) => action === "picker_levels.changed");
    expect(entry).toMatchObject({ actor: "admin", entityType: "picker_levels", entityId: "shop-main" });
    expect(JSON.parse(entry.detailsJson)).toEqual({ before: { cleanEn: "Ripe and whole, almost no leaves." }, after: { cleanEn: "Ripe, whole, no leaves." } });
    expect(await saveLevels({ cleanFi: "   " })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect((await saveLevels({ cleanFi: "x".repeat(201) })).status).toBe(422);
    expect((await saveLevels({ cleanFi: "x".repeat(200) })).status).toBe(200);
    // The other shop keeps its own texts.
    const [other] = await database.select({ text: shops.pickerCleanFi }).from(shops).where(eq(shops.id, "shop-other"));
    expect(other.text).toBe("Kypsiä ja ehjiä, ei juuri lehtiä.");
  });

  it("refuses a text that somebody else changed first, names only that text, and saves nothing", async () => {
    await saveLevels({ needsCleaningEn: "Good berries, more work.", expected: { needsCleaningEn: "Good berries, with some leaves or unripe ones." } }, cookies.manager);
    const stale = await saveLevels({ needsCleaningEn: "Mine.", cleanEn: "Also mine.", expected: { needsCleaningEn: "Good berries, with some leaves or unripe ones.", cleanEn: "Ripe and whole, almost no leaves." } });
    expect(stale).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(stale.body.detail).toMatchObject({ changedFields: ["needsCleaningEn"] });
    expect((await levels()).body.data).toMatchObject({ needsCleaningEn: "Good berries, more work.", cleanEn: "Ripe and whole, almost no leaves." });
  });
});

describe("deleting a berry", () => {
  it("deletes its usual price in the same transaction, also without the foreign key", async () => {
    await database.insert(products).values(berry("unused", "Unused berry", 9));
    await save("unused", { cleanCents: 250, needsCleaningCents: null, expectedVersion: 0 });
    await save("blue", { cleanCents: 250, needsCleaningCents: null, expectedVersion: 0 });
    await database.run(sql`PRAGMA foreign_keys = OFF`);
    await deleteProduct(database, "unused", "admin");
    expect(await database.select({ productId: pickerPrices.productId }).from(pickerPrices).where(and(eq(pickerPrices.shopId, "shop-main")))).toEqual([{ productId: "blue" }]);
  });
});
