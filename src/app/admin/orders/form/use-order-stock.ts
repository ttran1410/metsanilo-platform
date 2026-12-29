import { useCallback, useEffect, useState } from "react";
import type { checkOrderDay, listOrderDays } from "@/domain/order-day-check";
import { adminRequest } from "../../shared/admin-response";
import { isCompleteDay } from "../../shared/day-input";
import type { OrderDraft } from "./order-form-model";

export type OrderDay = Awaited<ReturnType<typeof listOrderDays>>[number];
export type DayCheck = Awaited<ReturnType<typeof checkOrderDay>>;
/** `null` while the question is open. An answer to an earlier question is never shown for this one. */
export type Answer<Data> = { data: Data } | { failed: true } | null;

function useAnswer<Data>(path: string | null, scope: string, round: number, delay: number, keepWhileReloading = false): Answer<Data> {
  const [answer, setAnswer] = useState<{ path: string; round: number; value: Answer<Data> } | null>(null);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const answered = (value: Answer<Data>) => { if (!controller.signal.aborted) setAnswer({ path, round, value }); };
    const timer = window.setTimeout(() => {
      void adminRequest<Data | undefined>(path, { cache: "no-store", signal: controller.signal, headers: { "x-admin-request-scope": scope } })
        .then((data) => answered(data ? { data } : { failed: true }), () => answered({ failed: true }));
    }, delay);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [path, scope, round, delay]);
  return answer?.path === path && (keepWhileReloading || answer.round === round) ? answer.value : null;
}

/**
 * The litres left per berry and day, and the server's answer for exactly these berries on this day (#825, #920). Both
 * are asked again when somebody comes back to the page, because others sell the same litres.
 */
export function useOrderStock({ productId, packageId, quantity, fulfillmentDate }: Pick<OrderDraft, "productId" | "packageId" | "quantity" | "fulfillmentDate">, from: string, { orderId, enabled = true }: { orderId?: string; enabled?: boolean } = {}) {
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound((old) => old + 1), []);
  useEffect(() => {
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [reload]);
  const order = orderId && { orderId };
  const days = useAnswer<OrderDay[]>(enabled ? `/api/admin/orders/external/days?${new URLSearchParams({ from, days: "7", ...order })}` : null, "order-days", round, 0, true);
  // A quantity is often changed in steps, so wait for a short pause.
  const check = useAnswer<DayCheck>(enabled && productId && packageId && isCompleteDay(fulfillmentDate) ? `/api/admin/orders/external/check?${new URLSearchParams({ productId, packageId, quantity: String(quantity), fulfillmentDate, ...order })}` : null, "order-day-check", round, 250);
  return { days, check, reload };
}
