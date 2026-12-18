"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Role } from "@/lib/permissions";
import { AdminLoadingState, AdminNotice } from "../../presentation";
import { getAdminQuery, invalidateAdminQuery } from "../../shared/query-cache";
import { UsersWorkspace, type UsersPage } from "../users-workspace";
import { parseUsersUrlState, serializeUsersUrlState } from "../url-state";

export function UserQueryLoader({ actorRole, actorId, canManageUsers, canAssignPermissions, canResetPasswords }: { actorRole: Role; actorId?: string; canManageUsers: boolean; canAssignPermissions: boolean; canResetPasswords: boolean }) {
  const searchParams = useSearchParams();
  const [usersPage, setUsersPage] = useState<UsersPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const requestRef = useRef(0);
  const state = parseUsersUrlState(searchParams);
  const params = new URLSearchParams({ q: state.searchQuery, page: String(state.page), pageSize: String(state.pageSize) });
  if (state.roleFilter !== "ALL") params.set("role", state.roleFilter);
  const queryString = params.toString();
  const loadUsers = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    setError("");
    try {
      const data = await getAdminQuery<UsersPage>(`/api/admin/users?${queryString}`, "users-list");
      if (request !== requestRef.current) return;
      if (!data) throw new Error("Unable to load users");
      setUsersPage(data);
      const current = new URLSearchParams(window.location.search);
      const next = serializeUsersUrlState(current, { ...parseUsersUrlState(current), page: data.page });
      if (next.toString() !== current.toString()) window.history.replaceState(window.history.state, "", `${window.location.pathname}?${next}`);
    } catch {
      if (request === requestRef.current) setError("Unable to load users. Please retry.");
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [queryString]);
  const loadUsersRef = useRef(loadUsers);
  useEffect(() => {
    loadUsersRef.current = loadUsers;
    const timer = window.setTimeout(() => { void loadUsers(); }, 300);
    return () => { window.clearTimeout(timer); requestRef.current += 1; };
  }, [loadUsers, retry]);

  return <div aria-busy={loading}>
    {error && <section className="shell py-4"><AdminNotice tone="error" live>{error} <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => { invalidateAdminQuery("users-list"); setLoading(true); setRetry((value) => value + 1); }}>Retry</button></AdminNotice></section>}
    {loading && <section className="shell py-4"><AdminLoadingState label={usersPage ? "Refreshing users…" : "Loading Users & Permissions Workspace…"} /></section>}
    {usersPage && <UsersWorkspace usersPage={usersPage} onRefreshUsers={async () => { invalidateAdminQuery("users-list"); await loadUsersRef.current(); }} actorRole={actorRole} actorId={actorId} canManageUsers={canManageUsers} canAssignPermissions={canAssignPermissions} canResetPasswords={canResetPasswords} />}
  </div>;
}
