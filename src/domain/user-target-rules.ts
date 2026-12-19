import type { Role } from "@/lib/permissions";

type Account = { id: string; role: Role };

/**
 * Which account actions an actor may take on a target user, mirroring the checks in `admin-user-actions.ts`:
 * only an ADMIN manages an ADMIN, a MANAGER doesn't manage another MANAGER, and nobody changes their own role,
 * suspends themselves, or resets their own password here. Permissions (`shop_users.manage`,
 * `shop_users.password_reset`) are checked separately (#604 B3).
 */
export function userTargetActions(actor: Account, target: Account) {
  const self = actor.id === target.id;
  const outranked = actor.role !== "ADMIN" && (target.role === "ADMIN" || (actor.role === "MANAGER" && target.role === "MANAGER"));
  const manage = !self && !outranked;
  return { canEditName: self || !outranked, canChangeRole: manage, canSetActive: manage, canResetPassword: manage };
}
