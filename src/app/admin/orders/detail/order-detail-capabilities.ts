import type { Permission } from "@/domain/access";
import { isClosedOrderStatus, isDeliveryFeeCorrectionOpen, isOrderOwed } from "@/domain/order-transitions";
import { isWithinRefundWindow, refundWindowClosesAt, refundWindowDaysFor } from "@/domain/refund-window";
import { shopTimezone } from "../../shared/shop-location";

export type OrderDetailCapabilities = Readonly<{
  canUpdate: boolean;
  canTransition: boolean;
  canRecordPayment: boolean;
  /** Refunds need `orders.refund`, separate from recording payments (#603). */
  canRecordRefund: boolean;
  /** Refunds after the shop's refund window need `orders.refund.override` (#654). */
  canOverrideRefundWindow: boolean;
  canDelete: boolean;
  canOverrideDeliveryFee: boolean;
  /** Changing the agreed item price needs `orders.pricing`; fees follow `canUpdate` and the fee rule (#603). */
  canChangeItemPrice: boolean;
}>;

export const ORDER_DETAIL_CAPABILITY_PERMISSIONS = {
  canUpdate: "orders.update",
  canTransition: "orders.transition",
  canRecordPayment: "orders.payment.write",
  canRecordRefund: "orders.refund",
  canOverrideRefundWindow: "orders.refund.override",
  canDelete: "orders.delete",
  canOverrideDeliveryFee: "delivery.override",
  canChangeItemPrice: "orders.pricing",
} as const satisfies Record<keyof OrderDetailCapabilities, Permission>;

export async function resolveOrderDetailCapabilities(
  hasPermission: (permission: Permission) => Promise<boolean>,
): Promise<OrderDetailCapabilities> {
  const [canUpdate, canTransition, canRecordPayment, canRecordRefund, canOverrideRefundWindow, canDelete, canOverrideDeliveryFee, canChangeItemPrice] = await Promise.all([
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canUpdate),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canTransition),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canRecordPayment),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canRecordRefund),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canOverrideRefundWindow),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canDelete),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canOverrideDeliveryFee),
    hasPermission(ORDER_DETAIL_CAPABILITY_PERMISSIONS.canChangeItemPrice),
  ]);
  return { canUpdate, canTransition, canRecordPayment, canRecordRefund, canOverrideRefundWindow, canDelete, canOverrideDeliveryFee, canChangeItemPrice };
}

/**
 * The refund window as the order detail shows it, from the rule `recordRefund` enforces: `closesAt` is null when
 * the window is off, doesn't apply to the order's status, or the completion time is missing. After it closes, a refund needs the override and is a late refund.
 */
export function orderRefundWindow(order: { status: string; completedAt?: string | null }, shopWindowDays: number, canOverrideRefundWindow: boolean, now = new Date()) {
  const { completedAt } = order;
  const refundWindowDays = refundWindowDaysFor(order.status, shopWindowDays);
  const open = isWithinRefundWindow(completedAt, refundWindowDays, shopTimezone(), now);
  return { limited: refundWindowDays > 0, closesAt: refundWindowClosesAt(completedAt, refundWindowDays, shopTimezone()), open, canRefund: open || canOverrideRefundWindow };
}

/**
 * Mirrors the domain fee rule: a pending fee (or a pickup order's placeholder 0) may be set, and a set fee may be
 * corrected until dispatch or the first payment; after that it needs `delivery.override`.
 */
export function canChangeDeliveryFee(order: { status: string; fulfillmentMethod: string; deliveryFeeCents: number | null }, hasRecordedPayment: boolean, canOverrideDeliveryFee: boolean) {
  return canOverrideDeliveryFee || order.fulfillmentMethod !== "DELIVERY" || order.deliveryFeeCents === null || isDeliveryFeeCorrectionOpen(order, hasRecordedPayment);
}

export const ITEM_PRICE_LOCKED_REASON = "Changing the item price needs the permission “Change agreed prices”.";

export const DELIVERY_FEE_LOCKED_REASON = "This fee can't be changed after dispatch or a recorded payment without the permission “Change delivery fees”.";

/** Why a delivery order can't become a pickup, from the rules `updateManagerOrder` enforces (#767), or null when it can. */
export function pickupLockedReason(order: { status: string; fulfillmentMethod: string; deliveryFeeCents: number | null }, hasRecordedPayment: boolean, canOverrideDeliveryFee: boolean) {
  if (order.fulfillmentMethod !== "DELIVERY") return null;
  if (order.status === "OUT_FOR_DELIVERY") return "An order that is out for delivery can't become a pickup.";
  if (order.deliveryFeeCents === 0 || canChangeDeliveryFee(order, hasRecordedPayment, canOverrideDeliveryFee)) return null;
  return "This order has a payment, and changing it to pickup would remove the agreed delivery fee. That needs the permission “Change delivery fees”.";
}

/** After dispatch a set fee can change but not go back to pending (#794). */
export function mustKeepDeliveryFee(order: { status: string; deliveryFeeCents: number | null }) {
  return order.status === "OUT_FOR_DELIVERY" && order.deliveryFeeCents !== null;
}

export type OrderDetailModalKind = "pricing" | "payment" | "refund" | "exception";

/**
 * A payment is offered only while something is owed (`isOrderOwed`), the same limits `recordPayment` enforces (#653, #718).
 * A pending fee shows a 0 balance, so the status is used, not the outstanding amount.
 * Before the handover, a refund is offered only for money that was paid too much (#600).
 */
export function canOpenOrderDetailModal(
  kind: OrderDetailModalKind,
  capabilities: Pick<OrderDetailCapabilities, "canUpdate" | "canTransition" | "canRecordPayment" | "canRecordRefund">,
  orderStatus: string,
  paymentStatus?: string,
  toReturnCents = 0,
): boolean {
  if (kind === "payment") return capabilities.canRecordPayment && isOrderOwed({ status: orderStatus, paymentStatus });
  if (kind === "refund") return capabilities.canRecordRefund && (isClosedOrderStatus(orderStatus) || toReturnCents > 0);
  if (kind === "pricing") return capabilities.canUpdate && !isClosedOrderStatus(orderStatus);
  return capabilities.canTransition;
}

/** Shown instead of an unpaid status and balance on an order that ended without a handover (#718). */
export const NOTHING_OWED_LABEL = "Nothing owed";

/** Closed orders keep their edit link for details only (Source, Facebook profile, contact info), so the label says so (#455). */
export function orderEditLabel(status: string) {
  return isClosedOrderStatus(status) ? "Edit details" : "Edit order";
}
