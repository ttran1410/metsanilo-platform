import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { PUT as putAccess } from "@/app/api/admin/users/[id]/access/route";
import { PATCH as patchUser } from "@/app/api/admin/users/[id]/route";
import { GET as getUsers, POST as postUser } from "@/app/api/admin/users/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, authSessions, authUsers, shops, userPermissions, users } from "@/db/schema";
import { revokeAllUserSessions, touchBetterAuthSession } from "@/lib/auth-integration";
import { resetEnvForTests } from "@/lib/env";
import { defaultPermissionsForRole, type Permission, type Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #958: what the Users screen reads and saves.
const SHOP = "shop-main";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-users-api-test-"));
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
  for (const id of [SHOP, "shop-other"]) await database.insert(shops).values({ id, slug: id, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  admin = await signIn("admin", "ADMIN");
  await signIn("pekka", "STAFF");
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function signIn(id: string, role: Role) {
  const session = await provisionAuthenticatedTestUser(database, { id, shopId: SHOP, role, email: `${id}@example.test`, password: "Disposable-test-password-958!" });
  return session.headers.get("cookie")!;
}
async function addForeignUser() {
  const now = new Date();
  await database.insert(users).values({ id: "foreign", shopId: "shop-other", email: "foreign@example.test", displayName: "Foreign", role: "STAFF", createdAt: now.toISOString() });
  await database.insert(authUsers).values({ id: "foreign", name: "Foreign", email: "foreign@example.test", emailVerified: false, createdAt: now, updatedAt: now });
}
const request = (path: string, method: string, cookie: string, body?: unknown) => new Request(`http://localhost/api/admin/${path}`, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
async function answer(response: Promise<Response>) {
  const result = await response;
  return { status: result.status, ...(await result.json()) };
}
const byId = (id: string) => ({ params: Promise.resolve({ id }) });
const save = (id: string, body: unknown, cookie = admin) => answer(putAccess(request(`users/${id}/access`, "PUT", cookie, body), byId(id)));
const access = (role: Role, permissions: Permission[], expected: { role: Role; permissions: string[] } = { role: "STAFF", permissions: STAFF }) => ({ role, permissions, expected });
const setOverride = (userId: string, permission: string, granted: boolean) => database.insert(userPermissions).values({ id: `${userId}-${permission}`, shopId: SHOP, userId, permission, granted, updatedAt: "2026-01-01T00:00:00.000Z" });
const overrides = async (userId: string) => Object.fromEntries((await database.select().from(userPermissions).where(eq(userPermissions.userId, userId))).map((row) => [row.permission, row.granted]));
const sessions = (userId: string) => database.select().from(authSessions).where(eq(authSessions.userId, userId));
const roleOf = async (id: string) => (await database.query.users.findFirst({ where: eq(users.id, id) }))!.role;
const audits = async (id: string) => (await database.select().from(auditEntries).where(eq(auditEntries.entityId, id)).orderBy(asc(auditEntries.action)))
  .map((entry) => ({ action: entry.action, actor: entry.actor, ...JSON.parse(entry.detailsJson) }));

describe("users list", () => {
  it("counts everybody in the shop, whatever is filtered or searched", async () => {
    await signIn("liisa", "MANAGER");
    await addForeignUser();
    await database.update(users).set({ active: false }).where(eq(users.id, "pekka"));
    for (const query of ["page=1", "q=liisa", "status=suspended", "role=ADMIN&pageSize=1", "q=nobody"]) {
      expect((await answer(getUsers(request(`users?${query}`, "GET", admin)))).data.counts, query).toEqual({ all: 3, active: 2, suspended: 1 });
    }
  });

  it("keeps when a person was last seen from the sign-in on, after they sign out too, written at most every five minutes", async () => {
    const lastSeen = async () => (await answer(getUsers(request("users?q=pekka", "GET", admin)))).data.items[0].lastSeenAt;
    const [session] = await sessions("pekka");
    const at = (minutes: number) => new Date(session.createdAt.getTime() + minutes * 60_000);
    expect(await lastSeen()).toBe(at(0).toISOString());
    await touchBetterAuthSession(database, session.id, "pekka", at(4.9));
    expect(await lastSeen()).toBe(at(0).toISOString());
    await touchBetterAuthSession(database, session.id, "pekka", at(5));
    expect(await lastSeen()).toBe(at(5).toISOString());
    await revokeAllUserSessions(database, "pekka");
    await touchBetterAuthSession(database, session.id, "pekka", at(20));
    expect(await lastSeen()).toBe(at(5).toISOString());
  });
});

describe("adding a user", () => {
  it("names who has the email already, but nobody from another shop", async () => {
    await addForeignUser();
    const add = (email: string) => answer(postUser(request("users", "POST", admin, { email, displayName: "Kaisa", role: "STAFF" })));
    const taken = await add("Pekka@example.test");
    expect(taken).toMatchObject({ status: 409, code: "CONFLICT", detail: { displayName: "pekka@example.test" } });
    const foreign = await add("foreign@example.test");
    expect(foreign).toMatchObject({ status: 409, code: "CONFLICT" });
    expect(JSON.stringify(foreign)).not.toContain("Foreign");
  });
});

describe("saving a role and permissions together", () => {
  it("stores only the differences from the new role, signs the person out and audits each", async () => {
    const wanted = [...without(defaultPermissionsForRole("CONTENT_CREATOR"), "theme.manage"), "orders.read" as const];
    const result = await save("pekka", access("CONTENT_CREATOR", wanted));
    expect(result.status).toBe(200);
    expect(result.data.user.role).toBe("CONTENT_CREATOR");
    expect(result.data.permissions.toSorted()).toEqual(wanted.toSorted());
    expect(result.data.customOverrides).toEqual({ granted: ["orders.read"], revoked: ["theme.manage"] });
    expect(await overrides("pekka")).toEqual({ "orders.read": true, "theme.manage": false });
    expect(await sessions("pekka")).toHaveLength(0);
    expect(await sessions("admin")).toHaveLength(1);
    expect(await audits("pekka")).toEqual([
      { action: "user.permission_granted", actor: "admin@example.test", permission: "orders.read" },
      { action: "user.permission_revoked", actor: "admin@example.test", permission: "theme.manage" },
      { action: "user.role_updated", actor: "admin@example.test", fromRole: "STAFF", toRole: "CONTENT_CREATOR", removedInheritedPermissions: [] },
    ]);
  });

  it("removes a difference that is taken back and leaves the others alone", async () => {
    const changed = [...without(STAFF, "orders.create"), "orders.refund" as const];
    await save("pekka", access("STAFF", changed));
    const kept = await database.query.userPermissions.findFirst({ where: eq(userPermissions.permission, "orders.refund") });
    const result = await save("pekka", access("STAFF", [...STAFF, "orders.refund"], { role: "STAFF", permissions: changed }));
    expect(result.status).toBe(200);
    expect(await database.select().from(userPermissions)).toEqual([kept]);
  });

  it("does not sign anybody out when nothing changed", async () => {
    expect((await save("pekka", access("STAFF", STAFF.toReversed()))).status).toBe(200);
    expect(await sessions("pekka")).toHaveLength(1);
    expect(await audits("pekka")).toEqual([]);
  });

  it("saves nothing when one part fails", async () => {
    await database.run(sql`CREATE TRIGGER reject_audit BEFORE INSERT ON audit_entries WHEN NEW.action = 'user.permission_revoked' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);
    expect((await save("pekka", access("CONTENT_CREATOR", without(defaultPermissionsForRole("CONTENT_CREATOR"), "theme.manage")))).status).toBe(500);
    expect(await roleOf("pekka")).toBe("STAFF");
    expect(await overrides("pekka")).toEqual({});
    expect(await sessions("pekka")).toHaveLength(1);
  });

  it("refuses a page that shows an older role or older permissions", async () => {
    await setOverride("pekka", "orders.refund", true);
    const seen = [...STAFF, "orders.refund"];
    for (const expected of [{ role: "STAFF" as const, permissions: STAFF }, { role: "MANAGER" as const, permissions: seen }, { role: "STAFF" as const, permissions: [...STAFF, "orders.gone"] }]) {
      expect(await save("pekka", access("STAFF", without(STAFF, "orders.create"), expected))).toMatchObject({ status: 409, code: "STALE_VERSION" });
    }
    expect(await overrides("pekka")).toEqual({ "orders.refund": true });
    expect(await sessions("pekka")).toHaveLength(1);
  });

  it("asks an admin to look at an unexplained difference before the role changes", async () => {
    await setOverride("pekka", "orders.refund", true);
    const body = access("CONTENT_CREATOR", [...defaultPermissionsForRole("CONTENT_CREATOR"), "orders.refund"], { role: "STAFF", permissions: [...STAFF, "orders.refund"] });
    const refused = await save("pekka", body);
    expect(refused).toMatchObject({ status: 409, code: "PERMISSION_REVIEW_REQUIRED", detail: { fromRole: "STAFF", rows: [{ permission: "orders.refund", granted: true }] } });
    expect(await roleOf("pekka")).toBe("STAFF");
    expect((await save("pekka", { ...body, permissionReview: refused.detail })).status).toBe(200);
    expect(await overrides("pekka")).toEqual({ "orders.refund": true });
  });

  it("remembers a chosen difference, so the next role change needs no review", async () => {
    await save("pekka", access("STAFF", [...STAFF, "orders.refund"]));
    expect((await answer(patchUser(request("users/pekka", "PATCH", admin, { action: "role", role: "CONTENT_CREATOR" }), byId("pekka")))).status).toBe(200);
    expect(await overrides("pekka")).toEqual({ "orders.refund": true });
  });

  it("keeps the rank rules", async () => {
    const manager = await signIn("liisa", "MANAGER");
    await signIn("matti", "MANAGER");
    await addForeignUser();
    const all = defaultPermissionsForRole("ADMIN");
    const managers = defaultPermissionsForRole("MANAGER");
    const asManager = { role: "MANAGER" as const, permissions: managers };
    const refusals: Array<[string, Parameters<typeof save>, number]> = [
      ["manager promotes to manager", ["pekka", access("MANAGER", managers), manager], 403],
      ["manager changes another manager", ["matti", access("MANAGER", without(managers, "orders.read"), asManager), manager], 403],
      ["manager changes an admin", ["admin", access("STAFF", STAFF, { role: "ADMIN", permissions: all }), manager], 403],
      ["own permissions", ["liisa", access("MANAGER", without(managers, "orders.read"), asManager), manager], 403],
      ["admin with fewer rights", ["pekka", access("ADMIN", without(all, "audit.read"))], 403],
      ["another shop", ["foreign", access("STAFF", [])], 404],
    ];
    for (const [name, parameters, status] of refusals) expect((await save(...parameters)).status, name).toBe(status);
    expect((await save("pekka", access("CONTENT_CREATOR", defaultPermissionsForRole("CONTENT_CREATOR")), manager)).status).toBe(200);
    expect((await save("pekka", access("ADMIN", all, { role: "CONTENT_CREATOR", permissions: defaultPermissionsForRole("CONTENT_CREATOR") }))).data.permissions).toEqual(all);
  });

  it("needs a session, the permissions and complete input", async () => {
    const body = access("STAFF", without(STAFF, "orders.create"));
    expect((await save("pekka", body, "")).status).toBe(401);
    const staff = await signIn("sanna", "STAFF");
    expect((await save("pekka", body, staff)).status).toBe(403);
    // Permissions only: the role needs shop_users.manage as well.
    await setOverride("sanna", "shop_permissions.assign", true);
    expect((await save("pekka", access("CONTENT_CREATOR", defaultPermissionsForRole("CONTENT_CREATOR")), staff)).status).toBe(403);
    for (const wrong of ["{", {}, { ...body, expected: undefined }, { ...body, role: "OWNER" }, { ...body, permissions: ["orders.everything"] }]) {
      expect([400, 422]).toContain((await save("pekka", wrong)).status);
    }
    expect(await roleOf("pekka")).toBe("STAFF");
    expect((await save("pekka", body, staff)).status).toBe(200);
  });
});
