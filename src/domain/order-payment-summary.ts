import { and, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import { orderPayments, orders } from "@/db/schema";
import { CAPACITY_RELEASING_STATUSES, CLOSED_ORDER_STATUSES, isCapacityReleasingStatus, isClosedOrderStatus } from "./order-transitions";

export type OrderPaymentStatus = "PENDING_FEE" | "UNPAID" | "PARTIALLY_REFUNDED" | "REFUNDED" | "PAID";

type PaidOrder = { status: string; completedAt: string | null; finalTotalCents: number | null };
type Payment = { kind: "PAYMENT" | "REFUND"; amountCents: number; recordedAt: string };

/**
 * Before the handover only extra money can go back (#600), so such a return settles a payment that was too high.
 * A later refund is another thing: it lowers what the shop earned and never reopens a balance.
 */
function returnedEarly({ status, completedAt }: PaidOrder, { kind, recordedAt }: Payment) {
  return kind === "REFUND" && (!isClosedOrderStatus(status) || (completedAt !== null && Date.parse(recordedAt) < Date.parse(completedAt)));
}

/**
 * The one payment status for an order's detail, list row, and CSV export (#523).
 * `outstandingCents` is what the customer still owes, the same limit `recordPayment` enforces. `toReturnCents` is what
 * they paid too much, after the order got smaller or cheaper. An order that ended without a handover returns all it holds instead.
 */
export function summarizeOrderPayments(order: PaidOrder, payments: ReadonlyArray<Payment>) {
  const sum = (counts: (payment: Payment) => boolean) => payments.reduce((total, payment) => total + (counts(payment) ? payment.amountCents : 0), 0);
  const paidCents = sum(({ kind }) => kind === "PAYMENT");
  const refundedCents = sum(({ kind }) => kind === "REFUND");
  const earlyCents = sum((payment) => returnedEarly(order, payment));
  const { finalTotalCents } = order;
  const ended = isCapacityReleasingStatus(order.status);
  const outstandingCents = finalTotalCents === null ? null : Math.max(0, finalTotalCents - (paidCents - earlyCents));
  const toReturnCents = finalTotalCents === null || ended ? 0 : Math.max(0, paidCents - refundedCents - finalTotalCents);
  const refundedLater = refundedCents > earlyCents;
  const status: OrderPaymentStatus = finalTotalCents === null || outstandingCents === null ? "PENDING_FEE"
    : refundedLater && refundedCents >= paidCents ? "REFUNDED"
    : outstandingCents > 0 ? "UNPAID"
    : refundedLater && (ended || paidCents - refundedCents < finalTotalCents) ? "PARTIALLY_REFUNDED"
    : "PAID";
  return { paidCents, refundedCents, outstandingCents, toReturnCents, status };
}

/** Adds the list and export payment fields to each order, from the shop's payment rows. */
export function withPaymentStatus<T extends PaidOrder & { id: string }>(rows: T[], payments: ReadonlyArray<Payment & { orderId: string }>) {
  const byOrder = new Map<string, Array<(typeof payments)[number]>>();
  for (const payment of payments) {
    const list = byOrder.get(payment.orderId);
    if (list) list.push(payment);
    else byOrder.set(payment.orderId, [payment]);
  }
  return rows.map((order) => {
    const { status, ...amounts } = summarizeOrderPayments(order, byOrder.get(order.id) ?? []);
    return { ...order, ...amounts, paymentStatus: status };
  });
}

const paymentSum = (kind: "PAYMENT" | "REFUND", which?: SQL) => sql<number>`coalesce((
  select sum(${orderPayments.amountCents})
  from ${orderPayments}
  where ${orderPayments.shopId} = ${orders.shopId}
    and ${orderPayments.orderId} = ${orders.id}
    and ${orderPayments.kind} = ${kind}${which ? sql` and ${which}` : sql``}
), 0)`;
const paidSql = paymentSum("PAYMENT");
const refundedSql = paymentSum("REFUND");
/** `returnedEarly` as SQL. */
const earlySql = paymentSum("REFUND", sql`(${notInArray(orders.status, [...CLOSED_ORDER_STATUSES])} or julianday(${orderPayments.recordedAt}) < julianday(${orders.completedAt}))`);

/** What was paid towards the order: the payments, less extra money that went back before the handover. */
export const orderSettledCentsSql = sql<number>`(${paidSql} - ${earlySql})`;
/** `summarizeOrderPayments(...).toReturnCents` as SQL over `orders`. */
export const orderToReturnCentsSql = sql<number>`case
  when ${orders.finalTotalCents} is null or ${inArray(orders.status, [...CAPACITY_RELEASING_STATUSES])} then 0
  else max(0, ${paidSql} - ${refundedSql} - ${orders.finalTotalCents})
end`;

/** `summarizeOrderPayments(...).status` as SQL over `orders`, for sorting and counting without loading payments. */
export const orderPaymentStatusSql = sql<OrderPaymentStatus>`case
  when ${orders.finalTotalCents} is null then 'PENDING_FEE'
  when ${refundedSql} > ${earlySql} and ${refundedSql} >= ${paidSql} then 'REFUNDED'
  when ${orders.finalTotalCents} > ${orderSettledCentsSql} then 'UNPAID'
  when ${refundedSql} > ${earlySql} and (${inArray(orders.status, [...CAPACITY_RELEASING_STATUSES])} or ${paidSql} - ${refundedSql} < ${orders.finalTotalCents}) then 'PARTIALLY_REFUNDED'
  else 'PAID'
end`;

/** `isOrderOwed` as SQL over `orders`. */
export const orderOwedSql = and(sql`${orderPaymentStatusSql} = 'UNPAID'`, notInArray(orders.status, [...CAPACITY_RELEASING_STATUSES]));

/** The money the shop holds for the order now. */
export const orderKeptCentsSql = sql<number>`(${paidSql} - ${refundedSql})`;

const orderPriceSql = sql`coalesce(${orders.finalTotalCents}, ${orders.itemSubtotalCents})`;
/**
 * What an order adds to sales, customer spend and revenue: its total (the subtotal while the fee is pending) less refunds.
 * Extra money that went back was never earned, so returning it takes nothing off (#600).
 * A `REFUNDED` order adds nothing, also when it was never paid in full or has no refund record (ADR-0022).
 */
export const orderRevenueCentsSql = sql<number>`case
  when ${orders.status} = 'REFUNDED' then 0
  else max(0, ${orderPriceSql} - max(0, ${refundedSql} - ${earlySql} - max(0, ${orderSettledCentsSql} - ${orderPriceSql})))
end`;
