import { UserModule } from "./users-module";
import { AdminRouteFrame } from "../route-frame";
import { AdminPageHeader } from "../presentation";
import { adminContext, hasAdminPermission } from "../portal-auth";

export const dynamic = "force-dynamic";

export default async function UsersPage() {
  const { actor } = await adminContext();
  const canManageUsers = await hasAdminPermission("shop_users.manage");
  const canAssignPermissions = await hasAdminPermission("shop_permissions.assign");
  const canResetPasswords = await hasAdminPermission("shop_users.password_reset");
  // Assigning permissions includes reading them (#604 C9).
  const canReadPermissions = canAssignPermissions || await hasAdminPermission("shop_permissions.read");

  return (
    <AdminRouteFrame permission="shop_users.read">
      <main className="shell admin-users-page">
        <AdminPageHeader
          eyebrow="Administration"
          title="Users and permissions"
          description="Manage team accounts, role baselines, custom access and security lifecycle."
        />
        <div className="admin-users-module">
          <UserModule
            actorRole={actor.role}
            actorId={actor.id}
            canManageUsers={canManageUsers}
            canAssignPermissions={canAssignPermissions}
            canResetPasswords={canResetPasswords}
            canReadPermissions={canReadPermissions}
          />
        </div>
      </main>
    </AdminRouteFrame>
  );
}
