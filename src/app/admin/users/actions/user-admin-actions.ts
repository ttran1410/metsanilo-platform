"use client";

import type { Permission, Role } from "@/lib/permissions";
import type { RolePermissionReview } from "@/domain/admin-user-actions";

export type UserActionResult<T = unknown> = { ok: boolean; status: number; data?: T; code?: string; message?: string; detail?: RolePermissionReview };

async function requestUser<T>(userId: string, init: RequestInit): Promise<UserActionResult<T>> {
  const response = await fetch(`/api/admin/users/${userId}`, init);
  const body = await response.json().catch(() => ({})) as { data?: T; code?: string; message?: string; detail?: RolePermissionReview };
  return { ok: response.ok, status: response.status, data: body.data, code: body.code, message: body.message, detail: body.detail };
}

export function updateUserStatus(userId: string, active: boolean) { return requestUser(userId, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "active", active }) }); }
export function revokeUserSessions(userId: string) { return requestUser(userId, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "revoke_sessions" }) }); }
export async function resetUserPassword(userId: string): Promise<UserActionResult<{ temporaryPassword: string }>> {
  const response = await fetch(`/api/admin/users/${userId}/password`, { method: "POST" });
  const body = await response.json().catch(() => ({})) as { data?: { temporaryPassword: string }; code?: string; message?: string };
  return { ok: response.ok, status: response.status, data: body.data, code: body.code, message: body.message };
}
export type UserRoleUpdateInput = { userId: string; displayName: string; nextRole: Role; permissionReview?: RolePermissionReview };

export function updateUserRole(input: UserRoleUpdateInput) {
  return requestUser(input.userId, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "update", displayName: input.displayName, role: input.nextRole, permissionReview: input.permissionReview }) });
}
export function resetUserPermissions(userId: string) { return requestUser(userId, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "reset_permissions" }) }); }
export type UserPermissionUpdateCommand = { userId: string; permission: Permission; granted: boolean };

export async function updateUserPermission(command: UserPermissionUpdateCommand) {
  const response = await fetch(`/api/admin/users/${command.userId}/permissions`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ permission: command.permission, granted: command.granted }) });
  const body = await response.json().catch(() => ({})) as { data?: unknown; code?: string; message?: string };
  return { ok: response.ok, status: response.status, data: body.data, code: body.code, message: body.message } satisfies UserActionResult;
}

export type InvitedUser = { user: { id: string; email: string; displayName: string; role: Role }; temporaryPassword: string; temporaryPasswordExpiresAt: string };

export async function inviteUser(input: { displayName: string; email: string; role: Role }): Promise<UserActionResult<InvitedUser>> {
  const response = await fetch("/api/admin/users", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  const body = await response.json().catch(() => ({})) as { data?: InvitedUser; code?: string; message?: string };
  return { ok: response.ok, status: response.status, data: body.data, code: body.code, message: body.message };
}

export async function revokeSingleUserSession(userId: string, sessionId: string, reason?: string): Promise<UserActionResult> {
  const response = await fetch(`/api/admin/users/${userId}/sessions`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scope: "single", sessionId, reason }),
  });
  const body = (await response.json().catch(() => ({}))) as { data?: unknown; code?: string; message?: string };
  return { ok: response.ok, status: response.status, data: body.data, code: body.code, message: body.message };
}

export async function revokeAllUserSessionsAdmin(userId: string, reason?: string): Promise<UserActionResult> {
  const response = await fetch(`/api/admin/users/${userId}/sessions`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scope: "all", reason }),
  });
  const body = (await response.json().catch(() => ({}))) as { data?: unknown; code?: string; message?: string };
  return { ok: response.ok, status: response.status, data: body.data, code: body.code, message: body.message };
}
