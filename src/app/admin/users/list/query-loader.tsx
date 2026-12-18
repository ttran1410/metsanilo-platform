"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Role } from "@/lib/permissions";
import { AdminLoadingState } from "../../presentation";
import { getAdminQuery, invalidateAdminQuery } from "../../shared/query-cache";
import { UsersWorkspace, type UserRow } from "../users-workspace";

export function UserQueryLoader({ actorRole, actorId, canManageUsers, canAssignPermissions, canResetPasswords }: { actorRole: Role; actorId?: string; canManageUsers: boolean; canAssignPermissions: boolean; canResetPasswords: boolean }) {
  const searchParams = useSearchParams();
  const [initialUsers, setInitialUsers] = useState<UserRow[] | null>(null);
  const params = new URLSearchParams();
  for (const key of ["q", "role", "page", "limit"]) { const value = searchParams.get(key); if (value) params.set(key, value); }
  const queryString = params.toString();
  const loadUsers = useCallback(async () => {
    const data = await getAdminQuery<UserRow[] | { items?: UserRow[] }>(`/api/admin/users?${queryString}`, "users-list");
    setInitialUsers(Array.isArray(data) ? data : data?.items ?? []);
  }, [queryString]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void loadUsers(); }, 300);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);
  if (!initialUsers) return <section className="shell py-8"><AdminLoadingState label="Loading Users &amp; Permissions Workspace…" /></section>;
  return <UsersWorkspace initialUsers={initialUsers} onRefreshUsers={async () => { invalidateAdminQuery("users-list"); await loadUsers(); }} actorRole={actorRole} actorId={actorId} canManageUsers={canManageUsers} canAssignPermissions={canAssignPermissions} canResetPasswords={canResetPasswords} />;
}
