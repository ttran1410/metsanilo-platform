import type { OrderStatus } from "./order-transitions";

/** Season filter value for orders that count towards no season. */
export const UNASSIGNED_SEASON = "UNASSIGNED";

const groupedAdminOrderStatuses = {
  FULFILLED: ["PICKED_UP", "DELIVERED"],
  READY_STAGE: ["READY", "OUT_FOR_DELIVERY"],
} as const satisfies Record<string, readonly OrderStatus[]>;

export function getAdminOrderStatusFilterValues(status: string): readonly string[] {
  return groupedAdminOrderStatuses[status as keyof typeof groupedAdminOrderStatuses] ?? [status];
}

export function matchesAdminOrderStatusFilter(orderStatus: string, statusFilter: string): boolean {
  return getAdminOrderStatusFilterValues(statusFilter).includes(orderStatus);
}