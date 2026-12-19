import type { Permission } from "@/domain/access";
import { isClosedOrderStatus, isDeliveryFeeCorrectionOpen } from "@/domain/order-transitions";

export type OrderDetailCapabilities = Readonly<{
  canUpdate: boolean;
  canTransition: boolean;
  canRecordPayment: boolean;
  canDelete: boolean;
  canOverrideDeliveryFee: boolean;
  /** Changing the agreed item price needs `orders.pricing`; fees follow `canUpdate` and the fee rule (#603). */
  canChangeItemPrice: boolean;
}>;

export const ORDER_DETAIL_CAPABILITY_PERMISSIONS = {
  canUpdate: "orders.update",
  canTransition: "orders.transition",
  canRecordPayment: "orders.payment.write",
  canDelete: "orders.delete",
  canOverrideDeliveryFee: "delivery.override",
  canChangeItemPrice: "orders.pricing",
} as const satisfies Record<keyof OrderDetailCapabilities, Permission>;

export async function resolveOrderDetailCapabilities(
  hasPermission: (permission: Permission) => Promise<boolean>,
): Promise<OrderDetailCapabilities> {
  const [canUpdate, canTransition, canRecordPayment, canDelete, canOverrideDeliveryFee, canChangeItemPrice] = await Promise.all([
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canUpdate),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canTransition),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canRecordPayment),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canDelete),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canOverrideDeliveryFee),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canChangeItemPrice),
  ]);
  return { canUpdate, canTransition, canRecordPayment, canDelete, canOverrideDeliveryFee, canChangeItemPrice };
}

/**
 * Mirrors the domain fee rule: a pending fee (or a pickup order's placeholder 0) may be set, and a set fee may be
 * corrected until dispatch or the first payment; after that it needs `delivery.override`.
 */
export function canChangeDeliveryFee(order: { status: string; fulfillmentMethod: string; deliveryFeeCents: number | null }, hasRecordedPayment: boolean, canOverrideDeliveryFee: boolean) {
  return canOverrideDeliveryFee || order.fulfillmentMethod !== "DELIVERY" || order.deliveryFeeCents === null || isDeliveryFeeCorrectionOpen(order, hasRecordedPayment);
}

export const ITEM_PRICE_LOCKED_REASON = "Changing the item price needs the Change agreed item prices permission.";

export const DELIVERY_FEE_LOCKED_REASON = "This fee can't be changed after dispatch or a recorded payment without the Override delivery fees permission.";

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

/** Closed orders keep their edit link for details only (Source, Facebook profile, contact info), so the label says so (#455). */
export function orderEditLabel(status: string) {
  return isClosedOrderStatus(status) ? "Edit details" : "Edit order";
}
