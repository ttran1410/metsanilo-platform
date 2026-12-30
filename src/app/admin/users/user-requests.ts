import type { RolePermissionReview } from "@/domain/admin-user-actions";
import type { Role } from "@/lib/permissions";
import { AdminRequestError, adminRequest, supportIdOf } from "../shared/admin-response";
import { permissionsOf, type AccessDraft, type UserRow } from "./user-access";

export const userPath = (id: string) => `/api/admin/users/${encodeURIComponent(id)}`;
const send = <Answer = unknown>(path: string, method: string, body?: unknown) => adminRequest<Answer>(path, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });

export type UserDetail = Pick<UserRow, "permissions" | "customOverrides"> & { user: Omit<UserRow, "permissions" | "customOverrides"> };
export const userOf = ({ user, permissions, customOverrides }: UserDetail): UserRow => ({ ...user, permissions, customOverrides });
export const loadUser = async (id: string) => userOf(await adminRequest<UserDetail>(userPath(id), { cache: "no-store" }));

export type FirstPassword = { displayName: string; role: Role; password: string };
export async function createUser(input: { displayName: string; email: string; role: Role }): Promise<FirstPassword> {
  const { temporaryPassword } = await send<{ temporaryPassword: string }>("/api/admin/users", "POST", input);
  return { displayName: input.displayName, role: input.role, password: temporaryPassword };
}
export async function giveFirstPassword({ id, displayName, role }: UserRow): Promise<FirstPassword> {
  const { temporaryPassword } = await send<{ temporaryPassword: string }>(`${userPath(id)}/password`, "POST");
  return { displayName, role, password: temporaryPassword };
}

/** Role and permissions together. Without the permission to assign, only the role is sent and the differences stay as they are. */
export function saveAccess(draft: AccessDraft, canAssign: boolean, permissionReview?: RolePermissionReview) {
  const { base, role } = draft;
  return canAssign
    ? send(`${userPath(base.id)}/access`, "PUT", { role, permissions: permissionsOf(draft), expected: { role: base.role, permissions: base.permissions }, permissionReview })
    : send(userPath(base.id), "PATCH", { action: "role", role, permissionReview });
}
export const saveName = (id: string, displayName: string) => send(userPath(id), "PATCH", { action: "update", displayName });
export const setActive = (id: string, active: boolean) => send(userPath(id), "PATCH", { action: "active", active });
export const signOutEverywhere = (id: string) => send(userPath(id), "PATCH", { action: "revoke_sessions" });

export type UserFailure = { title: string; text: string; supportId?: string };
/** `title` says what did not happen, such as "Not saved." */
export function userFailure(error: unknown, title: string): UserFailure {
  const supportId = supportIdOf(error);
  if (!(error instanceof AdminRequestError) || error.status >= 500 || !error.code) return { title: "We could not reach the shop.", text: "It is not known if the change was saved. Check before you try again.", supportId };
  return { title, text: error.message, supportId };
}
