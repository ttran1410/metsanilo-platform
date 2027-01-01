import { adminContext, adminPermissions, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { UsersWorkspace } from "./users-workspace";

export const dynamic = "force-dynamic";

export default async function UsersPage() {
  const { actor } = await adminContext();
  const canAssign = await hasAdminPermission("shop_permissions.assign");
  return (
    <AdminRouteFrame permission="shop_users.read" title="Users" back={{ href: "/admin", label: "Back to the start", phoneOnly: true }}>
      <UsersWorkspace
        actor={{ id: actor.id, role: actor.role, permissions: await adminPermissions() }}
        permissions={{
          canManage: await hasAdminPermission("shop_users.manage"),
          canAssign,
          canResetPasswords: await hasAdminPermission("shop_users.password_reset"),
          // Assigning permissions includes reading them (#604 C9).
          canReadPermissions: canAssign || await hasAdminPermission("shop_permissions.read"),
          canReadAudit: await hasAdminPermission("audit.read"),
        }}
      />
    </AdminRouteFrame>
  );
}
