import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CLOSED_ORDER_STATUSES } from "@/domain/order-transitions";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
// The row menu renders its items only when opened; list them so the labels can be asserted.
vi.mock("@/app/admin/ui/admin-row-action-menu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/admin/ui/admin-row-action-menu")>()),
  AdminRowActionMenu: ({ items }: { items: { label: string }[] }) => createElement("ul", null, items.map((item) => createElement("li", { key: item.label }, item.label))),
}));

import { OrderDetailView } from "@/app/admin/orders/[id]/order-detail-view";
import { OrderInspector } from "@/app/admin/orders/detail/order-inspector";
import { OrderRowActions } from "@/app/admin/orders/list/order-row-actions";

type Detail = Parameters<typeof OrderDetailView>[0]["initial"];
const order = (status: string) => ({
  id: "order-1", publicReference: "ORD-1001", status, version: 1, customerName: "Aino Korhonen", mobile: "+358401234567", email: null,
  fulfillmentDate: "2026-12-20", fulfillmentMethod: "PICKUP", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "1 L", packageLabelEn: "1 L",
  volumeMl: 1000, quantity: 1, itemSubtotalCents: 2500, deliveryFeeCents: 0, finalTotalCents: 2500, streetAddress: null, postalCode: null, city: null,
  pickupLocationSnapshotJson: null, deliveryOriginSnapshotJson: null, createdAt: "2026-12-19T08:00:00.000Z", updatedAt: "2026-12-19T08:00:00.000Z",
});
const capabilities = (canUpdate: boolean) => ({ canUpdate, canTransition: false, canRecordPayment: false, canRecordRefund: false, canOverrideRefundWindow: false, canDelete: false, canOverrideDeliveryFee: false, canChangeItemPrice: false });

const surfaces = {
  detail: (status: string, canUpdate: boolean) => renderToStaticMarkup(createElement(OrderDetailView, {
    initial: { order: order(status), notes: [], payments: [], audit: [], paymentSummary: { paidCents: 0, refundedCents: 0, outstandingCents: 2500, status: "PENDING" } } as unknown as Detail,
    capabilities: capabilities(canUpdate),
  })),
  inspector: (status: string, canUpdate: boolean) => renderToStaticMarkup(createElement(OrderInspector, {
    order: order(status) as unknown as Parameters<typeof OrderInspector>[0]["order"], canTransition: false, canUpdate, onClose: () => {}, onOrderUpdated: () => {},
  })),
  "row menu": (status: string, canUpdate: boolean) => renderToStaticMarkup(createElement(OrderRowActions, {
    order: order(status) as unknown as Parameters<typeof OrderRowActions>[0]["order"], canUpdate, canTransition: false, canDelete: false, nextAction: null,
    onInspect: () => {}, onEdit: () => {}, onQuickTransition: () => {}, onDelete: () => {},
  })),
};

describe.each(Object.entries(surfaces))("%s edit link", (_surface, render) => {
  it("says Edit order on an open order", () => {
    const html = render("READY", true);
    expect(html).toContain("Edit order");
    expect(html).not.toContain("Edit details");
  });

  it.each(CLOSED_ORDER_STATUSES)("says Edit details on a %s order", (status) => {
    const html = render(status, true);
    expect(html).toContain("Edit details");
    expect(html).not.toContain("Edit order");
  });

  it("shows no edit link without orders.update", () => {
    for (const status of ["READY", "PICKED_UP"]) {
      const html = render(status, false);
      expect(html).not.toContain("Edit order");
      expect(html).not.toContain("Edit details");
    }
  });
});
