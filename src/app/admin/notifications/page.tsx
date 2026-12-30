import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { NotificationsWorkspace } from "./notifications-workspace";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  await adminContext();
  if (!await hasAdminPermission("notifications.read")) return <AdminRouteFrame permission="notifications.read" title="Notifications">{null}</AdminRouteFrame>;
  const [canReadOrders, canReadAvailability, canReadReviews, canConfirm] = await Promise.all([
    hasAdminPermission("orders.read"),
    hasAdminPermission("availability.read"),
    hasAdminPermission("reviews.read"),
    hasAdminPermission("orders.transition"),
  ]);
  return (
    <AdminRouteFrame permission="notifications.read" title="Notifications">
      <NotificationsWorkspace canReadOrders={canReadOrders} canReadAvailability={canReadAvailability} canReadReviews={canReadReviews} canConfirm={canConfirm} />
    </AdminRouteFrame>
  );
}
