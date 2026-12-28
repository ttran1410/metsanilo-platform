// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { OrderInspector } from "@/app/admin/orders/detail/order-inspector";

afterEach(() => vi.restoreAllMocks());

it.each([
  ["CANCELLED", { paidCents: 0, refundedCents: 0, outstandingCents: 3000, status: "UNPAID" }, "Nothing owed"],
  // €10 of €30 was paid and then refunded: the €20 never paid is not a debt either.
  ["CANCELLED", { paidCents: 1000, refundedCents: 1000, outstandingCents: 2000, status: "REFUNDED" }, "REFUNDED"],
  ["READY", { paidCents: 1000, refundedCents: 0, outstandingCents: 2000, status: "UNPAID" }, "UNPAID · 20,00 € outstanding"],
])("shows what a %s order owes in the inspector (#718)", async (status, paymentSummary, expected) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const order = { id: "order-1", publicReference: "ORD-1001", status, version: 1, customerName: "Aino", mobile: null, fulfillmentDate: "2026-12-20", fulfillmentMethod: "PICKUP", productNameFi: "Mustikka", packageLabelFi: "1 L", volumeMl: 1000, quantity: 1, itemSubtotalCents: 3000, deliveryFeeCents: 0, finalTotalCents: 3000 };
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: { order, notes: [], audit: [], paymentSummary } })));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(OrderInspector, { order: order as never, canTransition: false, canUpdate: false, onClose: () => {}, onOrderUpdated: () => {} })));
  await vi.waitFor(async () => { await act(async () => {}); expect(container.textContent).toContain(status === "READY" ? "outstanding" : expected); });
  const payment = [...container.querySelectorAll("dt")].find((item) => item.textContent === "Payment")!.nextElementSibling!;
  expect(payment.querySelector("span")!.textContent!.replace(/ /g, " ")).toBe(expected);
  await act(async () => root.unmount());
  container.remove();
});
