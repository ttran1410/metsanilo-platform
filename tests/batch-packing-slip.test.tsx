// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { BatchPackingSlip } from "@/app/admin/orders/list/batch-packing-slip";
import type { AdminOrder } from "@/app/admin/orders/types/admin-order";
import { CLOSED_ORDER_STATUSES } from "@/domain/order-transitions";

// #719: the slip lists only what still has to be packed.
let container: HTMLDivElement;
let root: Root;
const DATE = "2099-08-10";

function order(id: string, status: string, patch: Partial<AdminOrder> = {}) {
  return { id, status, publicReference: id, customerName: `Customer ${id}`, mobile: "", fulfillmentDate: DATE, fulfillmentMethod: "PICKUP", packageLabelFi: "10 l", quantity: 1, volumeMl: 10000, ...patch } as AdminOrder;
}
async function render(orders: AdminOrder[]) {
  await act(async () => root.render(createElement(BatchPackingSlip, { orders, date: DATE, onClose: () => {} })));
  return container.textContent!;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("packs every open order of the day and none that is closed", async () => {
  const open = ["NEW", "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY"].map((status) => order(status, status));
  const closed = CLOSED_ORDER_STATUSES.map((status) => order(status, status, { volumeMl: 20000, packageLabelFi: "20 l" }));
  const text = await render([...open, ...closed, order("tomorrow", "CONFIRMED", { fulfillmentDate: "2099-08-11" })]);
  expect(text).toContain("5 Orders to Pack");
  expect(text).toContain("50 L");
  expect(text).toContain("5× 10 l");
  expect(text).not.toContain("20 l");
  expect(text).not.toContain("Customer tomorrow");
});

it.each(CLOSED_ORDER_STATUSES)("says there is nothing to pack when the only order is %s", async (status) => {
  const text = await render([order("only", status)]);
  expect(text).toContain("Nothing left to pack");
  expect(text).not.toContain("Customer only");
  expect(text).not.toContain("Print Packing Slip");
});
