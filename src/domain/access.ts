import { randomUUID } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, authAccounts, authSessions, userPermissions, users } from "@/db/schema";
import { env } from "@/lib/env";
import { DomainError } from "./errors";
import { assertPassword, hashPassword, verifyPassword } from "./passwords";
import {
  getBetterAuthSession,
  revokeAllUserSessions,
  type SessionTiming,
  validateBetterAuthSession,
} from "@/lib/auth-integration";
import { normalizePermission, resolveUserPermissions, type Permission, type Role } from "@/lib/permissions";

export { COMING_SOON_PERMISSIONS, PERMISSIONS, defaultPermissionsForRole, normalizePermission } from "@/lib/permissions";
export type { Permission, Role } from "@/lib/permissions";

export function assertOperationalAccess(actor: { mustChangePassword?: boolean | null; [key: string]: unknown }) {
  if (actor.mustChangePassword) {
    throw new DomainError("FORBIDDEN", "Password change required before accessing operations", 403, undefined, { reason: "PASSWORD_CHANGE_REQUIRED" });
  }
}

export type AuthContext = {
  actor: typeof users.$inferSelect;
  mechanism: "better_auth";
  sessionId: string;
  timing: SessionTiming;
};

export async function currentAuthContext(
  database: Database,
  request: Request,
  now: Date = new Date()
): Promise<AuthContext> {
  // It throws only when the session could not be read. That is a server error: a 401 would say that the session is gone (#1121).
  const betterSession = await getBetterAuthSession(request);
  if (!betterSession?.user?.id || !betterSession?.session?.id) {
    throw new DomainError("UNAUTHORIZED", "Authentication required", 401);
  }

  const validated = await validateBetterAuthSession(database, betterSession.session.id, betterSession.user.id, now);
  if (!validated.valid) {
    if (validated.reason === "expired") {
      throw new DomainError("UNAUTHORIZED", "Session expired", 401);
    }
    throw new DomainError("FORBIDDEN", "User is not active in this shop", 403);
  }

  return {
    actor: validated.user,
    mechanism: "better_auth",
    sessionId: betterSession.session.id,
    timing: validated.timing,
  };
}

export async function currentUser(database: Database, request: Request, now: Date = new Date()) {
  const context = await currentAuthContext(database, request, now);
  return context.actor;
}

/** The actor's effective permissions: role defaults plus their stored grants and revocations. */
export async function listUserPermissions(database: Database, actor: { id: string; shopId: string; role: Role }): Promise<Permission[]> {
  const grants = actor.role === "ADMIN" ? [] : await database.select({ permission: userPermissions.permission, granted: userPermissions.granted })
    .from(userPermissions).where(and(eq(userPermissions.userId, actor.id), eq(userPermissions.shopId, actor.shopId)));
  return resolveUserPermissions(actor.role, grants).permissions;
}

export async function hasUserPermission(
  database: Database,
  actor: { id: string; shopId: string; role: Role },
  permission: Permission
): Promise<boolean> {
  const normalized = normalizePermission(permission);
  if (!normalized) return false;
  return (await listUserPermissions(database, actor)).includes(normalized);
}

/** Which notifications somebody with `notifications.read` may also see: those about orders, pickers (#1186), the waiting list (#1197) and the inbox (#1203). */
export async function notificationAccess(database: Database, actor: { id: string; shopId: string; role: Role }) {
  const permissions = await listUserPermissions(database, actor);
  return { canReadOrders: permissions.includes("orders.read"), canReadPickers: permissions.includes("pickers.read"), canReadWaitingList: permissions.includes("waiting_list.read"), canReadInbox: permissions.includes("inbox.read") };
}

export async function requirePermission(database: Database, request: Request, permission: Permission) {
  const actor = await currentUser(database, request);
  const allowed = await hasUserPermission(database, actor, permission);
  if (!allowed) throw new DomainError("FORBIDDEN", `Permission required: ${permission}`, 403);
  return actor;
}

export async function listUsers(database: Database, request: Request) {
  await requirePermission(database, request, "shop_users.manage");
  const shopId = env().SHOP_ID;
  const rows = await database.select().from(users).where(eq(users.shopId, shopId));
  const grants = await database.select().from(userPermissions).where(eq(userPermissions.shopId, shopId));

  return rows.map((user) => {
    const userGrants = grants.filter((grant) => grant.userId === user.id);
    return { ...user, ...resolveUserPermissions(user.role, userGrants) };
  });
}

import {
  createUser as createCanonicalUser,
  getUserAccessDetail as getCanonicalUserAccessDetail,
  getUserAuditTrail as getCanonicalUserAuditTrail,
  getUserSessions as getCanonicalUserSessions,
  resetUserPermissionsToRole as resetCanonicalUserPermissionsToRole,
  revokeSingleSession as revokeCanonicalSingleSession,
  revokeUserSessions as revokeCanonicalUserSessions,
  toggleUserActive as toggleCanonicalUserActive,
  updateUserProfile as updateCanonicalUserProfile,
  updateUserRole as updateCanonicalUserRole,
} from "./admin-user-actions";

export async function createUser(
  database: Database,
  request: Request,
  input: { email: string; displayName: string; role: Role }
) {
  const actor = await requirePermission(database, request, "shop_users.manage");
  return createCanonicalUser(database, { actor, shop: { id: env().SHOP_ID } }, input);
}

export async function updateUserProfile(
  database: Database,
  request: Request,
  input: { userId: string; displayName?: string; role?: Role }
) {
  const actor = await requirePermission(database, request, "shop_users.manage");
  return updateCanonicalUserProfile(database, { actor, shop: { id: env().SHOP_ID } }, input);
}

export async function updateUserRole(database: Database, request: Request, input: { userId: string; role: Role }) {
  const actor = await requirePermission(database, request, "shop_users.manage");
  return updateCanonicalUserRole(database, { actor, shop: { id: env().SHOP_ID } }, input);
}

export async function toggleUserActive(database: Database, request: Request, input: { userId: string; active: boolean }) {
  const actor = await requirePermission(database, request, "shop_users.manage");
  return toggleCanonicalUserActive(database, { actor, shop: { id: env().SHOP_ID } }, input);
}

export async function resetUserPermissionsToRole(database: Database, request: Request, userId: string) {
  const actor = await requirePermission(database, request, "shop_permissions.assign");
  return resetCanonicalUserPermissionsToRole(database, { actor, shop: { id: env().SHOP_ID } }, userId);
}

export { assertCanManageTarget as assertCanManageUserSessions } from "./admin-user-actions";

export async function getUserSessions(
  database: Database,
  actorOrRequest: typeof users.$inferSelect | Request,
  userId?: string,
  now: Date = new Date()
) {
  const actor = actorOrRequest instanceof Request
    ? await currentUser(database, actorOrRequest)
    : await database.query.users.findFirst({
        where: and(
          eq(users.id, actorOrRequest.id),
          eq(users.shopId, env().SHOP_ID),
          eq(users.active, true),
        ),
      });
  if (!actor) throw new DomainError("UNAUTHORIZED", "Authentication required", 401);
  const targetUserId = userId ?? actor.id;
  return getCanonicalUserSessions(database, { actor, shop: { id: env().SHOP_ID } }, targetUserId, now);
}

export async function revokeSingleSession(
  database: Database,
  request: Request,
  targetUserId: string,
  sessionId: string,
  reason?: string
) {
  const actor = await currentUser(database, request);
  if (actor.id !== targetUserId) {
    await requirePermission(database, request, "shop_users.manage");
  }
  return revokeCanonicalSingleSession(database, { actor, shop: { id: env().SHOP_ID } }, { targetUserId, sessionId, reason });
}

export async function revokeCurrentSession(database: Database, request: Request) {
  const authContext = await currentAuthContext(database, request);
  if (authContext.mechanism === "better_auth" && authContext.sessionId) {
    return revokeSingleSession(database, request, authContext.actor.id, authContext.sessionId, "Self sign out");
  }

  const createdAt = new Date().toISOString();
  await database.insert(auditEntries).values({
    id: randomUUID(),
    shopId: env().SHOP_ID,
    actor: authContext.actor.id,
    action: "user.session_revoked",
    entityType: "user",
    entityId: authContext.actor.id,
    detailsJson: JSON.stringify({ scope: "current", mechanism: authContext.mechanism, affectedCount: 0, reason: "Self sign out" }),
    createdAt,
  });
  return { userId: authContext.actor.id, revoked: true, affectedCount: 0 };
}

export async function revokeOtherUserSessions(
  database: Database,
  request: Request,
  currentSessionId: string
) {
  const actor = await currentUser(database, request);
  const shopId = env().SHOP_ID;
  const updatedAt = new Date().toISOString();
  let affectedCount = 0;

  await database.transaction(async (tx) => {
    const result = await tx
      .delete(authSessions)
      .where(and(eq(authSessions.userId, actor.id), ne(authSessions.id, currentSessionId)))
      .run();
    affectedCount = result.rowsAffected;

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId,
      actor: actor.id,
      action: "user.sessions_revoked",
      entityType: "user",
      entityId: actor.id,
      detailsJson: JSON.stringify({
        scope: "others",
        keepSessionId: currentSessionId,
        affectedCount,
        reason: "Revoke other sessions",
      }),
      createdAt: updatedAt,
    });
  });

  return { userId: actor.id, revoked: true, affectedCount };
}

export async function revokeUserSessions(
  database: Database,
  request: Request,
  userId: string,
  reason?: string
) {
  const actor = await currentUser(database, request);
  if (actor.id !== userId) {
    await requirePermission(database, request, "shop_users.manage");
  }
  return revokeCanonicalUserSessions(database, { actor, shop: { id: env().SHOP_ID } }, { targetUserId: userId, reason });
}

export async function getUserAuditTrail(database: Database, request: Request, userId: string) {
  const actor = await requirePermission(database, request, "shop_users.read");
  return getCanonicalUserAuditTrail(database, { actor, shop: { id: env().SHOP_ID } }, userId);
}

export async function getUserAccessDetail(database: Database, request: Request, userId: string) {
  const actor = await requirePermission(database, request, "shop_users.read");
  return getCanonicalUserAccessDetail(database, { actor, shop: { id: env().SHOP_ID } }, userId);
}

export type SelfPasswordActionActor = { id: string; role: Role; shopId: string };
export type SelfPasswordActionShop = { id: string };
export type SelfPasswordActionContext = { actor: SelfPasswordActionActor; shop: SelfPasswordActionShop };

export type SelfPasswordDependencies = {
  setCredentialPassword: (database: Pick<Database, "update">, userId: string, password: string) => Promise<void>;
  revokeAllUserSessions: (database: Pick<Database, "delete">, userId: string) => Promise<void>;
};

export async function changeOwnPassword(
  database: Database,
  context: SelfPasswordActionContext,
  input: { currentPassword: string; newPassword: string },
  now: Date = new Date(),
  overrides: Partial<SelfPasswordDependencies> = {}
) {
  const configuredShopId = env().SHOP_ID;
  if (context.actor.shopId !== context.shop.id || context.shop.id !== configuredShopId) {
    throw new DomainError("FORBIDDEN", "Action context shop mismatch", 403);
  }

  if (typeof input.currentPassword !== "string" || input.currentPassword.length === 0) {
    throw new DomainError("VALIDATION_ERROR", "Current password is required", 422);
  }

  try {
    assertPassword(input.newPassword);
  } catch (err) {
    throw new DomainError(
      "VALIDATION_ERROR",
      err instanceof Error ? err.message : "Password does not meet security rules",
      422
    );
  }

  const target = await database.query.users.findFirst({
    where: and(
      eq(users.id, context.actor.id),
      eq(users.shopId, context.shop.id),
      eq(users.active, true)
    ),
  });

  if (!target) {
    throw new DomainError("NOT_FOUND", "User not found", 404);
  }

  const credential = await database.query.authAccounts.findFirst({
    where: and(eq(authAccounts.userId, target.id), eq(authAccounts.providerId, "credential")),
  });
  const currentPasswordHash = credential?.password;
  if (!currentPasswordHash || !verifyPassword(input.currentPassword, currentPasswordHash)) {
    throw new DomainError("UNAUTHORIZED", "Current password is incorrect", 401, { currentPassword: "Current password is incorrect" });
  }
  // Otherwise the admin who made a first password would still know it.
  if (input.newPassword === input.currentPassword) {
    const message = "New password must differ from the current password";
    throw new DomainError("VALIDATION_ERROR", message, 422, { newPassword: message });
  }

  const nowIso = now.toISOString();
  const hashedPassword = hashPassword(input.newPassword);

  const setCredential = overrides.setCredentialPassword ?? (async (db, userId, password) => {
    const result = await db.update(authAccounts).set({ password, updatedAt: new Date() }).where(
      and(eq(authAccounts.userId, userId), eq(authAccounts.providerId, "credential"), eq(authAccounts.password, currentPasswordHash))
    ).run();
    if (result.rowsAffected !== 1) throw new DomainError("CONFLICT", "User was modified concurrently", 409);
  });
  const revokeSessions = overrides.revokeAllUserSessions ?? revokeAllUserSessions;

  await database.transaction(async (tx) => {
    await tx.update(users).set({ mustChangePassword: false, temporaryPasswordIssuedAt: null, temporaryPasswordExpiresAt: null }).where(and(eq(users.id, target.id), eq(users.shopId, context.shop.id))).run();
    await setCredential(tx, target.id, hashedPassword);
    await revokeSessions(tx, target.id);

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: context.shop.id,
      actor: context.actor.id,
      action: "user.password_changed",
      entityType: "user",
      entityId: target.id,
      detailsJson: JSON.stringify({ selfService: true }),
      createdAt: nowIso,
    });

    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: context.shop.id,
      actor: context.actor.id,
      action: "user.sessions_revoked",
      entityType: "user",
      entityId: target.id,
      detailsJson: JSON.stringify({ reason: "password_changed", selfService: true }),
      createdAt: nowIso,
    });
  });

  return { changed: true, requireSignIn: true };
}
