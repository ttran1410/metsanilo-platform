import type { Permission } from "@/domain/access";

export type DashboardCapabilities = Readonly<{
  canReadOrders: boolean;
  canReadAvailability: boolean;
  canReadReports: boolean;
  canReadNotifications: boolean;
  canTransitionOrders: boolean;
}>;

export const DASHBOARD_CAPABILITY_PERMISSIONS = {
  canReadOrders: "orders.read",
  canReadAvailability: "availability.read",
  canReadReports: "reports.capacity.read",
  canReadNotifications: "notifications.read",
  canTransitionOrders: "orders.transition",
} as const satisfies Record<keyof DashboardCapabilities, Permission>;

export async function resolveDashboardCapabilities(
  hasPermission: (permission: Permission) => Promise<boolean>,
): Promise<DashboardCapabilities> {
  const [canReadOrders, canReadAvailability, canReadReports, canReadNotifications, canTransitionOrders] = await Promise.all([
    hasPermission(DASHBOARD_CAPABILITY_PERMISSIONS.canReadOrders),
    hasPermission(DASHBOARD_CAPABILITY_PERMISSIONS.canReadAvailability),
    hasPermission(DASHBOARD_CAPABILITY_PERMISSIONS.canReadReports),
    hasPermission(DASHBOARD_CAPABILITY_PERMISSIONS.canReadNotifications),
    hasPermission(DASHBOARD_CAPABILITY_PERMISSIONS.canTransitionOrders),
  ]);
  return { canReadOrders, canReadAvailability, canReadReports, canReadNotifications, canTransitionOrders };
}
