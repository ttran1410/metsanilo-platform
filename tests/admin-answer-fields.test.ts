import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, customers, notifications, orders, packages, products, reviews, shopPaymentMethods, shops, storefrontThemeVersions } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { GET as listAudit } from "@/app/api/admin/audit/route";
import { GET as exportAudit } from "@/app/api/admin/audit/export/route";
import { GET as listCustomers, POST as createCustomer } from "@/app/api/admin/customers/route";
import { GET as readCustomer, PATCH as changeCustomer } from "@/app/api/admin/customers/[id]/route";
import { POST as markRead } from "@/app/api/admin/notifications/[id]/read/route";
import { GET as listNotifications } from "@/app/api/admin/notifications/route";
import { GET as listOrders } from "@/app/api/admin/orders/route";
import { GET as readOrder } from "@/app/api/admin/orders/[id]/route";
import { POST as changeStatus } from "@/app/api/admin/orders/[id]/status/route";
import { GET as listMethods } from "@/app/api/admin/payment-methods/route";
import { PUT as saveMethod } from "@/app/api/admin/payment-methods/[method]/route";
import { GET as readReport } from "@/app/api/admin/reports/[report]/route";
import { GET as readReviews, PATCH as changeReview, POST as createReview, PUT as editReview } from "@/app/api/admin/reviews/route";
import { GET as readThemes } from "@/app/api/admin/storefront-theme/route";
import { PUT as saveAccess } from "@/app/api/admin/users/[id]/access/route";
import { GET as readUser, PATCH as changeUser } from "@/app/api/admin/users/[id]/route";
import { GET as listUsers, POST as createUser } from "@/app/api/admin/users/route";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #963: fields that only the old admin screens read are not sent any more, and what is stored stays.
const SHOP = "shop-main";
const now = "2027-07-10T09:00:00.000Z";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-answer-fields-test-"));
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;
let cookie: string;

const STORED_ORDER = { deliveryOriginSnapshotJson: '{"id":"farm"}' };
const STORED_REVIEW = { acknowledgedAt: now, displayText: "Better words", featuredUntil: now, verificationType: "STAFF_MANUAL" as const };

beforeEach(async () => {
  testNumber += 1;
  const url = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  await database.insert(products).values({ id: "blue", shopId: SHOP, code: "blue", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2027-06-01", availableThrough: "2027-09-30" });
  await database.insert(packages).values({ id: "package", shopId: SHOP, productId: "blue", labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
  const order = {
    ...STORED_ORDER, shopId: SHOP, productId: "blue", packageId: "package", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "1 l", packageLabelEn: "1 l",
    quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, deliveryFeeCents: 500, finalTotalCents: 1500, fulfillmentMethod: "DELIVERY" as const, fulfillmentDate: "2027-07-10",
    customerName: "Example", mobile: "+358401234567", locale: "fi" as const, createdAt: now, updatedAt: now,
  };
  await database.insert(orders).values([
    { ...order, id: "new", publicReference: "R-1", idempotencyKey: "k1", status: "NEW" },
    { ...order, id: "delivered", publicReference: "R-2", idempotencyKey: "k2", status: "DELIVERED" },
  ]);
  await database.insert(reviews).values({ ...STORED_REVIEW, id: "review", shopId: SHOP, displayName: "Example", rating: 5, originalText: "Good berries", verifiedBuyer: true, publicationAcknowledgement: true, createdAt: now, updatedAt: now });
  await database.insert(shopPaymentMethods).values({ id: "bank", shopId: SHOP, method: "BANK_TRANSFER", enabled: true, merchantDetailsJson: '{"account":"stored"}', updatedAt: now });
  await database.insert(notifications).values({ id: "note", shopId: SHOP, eventKey: "note", category: "NEW_ORDER", title: "New order", body: "R-1", orderId: "new", createdAt: now });
  await database.insert(auditEntries).values({ id: "entry", shopId: SHOP, actor: "admin", action: "user.role_updated", entityType: "user", entityId: "admin", detailsJson: "{}", createdAt: now });
  cookie = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "admin@example.com", password: "Valid!pass123", role: "ADMIN", id: "admin" })).headers.get("cookie")!;
});
afterEach(() => closeDatabase());
afterAll(() => {
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

const request = (path: string, method = "GET", body?: unknown) => new Request(`http://localhost/api/admin/${path}`, { method, headers: { cookie, origin: "http://localhost", "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
async function answer(response: Response, status = 200) {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  return body.data;
}
/** Every field name in the answer, at any depth. */
function fields(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(fields);
  return value && typeof value === "object" ? Object.entries(value).flatMap(([field, item]) => [field, ...fields(item)]) : [];
}
function expectWithout(data: unknown, gone: string[], kept: string) {
  const sent = fields(data);
  expect(sent).toContain(kept);
  expect(sent.filter((field) => gone.includes(field))).toEqual([]);
}

describe("fields that no admin screen reads (#963)", () => {
  it("are not in an order, also after a change, and the order keeps them", async () => {
    const gone = Object.keys(STORED_ORDER);
    for (const query of ["", "?page=1&pageSize=20", "?page=1&pageSize=20&triage=true"]) expectWithout(await answer(await listOrders(request(`orders${query}`))), gone, "publicReference");
    const params = { params: Promise.resolve({ id: "new" }) };
    expectWithout((await answer(await readOrder(request("orders/new?view=edit"), params))).detail, gone, "publicReference");
    const { order } = await answer(await readOrder(request("orders/new"), params));
    expectWithout(order, gone, "publicReference");
    expectWithout(await answer(await changeStatus(request("orders/new/status", "POST", { status: "CONFIRMED", expectedVersion: order.version, contactChannel: "PHONE" }), params)), gone, "publicReference");
    expect(await database.query.orders.findFirst({ where: eq(orders.id, "new") })).toMatchObject({ ...STORED_ORDER, status: "CONFIRMED" });
  });

  it("are not in a review, also after every kind of change, and the review keeps them", async () => {
    const gone = Object.keys(STORED_REVIEW);
    for (const query of ["", "?page=1&pageSize=20", "?id=review"]) expectWithout(await answer(await readReviews(request(`reviews${query}`))), gone, "verifiedBuyer");
    let changed = { updatedAt: now };
    const change = async (send: typeof changeReview, method: string, body: object) => {
      changed = await answer(await send(request("reviews", method, { id: "review", expectedUpdatedAt: changed.updatedAt, ...body })));
      expectWithout(changed, gone, "verifiedBuyer");
    };
    await change(changeReview, "PATCH", { status: "APPROVED" });
    await change(changeReview, "PATCH", { sellerReplyText: "Thank you" });
    await change(changeReview, "PATCH", { action: "publication_identity", isAnonymous: true, consentSource: "PHONE", consentNote: "Asked" });
    await change(editReview, "PUT", { acknowledgementSource: "PHONE" });
    const many = await answer(await changeReview(request("reviews", "PATCH", { action: "bulk_moderate", status: "HIDDEN", reviews: [{ id: "review", expectedUpdatedAt: changed.updatedAt }] })));
    expectWithout(many, gone, "verifiedBuyer");
    expect(await database.query.reviews.findFirst({ where: eq(reviews.id, "review") })).toMatchObject({ ...STORED_REVIEW, status: "HIDDEN" });
    expectWithout(await answer(await changeReview(request("reviews", "PATCH", { action: "link_identity", id: "review", expectedUpdatedAt: many.items[0].updatedAt, orderId: "delivered", verifiedBuyer: true }))), gone, "verifiedBuyer");

    const created = await answer(await createReview(request("reviews", "POST", { displayName: "Example", rating: 5, originalText: "Good berries" })), 201);
    expectWithout(created, gone, "verifiedBuyer");
    expectWithout(await answer(await changeReview(request("reviews", "PATCH", { id: created.id, expectedUpdatedAt: created.updatedAt, confirmSource: "PHONE" }))), gone, "verifiedBuyer");
  });

  it("are not in a payment method, and a save neither changes nor clears them", async () => {
    expectWithout(await answer(await listMethods(request("payment-methods"))), ["merchantDetailsJson"], "instructionsFi");
    const saved = await answer(await saveMethod(request("payment-methods/BANK_TRANSFER", "PUT", { enabled: true, instructionsEn: "Use the reference", merchantDetailsJson: '{"account":"sent"}', expectedUpdatedAt: now }), { params: Promise.resolve({ method: "BANK_TRANSFER" }) }));
    expectWithout(saved, ["merchantDetailsJson"], "instructionsFi");
    expect(await database.query.shopPaymentMethods.findFirst({ where: eq(shopPaymentMethods.id, "bank") })).toMatchObject({ instructionsEn: "Use the reference", merchantDetailsJson: '{"account":"stored"}' });
  });

  it("are not in the reports, and the sales file still has the delivery fees", async () => {
    const report = (key: string, more = "") => readReport(request(`reports/${key}?from=2027-07-01&to=2027-07-31${more}`), { params: Promise.resolve({ report: key }) });
    for (const [key, kept] of [["sales", "fulfilledOrders"], ["payments", "refundCount"], ["capacity", "configuredMl"], ["customers", "repeatCustomers"]]) {
      expectWithout(await answer(await report(key)), ["cancelledOrders", "deliveryCents", "paymentCount", "generatedAt", "formulaVersion"], kept);
    }
    expect((await (await report("sales", "&format=csv")).text()).split("\n")).toEqual(['"Date","Orders","Volume (ml)","Sales (cents)","Delivery (cents)"', '"2027-07-10","1","1000","1500","500"']);
  });

  it("are not in the audit log, and its file still has them", async () => {
    expectWithout(await answer(await listAudit(request("audit"))), ["actor", "actorDisplayName", "actorEmail", "category", "correlationId", "detailsJson", "severity"], "actorInfo");
    const entries = await (await exportAudit(request("audit/export?format=json"))).json();
    expect(entries.find(({ id }: { id: string }) => id === "entry")).toMatchObject({ actor: "admin", actorEmail: "admin@example.com", detailsJson: "{}", severity: "HIGH" });
  });

  it("are not in a notification, which still leads to its order", async () => {
    const listed = await answer(await listNotifications(request("notifications")));
    expectWithout(listed, ["orderId", "severity"], "relatedOrderState");
    expect(listed.items[0]).toMatchObject({ relatedOrderState: "AVAILABLE", deepLink: "/admin/orders/new" });
    expectWithout(await answer(await markRead(request("notifications/note/read", "POST"), { params: Promise.resolve({ id: "note" }) })), ["orderId", "severity"], "relatedOrderState");
  });

  it("are not in a customer, also after a change, and the customer keeps them", async () => {
    const gone = ["contactConfirmedBy", "matchStatus", "reliabilityRatePercent"];
    await database.insert(customers).values({ id: "aino", shopId: SHOP, name: "Example", mobile: "+358401234567", contactConfirmedBy: "admin", createdAt: now, updatedAt: now });
    const params = { params: Promise.resolve({ id: "aino" }) };
    expectWithout(await answer(await listCustomers(request("customers"))), gone, "lifetimeLitres");
    const { customer } = await answer(await readCustomer(request("customers/aino"), params));
    expectWithout(customer, gone, "consentVersion");
    expectWithout(await answer(await changeCustomer(request("customers/aino", "PATCH", { name: "Example Two", expectedVersion: customer.version }), params)), gone, "consentVersion");
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "aino") })).toMatchObject({ name: "Example Two", contactConfirmedBy: "admin" });
    expectWithout(await answer(await createCustomer(request("customers", "POST", { name: "Example Three", mobile: "+358401234568" }))), gone, "consentVersion");
  });

  it("are not in a user, also after a change", async () => {
    const gone = ["createdAt"];
    expectWithout(await answer(await listUsers(request("users"))), gone, "displayName");
    const added = await answer(await createUser(request("users", "POST", { email: "staff@example.com", displayName: "Staff", role: "STAFF" })), 201);
    expectWithout(added, gone, "displayName");
    const params = { params: Promise.resolve({ id: added.user.id }) };
    const { permissions } = await answer(await readUser(request("users/staff"), params));
    expectWithout(await answer(await readUser(request("users/staff"), params)), gone, "displayName");
    for (const change of [{ action: "update", displayName: "Staff Two" }, { action: "update", displayName: "Staff Two" }, { action: "active", active: false }, { action: "active", active: false }]) {
      expectWithout(await answer(await changeUser(request("users/staff", "PATCH", change), params)), gone, "displayName");
    }
    expectWithout(await answer(await saveAccess(request("users/staff/access", "PUT", { role: "STAFF", permissions: ["orders.read"], expected: { role: "STAFF", permissions } }), params)), gone, "displayName");
  });

  it("are not in a published theme, which still says who published it", async () => {
    await database.insert(storefrontThemeVersions).values({ id: "theme", shopId: SHOP, version: 1, themeKey: "forest-harvest", status: "PUBLISHED", createdBy: "admin", publishedBy: "admin", publishedAt: now, createdAt: now, updatedAt: now });
    const { versions } = await answer(await readThemes(request("storefront-theme")));
    expectWithout(versions, ["publishedBy"], "publishedByName");
    expect(versions[0].publishedByName).toEqual(expect.any(String));
  });
});
