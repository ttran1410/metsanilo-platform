import type { Permission } from "@/domain/access";

export type OrderDetailCapabilities = Readonly<{
  canUpdate: boolean;
  canTransition: boolean;
  canRecordPayment: boolean;
  canDelete: boolean;
}>;

export const ORDER_DETAIL_CAPABILITY_PERMISSIONS = {
  canUpdate: "orders.update",
  canTransition: "orders.transition",
  canRecordPayment: "orders.payment.write",
  canDelete: "orders.delete",
} as const satisfies Record<keyof OrderDetailCapabilities, Permission>;

export async function resolveOrderDetailCapabilities(
  hasPermission: (permission: Permission) => Promise<boolean>,
): Promise<OrderDetailCapabilities> {
  const [canUpdate, canTransition, canRecordPayment, canDelete] = await Promise.all([
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canUpdate),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canTransition),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canRecordPayment),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canDelete),
  ]);
  return { canUpdate, canTransition, canRecordPayment, canDelete };
}

export type OrderDetailModalKind = "pricing" | "payment" | "exception";

export function canOpenOrderDetailModal(
  kind: OrderDetailModalKind,
  capabilities: Pick<OrderDetailCapabilities, "canUpdate" | "canTransition" | "canRecordPayment">,
  isClosed: boolean,
): boolean {
  if (kind === "payment") return capabilities.canRecordPayment;
  if (kind === "pricing") return capabilities.canUpdate && !isClosed;
  return capabilities.canTransition;
}
