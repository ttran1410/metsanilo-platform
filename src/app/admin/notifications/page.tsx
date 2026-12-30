import { db } from "@/db/client";
import { env } from "@/lib/env";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { NotificationsWorkspace } from "./notifications-workspace";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const { actor } = await adminContext();
  if (!await hasAdminPermission("notifications.read")) return <AdminRouteFrame permission="notifications.read" title="Notifications">{null}</AdminRouteFrame>;
  const [shop, canReadOrders, canReadAvailability, canReadReviews, canConfirm] = await Promise.all([
    db().query.shops.findFirst({ where: (table, { eq }) => eq(table.id, actor.shopId), columns: { timezone: true } }),
    hasAdminPermission("orders.read"),
    hasAdminPermission("availability.read"),
    hasAdminPermission("reviews.read"),
    hasAdminPermission("orders.transition"),
  ]);
  return (
    <AdminRouteFrame permission="notifications.read" title="Notifications">
      <NotificationsWorkspace canReadOrders={canReadOrders} canReadAvailability={canReadAvailability} canReadReviews={canReadReviews} canConfirm={canConfirm} timezone={shop?.timezone ?? env().SHOP_TIMEZONE} />
    </AdminRouteFrame>
  );
}
