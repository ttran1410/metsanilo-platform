import type { OrderDeletion } from "@/domain/order-deletion";
import type { WaitingAnswer } from "@/domain/order-customer-identity-review";
import type { ContactChannel } from "@/domain/order-transitions";
import { AdminRequestError, adminRequest } from "@/app/admin/shared/admin-response";

/** One change from the order page. Payments, refunds and handovers carry a key, so a repeated request is saved once (#791, #948). */
export type OrderRequest =
  | { kind: "notes"; payload: { body: string } }
  | { kind: "payment"; payload: { amountCents: number; method: string; reference?: string; idempotencyKey: string } }
  | { kind: "refund"; payload: { amountCents: number; method: string; reason: string; idempotencyKey: string } }
  | { kind: "handover"; payload: { expectedVersion: number; idempotencyKey: string; payment?: { amountCents: number; method: string } } }
  | { kind: "status"; payload: { status: string; expectedVersion: number; reason?: string; contactChannel?: ContactChannel } }
  | { kind: "keep"; payload: { expectedVersion: number; contactChannel: ContactChannel } }
  | { kind: "pricing"; payload: { expectedVersion: number; itemSubtotalCents: number; deliveryFeeCents: number | null; reason: string } }
  | { kind: "delivery-fee"; payload: { expectedVersion: number; deliveryFeeCents: number } }
  | { kind: "delivery-exception"; payload: { type: string; nextAction: string; note?: string; rescheduledDate?: string } }
  | { kind: "customer-identity"; payload: { expectedVersion: number; answer: WaitingAnswer } }
  | { kind: "customer"; payload: { expectedVersion: number; customerId: string; writeDetails: boolean } }
  | { kind: "delete"; payload: OrderDeletion };

export function sendOrderRequest(orderId: string, request: OrderRequest) {
  if (request.kind === "delete") return adminRequest(`/api/admin/orders/${orderId}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify(request.payload) });
  return adminRequest(`/api/admin/orders/${orderId}/${request.kind}`, {
    method: request.kind === "pricing" || request.kind === "delivery-fee" || request.kind === "customer" ? "PUT" : "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request.payload),
  });
}

export type OrderFailure = { title: string; text: string; /** No usable answer came, so the change may have been saved. */ unknown: boolean; /** The page shows something old. */ stale: boolean };

export function describeFailure(error: unknown, { kind }: OrderRequest): OrderFailure {
  if (!(error instanceof AdminRequestError) || error.status >= 500) {
    const safe = kind === "payment" || kind === "refund" || kind === "handover";
    return { title: "We could not reach the shop.", text: safe ? `Try again: ${kind === "handover" ? "it" : `the ${kind}`} will not be recorded twice.` : "Check the order before you try again.", unknown: true, stale: true };
  }
  if (error.code === "STALE_VERSION") return { title: "Someone else changed this order.", text: "The newest version is shown now. Check it, then try again.", unknown: false, stale: true };
  if (error.code === "CANCEL_REQUEST_CLOSED") return { title: "Somebody already decided about this request.", text: "The newest version is shown now.", unknown: false, stale: true };
  if (error.code === "IDENTITY_REVIEW_NOT_PENDING") return { title: "Somebody already answered who is ordering.", text: "The newest version is shown now.", unknown: false, stale: true };
  if (error.code === "CUSTOMER_QUESTION_OPEN") return { title: "Something changed since the question was asked.", text: "Read it again, then answer.", unknown: false, stale: true };
  return { title: "Not saved.", text: error.message, unknown: false, stale: false };
}
