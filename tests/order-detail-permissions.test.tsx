import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
// The row menu renders its items only when opened; list them so their labels and states can be asserted.
vi.mock("@/app/admin/ui/admin-row-action-menu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/admin/ui/admin-row-action-menu")>()),
  AdminRowActionMenu: ({ items }: { items: { label: string; disabled?: boolean }[] }) => createElement("ul", null, items.map((item) => createElement("li", { key: item.label, "data-disabled": item.disabled ? "true" : undefined }, item.label))),
}));

import { OrderDetailView } from "@/app/admin/orders/[id]/order-detail-view";
import { OrderRowActions } from "@/app/admin/orders/list/order-row-actions";
import { OrderActionBar } from "@/app/admin/orders/detail/order-action-bar";
import { OrdersListing } from "@/app/admin/orders/list/orders-listing";
import { OrdersTableHeader } from "@/app/admin/orders/list/orders-table-header";
import { OrderRowSummaryCells } from "@/app/admin/orders/list/order-row-summary-cells";
import { PackingKanban } from "@/app/admin/orders/list/packing-kanban";
import { PickupTerminal } from "@/app/admin/orders/list/pickup-terminal";
import {
  ORDER_DETAIL_CAPABILITY_PERMISSIONS,
  canChangeDeliveryFee,
  canOpenOrderDetailModal,
  resolveOrderDetailCapabilities,
  type OrderDetailCapabilities,
} from "@/app/admin/orders/detail/order-detail-capabilities";

const noCapabilities: OrderDetailCapabilities = {
  canUpdate: false,
  canTransition: false,
  canRecordPayment: false,
  canRecordRefund: false,
  canOverrideRefundWindow: false,
  canDelete: false,
  canOverrideDeliveryFee: false,
  canChangeItemPrice: false,
};

const allCapabilities: OrderDetailCapabilities = {
  canUpdate: true,
  canTransition: true,
  canRecordPayment: true,
  canRecordRefund: true,
  canOverrideRefundWindow: true,
  canDelete: true,
  canOverrideDeliveryFee: true,
  canChangeItemPrice: true,
};

type Detail = Parameters<typeof OrderDetailView>[0]["initial"];

function makeDetail(overrides: Partial<Detail["order"]> = {}): Detail {
  return {
    order: {
      id: "order-1",
      publicReference: "ORD-1001",
      status: "NEW",
      version: 1,
      customerName: "Aino Korhonen",
      mobile: "+358401234567",
      email: "aino@example.com",
      fulfillmentDate: "2026-12-20",
      fulfillmentMethod: "DELIVERY",
      productNameFi: "Mustikka",
      packageLabelFi: "1 L",
      volumeMl: 1000,
      quantity: 1,
      itemSubtotalCents: 2500,
      deliveryFeeCents: null,
      finalTotalCents: null,
      streetAddress: "Cherry Street 1",
      postalCode: "00100",
      city: "Helsinki",
      pickupLocationSnapshotJson: null,
      deliveryOriginSnapshotJson: null,
      ...overrides,
    },
    notes: [],
    payments: [],
    audit: [],
    paymentSummary: { paidCents: 0, refundedCents: 0, outstandingCents: 0, status: "PENDING_FEE" },
  };
}

const unpaidSummary: Detail["paymentSummary"] = { paidCents: 0, refundedCents: 0, outstandingCents: 2500, status: "UNPAID" };

function renderDetail(capabilities: OrderDetailCapabilities, order: Partial<Detail["order"]> = {}, paymentSummary?: Detail["paymentSummary"]) {
  const detail = makeDetail(order);
  return renderToStaticMarkup(
    createElement(OrderDetailView, { initial: paymentSummary ? { ...detail, paymentSummary } : detail, capabilities }),
  );
}

function source(file: string) {
  return readFileSync(resolve(process.cwd(), file), "utf8");
}

describe("Orders detail permission capabilities", () => {
  it("hides mutation controls for a read-only order user while preserving order content", () => {
    const html = renderDetail(noCapabilities);

    expect(html).not.toContain("Edit order");
    expect(html).not.toContain("Record Payment");
    expect(html).not.toContain("Adjust Pricing / Fee");
    expect(html).not.toContain("Delivery Exception");
    expect(html).not.toContain("Confirm Order");
    expect(html).not.toContain("Cancel ✕");
    expect(html).not.toContain("Add staff comment");
    expect(html).not.toContain("Set Delivery Fee First");
    expect(html).not.toContain("title=\"Permanently delete order\"");

    // Actions the user can't use are hidden, not disabled (#455).
    expect(html).not.toMatch(/Delete/);
    expect(html).toContain("Financial Settlement");
    expect(html).toContain("Staff Notes");
    expect(html).toContain("Aino Korhonen");
  });

  it("keeps all authorized mutation controls and both status CTAs on an open order", () => {
    const html = renderDetail(allCapabilities, {}, unpaidSummary);

    expect(html).toContain("Edit order");
    expect(html).toContain("Record Payment");
    expect(html).toContain("Adjust Pricing / Fee");
    expect(html).toContain("Delivery Exception");
    expect(html).toContain("Cancel ✕");
    expect(html).toContain("Add staff comment");
    expect(html).toContain("title=\"Permanently delete order\"");
    expect(html.match(/Confirm Order ✓/g)).toHaveLength(2);
  });

  it("tells users who can't resolve a pending identity review that a manager must, and shows the form to those who can (#604 A2)", () => {
    const detail = { ...makeDetail(), identityReview: { reason: "Several matching customers", candidateIdsJson: "[]" } };
    const render = (canResolveIdentity: boolean) => renderToStaticMarkup(createElement(OrderDetailView, { initial: detail, capabilities: allCapabilities, canResolveIdentity }));

    expect(render(false)).toContain("Needs a manager to resolve the customer link.");
    expect(render(false)).not.toContain("Link customer profile");
    expect(render(true)).toContain("Link customer profile");
    expect(render(true)).not.toContain("Needs a manager");
  });

  it("offers no Confirm in the order action bar while a customer identity review is pending (#604 A2)", () => {
    const bar = (pendingIdentityReview: boolean) => renderToStaticMarkup(createElement(OrderActionBar, { order: { id: "order-1", publicReference: "ORD-1001", status: "NEW", fulfillmentMethod: "PICKUP", finalTotalCents: 2500, version: 1, pendingIdentityReview } }));
    expect(bar(true)).not.toContain(">Confirmed<");
    expect(bar(true)).toContain("Cancel order");
    expect(bar(false)).toContain(">Confirmed<");
  });

  it("offers no Confirm action while the order's customer identity review is pending", () => {
    const html = renderToStaticMarkup(createElement(OrderDetailView, {
      initial: { ...makeDetail(), identityReview: { reason: "CONFLICTING_IDENTIFIERS", candidateIdsJson: "[]" } },
      capabilities: allCapabilities,
    }));

    expect(html).toContain("Customer identity review");
    expect(html).not.toContain("Confirm Order ✓");
    expect(html).toContain("Cancel ✕");
  });

  it("gates the mobile sticky status CTA with the same transition capability as the header CTA", () => {
    expect(renderDetail(noCapabilities).match(/Confirm Order ✓/g)).toBeNull();
    expect(renderDetail({ ...noCapabilities, canTransition: true }).match(/Confirm Order ✓/g)).toHaveLength(2);
  });

  it.each([
    [
      "orders.update",
      { ...noCapabilities, canUpdate: true },
      ["Edit order", "Adjust Pricing / Fee", "Add staff comment"],
      ["Record Payment", "Delivery Exception", "Confirm Order"],
    ],
    [
      "orders.transition",
      { ...noCapabilities, canTransition: true },
      ["Confirm Order", "Cancel ✕", "Delivery Exception"],
      ["Edit order", "Record Payment", "Adjust Pricing / Fee", "Add staff comment"],
    ],
    [
      "orders.payment.write",
      { ...noCapabilities, canRecordPayment: true },
      ["Record Payment"],
      ["Edit order", "Delivery Exception", "Confirm Order", "Adjust Pricing / Fee", "Add staff comment"],
    ],
    [
      "orders.delete",
      { ...noCapabilities, canDelete: true },
      ["title=\"Permanently delete order\""],
      ["Edit order", "Record Payment", "Delivery Exception", "Confirm Order", "Adjust Pricing / Fee"],
    ],
  ])("exposes only %s controls when independently granted", (_permission, capabilities, visible, hidden) => {
    const html = renderDetail(capabilities, {}, unpaidSummary);

    for (const expected of visible) expect(html).toContain(expected);
    for (const absent of hidden) expect(html).not.toContain(absent);
  });

  it("shows Delete in the order row menu only with orders.delete, never disabled", () => {
    const menu = (canDelete: boolean) => renderToStaticMarkup(createElement(OrderRowActions, {
      order: makeDetail().order as unknown as Parameters<typeof OrderRowActions>[0]["order"], canUpdate: false, canTransition: false, canDelete, nextAction: null,
      onInspect: () => {}, onEdit: () => {}, onQuickTransition: () => {}, onDelete: () => {},
    }));
    expect(menu(false)).not.toContain("Delete Order");
    expect(menu(false)).toContain("View Details");
    expect(menu(true)).toContain("<li>Delete Order</li>");
  });

  it("keeps pricing locked on completed orders even with update permission", () => {
    const html = renderDetail(allCapabilities, { status: "DELIVERED", deliveryFeeCents: 500, finalTotalCents: 3000 });

    expect(html).toContain("Pricing locked");
    expect(html).not.toContain("Adjust Pricing / Fee");
    expect(html).not.toContain("Confirm Order");
    expect(html).not.toContain("Cancel ✕");
  });

  it("maps the exact API permissions required by each capability", async () => {
    const checked: string[] = [];
    const result = await resolveOrderDetailCapabilities(async (permission) => {
      checked.push(permission);
      return permission === "orders.update" || permission === "orders.delete";
    });

    expect(ORDER_DETAIL_CAPABILITY_PERMISSIONS).toEqual({
      canUpdate: "orders.update",
      canTransition: "orders.transition",
      canRecordPayment: "orders.payment.write",
      canRecordRefund: "orders.refund",
      canOverrideRefundWindow: "orders.refund.override",
      canDelete: "orders.delete",
      canOverrideDeliveryFee: "delivery.override",
      canChangeItemPrice: "orders.pricing",
    });
    expect(checked.sort()).toEqual([
      "delivery.override",
      "orders.delete",
      "orders.payment.write",
      "orders.pricing",
      "orders.refund",
      "orders.refund.override",
      "orders.transition",
      "orders.update",
    ]);
    expect(result).toEqual({ canUpdate: true, canTransition: false, canRecordPayment: false, canRecordRefund: false, canOverrideRefundWindow: false, canDelete: true, canOverrideDeliveryFee: false, canChangeItemPrice: false });
  });

  it("offers the delivery fee input only when the domain fee rule allows the change", () => {
    const set = { status: "READY", fulfillmentMethod: "DELIVERY", deliveryFeeCents: 500 };
    expect(canChangeDeliveryFee({ ...set, deliveryFeeCents: null }, true, false)).toBe(true);
    expect(canChangeDeliveryFee(set, false, false)).toBe(true);
    expect(canChangeDeliveryFee(set, true, false)).toBe(false);
    expect(canChangeDeliveryFee({ ...set, status: "OUT_FOR_DELIVERY" }, false, false)).toBe(false);
    expect(canChangeDeliveryFee({ ...set, status: "OUT_FOR_DELIVERY" }, true, true)).toBe(true);
    expect(canChangeDeliveryFee({ status: "NEW", fulfillmentMethod: "PICKUP", deliveryFeeCents: 0 }, false, false)).toBe(true);
  });

  it("blocks modal opens that do not match capabilities or order lock state", () => {
    expect(canOpenOrderDetailModal("payment", noCapabilities, "NEW", "UNPAID")).toBe(false);
    expect(canOpenOrderDetailModal("payment", { ...noCapabilities, canRecordPayment: true }, "NEW", "UNPAID")).toBe(true);
    expect(canOpenOrderDetailModal("pricing", { ...noCapabilities, canUpdate: true }, "NEW")).toBe(true);
    expect(canOpenOrderDetailModal("pricing", { ...noCapabilities, canUpdate: true }, "DELIVERED")).toBe(false);
    expect(canOpenOrderDetailModal("pricing", noCapabilities, "NEW")).toBe(false);
    expect(canOpenOrderDetailModal("exception", { ...noCapabilities, canTransition: true }, "NEW")).toBe(true);
    expect(canOpenOrderDetailModal("exception", noCapabilities, "NEW")).toBe(false);
    // Refunds follow the domain rule: any order that is over, never an open one (#523, #716).
    for (const status of ["PICKED_UP", "DELIVERED", "REFUNDED", "CUSTOMER_DECLINED", "CANCELLED", "CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW"]) expect(canOpenOrderDetailModal("refund", { ...noCapabilities, canRecordRefund: true }, status)).toBe(true);
    for (const status of ["NEW", "READY", "OUT_FOR_DELIVERY"]) expect(canOpenOrderDetailModal("refund", { ...noCapabilities, canRecordRefund: true }, status)).toBe(false);
    expect(canOpenOrderDetailModal("refund", { ...allCapabilities, canRecordRefund: false }, "DELIVERED")).toBe(false);
  });

  it("offers Record Payment only while something is owed: payment status UNPAID on an order that isn't cancelled (#653)", () => {
    const payer = { ...noCapabilities, canRecordPayment: true };
    expect(canOpenOrderDetailModal("payment", payer, "DELIVERED", "UNPAID")).toBe(true);
    for (const paymentStatus of ["PAID", "PENDING_FEE", "PARTIALLY_REFUNDED", "REFUNDED", undefined]) {
      expect(canOpenOrderDetailModal("payment", payer, "DELIVERED", paymentStatus)).toBe(false);
    }
    for (const status of ["CUSTOMER_DECLINED", "CANCELLED", "CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW"]) expect(canOpenOrderDetailModal("payment", payer, status, "UNPAID")).toBe(false);
    expect(canOpenOrderDetailModal("payment", noCapabilities, "DELIVERED", "UNPAID")).toBe(false);
  });

  it("shows the Record Payment button on an unpaid order and hides it once nothing is owed (#653)", () => {
    const delivered = { status: "DELIVERED", deliveryFeeCents: 500, finalTotalCents: 3000 };
    const summary = (status: string, outstandingCents: number) => ({ paidCents: 3000 - outstandingCents, refundedCents: 0, outstandingCents, status });
    expect(renderDetail(allCapabilities, delivered, summary("UNPAID", 1000))).toContain("Record Payment");
    expect(renderDetail(allCapabilities, delivered, summary("PAID", 0))).not.toContain("Record Payment");
    expect(renderDetail(allCapabilities, { deliveryFeeCents: null, finalTotalCents: null }, summary("PENDING_FEE", 0))).not.toContain("Record Payment");
    expect(renderDetail(allCapabilities, { status: "CANCELLED", deliveryFeeCents: 500, finalTotalCents: 3000 }, summary("UNPAID", 3000))).not.toContain("Record Payment");
  });

  it("offers Record Refund on a paid, completed order only with orders.refund and only while money is left to refund (#523)", () => {
    const delivered = (paid: number, refunded: number) => ({
      ...makeDetail({ status: "DELIVERED", deliveryFeeCents: 500, finalTotalCents: 3000 }),
      payments: [
        ...(refunded ? [{ id: "r1", amountCents: refunded, method: "CASH", kind: "REFUND", recordedAt: "2026-12-19T10:00:00.000Z" }] : []),
        { id: "p1", amountCents: paid, method: "MOBILEPAY", kind: "PAYMENT", recordedAt: "2026-12-18T10:00:00.000Z" },
      ],
      paymentSummary: { paidCents: paid, refundedCents: refunded, outstandingCents: 0, status: refunded ? "PARTIALLY_REFUNDED" : "PAID" },
    });
    const render = (detail: Detail, capabilities: OrderDetailCapabilities) => renderToStaticMarkup(createElement(OrderDetailView, { initial: detail, capabilities }));

    expect(render(delivered(3000, 0), { ...noCapabilities, canRecordRefund: true })).toContain("Record Refund");
    expect(render(delivered(3000, 0), { ...allCapabilities, canRecordRefund: false })).not.toContain("Record Refund");
    expect(render(delivered(3000, 1000), { ...noCapabilities, canRecordRefund: true })).toContain("Record Refund");
    expect(render(delivered(3000, 3000), { ...noCapabilities, canRecordRefund: true })).not.toContain("Record Refund");
    expect(renderDetail(allCapabilities, { status: "READY", deliveryFeeCents: 500, finalTotalCents: 3000 })).not.toContain("Record Refund");
  });

  it("shows the refund window's close and offers a late refund only with orders.refund.override (#654)", () => {
    const delivered = (completedAt: string | null, refundWindowDays: number) => ({
      ...makeDetail({ status: "DELIVERED", deliveryFeeCents: 500, finalTotalCents: 3000, completedAt }),
      refundWindowDays,
      payments: [{ id: "p1", amountCents: 3000, method: "CASH", kind: "PAYMENT", recordedAt: "2026-09-21T10:00:00.000Z" }],
      paymentSummary: { paidCents: 3000, refundedCents: 0, outstandingCents: 0, status: "PAID" },
    });
    const refunder = { ...noCapabilities, canRecordRefund: true };
    const render = (detail: Detail, capabilities: OrderDetailCapabilities) => renderToStaticMarkup(createElement(OrderDetailView, { initial: detail, capabilities }));
    const justNow = new Date(Date.now() - 60_000).toISOString();

    const open = render(delivered(justNow, 3), refunder);
    expect(open).toContain("Record Refund");
    expect(open).toMatch(/Refund window: until \d{1,2}\.\d{1,2}\. 23:59/);

    // Delivered 21.9.2026 14:00 Helsinki; a 3-day window closed after 24.9. 23:59.
    const closedWithout = render(delivered("2026-09-21T11:00:00.000Z", 3), refunder);
    expect(closedWithout).not.toContain("Record Refund");
    expect(closedWithout).not.toContain("Record Late Refund");
    expect(closedWithout).toContain("Refund window closed 24.9. 23:59");
    const closedWith = render(delivered("2026-09-21T11:00:00.000Z", 3), { ...refunder, canOverrideRefundWindow: true });
    expect(closedWith).toContain("Record Late Refund");
    expect(render(delivered(null, 3), { ...refunder, canOverrideRefundWindow: true })).toContain("Refund window closed: no pickup or delivery time recorded");

    const off = render(delivered("2026-09-21T11:00:00.000Z", 0), refunder);
    expect(off).toContain("Record Refund");
    expect(off).not.toContain("Refund window");
  });

  it("offers a plain refund on a no-show that holds money, whatever the refund window, and shows no debt (#716, #718)", () => {
    const noShow: Detail = {
      ...makeDetail({ status: "NO_SHOW", deliveryFeeCents: 500, finalTotalCents: 3000, completedAt: null }),
      refundWindowDays: 1,
      payments: [{ id: "p1", amountCents: 1000, method: "CASH", kind: "PAYMENT", recordedAt: "2026-09-21T10:00:00.000Z" }],
      paymentSummary: { paidCents: 1000, refundedCents: 0, outstandingCents: 2000, status: "UNPAID" },
    };
    const html = renderToStaticMarkup(createElement(OrderDetailView, { initial: noShow, capabilities: { ...noCapabilities, canRecordPayment: true, canRecordRefund: true } }));
    expect(html).toContain("Record Refund");
    expect(html).not.toMatch(/Late Refund|Refund window|Record Payment|UNPAID/);
    expect(html).toContain("Nothing owed");
    expect(html).not.toContain("20,00");
  });

  it("wires required capabilities through the server page, loader, guarded modals, and cross-link", () => {
    const page = source("src/app/admin/orders/[id]/page.tsx");
    expect(page).toContain("resolveOrderDetailCapabilities");
    expect(page).toContain("capabilities={capabilities}");
    expect(page).not.toContain("canDelete={");

    const loader = source("src/app/admin/orders/[id]/detail-query-loader.tsx");
    expect(loader).toContain("capabilities: OrderDetailCapabilities");
    expect(loader).toContain("capabilities={capabilities}");
    expect(loader).not.toContain("canDelete");

    const view = source("src/app/admin/orders/[id]/order-detail-view.tsx");
    expect(view).toContain("canOpenOrderDetailModal");
    expect(view).toContain("activeModal && activeModalAllowed");
    expect(view).toContain("canUpdate ? (");
    expect(view).toContain('The delivery fee must be set by someone with the {permissionLabel("orders.update")} permission');
  });
});

describe("payment visibility without payment access (#455)", () => {
  type ListOrder = Parameters<typeof OrderRowSummaryCells>[0]["order"];
  const listOrder = (payment: Partial<ListOrder> = {}) => ({
    ...makeDetail({ status: "READY", fulfillmentMethod: "PICKUP", fulfillmentDate: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Helsinki" }).format(new Date()), deliveryFeeCents: 0, finalTotalCents: 2500 }).order,
    orderSource: "WEBSITE", archived: false, createdAt: "2026-12-19T08:00:00.000Z", ...payment,
  }) as unknown as ListOrder;
  const unpaid = { paidCents: 0, outstandingCents: 2500, paymentStatus: "UNPAID" };

  it("replaces the payment status and balance on order detail with a permission note, keeping notes and the activity log", () => {
    const full = makeDetail({ deliveryFeeCents: 500, finalTotalCents: 3000 });
    const detail = { order: full.order, notes: full.notes, audit: full.audit };
    const html = renderToStaticMarkup(createElement(OrderDetailView, { initial: detail, capabilities: { ...noCapabilities, canUpdate: true, canDelete: true } }));

    expect(html).toContain("Payment status and balance need the View payment status permission.");
    expect(html).not.toContain("Balance Due");
    expect(html).toContain("Total Order");
    expect(html).toContain("Staff Notes");
    expect(html).toContain("Activity Log");

    const withPayments = renderDetail(allCapabilities, { deliveryFeeCents: 500, finalTotalCents: 3000 });
    expect(withPayments).toContain("Balance Due");
    expect(withPayments).not.toContain("View payment status permission");
  });

  it("shows the list total without paid state, the payment sort, or the Unpaid view", () => {
    const header = (canReadPayments: boolean) => renderToStaticMarkup(createElement("table", null, createElement("thead", null, createElement(OrdersTableHeader, { allSelected: false, onToggleAll: () => {}, sortField: "fulfillment", sortDirection: "desc", onSort: () => {}, canReadPayments }))));
    expect(header(false)).not.toContain("Payment");
    expect(header(false)).toContain("Total");
    expect(header(true)).toContain("Payment");

    const cells = (order: ListOrder) => renderToStaticMarkup(createElement("table", null, createElement("tbody", null, createElement("tr", null, createElement(OrderRowSummaryCells, { order })))));
    expect(cells(listOrder())).not.toMatch(/Paid|Unpaid/);
    expect(cells(listOrder())).toContain("25,00");
    expect(cells(listOrder(unpaid))).toContain("Unpaid");
    // The cell labels the shared payment status, so a refunded order with no balance isn't shown as Paid (#523).
    const refunded = cells(listOrder({ paidCents: 2500, outstandingCents: 0, paymentStatus: "REFUNDED" }));
    expect(refunded).toContain(">Refunded<");
    expect(refunded).not.toContain(">Paid<");

    const listing = (canReadPayments: boolean) => renderToStaticMarkup(createElement(OrdersListing, { initialOrders: [listOrder()], canExport: false, canTransition: false, canReadPayments }));
    expect(listing(false)).not.toContain(">Unpaid<");
    expect(listing(true)).toContain(">Unpaid<");
  });

  it("shows pickup totals without paid filters or due amounts", () => {
    const terminal = (canReadPayments: boolean, order: ListOrder) => renderToStaticMarkup(createElement(PickupTerminal, { orders: [order], canTransition: true, canRecordPayment: false, canReadPayments, onRefresh: () => {} }));
    const hidden = terminal(false, listOrder());
    expect(hidden).not.toMatch(/Ready · (un)?paid|due|>Paid</);
    expect(hidden).toContain("25,00");

    const shown = terminal(true, listOrder(unpaid));
    expect(shown).toContain("Ready · unpaid");
    expect(shown).toContain("due");
  });

  it("shows packing and pickup orders to everybody who reads orders, but the next step only with orders.transition", () => {
    for (const canTransition of [false, true]) {
      const packing = renderToStaticMarkup(createElement(PackingKanban, { orders: [listOrder({ status: "CONFIRMED" })], canTransition, onRefresh: () => {} }));
      const pickup = renderToStaticMarkup(createElement(PickupTerminal, { orders: [listOrder({ status: "READY" })], canTransition, canRecordPayment: false, canReadPayments: true, onRefresh: () => {} }));
      for (const screen of [packing, pickup]) expect(screen).toContain(listOrder().publicReference);
      expect(packing.includes("Start packing"), `canTransition=${canTransition}`).toBe(canTransition);
      expect(pickup.includes("Review handover"), `canTransition=${canTransition}`).toBe(canTransition);
    }
  });

  it("asks for no payment on a no-show in the pickup desk or the list row (#718)", () => {
    const order = listOrder({ ...unpaid, status: "NO_SHOW" });
    const desk = renderToStaticMarkup(createElement(PickupTerminal, { orders: [order], canTransition: true, canRecordPayment: true, canReadPayments: true, onRefresh: () => {} }));
    expect(desk).toContain("Nothing owed");
    expect(desk).not.toMatch(/ due<|Record payment|Complete packing/);
    const row = renderToStaticMarkup(createElement("table", null, createElement("tbody", null, createElement("tr", null, createElement(OrderRowSummaryCells, { order })))));
    expect(row).toContain("Nothing owed");
    expect(row).not.toContain("Unpaid");
  });
});
