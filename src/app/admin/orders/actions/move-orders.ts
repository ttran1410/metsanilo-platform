import type { ContactChannel, OrderStatus } from "@/domain/order-transitions";
import { AdminRequestError } from "@/app/admin/shared/admin-response";
import { transitionOrder } from "./order-admin-actions";

type MovableOrder = { id: string; version: number };
export type MoveFailure<Order extends MovableOrder> = { order: Order; reason: string };

/** Why the shop refused to move an order, in the words that follow its number. */
export const refusalReason = ({ code, message }: { code?: string; message: string }) => code === "STALE_VERSION" ? "changed by someone else while you were working" : message.replace(/\.$/, "");

/**
 * Moves the orders to one status, one request at a time, and never throws. It goes on after a refusal (4xx, such as a
 * stale version) and stops at an unexpected failure, because the next requests would fail too. The rest are then
 * reported as not tried. The open screens load again once, also after a failure, because then they showed something old.
 */
export async function moveOrders<Order extends MovableOrder>(orders: Order[], status: OrderStatus, { contactChannel, onProgress = () => {} }: { /** Needed to confirm: how staff reached the customers. */ contactChannel?: ContactChannel; onProgress?: (current: number) => void } = {}) {
  const failures: MoveFailure<Order>[] = [];
  let moved = 0;
  for (const [index, order] of orders.entries()) {
    onProgress(index + 1);
    try {
      await transitionOrder({ orderId: order.id, status, expectedVersion: order.version, contactChannel });
      moved += 1;
    } catch (error) {
      if (error instanceof AdminRequestError && error.status < 500) {
        failures.push({ order, reason: refusalReason(error) });
        continue;
      }
      failures.push({ order, reason: "the server did not answer, so check the order before you try again" });
      failures.push(...orders.slice(index + 1).map((rest) => ({ order: rest, reason: "not tried" })));
      break;
    }
  }
  window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
  return { moved, failures };
}
