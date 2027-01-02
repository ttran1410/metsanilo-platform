import { asksToCancel, getFulfillmentActions, isCapacityReleasingStatus, isClosedOrderStatus, isMissingFeeOpen, isOrderOwed } from "@/domain/order-transitions";
import { TRIAGE_NEW_MINUTES } from "@/domain/order-triage";
import type { AdminOrder } from "../types/admin-order";
import { nextStep, type Step } from "../list/order-presentation";
import { shopToday } from "../../shared/shop-location";
import { canChangeDeliveryFee, canOpenOrderDetailModal, orderRefundWindow, type OrderDetailCapabilities } from "./order-detail-capabilities";
import type { OrderDetail } from "./order-detail-query";

export type OrderDialog = "confirm" | "payment" | "refund" | "fee" | "price" | "problem" | "cancel" | "keep" | "delete" | "newOwner" | "customer" | "handover" | "more";

/** Everything the order page decides from the order and from what this person may do. */
export function orderFacts(detail: OrderDetail, capabilities: OrderDetailCapabilities, { canChangeCustomers, canReadCustomers }: { canChangeCustomers: boolean; canReadCustomers: boolean }, now = new Date()) {
  const { order, paymentSummary, payments } = detail;
  const { status } = order;
  const row: AdminOrder = { ...order, pendingIdentityReview: Boolean(detail.identityReview) };
  const next = nextStep(row);
  const step: Step | null = next && "step" in next ? next.step : null;
  /** Somebody must say who the customer is before the order can be confirmed (#1177). */
  const asksWho = status === "NEW" && Boolean(detail.identityReview);
  const closed = isClosedOrderStatus(status);
  const endedWithoutHandover = isCapacityReleasingStatus(status);
  const feeMissing = order.fulfillmentMethod === "DELIVERY" && order.deliveryFeeCents === null && (!closed || isMissingFeeOpen(order));
  const owedCents = isOrderOwed({ status, paymentStatus: paymentSummary?.status }) ? paymentSummary!.outstandingCents : 0;
  /** Unknown without payment access; the server then keeps the rules. */
  const heldCents = payments?.reduce((sum, { kind, amountCents }) => sum + (kind === "PAYMENT" ? amountCents : -amountCents), 0);
  /** The order got smaller or cheaper after the customer paid (#600). Unknown without payment access. */
  const toReturnCents = paymentSummary?.toReturnCents ?? 0;
  /** The most that can go back now: before the handover only what was paid too much. */
  const returnableCents = closed ? heldCents : toReturnCents;
  const refundWindow = orderRefundWindow(order, detail.refundWindowDays ?? 0, capabilities.canOverrideRefundWindow, now);
  const refundable = canOpenOrderDetailModal("refund", capabilities, status, undefined, toReturnCents) && heldCents !== 0;
  /** The order ended and its money must go back. Unknown without payment access. */
  const returnIsNext = endedWithoutHandover && refundable && refundWindow.canRefund && heldCents !== undefined && heldCents > 0;
  const outcomes = getFulfillmentActions(row).filter(({ requiresReason }) => requiresReason);
  const early = (step === "OUT_FOR_DELIVERY" || step === "PICKED_UP" || step === "DELIVERED") && order.fulfillmentDate > shopToday();
  const unpaid = (step === "PICKED_UP" || step === "DELIVERED") && (owedCents > 0 || detail.handoverUnpaid === true);
  const age = Math.floor((now.getTime() - new Date(order.createdAt).getTime()) / 60_000);
  /** How long a new order has waited, once that is too long. */
  const waitingMinutes = status === "NEW" && age >= TRIAGE_NEW_MINUTES ? age : null;
  /** The customer asked to cancel, and waits for staff to decide (#1221). */
  const asksCancel = asksToCancel(order);
  const can: Record<OrderDialog, boolean> = {
    confirm: capabilities.canTransition && step === "CONFIRMED",
    payment: canOpenOrderDetailModal("payment", capabilities, status, paymentSummary?.status),
    refund: refundable && (!closed || refundWindow.canRefund),
    fee: capabilities.canUpdate && feeMissing,
    // Without one of the two amounts to change, the dialog would have nothing to save (#963).
    price: canOpenOrderDetailModal("pricing", capabilities, status) && (capabilities.canChangeItemPrice
      || (order.fulfillmentMethod === "DELIVERY" && canChangeDeliveryFee(order, (paymentSummary?.paidCents ?? 0) > 0, capabilities.canOverrideDeliveryFee))),
    problem: canOpenOrderDetailModal("exception", capabilities, status) && order.fulfillmentMethod === "DELIVERY",
    cancel: capabilities.canTransition && outcomes.length > 0,
    keep: capabilities.canTransition && asksCancel,
    delete: capabilities.canDelete,
    newOwner: capabilities.canTransition && canChangeCustomers && detail.whoOrders?.kind === "OWNER",
    // Also after the order ended: it only says whose order it was (#1178).
    customer: capabilities.canUpdate && canReadCustomers && !order.isTest,
    handover: capabilities.canTransition && (early || unpaid),
    more: true,
  };
  return { row, step, asksWho, closed, endedWithoutHandover, feeMissing, feeBlocks: closed ? feeMissing : Boolean(next && "feeMissing" in next), owedCents, heldCents, toReturnCents, returnableCents, refundWindow, refundable, returnIsNext, outcomes, early, unpaid, waitingMinutes, asksCancel, can };
}
export type OrderFacts = ReturnType<typeof orderFacts>;

/** 18 minutes, 3 hours or 2 days. */
export function waitingFor(minutes: number) {
  const [count, unit] = minutes < 60 ? [minutes, "minute"] : minutes < 24 * 60 ? [Math.floor(minutes / 60), "hour"] : [Math.floor(minutes / (24 * 60)), "day"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** 12, 12,5 or 12,50 as cents; null when it is not an amount. */
export function parseEuros(text: string) {
  const match = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(text.replace(/[\s€]/g, ""));
  return match && Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}
/** How an amount stands in a field. */
export const euroText = (cents: number) => cents % 100 ? (cents / 100).toFixed(2).replace(".", ",") : String(cents / 100);
