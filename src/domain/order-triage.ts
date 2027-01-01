import { asksToCancel } from "./order-transitions";

export type TriageSeverity = "urgent" | "attention";

export type OrderTriageInput = {
  status: string;
  createdAt: string;
  fulfillmentDate: string;
  fulfillmentMethod: string;
  streetAddress?: string | null;
  postalCode?: string | null;
  city?: string | null;
  deliveryFeeCents?: number | null;
  pendingIdentityReview?: boolean;
  paymentStatus?: string | null;
  toReturnCents?: number;
  cancelAskedAt?: string | null;
};

type TriageCode = "CANCEL_REQUEST" | "IDENTITY_REVIEW" | "OVERDUE_NEW" | "OVERDUE_FULFILLMENT" | "ADDRESS_MISSING" | "DELIVERY_FEE_MISSING" | "PAYMENT_DUE" | "MONEY_TO_RETURN" | "EXCEPTION_REVIEW";
export type TriageReason = {
  code: TriageCode;
  label: string;
  severity: TriageSeverity;
  score: number;
};

export const TRIAGE_CLOSED_STATUSES = [
  "PICKED_UP",
  "DELIVERED",
  "CANCELLED",
  "CANCELLED_BY_CUSTOMER",
  "CUSTOMER_DECLINED",
  "REJECTED",
  "NO_SHOW",
  "REFUNDED",
] as const;
const CLOSED = new Set<string>(TRIAGE_CLOSED_STATUSES);
export const TRIAGE_PAYMENT_STATUSES = ["READY", "OUT_FOR_DELIVERY", "PICKED_UP", "DELIVERED"] as const;
export const TRIAGE_EXCEPTION_STATUSES = ["CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW"] as const;
export const TRIAGE_NEW_MINUTES = 15;

/** `today` is the shop's date. */
export function getOrderTriageReasons(order: OrderTriageInput, today: string, now = new Date()): TriageReason[] {
  const reasons: TriageReason[] = [];
  const ageMinutes = Math.floor((now.getTime() - new Date(order.createdAt).getTime()) / 60_000);
  const isOpen = !CLOSED.has(order.status);

  if (asksToCancel(order)) {
    reasons.push({ code: "CANCEL_REQUEST", label: "Asks to cancel", severity: "urgent", score: 118 });
  }
  if (isOpen && order.pendingIdentityReview) {
    reasons.push({ code: "IDENTITY_REVIEW", label: "Customer identity review", severity: "attention", score: 90 });
  }
  if (order.status === "NEW" && ageMinutes >= TRIAGE_NEW_MINUTES) {
    reasons.push({ code: "OVERDUE_NEW", label: `Waiting ${ageMinutes} min`, severity: "urgent", score: 120 + ageMinutes });
  }
  if (isOpen && order.fulfillmentDate < today) {
    reasons.push({ code: "OVERDUE_FULFILLMENT", label: "Past fulfillment date", severity: "urgent", score: 115 });
  }
  if (order.fulfillmentMethod === "DELIVERY" && isOpen && (!order.streetAddress || !order.postalCode || !order.city)) {
    reasons.push({ code: "ADDRESS_MISSING", label: "Delivery address incomplete", severity: "urgent", score: 110 });
  }
  if (order.fulfillmentMethod === "DELIVERY" && isOpen && order.deliveryFeeCents == null) {
    reasons.push({ code: "DELIVERY_FEE_MISSING", label: "Delivery fee missing", severity: "attention", score: 80 });
  }
  if (TRIAGE_PAYMENT_STATUSES.some((status) => status === order.status) && order.paymentStatus === "UNPAID") {
    reasons.push({ code: "PAYMENT_DUE", label: "Payment outstanding", severity: "urgent", score: 105 });
  }
  if (order.toReturnCents) {
    reasons.push({ code: "MONEY_TO_RETURN", label: "Money to return", severity: "attention", score: 100 });
  }
  if (TRIAGE_EXCEPTION_STATUSES.some((status) => status === order.status)) {
    reasons.push({ code: "EXCEPTION_REVIEW", label: "Exception needs review", severity: "attention", score: 75 });
  }
  return reasons.sort((a, b) => b.score - a.score);
}

export function orderTriageScore(order: OrderTriageInput, today: string, now = new Date()) {
  return getOrderTriageReasons(order, today, now)[0]?.score ?? 0;
}

/** What the dashboard's "Needs you now" says about an order, the most urgent first. */
const NEEDS_ACTION = ["CANCEL_REQUEST", "OVERDUE", "IDENTITY_REVIEW", "NEW", "ADDRESS_MISSING", "FEE_MISSING", "READY_UNPAID", "MONEY_TO_RETURN", "EXCEPTION"] as const;
export type NeedsActionReason = (typeof NEEDS_ACTION)[number];
const NEEDS_ACTION_OF: Record<TriageCode, NeedsActionReason> = {
  CANCEL_REQUEST: "CANCEL_REQUEST", OVERDUE_FULFILLMENT: "OVERDUE", IDENTITY_REVIEW: "IDENTITY_REVIEW", OVERDUE_NEW: "NEW", ADDRESS_MISSING: "ADDRESS_MISSING",
  DELIVERY_FEE_MISSING: "FEE_MISSING", PAYMENT_DUE: "READY_UNPAID", MONEY_TO_RETURN: "MONEY_TO_RETURN", EXCEPTION_REVIEW: "EXCEPTION",
};
export const needsActionRank = (reason: NeedsActionReason) => NEEDS_ACTION.indexOf(reason);

/**
 * The one reason to show for an order, or null. Every triage reason counts, and a new order from its first minute. A
 * request to cancel comes first: every other step may be for nothing until staff decide on it (#1401). A day
 * that has passed and an unknown customer come before "new", because such an order must be looked at before it is confirmed.
 */
export function needsActionReason(order: OrderTriageInput, today: string, now = new Date()): NeedsActionReason | null {
  const reasons = new Set(getOrderTriageReasons(order, today, now).map(({ code }) => NEEDS_ACTION_OF[code]));
  if (order.status === "NEW") reasons.add("NEW");
  return NEEDS_ACTION.find((reason) => reasons.has(reason)) ?? null;
}
