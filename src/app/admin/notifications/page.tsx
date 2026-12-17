import { AdminRouteFrame } from "../route-frame";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { NotificationsWorkspace } from "./notifications-workspace";
import { parseNotificationsUrlState } from "./url-state";
import { db } from "@/db/client";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; category?: string; severity?: string; q?: string; page?: string }>;
}) {
  const { actor, request } = await adminContext();
  const shop = await db().query.shops.findFirst({
    where: (table, { eq }) => eq(table.id, actor.shopId),
    columns: { timezone: true },
  });
  const timezone = shop?.timezone ?? env().SHOP_TIMEZONE;
  const canReadNotifications = await hasAdminPermission(request, "notifications.read");
  if (!canReadNotifications) return <AdminRouteFrame permission="notifications.read"><div /></AdminRouteFrame>;
  const query = await searchParams;
  const urlState = parseNotificationsUrlState(new URLSearchParams(Object.entries(query).flatMap(([key, value]) => value === undefined ? [] : [[key, value]])));
  const filters = { state: urlState.state, category: urlState.category, severity: urlState.severity, query: urlState.query };
  const [canReadOrders, canReadAvailability, canReadReviews] = await Promise.all([
    hasAdminPermission(request, "orders.read"),
    hasAdminPermission(request, "availability.read"),
    hasAdminPermission(request, "reviews.read"),
  ]);
  return (
    <AdminRouteFrame permission="notifications.read">
      <NotificationsWorkspace
        initialData={{ items: [], page: urlState.page, pageSize: 20, total: 0, unreadCount: 0, matchingUnreadCount: 0, categories: [] }}
        initialFilters={filters}
        permissions={{ canReadOrders, canReadAvailability, canReadReviews }}
        loadInitialFromApi
        timezone={timezone}
      />
    </AdminRouteFrame>
  );
}
