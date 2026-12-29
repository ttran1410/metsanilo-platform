"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Boxes, ChevronDown, ClipboardList, Gauge, KeyRound, LockKeyhole, MapPinned, Pencil, Plus, RefreshCcw, Save, ShieldAlert, ShieldCheck, ShoppingBasket, Store, UserRoundX, UsersRound, type LucideIcon } from "lucide-react";
import {
  defaultPermissionsForRole,
  isHighRiskPermission,
  PERMISSION_GROUP,
  PERMISSIONS,
  permissionLabel,
  type Permission,
  type PermissionGroup,
  type Role,
} from "@/lib/permissions";
import { AdminEmptyState, AdminNotice, AdminStatusBadge } from "../presentation";
import { AdminPagination } from "../ui/admin-pagination";
import { AdminRowActionMenu, IconEye, IconLock, IconPencil } from "../ui/admin-row-action-menu";
import { UserQueryToolbar } from "./list/user-query-toolbar";
import { UserWorkspaceProvider, useUserWorkspace } from "./user-workspace-provider";
import { UserActionDialogs } from "./dialogs/user-action-dialogs";
import { UserProfileEditDialog } from "./dialogs/user-profile-edit-dialog";
import { usePermissionEditorController } from "./actions/use-permission-editor-controller";
import { useUserAccountActionController } from "./actions/use-user-account-action-controller";
import { useUserProfileEditorController } from "./actions/use-user-profile-editor-controller";
import { dateKeyInTimezone, formatDateTime } from "@/lib/format";
import { userTargetActions } from "@/domain/user-target-rules";
import { readAdminResponse } from "@/app/admin/shared/admin-response";

export type UserRow = {
  id: string;
  email: string | null;
  displayName: string;
  role: Role;
  active?: boolean;
  mustChangePassword?: boolean;
  createdAt?: string;
  permissions: string[];
  customOverrides?: {
    granted: string[];
    revoked: string[];
  };
};

export type CreatedUser = Pick<UserRow, "id" | "email" | "displayName" | "role">;

export type UsersPage = {
  items: UserRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasNextPage: boolean;
};

type SessionItem = {
  id: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: string;
  lastActivityAt?: string;
  idleExpiresAt?: string;
  absoluteExpiresAt?: string;
  effectiveExpiresAt?: string;
  remainingSeconds?: number;
  warning?: boolean;
};

type AuditItem = {
  id: string;
  action: string;
  actor: string;
  detailsJson: string;
  createdAt: string;
};

const PERMISSION_GROUP_DISPLAY: Array<{ key: PermissionGroup; label: string; icon: LucideIcon }> = [
  { key: "overview", label: "Overview and notifications", icon: Gauge },
  { key: "orders", label: "Orders and fulfilment", icon: ShoppingBasket },
  { key: "reports", label: "Reports", icon: ClipboardList },
  { key: "availability", label: "Availability and delivery", icon: MapPinned },
  { key: "customers", label: "Customer context", icon: UsersRound },
  { key: "catalog", label: "Product catalog", icon: Boxes },
  { key: "content", label: "Reviews and storefront content", icon: Store },
  { key: "administration", label: "System administration", icon: ShieldCheck },
];

/** Built from PERMISSIONS, so the editor shows every permission the server accepts (#604 B2). */
export const PERMISSION_GROUPS: Array<{ label: string; icon: LucideIcon; permissions: Permission[] }> = PERMISSION_GROUP_DISPLAY.map(({ key, label, icon }) => ({
  label,
  icon,
  permissions: PERMISSIONS.filter((permission) => PERMISSION_GROUP[permission] === key),
}));



function UserWorkspaceContent({
  usersPage,
  onRefreshUsers,
  actorRole = "MANAGER",
  actorId,
  canManageUsers,
  canAssignPermissions,
  canResetPasswords,
  canReadPermissions = true,
}: {
  usersPage: UsersPage;
  onRefreshUsers: () => Promise<void>;
  canReadPermissions?: boolean;
  actorRole?: Role;
  actorId?: string;
  canManageUsers: boolean;
  canAssignPermissions: boolean;
  canResetPasswords: boolean;
}) {
  const usersList = usersPage.items;
  const pageSizeOptions = [...new Set([20, 50, 100, usersPage.pageSize])].sort((a, b) => a - b);
  const workspace = useUserWorkspace();
  const { selectedId, setSelectedId, searchQuery, setSearchQuery, roleFilter, setRoleFilter, viewMode, setViewMode, mobileView, setMobileView, setCurrentPage, setPageSize } = workspace;

  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [audit, setAudit] = useState<AuditItem[]>([]);

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [showWizard, setShowWizard] = useState(false);
  const [createdInfo, setCreatedInfo] = useState<{ user: CreatedUser; tempPassword: string } | null>(null);
  const [confirmation, setConfirmation] = useState<{ title: string; description: string; confirmLabel: string; destructive?: boolean; onConfirm: () => Promise<void> } | null>(null);

  const metrics = useMemo(() => {
    const total = usersPage.total;
    const adminManagers = usersList.filter((u) => u.role === "ADMIN" || u.role === "MANAGER").length;
    const staffPickers = usersList.filter((u) => u.role === "STAFF" || u.role === "CONTENT_CREATOR").length;
    const customOverrides = usersList.filter(
      (u) => (u.customOverrides?.granted?.length ?? 0) > 0 || (u.customOverrides?.revoked?.length ?? 0) > 0
    ).length;

    return { total, adminManagers, staffPickers, customOverrides };
  }, [usersList, usersPage.total]);

  const selectedUser = useMemo(() => {
    return usersList.find((u) => u.id === selectedId) ?? usersList[0];
  }, [usersList, selectedId]);

  // Load user sessions & audit
  const extrasRequestRef = useRef<AbortController | null>(null);
  async function loadUserExtras(id: string) {
    extrasRequestRef.current?.abort();
    const controller = new AbortController();
    setSelectedId(id);
    setMobileView("detail");
    try {
      const response = await fetch(`/api/admin/users/${id}`, { cache: "no-store", signal: controller.signal, headers: { "x-admin-request-scope": "user-detail" } });
      const body = await readAdminResponse(response);
      if (controller.signal.aborted) return;
      if (response.ok && body.data) {
        setSessions(body.data.sessions ?? []);
        setAudit(body.data.audit ?? []);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      /* ignore */
    }
  }

  useEffect(() => () => extrasRequestRef.current?.abort(), []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (selectedId) void loadUserExtras(selectedId);
    }, 0);
    return () => window.clearTimeout(timer);
    // Load the initially selected user's lifecycle context once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function refreshUsersList(idToSelect?: string) {
    try {
      await onRefreshUsers();
      const targetId = idToSelect ?? selectedId;
      if (targetId) void loadUserExtras(targetId);
    } catch {
      /* ignore */
    }
  }

  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (activeMenuId && !(event.target as HTMLElement).closest(".row-action-menu")) {
        setActiveMenuId(null);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [activeMenuId]);

  const { pendingPermissions, setPendingPermissions, savingPermissions, stagePermission, savePermissionChanges } =
    usePermissionEditorController(selectedUser, refreshUsersList, setError, setMessage);

  const {
    handleResetToDefaults,
    handleToggleActive,
    handleResetPassword,
    handleRevokeSessions,
    handleRevokeSingleSession,
  } = useUserAccountActionController({
    selectedUser,
    setConfirmation,
    setCreatedInfo,
    setError,
    setMessage,
    refreshUser: refreshUsersList,
    reloadExtras: loadUserExtras,
  });

  const [editingUser, setEditingUser] = useState<UserRow | null>(null);
  const { savingEdit, handleSaveUserEdit, permissionReview, clearPermissionReview } = useUserProfileEditorController({
    editingUser,
    closeEditor: () => setEditingUser(null),
    setError,
    setMessage,
    refreshUser: refreshUsersList,
  });

  const selectedDefaults = selectedUser ? defaultPermissionsForRole(selectedUser.role) : [];
  const editable =
    canAssignPermissions &&
    selectedUser &&
    (actorRole === "ADMIN" || selectedUser.role === "STAFF" || selectedUser.role === "CONTENT_CREATOR") &&
    selectedUser.role !== "ADMIN" && selectedUser.id !== actorId;

  const targetActions = (target: { id: string; role: Role }) => userTargetActions({ id: actorId ?? "", role: actorRole }, target);
  const selectedActions = selectedUser ? targetActions(selectedUser) : undefined;
  const canEditSelected = canManageUsers && Boolean(selectedActions && (selectedActions.canEditName || selectedActions.canChangeRole));

  const canManageTargetSessions =
    canManageUsers &&
    selectedUser &&
    (actorRole === "ADMIN" ||
      (actorRole === "MANAGER" &&
        selectedUser.role !== "ADMIN" &&
        (selectedUser.role !== "MANAGER" || selectedUser.id === actorId)));

  const pendingPermissionCount = Object.keys(pendingPermissions).length;

  return (
    <section className="admin-users-workspace shell pb-10 flex flex-col gap-4">
      {message && <AdminNotice tone="success" live>{message}</AdminNotice>}
      {error && <AdminNotice tone="error" live>{error}</AdminNotice>}

      <div className="admin-user-metrics">
        <div>
          <span>Matching team</span>
          <strong>{metrics.total}</strong>
          <small>Staff accounts</small>
        </div>

        <div>
          <span>Privileged roles</span>
          <strong>{metrics.adminManagers}</strong>
          <small>Admin and manager on this page</small>
        </div>

        <div>
          <span>Operational roles</span>
          <strong>{metrics.staffPickers}</strong>
          <small>Staff and content on this page</small>
        </div>

        <div>
          <span>Custom access</span>
          <strong>{metrics.customOverrides}</strong>
          <small>Users with overrides on this page</small>
        </div>
      </div>

      <div className="admin-users-viewbar">
        <div className="admin-users-view-switch" role="group" aria-label="Roster view">
          <button
            type="button"
            className={`btn text-xs px-3.5 py-1.5 font-bold transition-all ${
              viewMode === "split" ? "bg-primary text-white shadow-xs" : "btn-secondary"
            }`}
            onClick={() => setViewMode("split")}
          >
             Directory and detail
          </button>

          <button
            type="button"
            className={`btn text-xs px-3.5 py-1.5 font-bold transition-all ${
              viewMode === "table" ? "bg-primary text-white shadow-xs" : "btn-secondary"
            }`}
            onClick={() => setViewMode("table")}
          >
             Team table
          </button>
        </div>

        {canManageUsers && (
          <button
            type="button"
            className="btn bg-emerald-700 hover:bg-emerald-800 text-white text-xs py-1.5 px-3 font-bold shadow-xs"
            onClick={() => setShowWizard(true)}
          >
             <Plus aria-hidden="true" /> Add team member
          </button>
        )}
      </div>

      {/* WORKSPACE CONTENT AREA */}
      {viewMode === "table" ? (
        /* TABLE MATRIX VIEW */
        <div className="card p-4 overflow-x-auto border border-line">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3 mb-3">
            <UserQueryToolbar query={searchQuery} role={roleFilter} onQueryChange={setSearchQuery} onRoleChange={setRoleFilter} />

            <span className="text-xs muted font-semibold">Showing {usersList.length} of {usersPage.total} team members</span>
          </div>

          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-line text-muted font-bold uppercase text-[10px] tracking-wider">
                <th className="pb-3 pt-1 px-3">Team Member</th>
                <th className="pb-3 pt-1 px-3">Role</th>
                <th className="pb-3 pt-1 px-3">Account Status</th>
                <th className="pb-3 pt-1 px-3">RBAC Overrides</th>
                <th className="pb-3 pt-1 px-3 text-right">Quick Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {usersList.map((u) => {
                const grantedCount = u.customOverrides?.granted?.length ?? 0;
                const revokedCount = u.customOverrides?.revoked?.length ?? 0;
                const hasOverrides = grantedCount > 0 || revokedCount > 0;

                return (
                  <tr key={u.id} className="hover:bg-surface-muted/60 transition-colors">
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full bg-surface-muted border border-line flex items-center justify-center font-bold text-xs text-primary shrink-0">
                          {u.displayName.slice(0, 1).toUpperCase()}
                        </div>
                        <div>
                          <strong className="text-ink font-bold block">{u.displayName}</strong>
                          <span className="muted text-[11px]">{u.email ?? "No email"}</span>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                          u.role === "ADMIN"
                            ? "bg-surface-muted text-ink border-line"
                            : u.role === "MANAGER"
                            ? "bg-surface-muted text-ink border-line"
                            : u.role === "STAFF"
                            ? "bg-emerald-100 text-emerald-900 border-emerald-300"
                            : "bg-surface-muted text-ink/80 border-line"
                        }`}
                      >
                        {u.role}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      {u.active === false ? (
                        <span className="bg-rose-100 text-rose-800 text-[10px] font-bold px-2 py-0.5 rounded border border-rose-300">
                          Suspended
                        </span>
                      ) : u.mustChangePassword ? (
                        <span className="bg-amber-100 text-amber-900 text-[10px] font-bold px-2 py-0.5 rounded border border-amber-300">
                          Must Reset Password
                        </span>
                      ) : (
                        <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2 py-0.5 rounded border border-emerald-300">
                          Active
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      {hasOverrides ? (
                        <div className="flex items-center gap-1.5">
                          {grantedCount > 0 && (
                            <span className="bg-emerald-50 text-emerald-700 text-[10px] font-bold px-1.5 py-0.5 rounded border border-emerald-200">
                              +{grantedCount} Granted
                            </span>
                          )}
                          {revokedCount > 0 && (
                            <span className="bg-rose-50 text-rose-700 text-[10px] font-bold px-1.5 py-0.5 rounded border border-rose-200">
                              -{revokedCount} Revoked
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] muted">Role Defaults ({u.permissions.length})</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right">
                      <AdminRowActionMenu
                        items={[
                          {
                            id: "view-rbac",
                            label: "View RBAC & Audit",
                            icon: <IconEye />,
                            onClick: () => {
                              void loadUserExtras(u.id);
                              setViewMode("split");
                            },
                          },
                          ...(canManageUsers && (targetActions(u).canEditName || targetActions(u).canChangeRole)
                            ? [
                                {
                                  id: "edit-profile",
                                  label: "Edit Profile",
                                  icon: <IconPencil />,
                                  onClick: () => {
                                    setEditingUser(u);
                                  },
                                },
                              ]
                            : []),
                          ...(canResetPasswords && targetActions(u).canResetPassword
                            ? [
                                {
                                  id: "reset-password",
                                  label: "Reset Password",
                                  icon: <IconLock />,
                                  onClick: () => {
                                    void handleResetPassword(u);
                                  },
                                },
                              ]
                            : []),
                        ]}
                      />
                    </td>
                  </tr>
                );
              })}
              {usersList.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center muted italic">
                    No team members match search query.
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <AdminPagination
            page={usersPage.page}
            limit={usersPage.pageSize}
            total={usersPage.total}
            pageSizeOptions={pageSizeOptions}
            onPageChange={setCurrentPage}
            onLimitChange={setPageSize}
            itemLabel="members"
          />
        </div>
      ) : (
        /* MASTER-DETAIL SPLIT WORKSPACE GRID */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* LEFT MASTER SIDEBAR (4 Cols) */}
          <aside className={`lg:col-span-4 card p-4 flex flex-col gap-3 max-h-[85vh] sticky top-4 ${
            mobileView === "detail" ? "hidden lg:flex" : "flex"
          }`}>
            <div className="flex items-center justify-between border-b border-line pb-2.5">
              <div>
                <span className="eyebrow text-primary">TEAM ROSTER</span>
                <h2 className="text-base font-bold text-ink">User Directory ({usersPage.total})</h2>
              </div>
            </div>

            <UserQueryToolbar query={searchQuery} role={roleFilter} onQueryChange={setSearchQuery} onRoleChange={setRoleFilter} />

            {/* USER ROSTER LIST */}
            <div
              className="overflow-y-auto flex flex-col divide-y divide-line pr-1 border border-line rounded-xl flex-1"
            >
              {usersList.map((u) => {
                const isSelected = u.id === selectedUser?.id;

                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => void loadUserExtras(u.id)}
                    className={`p-3 text-left transition-colors flex items-center justify-between gap-3 ${
                      isSelected ? "bg-primary/5 font-bold" : "hover:bg-surface-muted"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-surface-muted border border-line flex items-center justify-center font-bold text-xs text-primary shrink-0">
                        {u.displayName.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="truncate">
                        <strong className="text-ink text-xs block truncate font-bold">{u.displayName}</strong>
                        <span className="muted text-[11px] block truncate">{u.email ?? "No email"}</span>
                      </div>
                    </div>

                    <div className="flex flex-col items-end shrink-0 gap-1">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          u.role === "ADMIN"
                            ? "bg-surface-muted text-ink border-line"
                            : u.role === "MANAGER"
                            ? "bg-surface-muted text-ink border-line"
                            : u.role === "STAFF"
                            ? "bg-emerald-100 text-emerald-900 border-emerald-300"
                            : "bg-surface-muted text-ink/80 border-line"
                        }`}
                      >
                        {u.role}
                      </span>
                      {u.active === false && (
                        <span className="text-[10px] text-danger font-bold">Suspended</span>
                      )}
                    </div>
                  </button>
                );
              })}

              {usersList.length === 0 && (
                <p className="p-6 text-center text-xs muted italic">No users found.</p>
              )}
            </div>

            <AdminPagination
              compact
              page={usersPage.page}
              limit={usersPage.pageSize}
              total={usersPage.total}
              pageSizeOptions={pageSizeOptions}
              onPageChange={setCurrentPage}
              onLimitChange={setPageSize}
            />
          </aside>

          {/* RIGHT DETAIL WORKSPACE (8 Cols) */}
          {selectedUser ? (
            <main className={`lg:col-span-8 flex flex-col gap-4 ${
              mobileView === "list" ? "hidden lg:flex" : "flex"
            }`}>
              {/* Mobile Back Header */}
              <div className="lg:hidden">
                <button
                  type="button"
                  className="btn btn-secondary text-xs px-3.5 py-2 font-bold flex items-center gap-1.5 w-full justify-center"
                  onClick={() => setMobileView("list")}
                >
                  <ArrowLeft aria-hidden="true" /> Back to team directory
                </button>
              </div>

              {/* USER OVERVIEW CARD */}
              <div className="card p-5 flex flex-col gap-4">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-primary/10 border border-primary/30 flex items-center justify-center text-lg font-black text-primary">
                      {selectedUser.displayName.slice(0, 1).toUpperCase()}
                    </div>

                    <div>
                      <span className="eyebrow text-primary">USER ACCESS PROFILE</span>
                      <h2 className="text-xl font-bold text-ink">{selectedUser.displayName}</h2>
                      <p className="text-xs muted">
                        {selectedUser.email ?? "No email registered"} · Joined{" "}
                        {selectedUser.createdAt ? dateKeyInTimezone("Europe/Helsinki", selectedUser.createdAt) : "Earlier"}
                      </p>
                    </div>
                  </div>

                  <div className="admin-user-profile-status">
                    <AdminStatusBadge status="NEUTRAL" label={selectedUser.role.replaceAll("_", " ")} />
                    <AdminStatusBadge status={selectedUser.active === false ? "CANCELLED" : selectedUser.mustChangePassword ? "UNPAID" : "CONFIRMED"} label={selectedUser.active === false ? "Suspended" : selectedUser.mustChangePassword ? "Password change required" : "Active"} />
                  </div>
                </div>

                <div className="admin-user-lifecycle-actions" aria-label="Account actions">
                  {canEditSelected && <button type="button" className="btn" onClick={() => setEditingUser(selectedUser)}><Pencil aria-hidden="true" />Edit profile and role</button>}
                  {canResetPasswords && selectedActions?.canResetPassword && <button type="button" className="btn btn-secondary" onClick={() => void handleResetPassword()}><KeyRound aria-hidden="true" />Reset password</button>}
                  {canManageUsers && selectedActions?.canSetActive && <button type="button" className={`btn btn-secondary ${selectedUser.active !== false ? "text-danger" : ""}`} onClick={() => void handleToggleActive(selectedUser.active === false)}>{selectedUser.active !== false ? <><UserRoundX aria-hidden="true" />Suspend account</> : <><ShieldCheck aria-hidden="true" />Activate account</>}</button>}
              </div>

              <div className="admin-user-access-summary">
                <div>
                  <span>Role defaults <strong>{selectedDefaults.length}</strong></span>
                  <span>Effective permissions <strong>{selectedUser.permissions.length}</strong></span>
                  <span>Active sessions <strong>{sessions.length}</strong></span>
                </div>

                {canManageTargetSessions && (
                  <button
                    type="button"
                    className="btn btn-secondary text-xs py-1 px-2.5 text-danger font-semibold"
                    disabled={sessions.length === 0}
                    onClick={() => void handleRevokeSessions()}
                  >
                    <LockKeyhole aria-hidden="true" /> Revoke all sessions
                  </button>
                )}
              </div>
            </div>

            {canReadPermissions && <div className="card p-4 md:p-5 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
                <div>
                  <span className="eyebrow">Effective access</span>
                  <h3 className="text-base font-bold text-ink">Permissions by operational domain</h3>
                  <p className="text-xs muted">{selectedUser.role === "ADMIN" ? "ADMIN always has full access. Permission overrides do not apply." : "Role defaults provide the baseline. Custom changes are reviewed and saved together."}</p>
                </div>

                {editable && (
                  <button
                    type="button"
                    className="btn btn-secondary text-xs py-1.5 px-3"
                    onClick={() => void handleResetToDefaults()}
                  >
                    <RefreshCcw aria-hidden="true" /> Reset overrides
                  </button>
                )}
              </div>

              {pendingPermissionCount > 0 && (
                <div className="admin-permission-savebar" role="status">
                  <div><strong>{pendingPermissionCount} unsaved {pendingPermissionCount === 1 ? "change" : "changes"}</strong><span>Review highlighted permissions before saving.</span></div>
                  <div><button type="button" className="btn btn-secondary" disabled={savingPermissions} onClick={() => setPendingPermissions({})}>Discard</button><button type="button" className="btn" disabled={savingPermissions} onClick={() => void savePermissionChanges()}><Save aria-hidden="true" />{savingPermissions ? "Saving…" : "Save access changes"}</button></div>
                </div>
              )}

              <div className="admin-permission-groups">
                {PERMISSION_GROUPS.map((group, groupIndex) => {
                  const GroupIcon = group.icon;
                  const grantedCount = group.permissions.filter((permission) => pendingPermissions[permission] ?? selectedUser.permissions.includes(permission)).length;
                  const pendingInGroup = group.permissions.filter((permission) => pendingPermissions[permission] !== undefined).length;
                  return <details key={group.label} open={groupIndex === 0}>
                    <summary>
                      <span><GroupIcon aria-hidden="true" /><strong>{group.label}</strong></span>
                      <span>{grantedCount} of {group.permissions.length} granted{pendingInGroup ? ` · ${pendingInGroup} pending` : ""}<ChevronDown aria-hidden="true" /></span>
                    </summary>

                    <div className="admin-permission-grid">
                      {group.permissions.map((permKey) => {
                        const isRoleDefault = selectedDefaults.includes(permKey);
                        const isGranted = pendingPermissions[permKey] ?? selectedUser.permissions.includes(permKey);
                        const isHighRisk = isHighRiskPermission(permKey);
                        const isPending = pendingPermissions[permKey] !== undefined;

                        const isCustomGranted =
                          selectedUser.customOverrides?.granted.includes(permKey);
                        const isCustomRevoked =
                          selectedUser.customOverrides?.revoked.includes(permKey);

                        return (
                          <div
                            key={permKey}
                            className={`admin-permission-row${isGranted ? " is-granted" : ""}${isPending ? " is-pending" : ""}`}
                          >
                            <div className="flex flex-col gap-0.5 min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-ink truncate">
                                  {permissionLabel(permKey)}
                                </span>
                                {isHighRisk && (
                                  <span title="High-risk permission" className="admin-permission-risk"><ShieldAlert aria-hidden="true" /></span>
                                )}
                              </div>

                              <span className="font-mono text-[10px] muted truncate">{permKey}</span>

                              <div className="flex items-center gap-1 mt-1">
                                {isRoleDefault && !isCustomRevoked && (
                                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-surface-muted font-semibold muted border border-line">
                                    Role Default
                                  </span>
                                )}

                                {isCustomGranted && (
                                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-900 font-bold border border-emerald-300">
                                    + Granted
                                  </span>
                                )}

                                {isCustomRevoked && (
                                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-rose-100 text-rose-900 font-bold border border-rose-300">
                                    - Revoked
                                  </span>
                                )}
                                {isPending && <span className="admin-status-badge admin-status-warning">Pending {isGranted ? "grant" : "revoke"}</span>}
                              </div>
                            </div>

                            {editable && (
                              <button
                                type="button"
                                className={`btn text-xs py-1 px-2.5 font-bold shrink-0 ${
                                  isGranted ? "btn-secondary text-danger" : "btn-primary"
                                }`}
                                onClick={() => stagePermission(permKey, !isGranted)}
                              >
                                {isGranted ? "Remove" : "Add"}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </details>;
                })}
              </div>
            </div>}

            {/* SESSIONS & AUDIT FEED SECTION */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Active Sessions */}
              <div className="card p-4 flex flex-col gap-3">
                <h4 className="admin-user-panel-title">
                  <LockKeyhole aria-hidden="true" /> Active sessions <span>{sessions.length}</span>
                </h4>

                <div className="flex flex-col gap-2.5 max-h-56 overflow-y-auto">
                  {sessions.map((s) => (
                    <div
                      key={s.id}
                      className="p-3 bg-surface-muted rounded-xl border border-line text-xs flex flex-col gap-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-ink truncate">{s.userAgent || "Browser Session"}</div>
                          <div className="muted text-[11px] font-mono mt-0.5">IP: {s.ipAddress || "Masked IP"}</div>
                        </div>
                        {canManageTargetSessions && (
                          <button
                            type="button"
                            className="btn btn-secondary text-xs py-0.5 px-2 text-danger shrink-0 font-medium"
                            onClick={() => void handleRevokeSingleSession(s.id)}
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                      <div className="muted text-[11px] border-t border-line/60 pt-1.5 flex justify-between font-mono">
                        <span>Active: {formatDateTime(s.lastActivityAt ?? s.createdAt)}</span>
                        <span>Expires: {s.effectiveExpiresAt ? formatDateTime(s.effectiveExpiresAt) : "—"}</span>
                      </div>
                    </div>
                  ))}

                  {sessions.length === 0 && (
                    <p className="text-xs muted italic p-2">No active browser sessions.</p>
                  )}
                </div>
              </div>

              {/* User Audit Feed */}
              <div className="card p-4 flex flex-col gap-3">
                <h4 className="admin-user-panel-title"><ClipboardList aria-hidden="true" /> User audit trail <span>{audit.length}</span></h4>

                <div className="flex flex-col gap-2 max-h-48 overflow-y-auto">
                  {audit.map((a) => (
                    <div key={a.id} className="p-2.5 bg-surface-muted rounded-xl border border-line text-xs">
                      <div className="font-bold text-ink">{a.action}</div>
                      <div className="muted text-[11px] flex justify-between mt-0.5 font-mono">
                        <span>By: {a.actor}</span>
                        <span>{dateKeyInTimezone("Europe/Helsinki", a.createdAt)}</span>
                      </div>
                    </div>
                  ))}

                  {audit.length === 0 && (
                    <p className="text-xs muted italic p-2">No audit entries recorded.</p>
                  )}
                </div>
              </div>
            </div>
          </main>
        ) : (
          <main className="lg:col-span-8">
            <AdminEmptyState
              title="No User Selected"
              description="Select a user from the directory to view permissions and active sessions."
            />
          </main>
        )}
      </div>
    )}

      {/* EDIT USER PROFILE MODAL */}
      <UserProfileEditDialog user={editingUser} actorId={actorId} actorRole={actorRole} saving={savingEdit} permissionReview={permissionReview} onRoleChange={clearPermissionReview} onCancel={() => { clearPermissionReview(); setEditingUser(null); }} onSubmit={(event) => void handleSaveUserEdit(event)} />

      <UserActionDialogs
        actorRole={actorRole}
        showWizard={showWizard}
        confirmation={confirmation}
        createdInfo={createdInfo}
        onCloseWizard={() => setShowWizard(false)}
        onCreated={(createdUser, tempPassword) => {
          setShowWizard(false);
          setCreatedInfo({ user: createdUser as CreatedUser, tempPassword });
          void refreshUsersList(createdUser.id);
        }}
        onCancelConfirmation={() => setConfirmation(null)}
        onConfirm={async () => { const action = confirmation?.onConfirm; setConfirmation(null); if (action) await action(); }}
        onDismissPassword={() => setCreatedInfo(null)}
        onCopyPassword={(password) => { void navigator.clipboard.writeText(password); setMessage("Temporary password copied to clipboard!"); }}
      />
    </section>
  );
}

export function UsersWorkspace(props: {
  usersPage: UsersPage;
  onRefreshUsers: () => Promise<void>;
  /** The permission matrix needs `shop_permissions.read`; the page passes it, and it defaults on for stories and tests (#604 C9). */
  canReadPermissions?: boolean;
  actorRole?: Role;
  actorId?: string;
  canManageUsers: boolean;
  canAssignPermissions: boolean;
  canResetPasswords: boolean;
}) {
  return (
    <UserWorkspaceProvider
      initialSelectedId={props.usersPage.items[0]?.id ?? ""}
    >
      <UserWorkspaceContent {...props} />
    </UserWorkspaceProvider>
  );
}
