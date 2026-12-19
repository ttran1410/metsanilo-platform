// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { OrderDetailView } from "@/app/admin/orders/[id]/order-detail-view";
import type { OrderDetailCapabilities } from "@/app/admin/orders/detail/order-detail-capabilities";

type Detail = Parameters<typeof OrderDetailView>[0]["initial"];

const capabilities: OrderDetailCapabilities = {
  canUpdate: true, canTransition: true, canRecordPayment: true, canRecordRefund: true, canOverrideRefundWindow: true, canDelete: true, canOverrideDeliveryFee: true, canChangeItemPrice: true,
};

function makeDetail(status: string): Detail {
  return {
    order: {
      id: "order-1", publicReference: "ORD-1001", status, version: 7, customerName: "Test Customer", mobile: null, email: null,
      fulfillmentDate: "2026-12-20", fulfillmentMethod: "DELIVERY", productNameFi: "Mustikka", packageLabelFi: "1 L", volumeMl: 1000, quantity: 1,
      itemSubtotalCents: 2500, deliveryFeeCents: 500, finalTotalCents: 3000, streetAddress: null, postalCode: null, city: null,
      pickupLocationSnapshotJson: null, deliveryOriginSnapshotJson: null,
    },
    notes: [], payments: [], audit: [],
    paymentSummary: { paidCents: 0, refundedCents: 0, outstandingCents: 3000, status: "UNPAID" },
  };
}

describe("Order detail cancel dialog", () => {
  let container: HTMLDivElement;
  let root: Root;
  let statusRequests: Array<{ status: string; reason?: string; expectedVersion: number }>;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    statusRequests = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (path, init) => {
      if (String(path).endsWith("/status")) statusRequests.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ data: null }));
    });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  async function openCancelDialog(status: string) {
    await act(async () => root.render(createElement(OrderDetailView, { initial: makeDetail(status), capabilities })));
    const cancel = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Cancel ✕"))!;
    await act(async () => cancel.click());
    return container.querySelector<HTMLFormElement>("form[aria-label='Cancel order']")!;
  }

  function outcomes(dialog: HTMLFormElement) {
    return [...dialog.querySelectorAll<HTMLOptionElement>("select[name='outcome'] option")];
  }

  async function submit(dialog: HTMLFormElement, reason: string) {
    dialog.querySelector("textarea")!.value = reason;
    await act(async () => dialog.requestSubmit());
  }

  it("offers only the legal exits of an out-for-delivery order and sends the chosen one", async () => {
    const dialog = await openCancelDialog("OUT_FOR_DELIVERY");

    expect(outcomes(dialog).map((input) => input.value)).toEqual(["CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW"]);

    dialog.querySelector("select")!.value = "NO_SHOW";
    await submit(dialog, "Nobody home");

    expect(statusRequests).toEqual([{ status: "NO_SHOW", reason: "Nobody home", expectedVersion: 7 }]);
  });

  it("defaults to a staff cancellation when the status allows it", async () => {
    const dialog = await openCancelDialog("CONFIRMED");

    expect(outcomes(dialog).map((input) => input.value)).toEqual(["CANCELLED", "CANCELLED_BY_CUSTOMER"]);
    await submit(dialog, "Out of stock");

    expect(statusRequests).toEqual([{ status: "CANCELLED", reason: "Out of stock", expectedVersion: 7 }]);
  });
});
