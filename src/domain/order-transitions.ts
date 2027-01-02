export const ORDER_STATUSES = [
  "NEW", "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY", "PICKED_UP", "DELIVERED",
  "CUSTOMER_DECLINED", "CANCELLED", "CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW", "REFUNDED",
] as const;

export type OrderStatus = typeof ORDER_STATUSES[number];

/** How staff reached the customer before they confirmed (#925). Not by email (#1263), but older orders can have `EMAIL`. */
export const CONTACT_CHANNELS = ["PHONE", "SMS", "WHATSAPP", "FACEBOOK"] as const;
export type ContactChannel = typeof CONTACT_CHANNELS[number];
export type FulfillmentMethod = "PICKUP" | "DELIVERY";

export const CLOSED_ORDER_STATUSES = [
  "PICKED_UP",
  "DELIVERED",
  "CANCELLED",
  "CANCELLED_BY_CUSTOMER",
  "REJECTED",
  "NO_SHOW",
  "CUSTOMER_DECLINED",
  "REFUNDED",
] as const satisfies readonly OrderStatus[];

/** Statuses that end an order by cancellation (staff, customer, or a declined order). */
const CANCELLED_ORDER_STATUSES = ["CUSTOMER_DECLINED", "CANCELLED", "CANCELLED_BY_CUSTOMER"] as const satisfies readonly OrderStatus[];

export function isClosedOrderStatus(status: string): boolean {
  return (CLOSED_ORDER_STATUSES as readonly string[]).includes(status);
}

/** Handed over to the customer. A refund does not undo the handover (ADR-0022). */
export const FULFILLED_STATUSES = ["PICKED_UP", "DELIVERED", "REFUNDED"] as const satisfies readonly OrderStatus[];

/** Exits that give the order's reserved volume back to sale (#528): every cancellation, rejection, and no-show. */
export const CAPACITY_RELEASING_STATUSES = [...CANCELLED_ORDER_STATUSES, "REJECTED", "NO_SHOW"] as const satisfies readonly OrderStatus[];

export function isCapacityReleasingStatus(status: string): boolean {
  return (CAPACITY_RELEASING_STATUSES as readonly string[]).includes(status);
}

/** Whether an order ever holds litres of its day. An old order was typed in after its day, and a test order only tries the shop (#1509). */
export const takesLitres = (order: { historicalEntry: boolean; isTest: boolean }) => !order.historicalEntry && !order.isTest;
/** Whether the order holds them now, also after the handover. Deleting it gives them back. */
export const holdsLitres = (order: { historicalEntry: boolean; isTest: boolean; status: string }) => takesLitres(order) && !isCapacityReleasingStatus(order.status);

/** Whether moving an order from `from` to `to` releases its capacity: an active (not closed) order leaving by a releasing exit. */
export function releasesCapacity(from: string, to: string): boolean {
  return !isClosedOrderStatus(from) && isCapacityReleasingStatus(to);
}

/** The customer still owes money: an unpaid balance on an order that did not end without a handover (#718). `orderOwedSql` is the same rule in SQL. */
export function isOrderOwed(order: { status: string; paymentStatus?: string | null }): boolean {
  return order.paymentStatus === "UNPAID" && !isCapacityReleasingStatus(order.status);
}

export type TransitionOrder = {
  status: string;
  fulfillmentMethod: string;
  finalTotalCents?: number | null;
  /** An order awaiting a customer identity review can't be confirmed (#604 A2). */
  pendingIdentityReview?: boolean;
};

export type OrderTransition = {
  status: OrderStatus;
  label: string;
  requiresReason: boolean;
  available: boolean;
  blockedReason?: string;
};

const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  NEW: ["CONFIRMED", "CUSTOMER_DECLINED", "CANCELLED"],
  CONFIRMED: ["PICKING", "CANCELLED", "CANCELLED_BY_CUSTOMER"],
  PICKING: ["READY", "CANCELLED", "CANCELLED_BY_CUSTOMER"],
  READY: ["PICKED_UP", "OUT_FOR_DELIVERY", "CANCELLED", "CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW"],
  OUT_FOR_DELIVERY: ["DELIVERED", "CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW"],
  PICKED_UP: ["REFUNDED"],
  DELIVERED: ["REFUNDED"],
  CUSTOMER_DECLINED: [], CANCELLED: [], CANCELLED_BY_CUSTOMER: [], REJECTED: [], NO_SHOW: [], REFUNDED: [],
};

const LABELS: Record<OrderStatus, string> = {
  NEW: "New", CONFIRMED: "Confirmed", PICKING: "Picking", READY: "Ready", OUT_FOR_DELIVERY: "Out for delivery",
  PICKED_UP: "Picked up", DELIVERED: "Delivered", CUSTOMER_DECLINED: "Decline order", CANCELLED: "Cancel order",
  CANCELLED_BY_CUSTOMER: "Mark customer-cancelled", REJECTED: "Reject order", NO_SHOW: "Mark no-show", REFUNDED: "Refunded",
};

const REASON_REQUIRED = new Set<OrderStatus>(["CUSTOMER_DECLINED", "CANCELLED", "CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW", "REFUNDED"]);
/** Need a known order total: afterwards the price is locked, so the order could never be paid or refunded (#794). */
const HANDOVER_STATUSES = new Set<OrderStatus>(["PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERED"]);

export function getLegalOrderTransitions(order: TransitionOrder): OrderTransition[] {
  const statuses = TRANSITIONS[order.status as OrderStatus] ?? [];
  return statuses.filter((status) => {
    if (status === "PICKED_UP") return order.fulfillmentMethod === "PICKUP";
    if (status === "OUT_FOR_DELIVERY") return order.fulfillmentMethod === "DELIVERY";
    if (status === "CONFIRMED") return !order.pendingIdentityReview;
    return true;
  }).map((status) => {
    const blockedReason = HANDOVER_STATUSES.has(status) && order.finalTotalCents == null ? "Set the delivery fee before the order leaves" : undefined;
    return { status, label: LABELS[status], requiresReason: REASON_REQUIRED.has(status), available: !blockedReason, blockedReason };
  });
}

/** Actions shown in fulfillment controls. Refunds remain in the payment workflow. */
export function getFulfillmentActions(order: TransitionOrder) {
  return getLegalOrderTransitions(order).filter((action) => action.status !== "REFUNDED");
}

export function getLifecycleSteps(method: string): OrderStatus[] {
  return method === "PICKUP" ? ["NEW", "CONFIRMED", "PICKING", "READY", "PICKED_UP"] : ["NEW", "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY", "DELIVERED"];
}

export const EXCEPTION_BRANCHES: Array<{ status: OrderStatus; label: string; description: string }> = [
  { status: "CUSTOMER_DECLINED", label: "Customer declined", description: "Customer did not confirm" },
  { status: "CANCELLED", label: "Cancelled", description: "Staff cancellation" },
  { status: "CANCELLED_BY_CUSTOMER", label: "Customer-cancelled", description: "Customer cancelled" },
  { status: "REJECTED", label: "Rejected", description: "Fulfillment rejected" },
  { status: "NO_SHOW", label: "No-show", description: "Customer did not arrive" },
];

/** The berries are still in the shop. */
export const BEFORE_DISPATCH_STATUSES = ["NEW", "CONFIRMED", "PICKING", "READY"] as const satisfies readonly OrderStatus[];
const BEFORE_DISPATCH: ReadonlySet<string> = new Set(BEFORE_DISPATCH_STATUSES);

/** The customer can ask on the order's page to cancel, until the berries leave the shop (#1221). */
export const canAskToCancel = ({ status }: { status: string }) => BEFORE_DISPATCH.has(status);
/** The customer asked, and staff have neither cancelled the order nor kept it. */
export const asksToCancel = (order: { status: string; cancelAskedAt?: string | null }) => Boolean(order.cancelAskedAt) && canAskToCancel(order);
/** What staff read after the customer's name: "I can't come" fits only a pickup (owner, 1 January 2027). */
export const WHY_CANCEL: Record<FulfillmentMethod, string> = { PICKUP: "can’t come", DELIVERY: "can’t take the delivery" };

/** True while `orders.update` alone may change or clear a set delivery fee: before dispatch and before any payment. */
export function isDeliveryFeeCorrectionOpen(order: { status: string }, hasRecordedPayment: boolean) {
  return BEFORE_DISPATCH.has(order.status) && !hasRecordedPayment;
}

/** A handed-over delivery whose fee was never set, which older historical entry allowed. It may get its fee once; the rest of its price stays locked (#717). */
export function isMissingFeeOpen(order: { status: string; fulfillmentMethod: string; deliveryFeeCents: number | null }) {
  return order.fulfillmentMethod === "DELIVERY" && order.deliveryFeeCents === null && (FULFILLED_STATUSES as readonly string[]).includes(order.status);
}
