import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { shops, userPermissions, users } from "@/db/schema";
import { resetAdminUserPassword, toggleUserActive, updateUserProfileAndRole } from "@/domain/admin-user-actions";
import { userTargetActions } from "@/domain/user-target-rules";
import { resetEnvForTests } from "@/lib/env";
import { defaultPermissionsForRole, type Role } from "@/lib/permissions";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-user-target-"));
let database: Database;
let close = () => {};

const accounts: Array<{ id: string; role: Role }> = [
  { id: "admin", role: "ADMIN" },
  { id: "manager", role: "MANAGER" },
  { id: "manager-2", role: "MANAGER" },
  { id: "staff", role: "STAFF" },
  { id: "staff-2", role: "STAFF" },
  { id: "creator", role: "CONTENT_CREATOR" },
];

async function resetUsers() {
  await database.delete(userPermissions);
  await database.delete(users);
  await database.insert(users).values(accounts.map(({ id, role }) => ({
    id, shopId: "shop-main", username: `${id}@example.com`, email: `${id}@example.com`, displayName: id, role, active: true, mustChangePassword: false, createdAt: new Date().toISOString(),
  })));
  // Who gives a role has all its rights (USR-11), so only the two people decide here.
  await database.insert(userPermissions).values(defaultPermissionsForRole("CONTENT_CREATOR").map((permission) => ({ id: permission, shopId: "shop-main", userId: "staff", permission, granted: true, updatedAt: new Date().toISOString() })));
}

/** Runs a domain action and reports whether it was refused for authorization; other failures (missing credentials, review needed) are not refusals. */
async function refused(action: () => Promise<unknown>) {
  try {
    await action();
    return false;
  } catch (error) {
    return (error as { code?: string }).code === "FORBIDDEN";
  }
}

beforeAll(async () => {
  const url = `file:${join(directory, "rules.db")}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  close = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({
    id: "shop-main", slug: "main", nameFi: "Testikauppa", nameEn: "Test shop", timezone: "Europe/Helsinki", active: true,
    pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00",
  });
});
afterAll(() => {
  close();
  rmSync(directory, { recursive: true, force: true });
});

describe("user target actions mirror the domain (#604 B3)", () => {
  // Users with shop_users.manage: ADMIN, MANAGER, and a STAFF member granted it.
  const actors = accounts.filter(({ id }) => ["admin", "manager", "staff"].includes(id));
  const cases = actors.flatMap((actor) => accounts.map((target) => [actor, target] as const));

  it.each(cases)("%o acting on %o", async (actor, target) => {
    const expected = userTargetActions(actor, target);
    const context = { actor: { ...actor, shopId: "shop-main", email: `${actor.id}@example.com`, displayName: actor.id, username: actor.id, active: true }, shop: { id: "shop-main" } } as Parameters<typeof toggleUserActive>[1];

    await resetUsers();
    expect(await refused(() => updateUserProfileAndRole(database, context, { userId: target.id, displayName: `${target.id} renamed` })), "edit name").toBe(!expected.canEditName);
    await resetUsers();
    const otherRole: Role = target.role === "STAFF" ? "CONTENT_CREATOR" : "STAFF";
    expect(await refused(() => updateUserProfileAndRole(database, context, { userId: target.id, role: otherRole })), "change role").toBe(!expected.canChangeRole);
    await resetUsers();
    expect(await refused(() => toggleUserActive(database, context, { userId: target.id, active: false })), "suspend").toBe(!expected.canSetActive);
    await resetUsers();
    expect(await refused(() => resetAdminUserPassword(database, context, target.id)), "reset password").toBe(!expected.canResetPassword);
  });

  it("hides every action a manager can't take on an admin or another manager, but lets them rename themselves", () => {
    const manager = { id: "manager", role: "MANAGER" as const };
    expect(userTargetActions(manager, { id: "admin", role: "ADMIN" })).toEqual({ canEditName: false, canChangeRole: false, canSetActive: false, canResetPassword: false });
    expect(userTargetActions(manager, { id: "manager-2", role: "MANAGER" })).toEqual({ canEditName: false, canChangeRole: false, canSetActive: false, canResetPassword: false });
    expect(userTargetActions(manager, manager)).toEqual({ canEditName: true, canChangeRole: false, canSetActive: false, canResetPassword: false });
    expect(userTargetActions(manager, { id: "staff", role: "STAFF" })).toEqual({ canEditName: true, canChangeRole: true, canSetActive: true, canResetPassword: true });
  });
});
