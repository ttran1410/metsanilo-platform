import { adminContext, adminModuleAccess, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { NotificationsList } from "./notifications-list";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  await adminContext();
  return (
    <AdminRouteFrame permission="notifications.read" title="Notifications" back={{ href: "/admin", label: "Back to the start" }}>
      <NotificationsList canConfirm={await hasAdminPermission("orders.transition")} moduleAccess={await adminModuleAccess()} />
    </AdminRouteFrame>
  );
}
