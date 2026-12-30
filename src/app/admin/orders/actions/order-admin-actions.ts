import type { ContactChannel, OrderStatus } from "@/domain/order-transitions";
import type { PaymentMethod } from "@/domain/payment-methods";
import { AdminRequestError, readAdminResponse } from "@/app/admin/shared/admin-response";

export type OrderStatusTransitionCommand = {
  orderId: string;
  status: OrderStatus;
  expectedVersion: number;
  reason?: string;
  contactChannel?: ContactChannel;
};

/** Without `payment` the order is handed over unpaid. */
export type OrderHandoverCommand = { orderId: string; expectedVersion: number; idempotencyKey: string; payment?: { amountCents: number; method: PaymentMethod } };

/** Does not reload the open screens: `moveOrders` does that once, after the last order. */
export async function transitionOrder(command: OrderStatusTransitionCommand) {
  const response = await fetch(`/api/admin/orders/${command.orderId}/status`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: command.status, expectedVersion: command.expectedVersion, reason: command.reason?.trim() || undefined, contactChannel: command.contactChannel }),
  });
  const body = await readAdminResponse(response);
  if (!response.ok) throw new AdminRequestError(body.message ?? "Order transition failed.", response.status, body.code, body.correlationId);
  return body.data;
}

/** Takes the payment and hands the order over: both or neither (#948). The same key again returns the first answer and records nothing twice. */
export async function handOverOrder({ orderId, ...command }: OrderHandoverCommand) {
  const response = await fetch(`/api/admin/orders/${orderId}/handover`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(command),
  });
  const body = await readAdminResponse(response);
  if (!response.ok) throw new AdminRequestError(body.message ?? "The order was not handed over.", response.status, body.code, body.correlationId);
  window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
  return body.data;
}

/** What both the Deliveries panel and the order page record. */
export const NOBODY_HOME = { type: "CUSTOMER_UNAVAILABLE", nextAction: "Try again or call the customer" };

/** Writes in the order's history that nobody was home. The order stays on its way. */
export async function recordNobodyHome(orderId: string) {
  const response = await fetch(`/api/admin/orders/${orderId}/delivery-exception`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(NOBODY_HOME),
  });
  const body = await readAdminResponse(response);
  if (!response.ok) throw new AdminRequestError(body.message ?? "It was not recorded.", response.status, body.code, body.correlationId);
}
