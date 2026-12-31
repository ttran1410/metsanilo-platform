import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getCustomers } from "@/app/api/admin/customers/route";
import { GET as getCustomer, PATCH as patchCustomer, POST as eraseCustomer } from "@/app/api/admin/customers/[id]/route";
import { POST as resolveIdentity } from "@/app/api/admin/customers/[id]/identity/route";
import { GET as getLevelCounts } from "@/app/api/admin/customers/level-counts/route";
import { GET as getNavigationSummary } from "@/app/api/admin/navigation-summary/route";
import { GET as getSettings, PUT as putSettings } from "@/app/api/admin/shop-settings/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, customerDistinctPairs, customers, orders, packages, products, reviews, shops, userPermissions, users } from "@/db/schema";
import { customerLevel, levelPeriodStart, type CustomerLevelRule } from "@/domain/customer-levels";
import { ORDER_STATUSES } from "@/domain/order-transitions";
import { resetEnvForTests } from "@/lib/env";
import type { Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const SHOP = "shop-main";
const RULE: CustomerLevelRule = { periodMonths: 24, vipMinOrders: 5, vipMinVolumeMl: 50000, regularMinOrders: 3 };
const directory = mkdtempSync(join(tmpdir(), "metsanilo-customer-levels-test-"));
let database: Database;
let closeDatabase = () => {};
let cookie = "";
let count = 0;
const created = "2026-01-01T00:00:00.000Z";

beforeEach(async () => {
  // Sessions are made in real time, so only the clock's day is fixed: 00.30 on 14 July in Finland, still 13 July in UTC.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-07-13T21:30:00.000Z") });
  const url = `file:${join(directory, `test-${++count}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  for (const id of [SHOP, "shop-other"]) await database.insert(shops).values({ id, slug: id, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  for (const [id, shopId] of [["blue", SHOP], ["rasp", SHOP], ["foreign", "shop-other"]]) {
    await database.insert(products).values({ id, shopId, code: id, slug: id, nameFi: `${id}-fi`, nameEn: `${id}-en`, availableFrom: "2024-06-01", availableThrough: "2027-09-30" });
    await database.insert(packages).values({ id: `package-${id}`, shopId, productId: id, labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
  }
  cookie = await signIn("ADMIN");
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); vi.useRealTimers(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function signIn(role: Role) {
  const session = await provisionAuthenticatedTestUser(database, { id: role, shopId: SHOP, role, email: `${role.toLowerCase()}@example.test`, password: "Disposable-test-password-951!" });
  return session.headers.get("cookie")!;
}
const request = (path: string, method = "GET", body?: unknown) => new Request(`http://localhost/api/admin/${path}`, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
async function dataOf(response: Response, status = 200) {
  const answer = await response.json();
  expect(answer, JSON.stringify(answer)).toMatchObject(status === 200 ? { data: expect.anything() } : { code: expect.any(String) });
  expect(response.status).toBe(status);
  return status === 200 ? answer.data : answer;
}
const list = async (query = "", status = 200) => dataOf(await getCustomers(request(`customers?${query}`)), status);
const ids = (data: { items: Array<{ id: string }> }) => data.items.map((item) => item.id);
const byId = (id: string) => ({ params: Promise.resolve({ id }) });
const profile = async (id: string) => dataOf(await getCustomer(request(`customers/${id}`), byId(id)));
const keepBoth = (id: string, duplicateId: string) => resolveIdentity(request(`customers/${id}/identity`, "POST", { action: "KEEP_SEPARATE", duplicateId, reason: "Mother and daughter" }), byId(id));

const customer = (id: string, values: Partial<typeof customers.$inferInsert> = {}) => database.insert(customers).values({ id, shopId: SHOP, name: id, createdAt: created, updatedAt: created, ...values });
async function order(customerId: string, fulfillmentDate: string, values: Partial<typeof orders.$inferInsert> = {}) {
  const id = `order-${++count}`;
  const productId = values.productId ?? "blue";
  await database.insert(orders).values({ id, shopId: SHOP, publicReference: id, idempotencyKey: id, productId, packageId: `package-${productId}`, customerId, productNameFi: `${productId}-fi`, productNameEn: `${productId}-en`, packageLabelFi: "1 l", packageLabelEn: "1 l en", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, fulfillmentDate, fulfillmentMethod: "PICKUP", customerName: customerId, locale: "fi", status: "PICKED_UP", createdAt: created, updatedAt: created, ...values });
  return id;
}

describe("customer levels", () => {
  const today = "2027-07-14";
  const picked = (amount: number, volumeMl = 1000, fulfillmentDate = today, status = "PICKED_UP") => Array.from({ length: amount }, () => ({ status, fulfillmentDate, volumeMl }));

  it.each([
    ["2 orders", picked(2), null],
    ["3 orders", picked(3), "REGULAR"],
    ["4 orders", picked(4), "REGULAR"],
    ["5 orders", picked(5), "VIP"],
    ["one order of 49.999 litres", picked(1, 49999), null],
    ["one order of 50 litres", picked(1, 50000), "VIP"],
    ["3 orders of 50 litres together", [...picked(2, 16000), ...picked(1, 18000)], "VIP"],
  ])("gives %s its level", (_name, given, level) => {
    expect(customerLevel(given, RULE, today)).toBe(level);
  });

  it("counts only orders that were handed over", () => {
    const counting = ORDER_STATUSES.filter((status) => customerLevel(picked(5, 1000, today, status), RULE, today) === "VIP");
    // A refund gives the money back, not the berries.
    expect(counting).toEqual(["PICKED_UP", "DELIVERED", "REFUNDED"]);
  });

  it("counts from the same day of the month, and all time without a period", () => {
    expect(customerLevel(picked(3, 1000, "2025-07-14"), RULE, today)).toBe("REGULAR");
    expect(customerLevel(picked(3, 1000, "2025-07-13"), RULE, today)).toBeNull();
    expect(customerLevel(picked(3, 1000, "2019-01-01"), { ...RULE, periodMonths: null }, today)).toBe("REGULAR");
    expect(levelPeriodStart(12, "2028-02-29")).toBe("2027-02-28");
    expect(levelPeriodStart(24, "2028-01-31")).toBe("2026-01-31");
    expect(levelPeriodStart(36, "2028-12-31")).toBe("2025-12-31");
  });

  it("shows the level in the list, its views and the profile, by the shop's own rule and day", async () => {
    for (const id of ["vip", "regular", "late", "once"]) await customer(id);
    for (let index = 0; index < 5; index += 1) await order("vip", "2027-07-01");
    // The first day that counts in Finland, and the day before.
    for (let index = 0; index < 3; index += 1) { await order("regular", "2025-07-14"); await order("late", "2025-07-13"); }
    await order("once", "2027-07-01");
    await customer("erased", { mobile: "ANONYMIZED-erased" });
    for (let index = 0; index < 5; index += 1) await order("erased", "2027-07-01");

    const all = await list();
    expect(all.summary).toMatchObject({ vipCount: 1, regularCount: 1 });
    expect(all.levelRule).toEqual(RULE);
    expect(ids(await list("view=vip"))).toEqual(["vip"]);
    expect(ids(await list("view=regulars"))).toEqual(["regular"]);
    expect((await profile("regular")).metrics.level).toBe("REGULAR");
    expect((await profile("erased")).metrics.level).toBeNull();

    await database.update(shops).set({ customerLevelPeriodMonths: 12, vipMinOrders: 6 }).where(eq(shops.id, SHOP));
    expect((await list()).summary).toMatchObject({ vipCount: 0, regularCount: 1 });
    expect((await profile("vip")).metrics.level).toBe("REGULAR");
    expect((await profile("regular")).metrics.level).toBeNull();
  });

  const counts = (rule: Record<string, unknown>) => getLevelCounts(request(`customers/level-counts?${new URLSearchParams(rule as Record<string, string>)}`));
  it("counts the levels of a rule that is not saved, and leaves erased profiles out", async () => {
    for (const id of ["a", "b", "c"]) await customer(id);
    await customer("erased", { mobile: "ANONYMIZED-erased" });
    await customer("other", { shopId: "shop-other" });
    for (let index = 0; index < 2; index += 1) await order("a", "2020-07-01");
    await order("b", "2027-07-01");

    expect(await dataOf(await counts({ ...RULE, periodMonths: "all", vipMinOrders: 2, regularMinOrders: 1 }))).toEqual({ vip: 1, regular: 1, others: 1 });
    expect(await dataOf(await counts({ ...RULE, vipMinOrders: 2, regularMinOrders: 1 }))).toEqual({ vip: 0, regular: 1, others: 2 });
    expect((await list()).summary).toMatchObject({ vipCount: 0, regularCount: 0 });
  });

  it("refuses a rule that makes no sense, a missing permission and nobody", async () => {
    expect((await dataOf(await counts({ ...RULE, regularMinOrders: 5 }), 422)).fieldErrors).toHaveProperty("regularMinOrders");
    expect((await dataOf(await counts({ ...RULE, periodMonths: 6 }), 422)).fieldErrors).toHaveProperty("periodMonths");
    expect((await dataOf(await counts({ ...RULE, vipMinVolumeMl: 0 }), 422)).fieldErrors).toHaveProperty("vipMinVolumeMl");
    cookie = await signIn("MANAGER");
    await database.insert(userPermissions).values({ id: "p", shopId: SHOP, userId: "MANAGER", permission: "customers.read", granted: false, updatedAt: created });
    expect((await counts(RULE)).status).toBe(403);
    cookie = await signIn("STAFF");
    expect((await counts(RULE)).status).toBe(403);
    cookie = "";
    expect((await counts(RULE)).status).toBe(401);
  });

  it("saves the rule as one setting with an audit entry, and names it in a conflict", async () => {
    const save = (body: unknown) => putSettings(request("shop-settings", "PUT", body));
    expect((await dataOf(await getSettings(request("shop-settings")))).customerLevels).toEqual(RULE);
    const allTime = { ...RULE, periodMonths: null, vipMinOrders: 10 };
    expect((await dataOf(await save({ customerLevels: allTime, expected: { customerLevels: RULE } }))).customerLevels).toEqual(allTime);
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "shop.settings_updated"));
    expect(JSON.parse(entry.detailsJson)).toMatchObject({ before: { customerLevelPeriodMonths: 24, vipMinOrders: 5 }, after: { customerLevelPeriodMonths: null, vipMinOrders: 10 } });

    expect((await dataOf(await save({ customerLevels: { ...RULE, periodMonths: 36 }, expected: { customerLevels: RULE } }), 409)).detail.changedFields).toEqual(["customerLevels"]);
    // "All time" is a null in the database and must still match what the page loaded.
    expect((await dataOf(await save({ customerLevels: { ...RULE, periodMonths: 36 }, expected: { customerLevels: allTime } }))).customerLevels.periodMonths).toBe(36);
    await dataOf(await save({ customerLevels: { ...RULE, regularMinOrders: 5 } }), 422);
  });
});

describe("possible duplicates", () => {
  beforeEach(async () => {
    await customer("anna", { mobile: "+358401234567", email: "anna@example.test" });
    await customer("a-old", { mobile: "040 123 4567" });
    await customer("a-mail", { email: " Anna@Example.test " });
    await customer("fb-one", { facebookProfile: "https://www.facebook.com/profile.php?id=1000123" });
    await customer("fb-two", { facebookProfile: "m.facebook.com/1000123" });
    await customer("alone", { mobile: "+358409999999" });
    await customer("erased", { mobile: "ANONYMIZED-erased" });
    await customer("elsewhere", { shopId: "shop-other", mobile: "+358409999999" });
  });

  it("finds a shared phone, email and Facebook profile however they are written, and says why", async () => {
    const data = await list("view=duplicates");
    const found = Object.fromEntries(data.items.map((item: { id: string; duplicate: unknown }) => [item.id, item.duplicate]));
    expect(found).toEqual({
      anna: { pairedWith: ["a-old", "a-mail"], reasons: ["PHONE", "EMAIL"] },
      "a-old": { pairedWith: ["anna"], reasons: ["PHONE"] },
      "a-mail": { pairedWith: ["anna"], reasons: ["EMAIL"] },
      "fb-one": { pairedWith: ["fb-two"], reasons: ["FACEBOOK"] },
      "fb-two": { pairedWith: ["fb-one"], reasons: ["FACEBOOK"] },
    });
    expect(data.summary.duplicateCount).toBe(5);
    expect((await profile("a-old")).identityConflicts).toMatchObject([{ id: "anna", reasons: ["PHONE"] }]);
  });

  it("matches the ways to write one Facebook username, but not other pages", async () => {
    const same = { "u-full": "https://www.facebook.com/aino.berry", "u-slash": "https://www.facebook.com/Aino.Berry/", "u-short": "facebook.com/aino.berry", "u-query": "https://m.facebook.com/aino.berry?ref=share", "u-at": "@aino.berry" };
    const others = { "o-name": "https://www.facebook.com/aino.berries", "o-group": "https://www.facebook.com/groups/aino.berry", "o-site": "https://example.test/aino.berry", "o-home": "https://www.facebook.com/", "o-home-2": "facebook.com" };
    for (const [id, facebookProfile] of Object.entries({ ...same, ...others })) await customer(id, { facebookProfile });
    const found = Object.fromEntries((await list("view=duplicates")).items.map((item: { id: string; duplicate: { pairedWith: string[] } }) => [item.id, item.duplicate.pairedWith.toSorted()]));
    for (const id of Object.keys(same)) expect(found[id], id).toEqual(Object.keys(same).filter((other) => other !== id).sort());
    for (const id of Object.keys(others)) expect(found[id], id).toBeUndefined();
  });

  it("remembers \"keep both\" for that pair only, from either side", async () => {
    await dataOf(await keepBoth("anna", "a-old"));
    await dataOf(await keepBoth("a-old", "anna"));

    expect(await database.select().from(customerDistinctPairs)).toMatchObject([{ customerAId: "a-old", customerBId: "anna", reason: "Mother and daughter", decidedBy: "ADMIN" }]);
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "customer.identity_kept_separate"))).toHaveLength(1);
    expect(ids(await list("view=duplicates")).sort()).toEqual(["a-mail", "anna", "fb-one", "fb-two"]);
    expect((await profile("a-old")).identityConflicts).toEqual([]);
  });

  it("refuses to keep a customer apart from itself, an erased one or one of another shop", async () => {
    expect((await keepBoth("anna", "anna")).status).toBe(422);
    for (const other of ["erased", "elsewhere", "nobody"]) expect((await keepBoth("anna", other)).status, other).toBe(404);
    expect(await database.select().from(customerDistinctPairs)).toEqual([]);
    cookie = await signIn("STAFF");
    expect((await keepBoth("anna", "a-old")).status).toBe(403);
  });

  it("forgets the decision when one of the two is merged or erased", async () => {
    await dataOf(await keepBoth("anna", "a-old"));
    await dataOf(await keepBoth("fb-one", "fb-two"));
    await dataOf(await patchCustomer(request("customers/anna", "PATCH", { action: "merge", duplicateId: "a-mail", reason: "Same person", keepOtherName: false, primaryVersion: 1, duplicateVersion: 1 }), byId("anna")));
    await dataOf(await eraseCustomer(request("customers/fb-one", "POST"), byId("fb-one")));
    expect(await database.select().from(customerDistinctPairs)).toEqual([]);
  });
});

describe("the list and the profile", () => {
  it("counts the duplicates in the menu as the list does, for people who may read and join them", async () => {
    await customer("anna", { mobile: "+358401234567" });
    await customer("a-old", { mobile: "040 123 4567" });
    await customer("mikko", { mobile: "+358409999999" });
    const summary = async () => dataOf(await getNavigationSummary(request("navigation-summary")));
    expect((await summary()).duplicateCustomerCount).toBe(2);
    expect((await list()).summary.duplicateCount).toBe(2);

    await signIn("STAFF").then((staff) => { cookie = staff; });
    expect(await summary()).not.toHaveProperty("duplicateCustomerCount");
    await database.insert(userPermissions).values({ id: "staff-joins", shopId: SHOP, userId: "STAFF", permission: "customers.identity.resolve", granted: true, updatedAt: created });
    expect((await summary()).duplicateCustomerCount).toBe(2);
  });

  it("names the staff member behind a change, and nobody else", async () => {
    await customer("anna", { mobile: "+358401234567" });
    await dataOf(await patchCustomer(request("customers/anna", "PATCH", { action: "notes", notes: "Calls first", expectedVersion: 1 }), byId("anna")));
    await database.insert(auditEntries).values({ id: "by-customer", shopId: SHOP, entityType: "customer", entityId: "anna", action: "customer.created", actor: "public", detailsJson: "{}", createdAt: created });
    const [{ displayName }] = await database.query.users.findMany({ where: eq(users.id, "ADMIN") });
    expect((await profile("anna")).audit).toMatchObject([{ action: "customer.updated", actorName: displayName }, { actor: "public", actorName: null }]);
  });

  it("finds a caller by a number written the Finnish way", async () => {
    await customer("caller", { mobile: "+358401234567" });
    for (const query of ["040 123 4567", "0401234", "00358401234567", "+358 40 123", "1234567"]) expect(ids(await list(`q=${encodeURIComponent(query)}`)), query).toEqual(["caller"]);
    expect(ids(await list("q=0409"))).toEqual([]);
  });

  it("puts the best match for the field in use first (#1174)", async () => {
    await customer("in-email", { name: "Sari Koski", email: "anna@example.com" });
    await customer("in-name", { name: "Anna Laine" });
    for (const [field, first] of [["name", "in-name"], ["email", "in-email"]]) expect((await list(`q=anna&field=${field}`)).items[0].id, field).toBe(first);
  });

  it("filters by the last order's day and by berry, and refuses other values", async () => {
    for (const id of ["july", "june", "never"]) await customer(id);
    // The order that was entered last is not the last one to be picked up.
    await order("july", "2027-07-10");
    await order("july", "2027-05-01", { productId: "rasp", createdAt: "2026-02-01T00:00:00.000Z" });
    await order("june", "2027-06-30");
    await order("june", "2027-07-12", { productId: "rasp", status: "CANCELLED" });

    expect((await profile("july")).metrics.lastFulfillmentDate).toBe("2027-07-10");
    expect(ids(await list("lastOrderFrom=2027-07-10"))).toEqual(["july"]);
    expect(ids(await list("lastOrderTo=2027-06-30"))).toEqual(["june"]);
    expect(ids(await list("lastOrderFrom=2027-07-11"))).toEqual([]);
    expect(ids(await list("productId=rasp"))).toEqual(["july"]);
    for (const query of ["view=conflicts", "sort=age", "field=notes", "lastOrderFrom=10.7.2027", "page=0", "limit=500"]) await list(query, 422);
  });

  it("gives English names, counts reviews linked through orders, and hides an erased customer's address", async () => {
    await customer("anna", { mobile: "+358401234567" });
    const orderId = await order("anna", "2027-07-10", { streetAddress: "Testikatu 9", postalCode: "28100", city: "Pori" });
    const review = { shopId: SHOP, productId: "blue", displayName: "Anna", rating: 5, originalText: "Hyvä", createdAt: created, updatedAt: created };
    await database.insert(reviews).values([{ ...review, id: "own", customerId: "anna" }, { ...review, id: "through-order", orderId }, { ...review, id: "somebody" }]);

    const before = await profile("anna");
    expect(before).toMatchObject({ anonymized: false, erasableReviewCount: 2, orders: [{ productNameEn: "blue-en", packageLabelEn: "1 l en", city: "Pori" }] });
    expect(before.metrics.primaryAddress).toContain("Testikatu 9");

    await dataOf(await eraseCustomer(request("customers/anna", "POST"), byId("anna")));
    const after = await profile("anna");
    expect(after).toMatchObject({ anonymized: true, metrics: { primaryAddress: null } });
    expect(JSON.stringify(after)).not.toContain("Testikatu");
    expect((await database.query.orders.findFirst({ where: eq(orders.id, orderId) }))!.streetAddress).toBe("Testikatu 9");
  });
});
