import type { Permission } from "@/domain/access";

export type OrderDetailCapabilities = Readonly<{
  canUpdate: boolean;
  canTransition: boolean;
  canRecordPayment: boolean;
  canDelete: boolean;
  canOverrideDeliveryFee: boolean;
}>;

export const ORDER_DETAIL_CAPABILITY_PERMISSIONS = {
  canUpdate: "orders.update",
  canTransition: "orders.transition",
  canRecordPayment: "orders.payment.write",
  canDelete: "orders.delete",
  canOverrideDeliveryFee: "delivery.override",
} as const satisfies Record<keyof OrderDetailCapabilities, Permission>;

export async function resolveOrderDetailCapabilities(
  hasPermission: (permission: Permission) => Promise<boolean>,
): Promise<OrderDetailCapabilities> {
  const [canUpdate, canTransition, canRecordPayment, canDelete, canOverrideDeliveryFee] = await Promise.all([
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canUpdate),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canTransition),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canRecordPayment),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canDelete),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canOverrideDeliveryFee),
  ]);
  return { canUpdate, canTransition, canRecordPayment, canDelete, canOverrideDeliveryFee };
}

/** Mirrors the domain fee rule: a pending fee (or a pickup order's placeholder 0) may be set; a set fee needs `delivery.override`. */
export function canChangeDeliveryFee(order: { fulfillmentMethod: string; deliveryFeeCents: number | null }, canOverrideDeliveryFee: boolean) {
  return canOverrideDeliveryFee || order.fulfillmentMethod !== "DELIVERY" || order.deliveryFeeCents === null;
}

export const DELIVERY_FEE_LOCKED_REASON = "This fee is already set. Changing it requires the Override delivery fees permission.";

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
