"use client";

import { PAYMENT_RETRY_MESSAGE } from "./order-admin-actions";

export type OrderDetailActionCommand =
  | { orderId: string; kind: "note"; payload: { body: string } }
  | { orderId: string; kind: "payment"; payload: { amountCents: number; method: string; reference?: string; idempotencyKey: string } }
  | { orderId: string; kind: "refund"; payload: { amountCents: number; method: string; reason: string; idempotencyKey: string } }
  | { orderId: string; kind: "pricing"; payload: { expectedVersion: number; itemSubtotalCents: number; deliveryFeeCents: number | null; reason: unknown } }
  | { orderId: string; kind: "fee"; payload: { expectedVersion: number; deliveryFeeCents: number } }
  | { orderId: string; kind: "exception"; payload: { type: unknown; nextAction: unknown; note: unknown; rescheduledDate?: string } };

/** `outcomeUnknown`: a payment or refund got no usable answer, so it may have been saved; reload the order before trying again. */
export function useOrderDetailActionController({ onError }: { onError: (message: string) => void }) {
  return async function submit(command: OrderDetailActionCommand) {
    const { orderId, kind, payload } = command;
    const endpoint = kind === "note" ? "notes" : kind === "fee" ? "delivery-fee" : kind === "payment" || kind === "refund" || kind === "pricing" ? kind : "delivery-exception";
    const recordsMoney = kind === "payment" || kind === "refund";
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/${endpoint}`, { method: kind === "pricing" || kind === "fee" ? "PUT" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const body = await response.json().catch(() => ({})) as { data?: unknown; message?: string; code?: string };
      if (recordsMoney && response.status >= 500) { onError(PAYMENT_RETRY_MESSAGE); return { ok: false, data: undefined, outcomeUnknown: true }; }
      if (!response.ok) { onError(body.message ?? body.code ?? "Order update failed"); return { ok: false, data: undefined }; }
      if (kind !== "note") window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
      return { ok: true, data: body.data };
    } catch { onError(recordsMoney ? PAYMENT_RETRY_MESSAGE : "An unexpected network error occurred."); return { ok: false, data: undefined, outcomeUnknown: recordsMoney }; }
  };
}
