"use client";

import { ArrowRight, Ban, ChevronRight, LogOut } from "lucide-react";
import { defaultPermissionsForRole, isHighRiskPermission, permissionLabel, type Permission, type Role } from "@/lib/permissions";
import { AdminBadge, AdminButton, AdminButtonLink, AdminHelp, AdminSelect, initials } from "../ui/admin-controls";
import { AdminListPreview, usePhone } from "../ui/admin-list";
import { AdminNote } from "../ui/admin-messages";
import { allowedActions, draftAccess, firstName, firstPasswordEnds, hasExpired, mayGive, PERMISSION_GROUPS, permissionsOf, roleName, rolesToGive, setPermission, type AccessDraft, type Actor, type UserPermissions, type UserRow } from "./user-access";
import type { UserFailure } from "./user-requests";

export type UserStep = "password" | "name" | "signOut" | "suspend" | "activate";
/** In the order of the menu. The panel shows the same steps as buttons. */
export const USER_STEPS: Array<{ id: UserStep; label: string; danger?: boolean }> = [
  { id: "password", label: "New first password" },
  { id: "name", label: "Change the name" },
  { id: "signOut", label: "Sign out everywhere" },
  { id: "activate", label: "Activate" },
  { id: "suspend", label: "Suspend", danger: true },
];
export function stepsFor(actor: Actor, user: UserRow, permissions: UserPermissions) {
  const can = allowedActions(actor, user, permissions);
  const open: Record<UserStep, boolean> = { password: can.password, name: can.name, signOut: can.signOut && user.active, suspend: can.active && user.active, activate: can.active && !user.active };
  return USER_STEPS.filter(({ id }) => open[id]);
}

export const SuspendedBadge = () => <AdminBadge tone="needs" icon={<Ban aria-hidden="true" />}>Suspended</AdminBadge>;

export function UserPanel({ user, actor, permissions, draft, busy, failure, onDraft, onSave, onStep, onClose }: {
  user: UserRow;
  actor: Actor;
  permissions: UserPermissions;
  draft: AccessDraft | null;
  busy: boolean;
  /** Why the last change was refused. */
  failure: UserFailure | null;
  onDraft: (draft: AccessDraft) => void;
  onSave: () => void;
  onStep: (step: UserStep) => void;
  onClose: () => void;
}) {
  const phone = usePhone();
  const can = allowedActions(actor, user, permissions);
  const steps = stepsFor(actor, user, permissions);
  const has = (step: UserStep) => steps.some(({ id }) => id === step);
  const access = draft ?? draftAccess(user);
  const on = new Set(permissionsOf(access));
  const defaults = new Set(defaultPermissionsForRole(access.role));
  const differs = (permission: Permission) => on.has(permission) !== defaults.has(permission);
  const differences = [...on].filter((permission) => !defaults.has(permission)).length + [...defaults].filter((permission) => !on.has(permission)).length;
  const unsaved = access.text !== access.saved;
  const canEdit = can.permissions && access.role !== "ADMIN";
  const closed = (permission: Permission) => !on.has(permission) && !mayGive(actor, permission, access.base);
  const canSave = can.role || can.permissions;
  const name = firstName(user);
  const self = user.id === actor.id;
  const inPanel = steps.filter(({ id }) => id === "password" || id === "name");

  const signOut = has("signOut") && <AdminButton disabled={busy} icon={phone && <LogOut aria-hidden="true" />} onClick={() => onStep("signOut")}>Sign out everywhere</AdminButton>;
  const suspend = has("suspend") ? <AdminButton className="ui-user-suspend" disabled={busy} icon={phone && <Ban aria-hidden="true" />} onClick={() => onStep("suspend")}>{phone ? "Suspend account" : "Suspend"}</AdminButton>
    : has("activate") && <AdminButton disabled={busy} onClick={() => onStep("activate")}>{phone ? "Activate account" : "Activate"}</AdminButton>;

  return (
    <AdminListPreview id={user.id} title={user.displayName} lead={<span className="ui-account-initials" aria-hidden="true">{initials(user.displayName)}</span>} badge={!user.active && <SuspendedBadge />} onClose={onClose} actions={(canSave || (!phone && suspend)) && <>
      {unsaved && <p className="ui-user-effect" role="status">{user.active ? `Not saved yet. Saving signs ${name} out.` : "Not saved yet."}</p>}
      {canSave && <AdminButton kind="main" disabled={!unsaved} saving={busy} onClick={onSave}>{access.role === access.base.role ? "Save permissions" : "Save role"}</AdminButton>}
      {!phone && suspend}
    </>}>
      {failure && <AdminNote kind="blocking-error" {...failure} />}
      {user.active && user.mustChangePassword && (hasExpired(user.temporaryPasswordExpiresAt)
        ? <AdminNote kind="blocking-warning" title="The first password has expired." text={`${name} cannot sign in until there is a new one.`} />
        : <p className="ui-user-quiet">{name} has not chosen an own password yet. The first one works until {firstPasswordEnds(user)}.</p>)}
      <div className="ui-user-role">
        {can.role
          ? <div className="ui-field"><div className="ui-field-label"><label htmlFor="user-role">Role</label><AdminHelp about="the role" text="The role sets the starting permissions. You can add or remove single ones below." /></div>
            <AdminSelect id="user-role" value={access.role} disabled={busy} onChange={(event) => onDraft(draftAccess(access.base, { role: event.target.value as Role, added: access.added, removed: access.removed }))}>{rolesToGive(actor, access).map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</AdminSelect></div>
          : <p><small>Role</small><strong>{roleName(user.role)}</strong></p>}
        {!phone && signOut}
      </div>
      {!canSave && <p className="ui-user-quiet">{self ? "Nobody changes their own role or permissions. Ask another admin." : permissions.canManage || permissions.canAssign ? "Only an admin can change this person." : "You can look, but not change users."}</p>}
      {permissions.canReadPermissions && <section aria-label="Permissions">
        <h3>Permissions <span>{access.role === "ADMIN" ? "An admin may do everything" : differences === 0 ? `Same as ${roleName(access.role)}` : `${differences} ${differences === 1 ? "differs" : "differ"} from ${roleName(access.role)}`}</span></h3>
        {canEdit && PERMISSION_GROUPS.some((group) => group.permissions.some(closed)) && <p className="ui-user-quiet">You can only give permissions that you have yourself.</p>}
        {PERMISSION_GROUPS.map((group) => {
          const different = group.permissions.filter(differs);
          return <details key={group.key} className="ui-user-group">
            <summary><span>{group.label}{different.map((permission) => <small key={permission}>{permissionLabel(permission)}, {on.has(permission) ? "added" : "removed"}</small>)}</span><span>{group.permissions.filter((permission) => on.has(permission)).length} on</span><ChevronRight aria-hidden="true" /></summary>
            <ul>{group.permissions.map((permission) => <li key={permission}><label><input type="checkbox" checked={on.has(permission)} disabled={!canEdit || busy || closed(permission)} onChange={(event) => onDraft(setPermission(access, permission, event.target.checked))} /><span>{permissionLabel(permission)}{isHighRiskPermission(permission) && <small>Sensitive</small>}</span></label></li>)}</ul>
          </details>;
        })}
        {canEdit && differences > 0 && ![...defaults].some(closed) && <AdminButton size="small" className="ui-user-reset" disabled={busy} onClick={() => onDraft(draftAccess(access.base, { role: access.role, added: [], removed: [] }))}>Same as {roleName(access.role)}</AdminButton>}
      </section>}
      {(inPanel.length > 0 || can.passwordNeedsAdmin || permissions.canReadAudit || (phone && (signOut || suspend))) && <section aria-label="Account">
        <h3>Account</h3>
        {can.passwordNeedsAdmin && <p className="ui-user-quiet">{name} may do more than you. Ask an admin for a new password.</p>}
        <div className="ui-user-account">
          {inPanel.map(({ id, label }) => <AdminButton key={id} disabled={busy} onClick={() => onStep(id)}>{label}</AdminButton>)}
          {phone && signOut}
          {phone && suspend}
          {permissions.canReadAudit && <AdminButtonLink kind="quiet" size="small" href={`/admin/audit?q=${encodeURIComponent(user.id)}&dateRange=all`}>What was changed<ArrowRight aria-hidden="true" /></AdminButtonLink>}
        </div>
      </section>}
    </AdminListPreview>
  );
}
