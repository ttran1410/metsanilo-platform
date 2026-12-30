import { FULFILLED_STATUSES, type OrderStatus } from "./order-transitions";

/** Season filter value for orders that count towards no season. */
export const UNASSIGNED_SEASON = "UNASSIGNED";

export const ADMIN_ORDER_STATUS_GROUPS = {
  FULFILLED: FULFILLED_STATUSES,
  IN_PROGRESS: ["CONFIRMED", "PICKING"],
  READY_STAGE: ["READY", "OUT_FOR_DELIVERY"],
} as const satisfies Record<string, readonly OrderStatus[]>;

/** The statuses of a filter: one status or group, or several with commas between. */
export function getAdminOrderStatusFilterValues(status: string): readonly string[] {
  return [...new Set(status.split(",").flatMap((value): readonly string[] => ADMIN_ORDER_STATUS_GROUPS[value as keyof typeof ADMIN_ORDER_STATUS_GROUPS] ?? [value]))];
}

export function matchesAdminOrderStatusFilter(orderStatus: string, statusFilter: string): boolean {
  return getAdminOrderStatusFilterValues(statusFilter).includes(orderStatus);
}