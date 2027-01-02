import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { NextRequest } from "next/server";
import { provisionAuthenticatedTestUser } from "./auth-fixture";
import { POST as markRead } from "@/app/api/admin/notifications/[id]/read/route";
import { POST as markUnread } from "@/app/api/admin/notifications/[id]/unread/route";
import { GET as getNotifications, POST as postNotificationAction } from "@/app/api/admin/notifications/route";
import * as schema from "@/db/schema";
import { auditEntries, notificationReads, notifications, orderCustomerIdentityReviews, orders, packages, products, shops, userPermissions, users } from "@/db/schema";
import { NOTIFICATION_FILTER_LIMITS } from "@/domain/notification-filter-limits";
import {
  listNotifications as queryNotifications,
  markFilteredNotificationsRead as setFilteredNotificationsRead,
  markNotificationReadState as setNotificationReadState,
} from "@/domain/notifications";
import { getAdminNavigationSummary } from "@/domain/admin-navigation-actions";
import { resetEnvForTests } from "@/lib/env";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-notifications-test-"));
let database: Database;
let databaseUrl = "";
let closeDatabase: () => void = () => {};
let testNumber = 0;
const testActorId = "notification-test-user";
const otherActorId = "notification-other-user";

function listNotifications(database: Database, input: Parameters<typeof queryNotifications>[1] = {}, options: { canReadOrders?: boolean } = {}) {
  return queryNotifications(database, input, { actorId: testActorId, ...options });
}

function markNotificationReadState(database: Database, id: string, read: boolean, actor: string, canReadOrders = false) {
  return setNotificationReadState(database, id, read, actor, testActorId, canReadOrders);
}

function markFilteredNotificationsRead(database: Database, filters: Parameters<typeof setFilteredNotificationsRead>[1], actor: string, canReadOrders = false) {
  return setFilteredNotificationsRead(database, filters, actor, testActorId, canReadOrders);
}

function markFilteredNotificationsReadForActor(database: Database, filters: Parameters<typeof setFilteredNotificationsRead>[1], actor: string, actorId: string, canReadOrders = false) {
  return setFilteredNotificationsRead(database, filters, actor, actorId, canReadOrders);
}

function markNotificationReadStateForActor(database: Database, id: string, read: boolean, actor: string, actorId: string, canReadOrders = false) {
  return setNotificationReadState(database, id, read, actor, actorId, canReadOrders);
}

beforeEach(async () => {
  testNumber += 1;
  databaseUrl = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([
    {
      id: "shop-main", slug: "main", nameFi: "Pääkauppa", nameEn: "Main shop", timezone: "Europe/Helsinki",
      pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Torikatu 1",
      pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instructions", pickupTime: "20:00",
    },
    {
      id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other", timezone: "Europe/Helsinki",
      pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Torikatu 2",
      pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instructions", pickupTime: "20:00",
    },
  ]);
  await database.insert(users).values([
    { id: testActorId, shopId: "shop-main", displayName: "Test staff", role: "STAFF", createdAt: new Date().toISOString() },
    { id: otherActorId, shopId: "shop-main", displayName: "Other staff", role: "STAFF", createdAt: new Date().toISOString() },
  ]);
  await database.insert(notifications).values([
    { id: "read-newer", shopId: "shop-main", eventKey: "read-newer", category: "NEW_ORDER", title: "New reservation", body: "A newer event", createdAt: "2026-08-23T10:00:00.000Z" },
    { id: "unread-overdue", shopId: "shop-main", eventKey: "unread-overdue", category: "NEW_ORDER_OVERDUE", title: "Reservation overdue", body: "Needs attention", createdAt: "2026-08-23T09:00:00.000Z" },
    { id: "unread-review", shopId: "shop-main", eventKey: "unread-review", category: "READY_REVIEW", title: "Review ready", body: "Customer feedback is ready", createdAt: "2026-08-23T08:00:00.000Z" },
    { id: "other-shop", shopId: "shop-other", eventKey: "other-shop", category: "NEW_ORDER", title: "Private event", body: "Must stay isolated", createdAt: "2026-08-23T11:00:00.000Z" },
  ]);
});

afterEach(() => closeDatabase());
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("notification inbox domain", () => {
  it("preserves authentication and correlation headers through read and unread NextRequest routes", async () => {
    const authenticated = await provisionAuthenticatedTestUser(database, {
      shopId: "shop-main", email: "notification-admin@example.com", password: "Notification-test-123!", role: "ADMIN", id: "notification-api-staff",
    });
    for (const [handler, read] of [[markRead, true], [markUnread, false]] as const) {
      const request = new NextRequest(`http://localhost/api/admin/notifications/unread-review/${read ? "read" : "unread"}`, {
        method: "POST", headers: { cookie: authenticated.headers.get("cookie")!, "x-correlation-id": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" },
      });
      const response = await handler(request, { params: Promise.resolve({ id: "unread-review" }) });
      expect(response.status).toBe(200);
      expect(response.headers.get("x-correlation-id")).toBe("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
      const personalRead = await database.query.notificationReads.findFirst({
        where: and(
          eq(notificationReads.notificationId, "unread-review"),
          eq(notificationReads.userId, "notification-api-staff"),
        ),
      });
      expect(Boolean(personalRead?.readAt)).toBe(read);
    }
    const events = await database.select().from(auditEntries);
    expect(events.map((event) => event.action)).toEqual(expect.arrayContaining(["notification.marked_read", "notification.marked_unread"]));
  });

  it("keeps shop isolation and starts notifications unread for each user", async () => {
    const result = await listNotifications(database, { state: "ALL" });

    expect(result.items.map((item) => item.id)).toEqual(["read-newer", "unread-overdue", "unread-review"]);
    expect(result.items[0]?.readAt).toBeNull();
    expect(result.unreadCount).toBe(3);
    expect(result.total).toBe(3);
    expect(result.items.some((item) => item.id === "other-shop")).toBe(false);
  });

  it("only exposes order links for existing same-shop orders and preserves dangling notification history", async () => {
    await database.insert(products).values([
      { id: "product-main", shopId: "shop-main", code: "MAIN", slug: "main", nameFi: "Mansikka", nameEn: "Strawberry", availableFrom: "2026-01-01", availableThrough: "2026-12-31" },
      { id: "product-other", shopId: "shop-other", code: "OTHER", slug: "other", nameFi: "Mansikka", nameEn: "Strawberry", availableFrom: "2026-01-01", availableThrough: "2026-12-31" },
    ]);
    await database.insert(packages).values([
      { id: "package-main", shopId: "shop-main", productId: "product-main", labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 },
      { id: "package-other", shopId: "shop-other", productId: "product-other", labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 },
    ]);
    await database.insert(orders).values([
      {
        id: "order-valid", shopId: "shop-main", publicReference: "R-VALID", idempotencyKey: "valid-order-key",
        productId: "product-main", packageId: "package-main", productNameFi: "Mansikka", productNameEn: "Strawberry",
        packageLabelFi: "1 l", packageLabelEn: "1 l", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000,
        fulfillmentDate: "2026-08-23", fulfillmentMethod: "PICKUP", customerName: "Valid Customer", locale: "fi",
        createdAt: "2026-08-23T12:00:00.000Z", updatedAt: "2026-08-23T12:00:00.000Z",
      },
      {
        id: "order-other-shop", shopId: "shop-other", publicReference: "R-OTHER", idempotencyKey: "other-order-key",
        productId: "product-other", packageId: "package-other", productNameFi: "Mansikka", productNameEn: "Strawberry",
        packageLabelFi: "1 l", packageLabelEn: "1 l", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000,
        fulfillmentDate: "2026-08-23", fulfillmentMethod: "PICKUP", customerName: "Other Customer", locale: "fi",
        createdAt: "2026-08-23T12:00:00.000Z", updatedAt: "2026-08-23T12:00:00.000Z",
      },
    ]);
    await database.insert(notifications).values([
      { id: "valid-order-notification", shopId: "shop-main", eventKey: "valid-order-notification", category: "NEW_ORDER", title: "Valid order", body: "Order exists", orderId: "order-valid", createdAt: "2026-08-23T12:00:00.000Z" },
      { id: "dangling-order-notification", shopId: "shop-main", eventKey: "dangling-order-notification", category: "NEW_ORDER", title: "Deleted order", body: "Order is unavailable", orderId: "order-missing", createdAt: "2026-08-23T12:01:00.000Z" },
      { id: "other-shop-order-notification", shopId: "shop-main", eventKey: "other-shop-order-notification", category: "NEW_ORDER", title: "Other shop order", body: "Must not resolve cross-shop", orderId: "order-other-shop", createdAt: "2026-08-23T12:02:00.000Z" },
      { id: "read-dangling-order-notification", shopId: "shop-main", eventKey: "read-dangling-order-notification", category: "NEW_ORDER", title: "Deleted read order", body: "Read order is unavailable", orderId: "read-order-missing", createdAt: "2026-08-23T12:03:00.000Z" },
    ]);

    const history = await listNotifications(database, { state: "ALL" }, { canReadOrders: true });
    const historyById = new Map(history.items.map((item) => [item.id, item]));

    expect(historyById.get("valid-order-notification")).toMatchObject({
      relatedOrderState: "AVAILABLE",
      deepLink: "/admin/orders/order-valid",
    });
    expect(historyById.get("dangling-order-notification")).toMatchObject({
      relatedOrderState: "UNAVAILABLE",
      deepLink: null,
    });
    expect(historyById.get("other-shop-order-notification")).toMatchObject({
      relatedOrderState: "UNAVAILABLE",
      deepLink: null,
    });
    expect(historyById.has("dangling-order-notification")).toBe(true);
    expect(historyById.has("read-dangling-order-notification")).toBe(true);

    expect(historyById.get("valid-order-notification")!.order).toEqual({ publicReference: "R-VALID", customerName: "Valid Customer", status: "NEW", productNameEn: "Strawberry", productNameFi: "Mansikka", volumeMl: 1000 });
    expect(historyById.get("dangling-order-notification")!.order).toBeNull();
    expect(historyById.get("other-shop-order-notification")!.order).toBeNull();
    // The customer is in the order, not in the text of the notification.
    expect((await listNotifications(database, { state: "UNREAD", query: "valid cust" }, { canReadOrders: true }))).toMatchObject({ total: 1, matchingUnreadCount: 1, allCount: 7, items: [{ id: "valid-order-notification" }] });
    expect((await listNotifications(database, { state: "ALL", query: "other cust" }, { canReadOrders: true })).total).toBe(0);
    expect((await listNotifications(database, { state: "ALL", query: "valid cust" })).total).toBe(0);

    const unread = await listNotifications(database, { state: "UNREAD" }, { canReadOrders: true });
    const read = await listNotifications(database, { state: "READ" }, { canReadOrders: true });
    expect(unread.items.map((item) => item.id)).toEqual(expect.arrayContaining(["valid-order-notification"]));
    expect(unread.items.some((item) => item.relatedOrderState === "UNAVAILABLE")).toBe(false);
    expect(unread.unreadCount).toBe(4);
    expect(read.items).toEqual([]);
    expect(read.total).toBe(0);

    const navigationContext = { actor: { id: "admin", role: "ADMIN" as const, shopId: "shop-main" }, shop: { id: "shop-main" } };
    await expect(getAdminNavigationSummary(database, navigationContext, { orders: true, notifications: true, reviews: true, duplicates: false, endingCustomers: false, products: false, pickers: false, purchases: false, waitingList: false, inbox: false })).resolves.toMatchObject({
      unreadCount: 4,
    });

    const orderReader = await provisionAuthenticatedTestUser(database, {
      shopId: "shop-main",
      email: "order-reader@example.com",
      password: "Notification-test-123!",
      role: "ADMIN",
    });
    const listResponse = await getNotifications(new Request("http://localhost/api/admin/notifications?state=UNREAD", {
      headers: { cookie: orderReader.headers.get("cookie")! },
    }));
    const list = await listResponse.json();
    expect(listResponse.status).toBe(200);
    expect(list.data.items.map((item: { id: string }) => item.id)).not.toContain("dangling-order-notification");

    const withoutOrderAccess = await listNotifications(database, { state: "ALL" });
    expect(withoutOrderAccess.items.find((item) => item.id === "valid-order-notification")).toMatchObject({
      relatedOrderState: "UNKNOWN",
      deepLink: null,
    });

    expect(withoutOrderAccess.items.every(({ order }) => order === null)).toBe(true);

    expect((await markFilteredNotificationsRead(database, { query: "valid cust" }, "manager@example.fi", false)).count).toBe(0);
    expect((await markFilteredNotificationsRead(database, { query: "valid cust" }, "manager@example.fi", true)).count).toBe(1);
    const marked = await markFilteredNotificationsRead(database, { state: "ALL", category: "NEW_ORDER" }, "manager@example.fi", true);
    expect(marked.count).toBe(1);
    expect(await database.query.notificationReads.findFirst({ where: and(eq(notificationReads.notificationId, "valid-order-notification"), eq(notificationReads.userId, testActorId)) })).toBeDefined();
    expect(await database.query.notificationReads.findFirst({ where: and(eq(notificationReads.notificationId, "read-newer"), eq(notificationReads.userId, testActorId)) })).toBeDefined();
    await expect(markNotificationReadState(database, "dangling-order-notification", true, "manager@example.fi", true)).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
  });

  it("says of a new order that its customer must still be chosen, until somebody did (#921)", async () => {
    await database.insert(products).values({ id: "product-main", shopId: "shop-main", code: "MAIN", slug: "main", nameFi: "Mansikka", nameEn: "Strawberry", availableFrom: "2026-01-01", availableThrough: "2026-12-31" });
    await database.insert(packages).values({ id: "package-main", shopId: "shop-main", productId: "product-main", labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
    await database.insert(orders).values({
      id: "order-unclear", shopId: "shop-main", publicReference: "R-UNCLEAR", idempotencyKey: "unclear-order-key",
      productId: "product-main", packageId: "package-main", productNameFi: "Mansikka", productNameEn: "Strawberry",
      packageLabelFi: "1 l", packageLabelEn: "1 l", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000,
      fulfillmentDate: "2026-08-23", fulfillmentMethod: "PICKUP", customerName: "Aino Virtanen", locale: "fi",
      createdAt: "2026-08-23T12:00:00.000Z", updatedAt: "2026-08-23T12:00:00.000Z",
    });
    await database.insert(orderCustomerIdentityReviews).values({ id: "review-unclear", shopId: "shop-main", orderId: "order-unclear", reason: "ANOTHER_NAME", candidateIdsJson: "[]", createdAt: "2026-08-23T12:00:00.000Z" });
    await database.insert(notifications).values({ id: "unclear-notification", shopId: "shop-main", eventKey: "unclear-notification", category: "NEW_ORDER", title: "New order", body: "Order R-UNCLEAR is waiting for review.", orderId: "order-unclear", createdAt: "2026-08-23T12:00:00.000Z" });
    const listed = async () => (await listNotifications(database, { state: "ALL" }, { canReadOrders: true })).items.find(({ id }) => id === "unclear-notification")!;

    expect((await listed()).order).toMatchObject({ needsCustomer: true });

    // A cancelled order needs no customer any more, although nobody answered.
    await database.update(orders).set({ status: "CANCELLED" }).where(eq(orders.id, "order-unclear"));
    expect((await listed()).order).not.toHaveProperty("needsCustomer");

    await database.update(orders).set({ status: "NEW" }).where(eq(orders.id, "order-unclear"));
    await database.update(orderCustomerIdentityReviews).set({ status: "RESOLVED" }).where(eq(orderCustomerIdentityReviews.id, "review-unclear"));
    expect((await listed()).order).not.toHaveProperty("needsCustomer");
  });

  it("does not resolve related-order existence for notification readers without orders.read", async () => {
    await database.insert(notifications).values({
      id: "restricted-order-notification",
      shopId: "shop-main",
      eventKey: "restricted-order-notification",
      category: "NEW_ORDER",
      title: "Restricted order",
      body: "Order detail access is restricted",
      orderId: "private-order-id",
      createdAt: "2026-08-23T12:00:00.000Z",
    });
    const request = await provisionAuthenticatedTestUser(database, {
      shopId: "shop-main",
      email: "limited-notification-reader@example.com",
      password: "Notification-test-123!",
      role: "STAFF",
      id: "limited-notification-reader",
    });
    await database.insert(userPermissions).values({
      id: "deny-order-read",
      shopId: "shop-main",
      userId: "limited-notification-reader",
      permission: "orders.read",
      granted: false,
      updatedAt: "2026-08-23T12:00:00.000Z",
    });

    const response = await getNotifications(new Request("http://localhost/api/admin/notifications?state=ALL", {
      headers: { cookie: request.headers.get("cookie")! },
    }));
    const body = await response.json();
    const item = body.data.items.find((row: { id: string }) => row.id === "restricted-order-notification");

    expect(response.status).toBe(200);
    expect(item).toMatchObject({ relatedOrderState: "UNKNOWN", deepLink: null });
  });

  it("filters retained history by state, category, and search", async () => {
    await markNotificationReadState(database, "read-newer", true, "staff@example.fi");
    const read = await listNotifications(database, { state: "READ" });
    const review = await listNotifications(database, { state: "ALL", category: "READY_REVIEW" });
    const search = await listNotifications(database, { state: "ALL", query: "feedback" });

    expect(read.items.map((item) => item.id)).toEqual(["read-newer"]);
    expect(review.items.map((item) => item.id)).toEqual(["unread-review"]);
    expect(search.items.map((item) => item.id)).toEqual(["unread-review"]);
  });

  it("normalizes and bounds notification filters consistently across domain list and bulk reads", async () => {
    const category = "C".repeat(NOTIFICATION_FILTER_LIMITS.maxCategoryLength);
    const query = "Q".repeat(NOTIFICATION_FILTER_LIMITS.maxQueryLength);
    await database.insert(notifications).values({
      id: "filter-boundary",
      shopId: "shop-main",
      eventKey: "filter-boundary",
      category,
      title: query,
      body: "Boundary filter target",
      createdAt: "2026-08-24T12:00:00.000Z",
    });

    const listed = await listNotifications(database, {
      state: "UNREAD",
      category: `  ${category}  `,
      query: `  ${query}  `,
    });
    expect(listed.items.map((item) => item.id)).toEqual(["filter-boundary"]);

    const marked = await markFilteredNotificationsRead(database, {
      state: "UNREAD",
      category: `  ${category}  `,
      query: `  ${query}  `,
    }, "staff@example.fi");
    expect(marked.count).toBe(1);
    const audit = await database.query.auditEntries.findFirst({ where: eq(auditEntries.action, "notification.filtered_set_marked_read") });
    expect(JSON.parse(audit?.detailsJson ?? "{}")).toMatchObject({
      count: 1,
      filters: { state: "UNREAD", category },
      searched: true,
    });

    await expect(listNotifications(database, { state: "ALL", category: `${category}x` })).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    await expect(listNotifications(database, { state: "ALL", query: `${query}x` })).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    await expect(markFilteredNotificationsRead(database, { state: "UNREAD", category: `${category}x` }, "staff@example.fi")).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    await expect(markFilteredNotificationsRead(database, { state: "UNREAD", query: `${query}x` }, "staff@example.fi")).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
  });

  it("answers neither a signed-out person nor one without the permission, and marks nothing (#961)", async () => {
    await database.insert(notifications).values({ id: "kept-unread", shopId: "shop-main", category: "NEW_ORDER", eventKey: "kept-unread", title: "New order", body: "Order waits", createdAt: "2026-12-28T10:00:00.000Z" });
    const refused = await provisionAuthenticatedTestUser(database, { id: "no-notifications", shopId: "shop-main", role: "CONTENT_CREATOR", email: "content@example.com", password: "Disposable-test-password-349!" });
    const url = "http://localhost/api/admin/notifications";
    const markAll = JSON.stringify({ action: "mark-filtered-read", filters: { state: "UNREAD" } });
    for (const [headers, status] of [[new Headers(), 401], [refused.headers, 403]] as const) {
      const posting = new Headers(headers);
      posting.set("content-type", "application/json");
      const one = { params: Promise.resolve({ id: "kept-unread" }) };
      expect((await getNotifications(new Request(url, { headers }))).status).toBe(status);
      expect((await postNotificationAction(new Request(url, { method: "POST", headers: posting, body: markAll }))).status).toBe(status);
      expect((await markRead(new NextRequest(`${url}/kept-unread/read`, { method: "POST", headers }), one)).status).toBe(status);
      expect((await markUnread(new NextRequest(`${url}/kept-unread/unread`, { method: "POST", headers }), one)).status).toBe(status);
    }
    expect(await database.select().from(notificationReads)).toEqual([]);
  });

  it("takes 25, 50 or 100 rows a page, and refuses another number", async () => {
    const { headers } = await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "page-size@example.com", password: "Notification-test-123!", role: "ADMIN" });
    const get = (pageSize: string) => getNotifications(new Request(`http://localhost/api/admin/notifications?state=ALL&pageSize=${pageSize}`, { headers: { cookie: headers.get("cookie")! } }));
    for (const pageSize of [25, 50, 100]) expect((await (await get(String(pageSize))).json()).data).toMatchObject({ pageSize, allCount: 3 });
    for (const pageSize of ["20", "1000", "many"]) expect((await get(pageSize)).status).toBe(422);
  });

  it("enforces the same notification filter boundaries at the GET and bulk mutation API", async () => {
    const authenticated = await provisionAuthenticatedTestUser(database, {
      shopId: "shop-main", email: "notification-filter-limits@example.com", password: "Notification-test-123!", role: "ADMIN",
    });
    const cookie = authenticated.headers.get("cookie")!;
    const category = "C".repeat(NOTIFICATION_FILTER_LIMITS.maxCategoryLength);
    const query = "Q".repeat(NOTIFICATION_FILTER_LIMITS.maxQueryLength);
    await database.insert(notifications).values({
      id: "api-filter-boundary",
      shopId: "shop-main",
      eventKey: "api-filter-boundary",
      category,
      title: query,
      body: "API boundary filter target",
      createdAt: "2026-08-24T12:00:00.000Z",
    });
    const listUrl = new URL("http://localhost/api/admin/notifications");
    listUrl.searchParams.set("state", "unread");
    listUrl.searchParams.set("category", `  ${category}  `);
    listUrl.searchParams.set("q", `  ${query}  `);

    const listed = await getNotifications(new Request(listUrl, { headers: { cookie } }));
    const listedBody = await listed.json();
    expect(listed.status).toBe(200);
    expect(listedBody.data.items.map((item: { id: string }) => item.id)).toEqual(["api-filter-boundary"]);

    const markResponse = await postNotificationAction(new Request("http://localhost/api/admin/notifications", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        action: "mark-filtered-read",
        filters: { state: "unread", category: `  ${category}  `, query: `  ${query}  ` },
      }),
    }));
    expect(markResponse.status).toBe(200);
    expect((await markResponse.json()).data).toEqual({ count: 1 });

    const auditsBefore = await database.select().from(auditEntries);
    const overLimitGetCases = [
      { params: { q: `${query}x` }, field: "query" },
      { params: { category: `${category}x` }, field: "category" },
      { params: { state: "ARCHIVED" }, field: "state" },
    ];
    for (const testCase of overLimitGetCases) {
      const url = new URL("http://localhost/api/admin/notifications");
      url.searchParams.set("state", "UNREAD");
      for (const [key, value] of Object.entries(testCase.params)) url.searchParams.set(key, value);
      const response = await getNotifications(new Request(url, { headers: { cookie } }));
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        code: "VALIDATION_ERROR",
        fieldErrors: { [testCase.field]: expect.any(String) },
        correlationId: expect.any(String),
      });
    }

    const overLimitPostFilters = [
      { filters: { state: "UNREAD", query: `${query}x` }, field: "filters.query" },
      { filters: { state: "UNREAD", category: `${category}x` }, field: "filters.category" },
      { filters: { state: "ARCHIVED" }, field: "filters.state" },
    ];
    for (const testCase of overLimitPostFilters) {
      const response = await postNotificationAction(new Request("http://localhost/api/admin/notifications", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ action: "mark-filtered-read", filters: testCase.filters }),
      }));
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        code: "VALIDATION_ERROR",
        fieldErrors: { [testCase.field]: expect.any(String) },
        correlationId: expect.any(String),
      });
    }
    expect(await database.select().from(auditEntries)).toEqual(auditsBefore);
  });

  it("treats search percent, underscore, and backslash characters as literals", async () => {
    await database.insert(notifications).values(searchFixtureRows());

    for (const { query, expectedIds } of searchCases()) {
      const result = await listNotifications(database, { state: "ALL", query });

      expect(result.items.map((item) => item.id).sort()).toEqual([...expectedIds].sort());
      expect(result.total).toBe(expectedIds.length);
      expect(result.matchingUnreadCount).toBe(expectedIds.length);
    }
  });

  it("applies the same literal search matching to filtered bulk mark-read", async () => {
    await database.insert(notifications).values(searchFixtureRows());

    for (const { query, expectedIds } of searchCases()) {
      await database.delete(notificationReads).where(eq(notificationReads.shopId, "shop-main"));

      const listed = await listNotifications(database, { state: "UNREAD", query });
      expect(listed.items.map((item) => item.id).sort()).toEqual([...expectedIds].sort());

      const marked = await markFilteredNotificationsRead(database, { state: "UNREAD", query }, "staff@example.fi");
      expect(marked.count).toBe(expectedIds.length);

      const rows = await database
        .select({ notificationId: notificationReads.notificationId })
        .from(notificationReads)
        .where(and(eq(notificationReads.shopId, "shop-main"), eq(notificationReads.userId, testActorId)));
      expect(rows.map((row) => row.notificationId).sort()).toEqual([...expectedIds].sort());
    }
  });

  it("marks one notification read or unread and audits both changes", async () => {
    const markedRead = await markNotificationReadState(database, "unread-review", true, "manager@example.fi");
    const markedUnread = await markNotificationReadState(database, "unread-review", false, "manager@example.fi");

    const events = await database.select().from(auditEntries);
    expect(markedRead.readAt).not.toBeNull();
    expect(markedUnread.readAt).toBeNull();
    expect(events.map((event) => event.action)).toEqual(expect.arrayContaining(["notification.marked_read", "notification.marked_unread"]));
    const readEvent = events.find((event) => event.action === "notification.marked_read");
    const unreadEvent = events.find((event) => event.action === "notification.marked_unread");
    expect(JSON.parse(readEvent?.detailsJson ?? "{}")).toEqual({ userId: testActorId, before: { readAt: null }, after: { readAt: markedRead.readAt } });
    expect(JSON.parse(unreadEvent?.detailsJson ?? "{}")).toEqual({ userId: testActorId, before: { readAt: markedRead.readAt }, after: { readAt: null } });
    expect(await database.select().from(notificationReads)).toEqual([]);
  });

  it("[ALERT-02] Anna reads an alert: it is still unread for Matti", async () => {
    const firstRead = await markNotificationReadStateForActor(database, "unread-review", true, "first@example.fi", testActorId);
    const firstInbox = await queryNotifications(database, { state: "UNREAD" }, { actorId: testActorId });
    const secondInbox = await queryNotifications(database, { state: "UNREAD" }, { actorId: otherActorId });

    expect(firstRead.readAt).not.toBeNull();
    expect(firstInbox.items.map((item) => item.id)).not.toContain("unread-review");
    expect(secondInbox.items.map((item) => item.id)).toContain("unread-review");
    expect(secondInbox.unreadCount).toBe(3);

    await markNotificationReadStateForActor(database, "unread-review", true, "second@example.fi", otherActorId);
    await markNotificationReadStateForActor(database, "unread-review", false, "first@example.fi", testActorId);
    expect((await queryNotifications(database, { state: "UNREAD" }, { actorId: testActorId })).items.map((item) => item.id)).toContain("unread-review");
    expect((await queryNotifications(database, { state: "UNREAD" }, { actorId: otherActorId })).items.map((item) => item.id)).not.toContain("unread-review");
    expect((await database.select().from(notificationReads).where(eq(notificationReads.notificationId, "unread-review"))).map((row) => row.userId)).toEqual([otherActorId]);

    const bulk = await markFilteredNotificationsReadForActor(database, { state: "ALL" }, "first@example.fi", testActorId);
    expect(bulk.count).toBe(3);
    expect((await queryNotifications(database, { state: "UNREAD" }, { actorId: testActorId })).unreadCount).toBe(0);
    expect((await queryNotifications(database, { state: "UNREAD" }, { actorId: otherActorId })).unreadCount).toBe(2);
  });

  it("treats repeated read-state mutations as no-ops without rewriting readAt or auditing", async () => {
    const firstRead = await markNotificationReadState(database, "unread-review", true, "manager@example.fi");
    const auditsAfterRead = await database.select().from(auditEntries);

    const repeatedRead = await markNotificationReadState(database, "unread-review", true, "manager@example.fi");
    expect(repeatedRead.readAt).toBe(firstRead.readAt);
    expect(await database.select().from(auditEntries)).toEqual(auditsAfterRead);

    const repeatedUnread = await markNotificationReadState(database, "unread-overdue", false, "manager@example.fi");
    expect(repeatedUnread.readAt).toBeNull();
    expect(await database.select().from(auditEntries)).toEqual(auditsAfterRead);
  });

  it("rejects a stale read-state mutation after a concurrent change without writing state or audit", async () => {
    const originalTransaction = database.transaction.bind(database);
    let injectedConcurrentChange = false;
    database.transaction = (async (callback: (tx: Parameters<Parameters<Database["transaction"]>[0]>[0]) => Promise<unknown>) => {
      return originalTransaction(async (tx) => {
        const notificationReadsQuery = tx.query.notificationReads;
        const wrappedQuery = new Proxy(tx.query, {
          get(target, property, receiver) {
            if (property !== "notificationReads") return Reflect.get(target, property, receiver);
            return new Proxy(notificationReadsQuery, {
              get(queryTarget, queryProperty, queryReceiver) {
                if (queryProperty !== "findFirst") return Reflect.get(queryTarget, queryProperty, queryReceiver);
                return async (...args: unknown[]) => {
                  const result = await (queryTarget.findFirst as (...values: unknown[]) => Promise<unknown>)(...args);
                  if (!injectedConcurrentChange && !result) {
                    injectedConcurrentChange = true;
                    await tx.insert(notificationReads).values({
                      id: "concurrent-notification-read",
                      shopId: "shop-main",
                      notificationId: "unread-review",
                      userId: testActorId,
                      readAt: "2026-12-17T00:00:00.000Z",
                    });
                  }
                  return result;
                };
              },
            });
          },
        });
        const proxiedTx = new Proxy(tx, {
          get(target, property, receiver) {
            if (property === "query") return wrappedQuery;
            return Reflect.get(target, property, receiver);
          },
        });
        return callback(proxiedTx);
      });
    }) as typeof database.transaction;

    try {
      const auditsBefore = await database.select().from(auditEntries);
      await expect(markNotificationReadState(database, "unread-review", true, "manager@example.fi")).rejects.toMatchObject({
        code: "CONFLICT",
        status: 409,
      });
      expect(injectedConcurrentChange).toBe(true);
      expect(await database.query.notificationReads.findFirst({ where: eq(notificationReads.notificationId, "unread-review") })).toBeUndefined();
      expect(await database.select().from(auditEntries)).toEqual(auditsBefore);
    } finally {
      database.transaction = originalTransaction;
    }
  });

  it("rejects competing write contention across two database connections and serializes once committed", async () => {
    const competitorClient = createClient({ url: databaseUrl });
    const competitor = drizzle(competitorClient, { schema });
    const retryClient = createClient({ url: databaseUrl });
    const retryConnection = drizzle(retryClient, { schema });
    const originalTransaction = database.transaction.bind(database);
    let releaseFirst: () => void = () => {};
    const firstTransactionGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let markFirstReadObserved: () => void = () => {};
    const firstReadObserved = new Promise<void>((resolve) => {
      markFirstReadObserved = resolve;
    });
    let pausedFirstTransaction = false;

    database.transaction = (async (callback: (tx: Parameters<Parameters<Database["transaction"]>[0]>[0]) => Promise<unknown>) => {
      return originalTransaction(async (tx) => {
        const notificationsQuery = tx.query.notifications;
        const wrappedQuery = new Proxy(tx.query, {
          get(target, property, receiver) {
            if (property !== "notifications") return Reflect.get(target, property, receiver);
            return new Proxy(notificationsQuery, {
              get(queryTarget, queryProperty, queryReceiver) {
                if (queryProperty !== "findFirst") return Reflect.get(queryTarget, queryProperty, queryReceiver);
                return async (...args: unknown[]) => {
                  const result = await (queryTarget.findFirst as (...values: unknown[]) => Promise<unknown>)(...args);
                  if (!pausedFirstTransaction) {
                    pausedFirstTransaction = true;
                    markFirstReadObserved();
                    await firstTransactionGate;
                  }
                  return result;
                };
              },
            });
          },
        });
        const proxiedTx = new Proxy(tx, {
          get(target, property, receiver) {
            if (property === "query") return wrappedQuery;
            return Reflect.get(target, property, receiver);
          },
        });
        return callback(proxiedTx);
      });
    }) as typeof database.transaction;

    try {
      const firstPromise = markNotificationReadState(database, "unread-review", true, "first@example.fi");
      await firstReadObserved;

      const competitorPromise = markNotificationReadState(competitor, "unread-review", false, "second@example.fi");
      await expect(competitorPromise).rejects.toThrow(/database is locked/i);

      releaseFirst();
      const first = await firstPromise;
      expect(first.readAt).not.toBeNull();

      const second = await markNotificationReadState(retryConnection, "unread-review", false, "second@example.fi");
      expect(second.readAt).toBeNull();

      const events = await database.select().from(auditEntries);
      const readEvent = events.find((event) => event.action === "notification.marked_read");
      const unreadEvent = events.find((event) => event.action === "notification.marked_unread");
      expect(JSON.parse(readEvent?.detailsJson ?? "{}")).toEqual({ userId: testActorId, before: { readAt: null }, after: { readAt: first.readAt } });
      expect(JSON.parse(unreadEvent?.detailsJson ?? "{}")).toEqual({ userId: testActorId, before: { readAt: first.readAt }, after: { readAt: null } });
    } finally {
      releaseFirst();
      database.transaction = originalTransaction;
      competitorClient.close();
      retryClient.close();
    }
  });

  it("rolls back single-notification read and unread changes when audit insertion fails", async () => {
    const faultClient = createClient({ url: databaseUrl });
    const createAuditFailureTrigger = () => faultClient.execute(`CREATE TRIGGER fail_notification_audit BEFORE INSERT ON audit_entries
      WHEN NEW.entity_type = 'notification' AND NEW.action IN ('notification.marked_read', 'notification.marked_unread')
      BEGIN SELECT RAISE(ABORT, 'notification audit failure'); END`);
    try {
      await createAuditFailureTrigger();
      const before = await database.query.notifications.findFirst({ where: eq(notifications.id, "unread-review") });
      const auditsBefore = await database.select().from(auditEntries);

      await expect(markNotificationReadState(database, "unread-review", true, "manager@example.fi")).rejects.toThrow();
      expect(await database.query.notifications.findFirst({ where: eq(notifications.id, "unread-review") })).toEqual(before);
      expect(await database.select().from(auditEntries)).toEqual(auditsBefore);

      await faultClient.execute("DROP TRIGGER fail_notification_audit");
      await markNotificationReadState(database, "unread-review", true, "manager@example.fi");
      const readRow = await database.query.notificationReads.findFirst({ where: eq(notificationReads.notificationId, "unread-review") });
      expect(readRow?.readAt).not.toBeNull();

      await createAuditFailureTrigger();
      const auditsBeforeUnread = await database.select().from(auditEntries);
      await expect(markNotificationReadState(database, "unread-review", false, "manager@example.fi")).rejects.toThrow();
      expect(await database.query.notificationReads.findFirst({ where: eq(notificationReads.notificationId, "unread-review") })).toEqual(readRow);
      expect(await database.select().from(auditEntries)).toEqual(auditsBeforeUnread);
    } finally {
      await faultClient.close();
    }
  });

  it("rolls back filtered mark-read when audit insertion fails", async () => {
    const faultClient = createClient({ url: databaseUrl });
    try {
      await faultClient.execute(`CREATE TRIGGER fail_filtered_notification_audit BEFORE INSERT ON audit_entries
        WHEN NEW.action = 'notification.filtered_set_marked_read'
        BEGIN SELECT RAISE(ABORT, 'filtered notification audit failure'); END`);
      const rowsBefore = await database.select().from(notifications);
      const readRowsBefore = await database.select().from(notificationReads);
      const auditsBefore = await database.select().from(auditEntries);

      await expect(markFilteredNotificationsRead(database, { state: "UNREAD", category: "READY_REVIEW" }, "staff@example.fi")).rejects.toThrow();
      expect(await database.select().from(notifications)).toEqual(rowsBefore);
      expect(await database.select().from(notificationReads)).toEqual(readRowsBefore);
      expect(await database.select().from(auditEntries)).toEqual(auditsBefore);
    } finally {
      await faultClient.close();
    }
  });

  it("returns NOT_FOUND for missing and foreign-shop notification ids without writing state or audit", async () => {
    const auditsBefore = await database.select().from(auditEntries);

    await expect(markNotificationReadState(database, "missing-id", true, "manager@example.fi")).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
    await expect(markNotificationReadState(database, "other-shop", true, "manager@example.fi")).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });

    expect(await database.query.notificationReads.findFirst({ where: eq(notificationReads.notificationId, "other-shop") })).toBeUndefined();
    expect(await database.select().from(auditEntries)).toEqual(auditsBefore);

    const authenticated = await provisionAuthenticatedTestUser(database, {
      shopId: "shop-main", email: "notification-isolation@example.com", password: "Notification-test-123!", role: "ADMIN",
    });
    const response = await markRead(
      new NextRequest("http://localhost/api/admin/notifications/other-shop/read", {
        method: "POST", headers: { cookie: authenticated.headers.get("cookie")! },
      }),
      { params: Promise.resolve({ id: "other-shop" }) },
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "NOT_FOUND" });
  });

  it("marks only the filtered unread set and records one audit summary", async () => {
    const result = await markFilteredNotificationsRead(database, { state: "UNREAD", category: "READY_REVIEW" }, "staff@example.fi");
    const reads = await database.select().from(notificationReads).where(eq(notificationReads.shopId, "shop-main"));
    const event = await database.query.auditEntries.findFirst({ where: eq(auditEntries.action, "notification.filtered_set_marked_read") });

    expect(result.count).toBe(1);
    expect(reads.find((row) => row.notificationId === "unread-review")?.readAt).not.toBeNull();
    expect(reads.some((row) => row.notificationId === "unread-overdue")).toBe(false);
    expect(JSON.parse(event?.detailsJson ?? "{}")).toMatchObject({ count: 1, filters: { category: "READY_REVIEW" } });
  });

  it("batches bulk mark-read for large notification histories and writes one audit summary", async () => {
    const historySize = 6_554;
    const rows = Array.from({ length: historySize }, (_, index) => ({
      id: `bulk-history-${index}`,
      shopId: "shop-main",
      eventKey: `bulk-history-${index}`,
      category: "NEW_ORDER",
      title: "Historical notification",
      body: "Unread for this staff member",
      createdAt: "2026-08-23T12:00:00.000Z",
    }));
    for (let offset = 0; offset < rows.length; offset += 100) {
      await database.insert(notifications).values(rows.slice(offset, offset + 100));
    }

    const expectedCount = historySize + 3;
    const result = await markFilteredNotificationsRead(database, { state: "UNREAD" }, "staff@example.fi");
    const reads = await database.select().from(notificationReads).where(eq(notificationReads.shopId, "shop-main"));
    const audits = await database.select().from(auditEntries).where(eq(auditEntries.action, "notification.filtered_set_marked_read"));

    expect(result.count).toBe(expectedCount);
    expect(reads).toHaveLength(expectedCount);
    expect(audits).toHaveLength(1);
    expect(JSON.parse(audits[0]!.detailsJson)).toMatchObject({ count: expectedCount, userId: testActorId });
  });

  it("clamps an unread page to the last valid page after its final item is marked read", async () => {
    await database.insert(notifications).values(unreadPadRows(18));

    const pageTwo = await listNotifications(database, { state: "UNREAD", page: 2 });
    expect(pageTwo).toMatchObject({ page: 2, pageSize: 20, total: 21 });
    expect(pageTwo.items.map((item) => item.id)).toEqual(["unread-pad-0"]);

    await markNotificationReadState(database, "unread-pad-0", true, "manager@example.fi");

    const reloaded = await listNotifications(database, { state: "UNREAD", page: 2 });
    expect(reloaded).toMatchObject({ page: 1, total: 20 });
    expect(reloaded.items).toHaveLength(20);
    expect(reloaded.items.map((item) => item.id)).not.toContain("unread-pad-0");
    expect(reloaded.matchingUnreadCount).toBe(20);
    expect(reloaded.unreadCount).toBe(20);
  });

  it("clamps a read page to the last valid page after its final item is marked unread", async () => {
    const rows = readPadRows(21);
    await database.insert(notifications).values(rows);
    await database.insert(notificationReads).values(rows.map((row) => ({
      id: `personal-${row.id}`,
      shopId: row.shopId,
      notificationId: row.id,
      userId: testActorId,
      readAt: "2026-08-22T12:00:00.000Z",
    })));

    const pageTwo = await listNotifications(database, { state: "READ", page: 2 });
    expect(pageTwo).toMatchObject({ page: 2, total: 21 });
    expect(pageTwo.items.map((item) => item.id)).toEqual(["read-pad-0"]);

    await markNotificationReadState(database, "read-pad-0", false, "manager@example.fi");

    const reloaded = await listNotifications(database, { state: "READ", page: 2 });
    expect(reloaded).toMatchObject({ page: 1, total: 20 });
    expect(reloaded.items).toHaveLength(20);
    expect(reloaded.items.map((item) => item.id)).not.toContain("read-pad-0");
  });

  it("clamps to the last page rather than page one when multiple pages remain", async () => {
    await database.insert(notifications).values(unreadPadRows(38));

    const lastPage = await listNotifications(database, { state: "UNREAD", page: 3 });
    expect(lastPage).toMatchObject({ page: 3, total: 41 });
    expect(lastPage.items.map((item) => item.id)).toEqual(["unread-pad-0"]);

    await markNotificationReadState(database, "unread-pad-0", true, "manager@example.fi");

    const reloaded = await listNotifications(database, { state: "UNREAD", page: 3 });
    expect(reloaded).toMatchObject({ page: 2, total: 40 });
    expect(reloaded.items).toHaveLength(20);
    expect(reloaded.items.map((item) => item.id)).not.toContain("unread-pad-0");
  });

  it("clamps pages beyond the last page for non-empty and empty result sets", async () => {
    const beyondLastPage = await listNotifications(database, { state: "ALL", page: 9 });
    expect(beyondLastPage).toMatchObject({ page: 1, total: 3 });
    expect(beyondLastPage.items).toHaveLength(3);

    const empty = await listNotifications(database, { state: "ALL", query: "no-such-notification", page: 4 });
    expect(empty).toMatchObject({ page: 1, total: 0 });
    expect(empty.items).toEqual([]);
  });

  it("returns the corrected page from the notifications API after the final item leaves the filter", async () => {
    await database.insert(notifications).values(unreadPadRows(18));
    const authenticated = await provisionAuthenticatedTestUser(database, {
      shopId: "shop-main", email: "notification-pagination@example.com", password: "Notification-test-123!", role: "ADMIN",
    });
    const cookie = authenticated.headers.get("cookie")!;
    const requestPage = () => getNotifications(new Request("http://localhost/api/admin/notifications?state=UNREAD&page=2", {
      headers: { cookie },
    }));

    const first = await (await requestPage()).json();
    expect(first.data).toMatchObject({ page: 2, total: 21 });
    const target = first.data.items[0].id as string;

    const mutation = await markRead(
      new NextRequest(`http://localhost/api/admin/notifications/${target}/read`, {
        method: "POST", headers: { cookie },
      }),
      { params: Promise.resolve({ id: target }) },
    );
    expect(mutation.status).toBe(200);

    const second = await (await requestPage()).json();
    expect(second.data).toMatchObject({ page: 1, total: 20 });
    expect(second.data.items).toHaveLength(20);
    expect(second.data.items.map((item: { id: string }) => item.id)).not.toContain(target);
  });
});

function searchFixtureRows() {
  return [
    { id: "search-percent", shopId: "shop-main", eventKey: "search-percent", category: "NEW_ORDER", title: "Capacity 50% full", body: "Percent marker", createdAt: "2026-08-24T10:00:00.000Z" },
    { id: "search-underscore", shopId: "shop-main", eventKey: "search-underscore", category: "NEW_ORDER", title: "Status_code", body: "Underscore marker", createdAt: "2026-08-24T10:01:00.000Z" },
    { id: "search-backslash", shopId: "shop-main", eventKey: "search-backslash", category: "NEW_ORDER", title: "Path C:\\temp", body: "Backslash marker", createdAt: "2026-08-24T10:02:00.000Z" },
    { id: "search-combined", shopId: "shop-main", eventKey: "search-combined", category: "NEW_ORDER", title: "Combined 50%_off\\path", body: "Combined markers", createdAt: "2026-08-24T10:03:00.000Z" },
    { id: "search-body", shopId: "shop-main", eventKey: "search-body", category: "NEW_ORDER", title: "Body match only", body: "Body has 25%_and\\slash", createdAt: "2026-08-24T10:04:00.000Z" },
    { id: "search-ordinary", shopId: "shop-main", eventKey: "search-ordinary", category: "NEW_ORDER", title: "Ordinary notice", body: "Plain words only", createdAt: "2026-08-24T10:05:00.000Z" },
  ];
}

function searchCases() {
  return [
    { query: "50%", expectedIds: ["search-percent", "search-combined"] },
    { query: "_", expectedIds: ["search-underscore", "search-combined", "search-body"] },
    { query: "\\", expectedIds: ["search-backslash", "search-combined", "search-body"] },
    { query: "50%_off\\path", expectedIds: ["search-combined"] },
    { query: "25%", expectedIds: ["search-body"] },
    { query: "ordinary", expectedIds: ["search-ordinary"] },
  ];
}

function unreadPadRows(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `unread-pad-${index}`,
    shopId: "shop-main",
    eventKey: `unread-pad-${index}`,
    category: "NEW_ORDER",
    title: `Unread padding ${index}`,
    body: "Padding notification",
    createdAt: `2026-08-22T00:${String(index).padStart(2, "0")}:00.000Z`,
  }));
}

function readPadRows(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `read-pad-${index}`,
    shopId: "shop-main",
    eventKey: `read-pad-${index}`,
    category: "NEW_ORDER",
    title: `Read padding ${index}`,
    body: "Padding notification",
    createdAt: `2026-08-22T00:${String(index).padStart(2, "0")}:00.000Z`,
  }));
}
