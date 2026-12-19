import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabase, type Database } from "@/db/client";
import { auditEntries, authUsers, shops, userPermissions, users } from "@/db/schema";
import { createUser, executeAdminUserCommand, updateUserPermission, updateUserProfileAndRole } from "@/domain/admin-user-actions";
import { hasUserPermission } from "@/domain/access";

const SHOP_ID = "shop-main";
const migrationsFolder = join(process.cwd(), "drizzle");
const testDirectories: string[] = [];

describe("Identity & Access Review Hardening Tests", () => {
  let database: Database;

  beforeEach(async () => {
    const directory = mkdtempSync(join(tmpdir(), "metsanilo-identity-review-"));
    testDirectories.push(directory);
    database = createDatabase(`file:${join(directory, "test.db")}`);
    await migrate(database, { migrationsFolder });
    await database.insert(shops).values({
      id: SHOP_ID,
      slug: "main",
      nameFi: "Pääkauppa",
      nameEn: "Main",
      timezone: "Europe/Helsinki",
      active: true,
      pickupNameFi: "Nouto",
      pickupNameEn: "Pickup",
      pickupAddress: "Test",
      pickupInstructionsFi: "Test",
      pickupInstructionsEn: "Test",
      pickupTime: "20:00",
    });
  });

  afterAll(() => {
    for (const directory of testDirectories) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("derives role defaults without persisting grants that survive demotion or reset", async () => {
    const context = { actor: { id: "admin", role: "ADMIN" as const, shopId: SHOP_ID, displayName: "Admin" }, shop: { id: SHOP_ID } };
    const user = await createUser(database, context, { email: "demote@example.test", displayName: "Manager", role: "MANAGER", password: "ValidPassword123!" });
    expect(await database.select().from(userPermissions)).toHaveLength(0);
    await updateUserPermission(database, context, { userId: user.id, permission: "orders.read", granted: false });
    await updateUserPermission(database, context, { userId: user.id, permission: "orders.read", granted: true });
    expect(await database.select().from(userPermissions)).toHaveLength(0);
    await updateUserPermission(database, context, { userId: user.id, permission: "orders.delete", granted: true });
    const demoted = await updateUserProfileAndRole(database, context, { userId: user.id, role: "STAFF" });
    expect(await hasUserPermission(database, demoted, "shop_users.manage")).toBe(false);
    expect(await hasUserPermission(database, demoted, "orders.delete")).toBe(true);
    await database.insert(userPermissions).values({ id: "legacy-alias-deny", shopId: SHOP_ID, userId: user.id, permission: "catalog.product.delete_unreferenced", granted: false, updatedAt: user.createdAt });
    expect(await hasUserPermission(database, demoted, "catalog.product.delete")).toBe(false);
    await updateUserPermission(database, context, { userId: user.id, permission: "catalog.product.delete", granted: true });
    expect(await hasUserPermission(database, demoted, "catalog.product.delete")).toBe(true);
    await executeAdminUserCommand(database, context, { action: "reset_permissions", userId: user.id });
    expect(await database.select().from(userPermissions)).toHaveLength(0);
    expect(await hasUserPermission(database, demoted, "orders.read")).toBe(true);
    expect(await hasUserPermission(database, demoted, "orders.delete")).toBe(false);
  });

  it.each(["user.created", "user.permissions_reset_to_default"])("reconciles inherited rows proven by %s while preserving deliberate overrides atomically", async (action) => {
    const context = { actor: { id: "admin", role: "ADMIN" as const, shopId: SHOP_ID, displayName: "Admin" }, shop: { id: SHOP_ID } };
    const user = await createUser(database, context, { email: "legacy@example.test", displayName: "Legacy Manager", role: "MANAGER", password: "ValidPassword123!" });
    const timestamp = "2026-01-01T00:00:00.000Z";
    await database.insert(userPermissions).values([
      { id: "inherited", shopId: SHOP_ID, userId: user.id, permission: "shop_users.manage", granted: true, updatedAt: timestamp },
      { id: "deliberate-default", shopId: SHOP_ID, userId: user.id, permission: "reviews.feature", granted: true, updatedAt: timestamp },
      { id: "deliberate-revoke", shopId: SHOP_ID, userId: user.id, permission: "orders.read", granted: false, updatedAt: timestamp },
    ]);
    await database.insert(auditEntries).values([
      { id: "inherited-audit", shopId: SHOP_ID, actor: "admin", action, entityType: "user", entityId: user.id, detailsJson: JSON.stringify({ role: "MANAGER" }), createdAt: timestamp },
      { id: "deliberate-audit", shopId: SHOP_ID, actor: "admin", action: "user.permission_granted", entityType: "user", entityId: user.id, detailsJson: JSON.stringify({ permission: "reviews.feature" }), createdAt: timestamp },
      { id: "revoke-audit", shopId: SHOP_ID, actor: "admin", action: "user.permission_revoked", entityType: "user", entityId: user.id, detailsJson: JSON.stringify({ permission: "orders.read" }), createdAt: timestamp },
    ]);
    await database.run(sql`CREATE TRIGGER reject_role_audit BEFORE INSERT ON audit_entries WHEN NEW.action = 'user.role_updated' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);
    await expect(updateUserProfileAndRole(database, context, { userId: user.id, role: "STAFF" })).rejects.toThrow();
    expect(await database.select().from(userPermissions)).toHaveLength(3);
    expect(await database.query.users.findFirst({ where: eq(users.id, user.id) })).toMatchObject({ role: "MANAGER" });
    await database.run(sql`DROP TRIGGER reject_role_audit`);
    const demoted = await updateUserProfileAndRole(database, context, { userId: user.id, role: "STAFF" });
    expect(await hasUserPermission(database, demoted, "shop_users.manage")).toBe(false);
    expect(await hasUserPermission(database, demoted, "reviews.feature")).toBe(true);
    expect(await hasUserPermission(database, demoted, "orders.read")).toBe(false);
    expect((await database.select().from(userPermissions)).map((row) => row.id).sort()).toEqual(["deliberate-default", "deliberate-revoke"]);
  });

  it("createUser fails with CONFLICT 409 when authUsers already has the email", async () => {
    const email = `conflict-auth-${Date.now()}@example.com`;
    // Insert into authUsers directly
    await database.insert(authUsers).values({
      id: `auth-${Date.now()}`,
      name: "Existing Auth User",
      email,
      emailVerified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const adminContext = {
      actor: { id: "admin-1", role: "ADMIN" as const, shopId: SHOP_ID, displayName: "Admin" },
      shop: { id: SHOP_ID },
    };

    await expect(
      createUser(database, adminContext, {
        email,
        displayName: "New User",
        role: "STAFF",
        password: "ValidPassword123!",
      })
    ).rejects.toThrowError(expect.objectContaining({ code: "CONFLICT", status: 409 }));
  });

  it("updateUserProfileAndRole updates role and displayName atomically in a single transaction", async () => {
    const adminContext = {
      actor: { id: "admin-1", role: "ADMIN" as const, shopId: SHOP_ID, displayName: "Admin" },
      shop: { id: SHOP_ID },
    };

    const user = await createUser(database, adminContext, {
      email: `atomic-user-${Date.now()}@example.com`,
      displayName: "Initial Name",
      role: "STAFF",
      password: "ValidPassword123!",
    });

    // Execute combined update
    const updated = await executeAdminUserCommand(database, adminContext, {
      action: "update",
      userId: user.id,
      displayName: "Updated Name",
      role: "MANAGER",
    });

    if (!("displayName" in updated)) throw new Error("Expected user object");
    expect(updated.displayName).toBe("Updated Name");
    expect(updated.role).toBe("MANAGER");

    // Verify authUsers record was updated
    const authRecord = await database.query.authUsers.findFirst({ where: eq(authUsers.id, user.id) });
    expect(authRecord?.name).toBe("Updated Name");

    // Verify audit entries are present
    const audits = await database
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.shopId, SHOP_ID), eq(auditEntries.entityId, user.id)));

    expect(audits.some((a) => a.action === "user.profile_updated")).toBe(true);
    expect(audits.some((a) => a.action === "user.role_updated")).toBe(true);
  });

  it("validates trimmed profile names before changing either profile or role", async () => {
    const context = {
      actor: { id: "admin-1", role: "ADMIN" as const, shopId: SHOP_ID },
      shop: { id: SHOP_ID },
    };
    const user = await createUser(database, context, {
      email: "profile-name@example.test", displayName: "Initial Name", role: "STAFF", password: "ValidPassword123!",
    });
    const auditsBefore = await database.select().from(auditEntries);

    for (const displayName of ["  ", " A ", "X".repeat(121)]) {
      await expect(executeAdminUserCommand(database, context, {
        action: "update", userId: user.id, displayName, role: "MANAGER",
      })).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
      expect(await database.query.users.findFirst({ where: eq(users.id, user.id) })).toMatchObject({ displayName: "Initial Name", role: "STAFF" });
      expect(await database.query.authUsers.findFirst({ where: eq(authUsers.id, user.id) })).toMatchObject({ name: "Initial Name" });
      expect(await database.select().from(auditEntries)).toEqual(auditsBefore);
    }

    for (const name of ["Li", "X".repeat(120)]) {
      const updated = await updateUserProfileAndRole(database, context, { userId: user.id, displayName: `  ${name}  ` });
      expect(updated).toMatchObject({ displayName: name, role: "STAFF" });
      expect(await database.query.authUsers.findFirst({ where: eq(authUsers.id, user.id) })).toMatchObject({ name });
    }
  });

  it("updateUserPermission performs Idempotent No-Op when requested permission already matches effective/explicit grant", async () => {
    const adminContext = {
      actor: { id: "admin-1", role: "ADMIN" as const, shopId: SHOP_ID, displayName: "Admin" },
      shop: { id: SHOP_ID },
    };

    const user = await createUser(database, adminContext, {
      email: `noop-perm-${Date.now()}@example.com`,
      displayName: "Staff NoOp",
      role: "STAFF",
      password: "ValidPassword123!",
    });

    // Count audits before no-op
    const auditsBefore = await database
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.shopId, SHOP_ID), eq(auditEntries.entityId, user.id)));

    // orders.read is a default granted permission for STAFF
    const result = await updateUserPermission(database, adminContext, {
      userId: user.id,
      permission: "orders.read",
      granted: true,
    });

    expect(result).toEqual({ userId: user.id, permission: "orders.read", granted: true });

    // Audits count should not increase
    const auditsAfter = await database
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.shopId, SHOP_ID), eq(auditEntries.entityId, user.id)));

    expect(auditsAfter.length).toBe(auditsBefore.length);
  });

  it("updateUserProfileAndRole does NOT reset custom permissions when updating role", async () => {
    const adminContext = {
      actor: { id: "admin-1", role: "ADMIN" as const, shopId: SHOP_ID, displayName: "Admin" },
      shop: { id: SHOP_ID },
    };

    const user = await createUser(database, adminContext, {
      email: `custom-perm-role-${Date.now()}@example.com`,
      displayName: "Custom Perm User",
      role: "STAFF",
      password: "ValidPassword123!",
    });

    // Grant custom permission not in STAFF defaults
    await updateUserPermission(database, adminContext, {
      userId: user.id,
      permission: "catalog.product.delete",
      granted: true,
    });

    // Verify custom permission exists
    let grant = await database.query.userPermissions.findFirst({
      where: and(
        eq(userPermissions.userId, user.id),
        eq(userPermissions.shopId, SHOP_ID),
        eq(userPermissions.permission, "catalog.product.delete")
      ),
    });
    expect(grant?.granted).toBe(true);

    // Update role from STAFF to MANAGER
    await updateUserProfileAndRole(database, adminContext, {
      userId: user.id,
      role: "MANAGER",
    });

    // Custom grant must still exist and be true
    grant = await database.query.userPermissions.findFirst({
      where: and(
        eq(userPermissions.userId, user.id),
        eq(userPermissions.shopId, SHOP_ID),
        eq(userPermissions.permission, "catalog.product.delete")
      ),
    });
    expect(grant?.granted).toBe(true);
  });

  it("createUser validates displayName, role, and password strictly in domain", async () => {
    const adminContext = {
      actor: { id: "admin-1", role: "ADMIN" as const, shopId: SHOP_ID, displayName: "Admin" },
      shop: { id: SHOP_ID },
    };

    // Short / whitespace display name
    await expect(
      createUser(database, adminContext, {
        email: `valid-${Date.now()}@example.com`,
        displayName: " ",
        role: "STAFF",
        password: "ValidPassword123!",
      })
    ).rejects.toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR", status: 422 }));

    // Invalid role
    await expect(
      createUser(database, adminContext, {
        email: `valid-${Date.now()}@example.com`,
        displayName: "Valid Name",
        role: "SUPERUSER" as unknown as "STAFF",
        password: "ValidPassword123!",
      })
    ).rejects.toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR", status: 422 }));

    // Weak password
    await expect(
      createUser(database, adminContext, {
        email: `valid-${Date.now()}@example.com`,
        displayName: "Valid Name",
        role: "STAFF",
        password: "short",
      })
    ).rejects.toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR", status: 422 }));
  });

  it("getUserAuditTrail enforces target hierarchy (Manager cannot inspect Admin audit trail)", async () => {
    const adminContext = {
      actor: { id: "admin-1", role: "ADMIN" as const, shopId: SHOP_ID, displayName: "Admin" },
      shop: { id: SHOP_ID },
    };

    const adminUser = await createUser(database, adminContext, {
      email: `target-admin-${Date.now()}@example.com`,
      displayName: "Target Admin",
      role: "ADMIN",
      password: "ValidPassword123!",
    });

    const managerContext = {
      actor: { id: "manager-1", role: "MANAGER" as const, shopId: SHOP_ID, displayName: "Manager" },
      shop: { id: SHOP_ID },
    };

    const { getUserAuditTrail } = await import("@/domain/admin-user-actions");

    await expect(
      getUserAuditTrail(database, managerContext, adminUser.id)
    ).rejects.toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));
  });
});
