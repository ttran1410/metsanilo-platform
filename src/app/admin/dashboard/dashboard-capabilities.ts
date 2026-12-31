import type { Permission } from "@/domain/access";

export const DASHBOARD_CAPABILITY_PERMISSIONS = {
  canReadOrders: "orders.read",
  canReadAvailability: "availability.read",
  canPlanCapacity: "availability.write",
  canReadPaymentsReport: "reports.payments.read",
  canTransitionOrders: "orders.transition",
  canUpdateOrders: "orders.update",
  canRecordPayment: "orders.payment.write",
  canReadWaitingList: "waiting_list.read",
  canWriteWaitingList: "waiting_list.write",
  canReplyInInbox: "inbox.reply",
} as const satisfies Record<string, Permission>;

export type DashboardCapabilities = Readonly<Record<keyof typeof DASHBOARD_CAPABILITY_PERMISSIONS, boolean>>;

export async function resolveDashboardCapabilities(hasPermission: (permission: Permission) => Promise<boolean>) {
  const entries = await Promise.all(Object.entries(DASHBOARD_CAPABILITY_PERMISSIONS).map(async ([name, permission]) => [name, await hasPermission(permission)]));
  return Object.fromEntries(entries) as DashboardCapabilities;
}
