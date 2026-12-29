import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, authAccounts, authSessions, authUsers, userPermissions, users } from "@/db/schema";
import { DomainError } from "./errors";
import { hashPassword, randomPassword } from "./passwords";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import {
  evaluateSessionTiming,
  maskIpAddress,
  normalizeUserAgent,
  revokeAllUserSessions,
  setCredentialPassword,
} from "@/lib/auth-integration";
import { PERMISSIONS, defaultPermissionsForRole, normalizePermission, resolveUserPermissions, type Permission, type Role } from "@/lib/permissions";
import { normalizeEmail } from "@/lib/email";
import { searchUsers } from "./admin-search";

export async function getScopedUserOrThrow(database: Pick<Database, "query">, shopId: string, userId: string) {
  const user = await database.query.users.findFirst({
    where: and(eq(users.id, userId), eq(users.shopId, shopId)),
  });
  if (!user) throw new DomainError("NOT_FOUND", "User not found", 404);
  return user;
}

export function assertCanManageTarget(
  actor: { id: string; role: Role },
  target: { id: string; role: Role }
) {
  if (actor.id === target.id) return;
  if (actor.role === "ADMIN") return;
  if (target.role === "ADMIN") {
    throw new DomainError("FORBIDDEN", "Only an ADMIN may manage an ADMIN user session", 403);
  }
  if (actor.role === "MANAGER" && target.role === "MANAGER") {
    throw new DomainError("FORBIDDEN", "Managers may not manage sessions of other managers", 403);
  }
}

export async function getAdminUsers(
  database: Database,
  context: AdminActionContext,
  query: Parameters<typeof searchUsers>[1],
  filters?: Parameters<typeof searchUsers>[2]
) {
  assertAdminActionContext(context);
  return searchUsers(database, query, filters, context.shop.id);
}

function assertCanAssignRole(actorRole: Role, role: Role) {
  if (actorRole !== "ADMIN" && (role === "ADMIN" || role === "MANAGER")) {
    throw new DomainError("FORBIDDEN", "Only ADMIN may assign ADMIN or MANAGER roles", 403);
  }
}

type PermissionSnapshot = Pick<typeof userPermissions.$inferSelect, "id" | "permission" | "granted" | "updatedAt">;
export type RolePermissionReview = { fromRole: Role; rows: PermissionSnapshot[] };

function samePermissionRow(left: PermissionSnapshot, right: PermissionSnapshot) {
  return left.id === right.id && left.permission === right.permission && left.granted === right.granted && left.updatedAt === right.updatedAt;
}

function classifyPermissionRows(rows: PermissionSnapshot[], audit: Array<Pick<typeof auditEntries.$inferSelect, "action" | "detailsJson" | "createdAt">>) {
  const evidence = audit.flatMap((entry) => {
    try {
      return [{ ...entry, detail: JSON.parse(entry.detailsJson) as { permission?: string; role?: Role; permissionReview?: RolePermissionReview } }];
    } catch {
      return [];
    }
  });
  const inherited: PermissionSnapshot[] = [];
  const ambiguous: PermissionSnapshot[] = [];
  for (const row of rows) {
    const deliberate = evidence.some(({ action, createdAt, detail }) =>
      (createdAt === row.updatedAt && detail?.permission === row.permission && action === (row.granted ? "user.permission_granted" : "user.permission_revoked")) ||
      (action === "user.role_updated" && Array.isArray(detail?.permissionReview?.rows) && detail.permissionReview.rows.some((reviewed) => samePermissionRow(row, reviewed)))
    );
    if (deliberate) continue;
    const permission = normalizePermission(row.permission);
    const knownDefault = row.granted && permission && evidence.some(({ action, createdAt, detail }) =>
      createdAt === row.updatedAt && (action === "user.created" || action === "user.permissions_reset_to_default") && detail?.role && defaultPermissionsForRole(detail.role).includes(permission)
    );
    (knownDefault ? inherited : ambiguous).push(row);
  }
  return { inherited, ambiguous };
}

function permissionRows(database: Pick<Database, "select">, shopId: string, userId: string): Promise<PermissionSnapshot[]> {
  return database.select({ id: userPermissions.id, permission: userPermissions.permission, granted: userPermissions.granted, updatedAt: userPermissions.updatedAt }).from(userPermissions)
    .where(and(eq(userPermissions.shopId, shopId), eq(userPermissions.userId, userId)));
}

/** Overrides nobody can explain stop a role change until an ADMIN has confirmed exactly those rows. */
async function reviewRoleChange(
  tx: Pick<Database, "select">,
  context: AdminActionContext,
  target: { id: string; role: Role },
  rows: PermissionSnapshot[],
  review: RolePermissionReview | undefined,
): Promise<{ inherited: PermissionSnapshot[]; confirmedReview: RolePermissionReview | undefined }> {
  const audit = await tx.select().from(auditEntries).where(and(eq(auditEntries.shopId, context.shop.id), eq(auditEntries.entityType, "user"), eq(auditEntries.entityId, target.id)));
  const { inherited, ambiguous } = classifyPermissionRows(rows, audit);
  if (!ambiguous.length) return { inherited, confirmedReview: undefined };
  if (!(context.actor.role === "ADMIN" && review?.fromRole === target.role &&
    review.rows.length === ambiguous.length && ambiguous.every((row) => review.rows.some((reviewed) => samePermissionRow(row, reviewed))))) {
    throw new DomainError("PERMISSION_REVIEW_REQUIRED", "An ADMIN must review uncertain legacy overrides before changing this role.", 409, undefined,
      { fromRole: target.role, rows: ambiguous });
  }
  return { inherited, confirmedReview: { fromRole: target.role, rows: ambiguous } };
}

export type AdminUserCommand =
  | { action: "update"; userId: string; displayName?: string; role?: Role; permissionReview?: RolePermissionReview }
  | { action: "role"; userId: string; role: Role; permissionReview?: RolePermissionReview }
  | { action: "active"; userId: string; active: boolean }
  | { action: "reset_permissions"; userId: string }
  | { action: "revoke_sessions"; userId: string };

export async function executeAdminUserCommand(
  database: Database,
  context: AdminActionContext,
  command: AdminUserCommand
) {
  assertAdminActionContext(context);
  switch (command.action) {
    case "update":
      return updateUserProfileAndRole(database, context, command);
    case "role":
      return updateUserRole(database, context, command);
    case "active":
      return toggleUserActive(database, context, command);
    case "reset_permissions":
      return resetUserPermissionsToRole(database, context, command.userId);
    case "revoke_sessions":
      return revokeUserSessions(database, context, { targetUserId: command.userId });
  }
}

/** The first password is made here and returned only this once; nobody chooses it (#965). */
export async function createUser(
  database: Database,
  context: AdminActionContext,
  input: { email: string; displayName: string; role: Role },
  now: Date = new Date()
) {
  assertAdminActionContext(context);
  const VALID_ROLES: Role[] = ["ADMIN", "MANAGER", "STAFF", "CONTENT_CREATOR"];
  if (!VALID_ROLES.includes(input.role)) {
    throw new DomainError("VALIDATION_ERROR", "Invalid role", 422);
  }
  assertCanAssignRole(context.actor.role, input.role);

  const email = normalizeEmail(input.email);
  if (!email) {
    throw new DomainError("VALIDATION_ERROR", "Invalid email address", 422);
  }

  const displayName = typeof input.displayName === "string" ? input.displayName.trim() : "";
  if (displayName.length < 2 || displayName.length > 120) {
    throw new DomainError("VALIDATION_ERROR", "Display name must be between 2 and 120 characters", 422);
  }

  const [existingUser, existingAuthUser] = await Promise.all([
    database.query.users.findFirst({
      where: and(eq(users.shopId, context.shop.id), eq(users.email, email)),
    }),
    database.query.authUsers.findFirst({
      where: eq(authUsers.email, email),
    }),
  ]);
  if (existingUser || existingAuthUser) {
    throw new DomainError("CONFLICT", "User with this email already exists", 409, undefined, existingUser && { displayName: existingUser.displayName });
  }

  const id = randomUUID();
  const createdAt = now.toISOString();
  const recordCreationDate = new Date(createdAt);
  const issuedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const temporaryPassword = randomPassword();
  const hashedPassword = hashPassword(temporaryPassword);

  try {
    await database.transaction(async (tx) => {
      await tx.insert(users).values({
        id,
        shopId: context.shop.id,
        username: email,
        email,
        mustChangePassword: true,
        temporaryPasswordIssuedAt: issuedAt,
        temporaryPasswordExpiresAt: expiresAt,
        displayName,
        role: input.role,
        active: true,
        createdAt,
      });

      await tx.insert(authUsers).values({
        id,
        name: displayName,
        email,
        emailVerified: false,
        image: null,
        createdAt: recordCreationDate,
        updatedAt: recordCreationDate,
      });

      await tx.insert(authAccounts).values({
        id: `credential-${id}`,
        accountId: id,
        providerId: "credential",
        userId: id,
        password: hashedPassword,
        createdAt: recordCreationDate,
        updatedAt: recordCreationDate,
      });

      await tx.insert(auditEntries).values({
        id: randomUUID(),
        shopId: context.shop.id,
        actor: context.actor.email ?? context.actor.id,
        action: "user.created",
        entityType: "user",
        entityId: id,
        detailsJson: JSON.stringify({ email, role: input.role, expiresAt }),
        createdAt,
      });
    });
  } catch (error) {
    if (error instanceof DomainError) throw error;
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes("UNIQUE") || msg.includes("constraint") || msg.includes("already exists")) {
      throw new DomainError("CONFLICT", "User with this email already exists", 409);
    }
    throw error;
  }

  return { user: await getScopedUserOrThrow(database, context.shop.id, id), temporaryPassword, temporaryPasswordExpiresAt: expiresAt };
}

export async function updateUserProfileAndRole(
  database: Database,
  context: AdminActionContext,
  input: { userId: string; displayName?: string; role?: Role; permissionReview?: RolePermissionReview }
) {
  assertAdminActionContext(context);
  const target = await getScopedUserOrThrow(database, context.shop.id, input.userId);
  assertCanManageTarget(context.actor, target);

  const nextRole = input.role ?? target.role;
  const nextName = input.displayName !== undefined ? input.displayName.trim() : target.displayName;

  if (input.displayName !== undefined && (nextName.length < 2 || nextName.length > 120)) {
    throw new DomainError("VALIDATION_ERROR", "Display name must be between 2 and 120 characters", 422);
  }

  const roleChanged = nextRole !== target.role;
  const nameChanged = nextName !== target.displayName;

  if (roleChanged) {
    if (input.userId === context.actor.id) {
      throw new DomainError("FORBIDDEN", "Cannot change your own role", 403);
    }
    assertCanAssignRole(context.actor.role, nextRole);
    if (context.actor.role !== "ADMIN") {
      if (target.role === "ADMIN") throw new DomainError("FORBIDDEN", "Only Admin can set role to Admin", 403);
      if (context.actor.role === "MANAGER" && target.role === "MANAGER") {
        throw new DomainError("FORBIDDEN", "Managers cannot modify role of another Manager", 403);
      }
    }
  }

  if (nameChanged && context.actor.role !== "ADMIN") {
    if (target.role === "ADMIN" && context.actor.id !== target.id) {
      throw new DomainError("FORBIDDEN", "Only Admin can modify an Admin account", 403);
    }
    if (context.actor.role === "MANAGER" && target.role === "MANAGER" && context.actor.id !== target.id) {
      throw new DomainError("FORBIDDEN", "Managers cannot modify profile of another Manager", 403);
    }
  }

  if (!roleChanged && !nameChanged) {
    return target;
  }

  const updatedAt = new Date().toISOString();
  await database.transaction(async (tx) => {
    let inherited: PermissionSnapshot[] = [];
    let confirmedReview: RolePermissionReview | undefined;
    if (roleChanged) {
      const current = await getScopedUserOrThrow(tx, context.shop.id, target.id);
      if (current.role !== target.role) throw new DomainError("CONFLICT", "User role changed. Reload before retrying.", 409);
      ({ inherited, confirmedReview } = await reviewRoleChange(tx, context, target, await permissionRows(tx, context.shop.id, target.id), input.permissionReview));
      if (inherited.length) await tx.delete(userPermissions).where(and(eq(userPermissions.shopId, context.shop.id), eq(userPermissions.userId, target.id), inArray(userPermissions.id, inherited.map((row) => row.id))));
    }
    const userUpdate = await tx
      .update(users)
      .set({ displayName: nextName, role: nextRole })
      .where(and(eq(users.id, input.userId), eq(users.shopId, context.shop.id)))
      .run();

    if (userUpdate.rowsAffected !== 1) {
      throw new DomainError("NOT_FOUND", "User not found", 404);
    }

    if (nameChanged) {
      const authUpdate = await tx
        .update(authUsers)
        .set({ name: nextName, updatedAt: new Date() })
        .where(eq(authUsers.id, input.userId))
        .run();

      if (authUpdate.rowsAffected !== 1) {
        throw new DomainError("NOT_FOUND", "Authentication profile record missing", 404);
      }

      await tx.insert(auditEntries).values({
        id: randomUUID(),
        shopId: context.shop.id,
        actor: context.actor.email ?? context.actor.id,
        action: "user.profile_updated",
        entityType: "user",
        entityId: target.id,
        detailsJson: JSON.stringify({ displayName: nextName }),
        createdAt: updatedAt,
      });
    }

    if (roleChanged) {
      await revokeAllUserSessions(tx, target.id);

      await tx.insert(auditEntries).values({
        id: randomUUID(),
        shopId: context.shop.id,
        actor: context.actor.email ?? context.actor.id,
        action: "user.role_updated",
        entityType: "user",
        entityId: target.id,
        detailsJson: JSON.stringify({ fromRole: target.role, toRole: nextRole, removedInheritedPermissions: inherited.map((row) => row.permission), ...(confirmedReview ? { permissionReview: confirmedReview } : {}) }),
        createdAt: updatedAt,
      });
    }
  });

  return getScopedUserOrThrow(database, context.shop.id, input.userId);
}

export async function updateUserRole(
  database: Database,
  context: AdminActionContext,
  input: { userId: string; role: Role; permissionReview?: RolePermissionReview }
) {
  return updateUserProfileAndRole(database, context, input);
}

export async function toggleUserActive(
  database: Database,
  context: AdminActionContext,
  input: { userId: string; active: boolean }
) {
  assertAdminActionContext(context);
  if (input.userId === context.actor.id) {
    throw new DomainError("FORBIDDEN", "Cannot suspend your own account", 403);
  }

  const target = await getScopedUserOrThrow(database, context.shop.id, input.userId);

  if (context.actor.role !== "ADMIN") {
    if (target.role === "ADMIN") throw new DomainError("FORBIDDEN", "Managers cannot modify active status of an Admin", 403);
    if (context.actor.role === "MANAGER" && target.role === "MANAGER") {
      throw new DomainError("FORBIDDEN", "Managers cannot modify active status of another Manager", 403);
    }
  }

  if (target.active === input.active) {
    return target;
  }

  const updatedAt = new Date().toISOString();
  await database.transaction(async (tx) => {
    const updateResult = await tx
      .update(users)
      .set({ active: input.active })
      .where(and(eq(users.id, input.userId), eq(users.shopId, context.shop.id)))
      .run();

    if (updateResult.rowsAffected !== 1) {
      throw new DomainError("NOT_FOUND", "User not found", 404);
    }

    await revokeAllUserSessions(tx, input.userId);
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: context.shop.id,
      actor: context.actor.email ?? context.actor.id,
      action: input.active ? "user.activated" : "user.suspended",
      entityType: "user",
      entityId: target.id,
      detailsJson: JSON.stringify({ active: input.active }),
      createdAt: updatedAt,
    });
  });

  return getScopedUserOrThrow(database, context.shop.id, input.userId);
}

export async function updateUserProfile(
  database: Database,
  context: AdminActionContext,
  input: { userId: string; displayName?: string }
) {
  return updateUserProfileAndRole(database, context, input);
}

export async function updateUserPermission(
  database: Database,
  context: AdminActionContext,
  input: { userId: string; permission: Permission; granted: boolean }
) {
  assertAdminActionContext(context);
  if (input.userId === context.actor.id) {
    throw new DomainError("FORBIDDEN", "Cannot modify your own permissions", 403);
  }

  const target = await getScopedUserOrThrow(database, context.shop.id, input.userId);

  if (target.role === "ADMIN") {
    throw new DomainError("FORBIDDEN", "ADMIN permissions cannot be overridden", 403);
  }

  if (context.actor.role !== "ADMIN") {
    if (context.actor.role === "MANAGER" && target.role === "MANAGER") {
      throw new DomainError("FORBIDDEN", "Managers cannot modify permissions of another Manager", 403);
    }
  }

  const normalizedPermission = normalizePermission(input.permission);
  if (!normalizedPermission) {
    throw new DomainError("VALIDATION_ERROR", "Permission is not available", 422);
  }

  const updatedAt = new Date().toISOString();
  await database.transaction(async (tx) => {
    const current = await getScopedUserOrThrow(tx, context.shop.id, target.id);
    if (current.role !== target.role) throw new DomainError("CONFLICT", "User role changed. Reload before retrying.", 409);
    const grants = await tx.select().from(userPermissions).where(and(
      eq(userPermissions.userId, input.userId), eq(userPermissions.shopId, context.shop.id)
    ));
    const existingGrants = grants.filter((grant) => normalizePermission(grant.permission) === normalizedPermission);
    const isRoleDefault = defaultPermissionsForRole(target.role).includes(normalizedPermission);
    if ((existingGrants.length === 0 && isRoleDefault === input.granted) ||
      (isRoleDefault !== input.granted && existingGrants.length === 1 && existingGrants[0].permission === normalizedPermission && existingGrants[0].granted === input.granted)) return;

    if (existingGrants.length) await tx.delete(userPermissions).where(and(
      eq(userPermissions.shopId, context.shop.id), eq(userPermissions.userId, target.id),
      inArray(userPermissions.id, existingGrants.map((grant) => grant.id))
    ));
    if (isRoleDefault !== input.granted) await tx.insert(userPermissions).values({
      id: randomUUID(),
      shopId: context.shop.id,
      userId: target.id,
      permission: normalizedPermission,
      granted: input.granted,
      updatedAt,
    });

    await revokeAllUserSessions(tx, target.id);
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: context.shop.id,
      actor: context.actor.email ?? context.actor.id,
      action: input.granted ? "user.permission_granted" : "user.permission_revoked",
      entityType: "user",
      entityId: target.id,
      detailsJson: JSON.stringify({ permission: normalizedPermission }),
      createdAt: updatedAt,
    });
  });

  return { userId: target.id, permission: normalizedPermission, granted: input.granted };
}

/**
 * Saves the role and everything the person may do together or not at all, and signs them out once (#958).
 * `permissions` is the whole wanted set; only its differences from the role are stored.
 */
export async function setUserAccess(
  database: Database,
  context: AdminActionContext,
  input: { userId: string; role: Role; permissions: Permission[]; expected: { role: Role; permissions: string[] }; permissionReview?: RolePermissionReview }
) {
  assertAdminActionContext(context);
  if (input.userId === context.actor.id) {
    throw new DomainError("FORBIDDEN", "Cannot change your own role or permissions", 403);
  }
  const wanted = new Set(input.permissions);
  const defaults = new Set(defaultPermissionsForRole(input.role));
  if (input.role === "ADMIN" && wanted.size !== defaults.size) {
    throw new DomainError("FORBIDDEN", "ADMIN permissions cannot be overridden", 403);
  }

  await database.transaction(async (tx) => {
    const target = await getScopedUserOrThrow(tx, context.shop.id, input.userId);
    assertCanManageTarget(context.actor, target);
    const roleChanged = input.role !== target.role;
    if (roleChanged) assertCanAssignRole(context.actor.role, input.role);

    const rows = await permissionRows(tx, context.shop.id, target.id);
    const before = new Set(resolveUserPermissions(target.role, rows).permissions);
    const expected = new Set(input.expected.permissions);
    if (input.expected.role !== target.role || expected.size !== before.size || [...before].some((permission) => !expected.has(permission))) {
      throw new DomainError("STALE_VERSION", "The role or permissions changed. Load the user again and check them.", 409);
    }
    const changes = (permission: Permission) => wanted.has(permission) !== before.has(permission);
    if (!roleChanged && !PERMISSIONS.some(changes)) return;

    const { inherited, confirmedReview } = roleChanged
      ? await reviewRoleChange(tx, context, target, rows, input.permissionReview)
      : { inherited: [], confirmedReview: undefined };
    const differs = (permission: Permission) => wanted.has(permission) !== defaults.has(permission);
    const inheritedIds = new Set(inherited.map((row) => row.id));
    const kept = new Set<Permission>();
    const removed: Array<{ id: string; permission: Permission }> = [];
    for (const row of rows) {
      const permission = normalizePermission(row.permission);
      if (!permission || (!roleChanged && !changes(permission))) continue;
      if (differs(permission) && row.granted === wanted.has(permission) && !inheritedIds.has(row.id)) kept.add(permission);
      else removed.push({ id: row.id, permission });
    }
    const added = PERMISSIONS.filter((permission) => (roleChanged || changes(permission)) && differs(permission) && !kept.has(permission));
    if (removed.length) await tx.delete(userPermissions).where(and(
      eq(userPermissions.shopId, context.shop.id), eq(userPermissions.userId, target.id), inArray(userPermissions.id, removed.map((row) => row.id)),
    ));

    const updatedAt = new Date().toISOString();
    if (added.length) await tx.insert(userPermissions).values(added.map((permission) => ({
      id: randomUUID(), shopId: context.shop.id, userId: target.id, permission, granted: wanted.has(permission), updatedAt,
    })));
    if (roleChanged) await tx.update(users).set({ role: input.role }).where(and(eq(users.id, target.id), eq(users.shopId, context.shop.id)));
    await revokeAllUserSessions(tx, target.id);

    // One entry per changed difference: a later role change reads them to tell a deliberate choice from an old leftover.
    const audited = new Set([...added, ...removed.filter((row) => changes(row.permission) && !inheritedIds.has(row.id)).map((row) => row.permission)]);
    const entry = (action: string, details: object) => ({
      id: randomUUID(), shopId: context.shop.id, actor: context.actor.email ?? context.actor.id, action,
      entityType: "user", entityId: target.id, detailsJson: JSON.stringify(details), createdAt: updatedAt,
    });
    await tx.insert(auditEntries).values([
      ...(roleChanged ? [entry("user.role_updated", {
        fromRole: target.role, toRole: input.role,
        removedInheritedPermissions: removed.map((row) => row.permission).filter((permission) => !audited.has(permission)),
        ...(confirmedReview ? { permissionReview: confirmedReview } : {}),
      })] : []),
      ...[...audited].map((permission) => entry(wanted.has(permission) ? "user.permission_granted" : "user.permission_revoked", { permission })),
    ]);
  });

  const user = await getScopedUserOrThrow(database, context.shop.id, input.userId);
  return { user, ...resolveUserPermissions(user.role, await permissionRows(database, context.shop.id, user.id)) };
}

export async function resetUserPermissionsToRole(
  database: Database,
  context: AdminActionContext,
  userId: string
) {
  assertAdminActionContext(context);
  if (userId === context.actor.id) {
    throw new DomainError("FORBIDDEN", "Cannot reset your own permissions", 403);
  }

  const target = await getScopedUserOrThrow(database, context.shop.id, userId);

  if (target.role === "ADMIN") {
    throw new DomainError("FORBIDDEN", "ADMIN permissions cannot be overridden", 403);
  }

  if (context.actor.role !== "ADMIN") {
    if (context.actor.role === "MANAGER" && target.role === "MANAGER") {
      throw new DomainError("FORBIDDEN", "Managers cannot reset permissions of another Manager", 403);
    }
  }

  const updatedAt = new Date().toISOString();
  const defaults = defaultPermissionsForRole(target.role);

  await database.transaction(async (tx) => {
    await tx
      .delete(userPermissions)
      .where(and(eq(userPermissions.userId, userId), eq(userPermissions.shopId, context.shop.id)))
      .run();

    await revokeAllUserSessions(tx, userId);
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: context.shop.id,
      actor: context.actor.email ?? context.actor.id,
      action: "user.permissions_reset_to_default",
      entityType: "user",
      entityId: userId,
      detailsJson: JSON.stringify({ role: target.role }),
      createdAt: updatedAt,
    });
  });

  return { userId, role: target.role, defaults };
}

export type CredentialMutationDependencies = {
  setCredentialPassword: (database: Pick<Database, "update">, userId: string, password: string) => Promise<void>;
  revokeAllUserSessions: (database: Pick<Database, "delete">, userId: string) => Promise<void>;
};

export async function resetAdminUserPassword(
  database: Database,
  context: AdminActionContext,
  id: string,
  now: Date = new Date(),
  overrides: Partial<CredentialMutationDependencies> = {}
) {
  assertAdminActionContext(context);
  if (context.actor.id === id) {
    throw new DomainError("FORBIDDEN", "Use change password for your own account", 403);
  }

  const target = await database.query.users.findFirst({
    where: and(eq(users.id, id), eq(users.shopId, context.shop.id), eq(users.active, true)),
  });
  if (!target) throw new DomainError("NOT_FOUND", "User not found", 404);

  if (context.actor.role !== "ADMIN") {
    if (target.role === "ADMIN") throw new DomainError("FORBIDDEN", "Manager cannot reset an Admin password", 403);
    if (context.actor.role === "MANAGER" && target.role === "MANAGER") {
      throw new DomainError("FORBIDDEN", "Manager cannot reset another Manager password", 403);
    }
  }

  const temporaryPassword = randomPassword();
  const hashedPassword = hashPassword(temporaryPassword);
  const issuedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const auditAction = target.mustChangePassword ? "user.temporary_password_regenerated" : "user.temporary_password_issued";

  await database.transaction(async (tx) => {
    const updateResult = await tx
      .update(users)
      .set({
        mustChangePassword: true,
        temporaryPasswordIssuedAt: issuedAt,
        temporaryPasswordExpiresAt: expiresAt,
      })
      .where(and(eq(users.id, target.id), eq(users.shopId, context.shop.id), eq(users.active, true)))
      .run();

    if (updateResult.rowsAffected !== 1) {
      throw new DomainError("CONFLICT", "User was modified concurrently", 409);
    }

    const setCredential = overrides.setCredentialPassword ?? setCredentialPassword;
    const revokeSessions = overrides.revokeAllUserSessions ?? revokeAllUserSessions;

    await setCredential(tx, target.id, hashedPassword);
    await revokeSessions(tx, target.id);
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: context.shop.id,
      actor: context.actor.email ?? context.actor.id,
      action: auditAction,
      entityType: "user",
      entityId: target.id,
      detailsJson: JSON.stringify({ targetRole: target.role, expiresAt }),
      createdAt: issuedAt,
    });
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: context.shop.id,
      actor: context.actor.email ?? context.actor.id,
      action: "user.sessions_revoked",
      entityType: "user",
      entityId: target.id,
      detailsJson: JSON.stringify({ reason: "credential_reset" }),
      createdAt: issuedAt,
    });
  });

  return { email: target.email, temporaryPassword, temporaryPasswordExpiresAt: expiresAt };
}

export async function updateAdminProfile(
  database: Database,
  context: AdminActionContext,
  displayName: string
) {
  assertAdminActionContext(context);
  const trimmedName = displayName.trim();
  const now = new Date().toISOString();

  if (trimmedName === context.actor.displayName) {
    const current = await database.query.users.findFirst({
      where: and(eq(users.id, context.actor.id), eq(users.shopId, context.shop.id)),
    });
    if (!current) throw new DomainError("NOT_FOUND", "User profile not found", 404);
    return {
      id: current.id,
      displayName: current.displayName,
      email: current.email,
      username: current.username,
      role: current.role,
      active: current.active,
    };
  }

  let updatedUser: typeof users.$inferSelect | undefined;

  await database.transaction(async (tx) => {
    const [user] = await tx
      .update(users)
      .set({ displayName: trimmedName })
      .where(and(eq(users.id, context.actor.id), eq(users.shopId, context.shop.id)))
      .returning();

    if (!user) throw new DomainError("NOT_FOUND", "User profile not found", 404);
    updatedUser = user;

    const authUpdate = await tx
      .update(authUsers)
      .set({ name: trimmedName, updatedAt: new Date() })
      .where(eq(authUsers.id, context.actor.id))
      .run();

    if (authUpdate.rowsAffected !== 1) {
      throw new DomainError("NOT_FOUND", "Authentication profile record missing", 404);
    }

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: context.shop.id,
      actor: context.actor.email ?? context.actor.id,
      action: "user.profile_updated",
      entityType: "user",
      entityId: context.actor.id,
      detailsJson: JSON.stringify({ displayName: trimmedName }),
      createdAt: now,
    });
  });

  return {
    id: updatedUser!.id,
    displayName: updatedUser!.displayName,
    email: updatedUser!.email,
    username: updatedUser!.username,
    role: updatedUser!.role,
    active: updatedUser!.active,
  };
}

export async function getUserSessions(
  database: Database,
  context: AdminActionContext,
  userId: string,
  now: Date = new Date()
) {
  assertAdminActionContext(context);
  const targetUser = await getScopedUserOrThrow(database, context.shop.id, userId);
  assertCanManageTarget(context.actor, targetUser);

  const sessions = await database
    .select()
    .from(authSessions)
    .where(eq(authSessions.userId, userId))
    .orderBy(desc(authSessions.updatedAt));

  return sessions
    .map((s) => {
      const timing = evaluateSessionTiming(
        {
          createdAt: s.createdAt,
          lastActivityAt: s.lastActivityAt,
          providerExpiresAt: s.expiresAt,
        },
        now
      );
      if (timing.expired) return null;

      const lastActivityDate = s.lastActivityAt ? new Date(s.lastActivityAt) : new Date(s.createdAt);

      return {
        id: s.id,
        ipAddress: maskIpAddress(s.ipAddress),
        userAgent: normalizeUserAgent(s.userAgent),
        createdAt: new Date(s.createdAt).toISOString(),
        lastActivityAt: lastActivityDate.toISOString(),
        idleExpiresAt: timing.idleExpiresAt.toISOString(),
        absoluteExpiresAt: timing.absoluteExpiresAt.toISOString(),
        effectiveExpiresAt: timing.effectiveExpiresAt.toISOString(),
        remainingSeconds: timing.remainingSeconds,
        warning: timing.warning,
      };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null);
}

export async function revokeSingleSession(
  database: Database,
  context: AdminActionContext,
  input: { targetUserId: string; sessionId: string; reason?: string }
) {
  assertAdminActionContext(context);
  const targetUser = await getScopedUserOrThrow(database, context.shop.id, input.targetUserId);
  assertCanManageTarget(context.actor, targetUser);

  const updatedAt = new Date().toISOString();
  let affectedCount = 0;

  await database.transaction(async (tx) => {
    const result = await tx
      .delete(authSessions)
      .where(and(eq(authSessions.id, input.sessionId), eq(authSessions.userId, input.targetUserId)))
      .run();
    affectedCount = result.rowsAffected;

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: context.shop.id,
      actor: context.actor.email ?? context.actor.id,
      action: "user.session_revoked",
      entityType: "user",
      entityId: input.targetUserId,
      detailsJson: JSON.stringify({
        sessionId: input.sessionId,
        affectedCount,
        reason: input.reason ?? (context.actor.id === input.targetUserId ? "Self-revocation" : "Operator request"),
      }),
      createdAt: updatedAt,
    });
  });

  return { userId: input.targetUserId, sessionId: input.sessionId, revoked: true, affectedCount };
}

export async function revokeUserSessions(
  database: Database,
  context: AdminActionContext,
  input: { targetUserId: string; reason?: string }
) {
  assertAdminActionContext(context);
  const targetUser = await getScopedUserOrThrow(database, context.shop.id, input.targetUserId);
  assertCanManageTarget(context.actor, targetUser);

  const updatedAt = new Date().toISOString();
  let affectedCount = 0;

  await database.transaction(async (tx) => {
    const result = await tx.delete(authSessions).where(eq(authSessions.userId, input.targetUserId)).run();
    affectedCount = result.rowsAffected;

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: context.shop.id,
      actor: context.actor.email ?? context.actor.id,
      action: "user.sessions_revoked",
      entityType: "user",
      entityId: input.targetUserId,
      detailsJson: JSON.stringify({
        revokedAll: true,
        affectedCount,
        reason: input.reason ?? (context.actor.id === input.targetUserId ? "Self logout all" : "Operator request"),
      }),
      createdAt: updatedAt,
    });
  });

  return { userId: input.targetUserId, revoked: true, affectedCount };
}

export async function getUserAuditTrail(
  database: Database,
  context: AdminActionContext,
  userId: string
) {
  assertAdminActionContext(context);
  const target = await getScopedUserOrThrow(database, context.shop.id, userId);
  assertCanManageTarget(context.actor, target);

  return database
    .select({
      id: auditEntries.id,
      action: auditEntries.action,
      actor: auditEntries.actor,
      detailsJson: auditEntries.detailsJson,
      createdAt: auditEntries.createdAt,
    })
    .from(auditEntries)
    .where(
      and(
        eq(auditEntries.shopId, context.shop.id),
        eq(auditEntries.entityType, "user"),
        eq(auditEntries.entityId, userId)
      )
    )
    .orderBy(desc(auditEntries.createdAt))
    .limit(30);
}

export async function getUserAccessDetail(
  database: Database,
  context: AdminActionContext,
  userId: string,
  now: Date = new Date()
) {
  assertAdminActionContext(context);
  const target = await getScopedUserOrThrow(database, context.shop.id, userId);
  assertCanManageTarget(context.actor, target);

  const [grants, rawSessions, audit] = await Promise.all([
    database
      .select()
      .from(userPermissions)
      .where(and(eq(userPermissions.userId, userId), eq(userPermissions.shopId, context.shop.id))),
    database
      .select()
      .from(authSessions)
      .where(eq(authSessions.userId, userId))
      .orderBy(desc(authSessions.updatedAt)),
    database
      .select({
        id: auditEntries.id,
        action: auditEntries.action,
        actor: auditEntries.actor,
        detailsJson: auditEntries.detailsJson,
        createdAt: auditEntries.createdAt,
      })
      .from(auditEntries)
      .where(
        and(
          eq(auditEntries.shopId, context.shop.id),
          eq(auditEntries.entityType, "user"),
          eq(auditEntries.entityId, userId)
        )
      )
      .orderBy(desc(auditEntries.createdAt))
      .limit(30),
  ]);

  const sessions = rawSessions
    .map((s) => {
      const timing = evaluateSessionTiming(
        {
          createdAt: s.createdAt,
          lastActivityAt: s.lastActivityAt,
          providerExpiresAt: s.expiresAt,
        },
        now
      );
      if (timing.expired) return null;

      const lastActivityDate = s.lastActivityAt ? new Date(s.lastActivityAt) : new Date(s.createdAt);

      return {
        id: s.id,
        ipAddress: maskIpAddress(s.ipAddress),
        userAgent: normalizeUserAgent(s.userAgent),
        createdAt: new Date(s.createdAt).toISOString(),
        lastActivityAt: lastActivityDate.toISOString(),
        idleExpiresAt: timing.idleExpiresAt.toISOString(),
        absoluteExpiresAt: timing.absoluteExpiresAt.toISOString(),
        effectiveExpiresAt: timing.effectiveExpiresAt.toISOString(),
        remainingSeconds: timing.remainingSeconds,
        warning: timing.warning,
      };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null);

  return {
    user: target,
    ...resolveUserPermissions(target.role, grants),
    sessions,
    audit,
  };
}
