import { expect } from "@playwright/test";
import type { OrdersApi } from "@api/ordersApi";

/** Runs a refused action and proves that the order, its money and its history are the same afterwards. */
export async function expectMoneyUnchanged(orders: OrdersApi, orderId: string, action: () => Promise<void>) {
  const before = await orders.detail(orderId);
  await action();
  expect(await orders.detail(orderId)).toEqual(before);
}
