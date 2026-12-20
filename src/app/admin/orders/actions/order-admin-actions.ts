import type { OrderStatus } from "@/domain/order-transitions";
import { AdminRequestError, readAdminResponse } from "@/app/admin/shared/admin-response";

export type OrderStatusTransitionCommand = {
  orderId: string;
  status: OrderStatus;
  expectedVersion: number;
  reason?: string;
};

export type OrderNoteCommand = { orderId: string; body: string };
export type OrderPaymentCommand = { orderId: string; amountCents: number; method: "CASH" | "MOBILEPAY" | "CARD"; reference?: string };

/** `announce: false` skips the orders-refreshed event, so a caller moving many orders can send it once. */
export async function transitionOrder(command: OrderStatusTransitionCommand, { announce = true } = {}) {
  const response = await fetch(`/api/admin/orders/${command.orderId}/status`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: command.status, expectedVersion: command.expectedVersion, reason: command.reason?.trim() || undefined }),
  });
  const body = await readAdminResponse(response);
  if (!response.ok) throw new AdminRequestError(body.message ?? "Order transition failed.", response.status, body.code, body.correlationId);
  if (announce) window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
  return body.data;
}

export async function addOrderNote(command: OrderNoteCommand) {
  const response = await fetch(`/api/admin/orders/${command.orderId}/notes`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ body: command.body }),
  });
  const body = await response.json().catch(() => ({})) as { data?: unknown; message?: string };
  if (!response.ok) throw new Error(body.message ?? "Could not add note.");
  return body.data;
}

export async function recordOrderPayment(command: OrderPaymentCommand) {
  const response = await fetch(`/api/admin/orders/${command.orderId}/payment`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amountCents: command.amountCents, method: command.method, reference: command.reference }),
  });
  const body = await response.json().catch(() => ({})) as { data?: unknown; message?: string };
  if (!response.ok) throw new Error(body.message ?? "Could not record payment.");
  window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
  return body.data;
}
