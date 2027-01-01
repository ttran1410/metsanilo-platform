import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getAudit } from "@/app/api/admin/audit/route";
import { GET as getCustomers } from "@/app/api/admin/customers/route";
import { GET as getMedia, POST as postMedia } from "@/app/api/admin/media/route";
import { GET as getOrder } from "@/app/api/admin/orders/[id]/route";
import { POST as postStatus } from "@/app/api/admin/orders/[id]/status/route";
import { GET as getOrders } from "@/app/api/admin/orders/route";
import { GET as getReviews, PATCH as patchReview, POST as postReview } from "@/app/api/admin/reviews/route";
import { PUT as putAccess } from "@/app/api/admin/users/[id]/access/route";
import { POST as postPassword } from "@/app/api/admin/users/[id]/password/route";
import { PATCH as patchUser } from "@/app/api/admin/users/[id]/route";
import { POST as postUser } from "@/app/api/admin/users/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { authAccounts, authSessions, orders, packages, products, shops, userPermissions, users } from "@/db/schema";
import { currentUser } from "@/domain/access";
import { touchBetterAuthSession } from "@/lib/auth-integration";
import { createBetterAuthInstance } from "@/lib/better-auth";
import { resetEnvForTests } from "@/lib/env";
import { defaultPermissionsForRole, type Permission, type Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

// The rules about users that the owner approved (#1485, #1488, #1492). Older tests in `tests/` prove the others and carry their IDs.
const SHOP = "shop-main";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-users-rules-"));
let database: Database;
let closeDatabase = () => {};
let count = 0;
let admin = "";

const STAFF = defaultPermissionsForRole("STAFF");
const without = (permissions: Permission[], ...removed: Permission[]) => permissions.filter((permission) => !removed.includes(permission));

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
  admin = await signIn("admin", "ADMIN");
  await signIn("pekka", "STAFF");
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function signIn(id: string, role: Role) {
  const session = await provisionAuthenticatedTestUser(database, { id, shopId: SHOP, role, email: `${id}@example.test`, password: "Disposable-test-password-958!" });
  return session.headers.get("cookie")!;
}
const request = (path: string, method: string, cookie: string, body?: unknown) => new Request(`http://localhost/api/admin/${path}`, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
async function answer(response: Promise<Response>) {
  const result = await response;
  return { status: result.status, ...(await result.json()) };
}
const byId = (id: string) => ({ params: Promise.resolve({ id }) });
const save = (id: string, body: unknown, cookie = admin) => answer(putAccess(request(`users/${id}/access`, "PUT", cookie, body), byId(id)));
const access = (role: Role, permissions: Permission[], expected: { role: Role; permissions: string[] } = { role: "STAFF", permissions: STAFF }) => ({ role, permissions, expected });
const overrides = async (userId: string) => Object.fromEntries((await database.select().from(userPermissions).where(eq(userPermissions.userId, userId))).map((row) => [row.permission, row.granted]));
const sessions = (userId: string) => database.select().from(authSessions).where(eq(authSessions.userId, userId));

describe("users and their rights", () => {
  const change = (id: string, command: object, cookie: string) => answer(patchUser(request(`users/${id}`, "PATCH", cookie, command), byId(id)));
  const newPassword = (id: string, cookie: string) => answer(postPassword(request(`users/${id}/password`, "POST", cookie), byId(id)));
  const person = async (id: string) => {
    const { role, active, displayName, mustChangePassword } = (await database.query.users.findFirst({ where: eq(users.id, id) }))!;
    return { role, active, displayName, mustChangePassword, overrides: await overrides(id), signedIn: (await sessions(id)).length };
  };

  it.each(["of a new person", "after a reset"])("[USR-01] A first password works for 24 hours: %s", async (which) => {
    const { user: { id, email }, ...made } = (await answer(postUser(request("users", "POST", admin, { email: "new-worker@example.test", displayName: "New Worker", role: "STAFF" })))).data;
    const { temporaryPassword } = which === "after a reset" ? (await newPassword(id, admin)).data : made;
    const { temporaryPasswordIssuedAt } = (await database.query.users.findFirst({ where: eq(users.id, id) }))!;
    const tryAfter = async (minutes: number) => {
      const now = () => new Date(Date.parse(temporaryPasswordIssuedAt!) + minutes * 60_000);
      const response = await createBetterAuthInstance({ database, now }).handler(new Request("http://localhost:3000/api/auth/better/sign-in/email", {
        method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" }, body: JSON.stringify({ email, password: temporaryPassword, rememberMe: false }),
      }));
      return [response.status, (await response.json()).code];
    };
    expect(await tryAfter(24 * 60 - 1)).toEqual([200, undefined]);
    expect(await tryAfter(24 * 60)).toEqual([401, "TEMPORARY_PASSWORD_EXPIRED"]);
  });

  it.each(["ADMIN", "MANAGER"] as const)("[USR-04] A manager cannot change an admin or another manager: %s", async (role) => {
    const manager = await signIn("liisa", "MANAGER");
    await signIn("matti", role);
    const before = await person("matti");
    const rights = defaultPermissionsForRole(role);
    const refused = [
      await change("matti", { action: "update", displayName: "Somebody Else" }, manager),
      await change("matti", { action: "role", role: "STAFF" }, manager),
      await change("matti", { action: "active", active: false }, manager),
      await change("matti", { action: "revoke_sessions" }, manager),
      await change("matti", { action: "reset_permissions" }, manager),
      await newPassword("matti", manager),
      await save("matti", access("STAFF", STAFF, { role, permissions: rights }), manager),
    ];
    for (const result of refused) expect(result).toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(await person("matti")).toEqual(before);
    // The same steps work on a worker, so nothing else refuses them.
    expect((await newPassword("pekka", manager)).status).toBe(200);
    expect((await change("pekka", { action: "active", active: false }, manager)).status).toBe(200);
  });

  it.each(["ADMIN", "MANAGER"] as const)("[USR-05] Nobody can change their own role or suspend themselves: %s", async (role) => {
    const cookie = await signIn("liisa", role);
    const before = await person("liisa");
    const refused = [
      await change("liisa", { action: "role", role: "STAFF" }, cookie),
      await change("liisa", { action: "update", role: "STAFF" }, cookie),
      await change("liisa", { action: "active", active: false }, cookie),
      await save("liisa", access("STAFF", STAFF, { role, permissions: defaultPermissionsForRole(role) }), cookie),
    ];
    for (const result of refused) expect(result).toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(await person("liisa")).toEqual(before);
  });

  it.each<[string, () => Promise<{ status: number }>]>([
    ["a new role", () => save("sanna", access("CONTENT_CREATOR", defaultPermissionsForRole("CONTENT_CREATOR")))],
    ["a new role from somebody who may not change rights", () => change("sanna", { action: "role", role: "CONTENT_CREATOR" }, admin)],
    ["one right more", () => save("sanna", access("STAFF", [...STAFF, "orders.refund"]))],
    ["one right less", () => save("sanna", access("STAFF", without(STAFF, "orders.create")))],
    ["the rights of the role again", () => change("sanna", { action: "reset_permissions" }, admin)],
  ])("[USR-06] A new role or new rights sign the person out: %s", async (_change, saveIt) => {
    const cookie = await signIn("sanna", "STAFF");
    const open = async () => (await answer(getOrders(request("orders", "GET", cookie)))).status;
    expect(await open()).toBe(200);
    expect((await saveIt()).status).toBe(200);
    expect(await open()).toBe(401);
  });

  it("[USR-08] A content creator can work with photos and reviews, but cannot see orders or customers", async () => {
    await addOrder("first");
    const cookie = await signIn("venla", "CONTENT_CREATOR");
    const review = await answer(postReview(request("reviews", "POST", cookie, { displayName: "Aino", rating: 5, originalText: "Good berries, thank you.", acknowledgementSource: "PHONE" })));
    expect(review.status).toBe(201);
    const { items } = (await answer(getReviews(request("reviews?page=1", "GET", cookie)))).data;
    expect(items).toHaveLength(1);
    const published = await answer(patchReview(request("reviews", "PATCH", cookie, { action: "moderate", id: items[0].id, expectedUpdatedAt: items[0].updatedAt, status: "APPROVED" })));
    expect(published).toMatchObject({ status: 200 });
    expect((await answer(getMedia(request("media?productId=berry", "GET", cookie)))).status).toBe(200);
    // An empty form: it may send photos, and this one is missing.
    const upload = new Request("http://localhost/api/admin/media", { method: "POST", headers: { cookie }, body: new FormData() });
    expect(await answer(postMedia(upload))).toMatchObject({ status: 422, code: "VALIDATION_ERROR" });

    for (const closed of [getOrders(request("orders", "GET", cookie)), getOrder(request("orders/first", "GET", cookie), byId("first")), getCustomers(request("customers", "GET", cookie))]) {
      expect(await answer(closed)).toMatchObject({ status: 403, code: "FORBIDDEN" });
    }
  });

  it("[USR-09] After 60 minutes without use, a person must sign in again. After 8 hours, always", async () => {
    const start = async (id: string) => {
      const cookie = await signIn(id, "STAFF");
      const [session] = await sessions(id);
      const after = (minutes: number) => new Date(session!.createdAt.getTime() + minutes * 60_000);
      return {
        use: (minutes: number) => touchBetterAuthSession(database, session!.id, id, after(minutes)),
        visit: (minutes: number) => currentUser(database, new Request("http://localhost:3000/admin", { headers: { cookie } }), after(minutes)),
      };
    };
    const signedOut = { code: "UNAUTHORIZED", status: 401 };

    const quiet = await start("quiet");
    await expect(quiet.visit(59)).resolves.toMatchObject({ id: "quiet" });
    await expect(quiet.visit(60)).rejects.toMatchObject(signedOut);

    const busy = await start("busy");
    for (let minutes = 50; minutes < 8 * 60; minutes += 50) await busy.use(minutes);
    // The last use was half an hour before, so only the 8 hours can end it.
    await expect(busy.visit(8 * 60 - 1)).resolves.toMatchObject({ id: "busy" });
    await expect(busy.visit(8 * 60)).rejects.toMatchObject(signedOut);
  });

  /** Signed in with other rights than the role has. */
  async function signInWith(id: string, role: Role, granted: boolean, permissions: Permission[]) {
    const cookie = await signIn(id, role);
    for (const permission of permissions) await database.insert(userPermissions).values({ id: `${id}-${permission}`, shopId: SHOP, userId: id, permission, granted, updatedAt: new Date().toISOString() });
    return cookie;
  }
  const managerWithout = (...removed: Permission[]) => signInWith("liisa", "MANAGER", false, removed);

  it.each<[string, Permission[], (liisa: string) => Promise<{ status: number }>]>([
    ["one right", [], (liisa) => save("pekka", access("STAFF", [...STAFF, "orders.delete"]), liisa)],
    ["one right among others that she has", [], (liisa) => save("pekka", access("STAFF", [...STAFF, "orders.refund", "audit.export"]), liisa)],
    ["a new account", ["orders.create"], (liisa) => answer(postUser(request("users", "POST", liisa, { email: "new-worker@example.test", displayName: "New Worker", role: "STAFF" })))],
    ["a new role", ["theme.manage"], (liisa) => change("pekka", { action: "role", role: "CONTENT_CREATOR" }, liisa)],
    ["a new role with its rights", ["theme.manage"], (liisa) => save("pekka", access("CONTENT_CREATOR", defaultPermissionsForRole("CONTENT_CREATOR")), liisa)],
    ["the rights of the role again", ["orders.create"], async (liisa) => {
      expect((await save("pekka", access("STAFF", without(STAFF, "orders.create")))).status).toBe(200);
      return change("pekka", { action: "reset_permissions" }, liisa);
    }],
  ])("[USR-11] Nobody can give a right that they do not have themselves: %s", async (_way, removed, give) => {
    const liisa = await managerWithout(...removed);
    expect(await give(liisa)).toMatchObject({ status: 403, code: "FORBIDDEN", message: expect.stringContaining("You cannot give a permission that you do not have") });
    const { role, overrides: saved } = await person("pekka");
    expect(role).toBe("STAFF");
    expect(Object.values(saved)).not.toContain(true);
    expect(await database.query.users.findFirst({ where: eq(users.email, "new-worker@example.test") })).toBeUndefined();
  });

  it("holds the same for a worker who may manage users", async () => {
    const helper = await signInWith("sanna", "STAFF", true, ["shop_users.manage", "shop_permissions.assign", "orders.refund"]);
    const refused = [
      await save("pekka", access("STAFF", [...STAFF, "orders.delete"]), helper),
      await change("pekka", { action: "role", role: "CONTENT_CREATOR" }, helper),
      await answer(postUser(request("users", "POST", helper, { email: "new-worker@example.test", displayName: "New Worker", role: "CONTENT_CREATOR" }))),
    ];
    for (const result of refused) expect(result).toMatchObject({ status: 403, message: expect.stringContaining("You cannot give a permission that you do not have") });
    expect((await save("pekka", access("STAFF", [...STAFF, "orders.refund"]), helper)).status).toBe(200);
  });

  it("does not let a manager who has every right make an admin", async () => {
    const liisa = await signInWith("liisa", "MANAGER", true, ["orders.delete", "audit.export"]);
    const refused = [
      await answer(postUser(request("users", "POST", liisa, { email: "new-worker@example.test", displayName: "New Worker", role: "ADMIN" }))),
      await change("pekka", { action: "role", role: "ADMIN" }, liisa),
      await save("pekka", access("ADMIN", defaultPermissionsForRole("ADMIN")), liisa),
    ];
    for (const result of refused) expect(result).toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(await person("pekka")).toMatchObject({ role: "STAFF" });
  });

  it("lets a manager change a person who has a right that the manager lacks, and take that right away", async () => {
    const liisa = await managerWithout();
    const more: Permission[] = [...STAFF, "orders.delete"];
    expect((await save("pekka", access("STAFF", more))).status).toBe(200);
    expect((await save("pekka", access("STAFF", [...more, "orders.refund"], { role: "STAFF", permissions: more }), liisa)).status).toBe(200);
    expect(await overrides("pekka")).toEqual({ "orders.delete": true, "orders.refund": true });
    expect((await save("pekka", access("STAFF", STAFF, { role: "STAFF", permissions: [...more, "orders.refund"] }), liisa)).status).toBe(200);
    expect(await overrides("pekka")).toEqual({});
    // Once it is gone, the manager cannot bring it back.
    expect((await save("pekka", access("STAFF", more), liisa)).status).toBe(403);
  });

  it("[USR-12] Only an admin can change a manager", async () => {
    await signIn("matti", "MANAGER");
    const rights = defaultPermissionsForRole("MANAGER");
    const helper = await signInWith("sanna", "STAFF", true, ["shop_users.read", "shop_users.manage", "shop_users.password_reset", "shop_permissions.assign"]);
    const before = await person("matti");
    const steps = (cookie: string) => [
      () => change("matti", { action: "update", displayName: "Somebody Else" }, cookie),
      () => change("matti", { action: "revoke_sessions" }, cookie),
      () => change("matti", { action: "reset_permissions" }, cookie),
      () => newPassword("matti", cookie),
      () => save("matti", access("MANAGER", without(rights, "orders.refund"), { role: "MANAGER", permissions: rights }), cookie),
      () => change("matti", { action: "active", active: false }, cookie),
      () => change("matti", { action: "role", role: "STAFF" }, cookie),
    ];
    for (const step of steps(helper)) expect(await step()).toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(await person("matti")).toEqual(before);
    // The helper may do the same with a worker, so nothing else refuses it.
    expect((await newPassword("pekka", helper)).status).toBe(200);
    for (const step of steps(admin)) expect((await step()).status).toBe(200);
  });

  const helper = () => signInWith("sanna", "STAFF", true, ["shop_users.password_reset"]);
  it.each<[string, () => Promise<string>, () => Promise<string>]>([
    ["a manager", () => managerWithout(), () => signInWith("matti", "STAFF", true, ["orders.delete"])],
    ["a worker", helper, () => signInWith("matti", "STAFF", true, ["orders.delete"])],
    ["a worker, for a role with other rights", helper, () => signIn("matti", "CONTENT_CREATOR")],
  ])("[USR-13] Nobody can give a new password to a person who has more rights than they have: %s", async (_who, start, startOther) => {
    const cookie = await start();
    const other = await startOther();
    const before = await person("matti");
    const passwords = () => database.select({ password: authAccounts.password }).from(authAccounts).where(eq(authAccounts.userId, "matti"));
    const password = await passwords();
    expect(await newPassword("matti", cookie)).toMatchObject({ status: 403, code: "FORBIDDEN", message: expect.stringContaining("may do more than you") });
    expect(await person("matti")).toEqual(before);
    expect(await passwords()).toEqual(password);
    expect((await answer(getReviews(request("reviews?page=1", "GET", other)))).status).toBe(200);
    // With the same rights or fewer it works, and an admin always can.
    expect((await newPassword("pekka", cookie)).status).toBe(200);
    expect((await newPassword("matti", admin)).status).toBe(200);
  });

  it("[LNK-30] A worker is suspended: the orders they handled stay, and the history still shows their name", async () => {
    await addOrder("first");
    const pekka = await signIn("worker", "STAFF");
    await database.update(users).set({ displayName: "Pekka Mäkinen" }).where(eq(users.id, "worker"));
    expect((await answer(postStatus(request("orders/first/status", "POST", pekka, { status: "PICKING", expectedVersion: 1 }), byId("first")))).status).toBe(200);
    expect((await change("worker", { action: "active", active: false }, admin)).status).toBe(200);

    const { data } = await answer(getOrder(request("orders/first", "GET", admin), byId("first")));
    expect(data.order).toMatchObject({ id: "first", status: "PICKING" });
    expect(data.audit).toContainEqual(expect.objectContaining({ action: "order.status_changed", actorName: "Pekka Mäkinen" }));
    const history = await answer(getAudit(request("audit?dateRange=all&q=R-FIRST", "GET", admin)));
    expect(history.data.items).toContainEqual(expect.objectContaining({ action: "order.status_changed", actorInfo: expect.objectContaining({ name: "Pekka Mäkinen" }) }));
  });

  async function addOrder(id: string) {
    const now = new Date().toISOString();
    await database.insert(products).values({ id: "berry", shopId: SHOP, code: "BERRY", slug: "berry", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2099-01-01", availableThrough: "2099-12-31", active: true });
    await database.insert(packages).values({ id: "box", shopId: SHOP, productId: "berry", labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 3500, active: true });
    await database.insert(orders).values({
      id, shopId: SHOP, publicReference: `R-${id.toUpperCase()}`, idempotencyKey: id, productId: "berry", packageId: "box", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "5 litraa", packageLabelEn: "5 litres",
      quantity: 1, volumeMl: 5000, itemSubtotalCents: 3500, fulfillmentDate: "2099-08-13", fulfillmentMethod: "PICKUP", customerName: "Anna Aalto", mobile: "+358405550101", locale: "fi", status: "CONFIRMED", createdAt: now, updatedAt: now,
    });
  }
});
