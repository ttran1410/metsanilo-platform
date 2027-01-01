import { userTargetActions } from "@/domain/user-target-rules";
import { dateKeyInTimezone } from "@/lib/format";
import { defaultPermissionsForRole, PERMISSION_GROUP, PERMISSIONS, type Permission, type PermissionGroup, type Role } from "@/lib/permissions";
import { shopTimezone } from "../shared/shop-location";

export type UserRow = {
  id: string;
  email: string | null;
  displayName: string;
  role: Role;
  active: boolean;
  mustChangePassword: boolean;
  temporaryPasswordExpiresAt: string | null;
  lastSeenAt: string | null;
  permissions: Permission[];
  /** Where the person differs from the role. */
  customOverrides: { granted: Permission[]; revoked: Permission[] };
};
export type UserPermissions = { canManage: boolean; canAssign: boolean; canResetPasswords: boolean; canReadPermissions: boolean; canReadAudit: boolean };
/** With the actor's own permissions: nobody gives one that they do not have (#1488). */
export type Actor = { id: string; role: Role; permissions: Permission[] };

/** In words, not as a list of permissions. */
export const ROLES: Array<{ value: Role; label: string; text: string }> = [
  { value: "STAFF", label: "Staff", text: "Orders, pickup, delivery and payments. No refunds or price changes." },
  { value: "MANAGER", label: "Manager", text: "Also prices, capacity and refunds." },
  { value: "CONTENT_CREATOR", label: "Content creator", text: "Product texts, photos, themes and reviews. No orders." },
  { value: "ADMIN", label: "Admin", text: "Everything, including users and settings." },
];
export const roleName = (role: Role) => ROLES.find(({ value }) => value === role)!.label;
/** Only an admin makes somebody a manager or an admin, and nobody gives a permission that they do not have. With a `draft`, for that person. */
export const rolesToGive = (actor: Actor, draft?: AccessDraft) => ROLES.filter(({ value }) => value === draft?.role || (
  (actor.role === "ADMIN" || value === "STAFF" || value === "CONTENT_CREATOR")
  && (draft ? permissionsOf({ ...draft, role: value }) : defaultPermissionsForRole(value)).every((permission) => mayGive(actor, permission, draft?.base))
));
/** What the person has already may stay, also after it was unticked and not saved. */
export const mayGive = (actor: Actor, permission: Permission, user?: UserRow) => actor.permissions.includes(permission) || Boolean(user?.permissions.includes(permission));

export const firstName = ({ displayName }: Pick<UserRow, "displayName">) => displayName.trim().split(/\s+/)[0];

const GROUP_LABELS: Record<PermissionGroup, string> = {
  orders: "Orders and payments",
  availability: "Availability",
  products: "Products and photos",
  customers: "Customers",
  inbox: "Inbox",
  pickers: "Pickers",
  storefront: "Reviews and storefront",
  reports: "Dashboard and reports",
  administration: "Settings, users, audit",
};
/** Built from PERMISSIONS, so the editor shows every permission the server accepts (#604 B2). */
export const PERMISSION_GROUPS = Object.entries(GROUP_LABELS).map(([key, label]) => ({ key, label, permissions: PERMISSIONS.filter((permission) => PERMISSION_GROUP[permission] === key) }));

/** What this person may do to that one. The server decides again. */
export function allowedActions(actor: Actor, user: UserRow, { canManage, canAssign, canResetPasswords }: UserPermissions) {
  const target = userTargetActions(actor, user);
  const canReset = canResetPasswords && target.canResetPassword && user.active;
  const hasMoreRights = !user.permissions.every((permission) => mayGive(actor, permission));
  return {
    name: canManage && target.canEditName,
    role: canManage && target.canChangeRole,
    permissions: canAssign && target.canChangeRole,
    signOut: canManage && target.canChangeRole,
    active: canManage && target.canSetActive,
    password: canReset && !hasMoreRights,
    /** Whoever gives a password knows it, so only somebody with the same rights or more gives one (#1492). */
    passwordNeedsAdmin: canReset && hasMoreRights,
  };
}

/** A role and differences being chosen. The differences stay while the role changes, so trying another role loses none. */
export type AccessDraft = { base: UserRow; role: Role; added: Permission[]; removed: Permission[]; text: string; saved: string };

export function permissionsOf({ role, added, removed }: Pick<AccessDraft, "role" | "added" | "removed">): Permission[] {
  const defaults = defaultPermissionsForRole(role);
  return role === "ADMIN" ? defaults : PERMISSIONS.filter((permission) => added.includes(permission) || (defaults.includes(permission) && !removed.includes(permission)));
}

const textOf = (role: Role, permissions: Permission[]) => [role, ...permissions.toSorted()].join(" ");

export function draftAccess(base: UserRow, change: Partial<Pick<AccessDraft, "role" | "added" | "removed">> = {}): AccessDraft {
  const next = { role: base.role, added: base.customOverrides.granted, removed: base.customOverrides.revoked, ...change };
  return { ...next, base, text: textOf(next.role, permissionsOf(next)), saved: textOf(base.role, base.permissions) };
}

/** What leaving would lose, for the question about it. */
export function accessChanges({ base, role, added, removed }: AccessDraft) {
  const { granted, revoked } = base.customOverrides;
  const same = (one: Permission[], other: Permission[]) => one.length === other.length && one.every((permission) => other.includes(permission));
  return [
    ...(role !== base.role ? [{ label: "Role", value: roleName(role) }] : []),
    ...(!same(added, granted) || !same(removed, revoked) ? [{ label: "Permissions", value: null }] : []),
  ];
}

export function setPermission(draft: AccessDraft, permission: Permission, on: boolean): AccessDraft {
  const added = draft.added.filter((other) => other !== permission);
  const removed = draft.removed.filter((other) => other !== permission);
  if (on !== defaultPermissionsForRole(draft.role).includes(permission)) (on ? added : removed).push(permission);
  return draftAccess(draft.base, { role: draft.role, added, removed });
}

/** The same choices on top of what somebody else saved meanwhile. */
export function rebaseAccess(draft: AccessDraft, latest: UserRow): AccessDraft {
  const { granted, revoked } = draft.base.customOverrides;
  const chosen = PERMISSIONS.filter((permission) => draft.added.includes(permission) !== granted.includes(permission) || draft.removed.includes(permission) !== revoked.includes(permission));
  const merge = (theirs: Permission[], mine: Permission[]) => [...theirs.filter((permission) => !chosen.includes(permission)), ...mine.filter((permission) => chosen.includes(permission))];
  return draftAccess(latest, {
    role: draft.role === draft.base.role ? latest.role : draft.role,
    added: merge(latest.customOverrides.granted, draft.added),
    removed: merge(latest.customOverrides.revoked, draft.removed),
  });
}

/** The time is written every five minutes at most, so a person at work is never further behind than this. */
const NOW_MS = 10 * 60_000;

/** A person who has their own password was here before the shop kept the time. */
export function lastSeen({ lastSeenAt, mustChangePassword }: Pick<UserRow, "lastSeenAt" | "mustChangePassword">, now = new Date()) {
  if (!lastSeenAt) return mustChangePassword ? "Never" : "Not known";
  const seen = new Date(lastSeenAt);
  if (now.getTime() - seen.getTime() < NOW_MS) return "Now";
  const [day, today] = [seen, now].map((date) => dateKeyInTimezone(shopTimezone(), date));
  if (day === today) return "Today";
  return seen.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: shopTimezone(), ...(day.slice(0, 4) !== today.slice(0, 4) && { year: "numeric" }) });
}

export const hasExpired = (at: string | null, now = new Date()) => at !== null && at <= now.toISOString();
/** The moment the first password stops working, by the shop's clock: "30 Dec, 14.05". */
export const firstPasswordEnds = ({ temporaryPasswordExpiresAt }: Pick<UserRow, "temporaryPasswordExpiresAt">) => temporaryPasswordExpiresAt
  ? new Date(temporaryPasswordExpiresAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: shopTimezone() }).replace(":", ".")
  : "it is changed";
