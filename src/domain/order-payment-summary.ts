import { and, notInArray, sql } from "drizzle-orm";
import { orderPayments, orders } from "@/db/schema";
import { CAPACITY_RELEASING_STATUSES } from "./order-transitions";

export type OrderPaymentStatus = "PENDING_FEE" | "UNPAID" | "PARTIALLY_REFUNDED" | "REFUNDED" | "PAID";

/**
 * The one payment status for an order's detail, list row, and CSV export (#523).
 * A refund doesn't reopen a balance: outstanding is the total less recorded payments,
 * the same limit `recordPayment` enforces.
 */
export function summarizeOrderPayments(finalTotalCents: number | null, payments: ReadonlyArray<{ kind: "PAYMENT" | "REFUND"; amountCents: number }>) {
  let paidCents = 0;
  let refundedCents = 0;
  for (const payment of payments) {
    if (payment.kind === "REFUND") refundedCents += payment.amountCents;
    else paidCents += payment.amountCents;
  }
  const outstandingCents = finalTotalCents === null ? null : Math.max(0, finalTotalCents - paidCents);
  const status: OrderPaymentStatus = outstandingCents === null ? "PENDING_FEE"
    : refundedCents > 0 && refundedCents >= paidCents ? "REFUNDED"
    : outstandingCents > 0 ? "UNPAID"
    : refundedCents > 0 ? "PARTIALLY_REFUNDED"
    : "PAID";
  return { paidCents, refundedCents, outstandingCents, status };
}

/** Adds the list and export payment fields to each order, from the shop's payment rows. */
export function withPaymentStatus<T extends { id: string; finalTotalCents: number | null }>(rows: T[], payments: ReadonlyArray<{ orderId: string; kind: "PAYMENT" | "REFUND"; amountCents: number }>) {
  const byOrder = new Map<string, Array<(typeof payments)[number]>>();
  for (const payment of payments) {
    const list = byOrder.get(payment.orderId);
    if (list) list.push(payment);
    else byOrder.set(payment.orderId, [payment]);
  }
  return rows.map((order) => {
    const { paidCents, refundedCents, outstandingCents, status } = summarizeOrderPayments(order.finalTotalCents, byOrder.get(order.id) ?? []);
    return { ...order, paidCents, refundedCents, outstandingCents, paymentStatus: status };
  });
}

const paymentSum = (kind: "PAYMENT" | "REFUND") => sql`coalesce((
  select sum(${orderPayments.amountCents})
  from ${orderPayments}
  where ${orderPayments.shopId} = ${orders.shopId}
    and ${orderPayments.orderId} = ${orders.id}
    and ${orderPayments.kind} = ${kind}
), 0)`;

/** `summarizeOrderPayments(...).status` as SQL over `orders`, for sorting and counting without loading payments. */
export const orderPaymentStatusSql = sql<OrderPaymentStatus>`case
  when ${orders.finalTotalCents} is null then 'PENDING_FEE'
  when ${paymentSum("REFUND")} > 0 and ${paymentSum("REFUND")} >= ${paymentSum("PAYMENT")} then 'REFUNDED'
  when ${orders.finalTotalCents} > ${paymentSum("PAYMENT")} then 'UNPAID'
  when ${paymentSum("REFUND")} > 0 then 'PARTIALLY_REFUNDED'
  else 'PAID'
end`;

/** `isOrderOwed` as SQL over `orders`. */
export const orderOwedSql = and(sql`${orderPaymentStatusSql} = 'UNPAID'`, notInArray(orders.status, [...CAPACITY_RELEASING_STATUSES]));

export const orderRefundedCentsSql = sql<number>`(${paymentSum("REFUND")})`;

/**
 * What an order adds to sales, customer spend and revenue: its total (the subtotal while the fee is pending) less refunds.
 * A `REFUNDED` order adds nothing, also when it was never paid in full or has no refund record (ADR-0022).
 */
export const orderRevenueCentsSql = sql<number>`case
  when ${orders.status} = 'REFUNDED' then 0
  else max(0, coalesce(${orders.finalTotalCents}, ${orders.itemSubtotalCents}) - ${paymentSum("REFUND")})
end`;
