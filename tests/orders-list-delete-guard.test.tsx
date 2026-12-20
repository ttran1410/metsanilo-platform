// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/admin",
}));
// Row menus render their items only when opened; render them as buttons so Delete Order can be clicked.
vi.mock("@/app/admin/ui/admin-row-action-menu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/admin/ui/admin-row-action-menu")>()),
  AdminRowActionMenu: ({ items }: { items: { label: string; onClick: () => void }[] }) => createElement("div", null, items.map((item) => createElement("button", { key: item.label, type: "button", onClick: item.onClick }, item.label))),
}));

import { OrdersListing } from "@/app/admin/orders/list/orders-listing";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: [] })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const order = (payment: { finalTotalCents: number | null; paidCents: number; refundedCents: number; outstandingCents: number | null; paymentStatus: string }) => ({
  id: "o1", publicReference: "MN-1", status: "CONFIRMED", fulfillmentMethod: "DELIVERY", fulfillmentDate: "2026-08-01", customerName: "Aino", customerEmail: "aino@example.com", customerPhone: "",
  orderSource: "WEBSITE", createdAt: "2026-08-01T08:00:00.000Z", itemSubtotalCents: 2500, volumeMl: 2000, items: [], version: 1, ...payment,
});

describe("orders list Delete follows the server's paid-order rule (#664)", () => {
  // The server refuses a delete only when payments minus refunds > 0 (PAYMENT_EXISTS).
  it.each([
    ["a fee-pending order with no payment", { finalTotalCents: null, paidCents: 0, refundedCents: 0, outstandingCents: null, paymentStatus: "PENDING_FEE" }, false],
    ["a fully refunded order", { finalTotalCents: 2500, paidCents: 2500, refundedCents: 2500, outstandingCents: 0, paymentStatus: "REFUNDED" }, false],
    ["an unpaid order", { finalTotalCents: 2500, paidCents: 0, refundedCents: 0, outstandingCents: 2500, paymentStatus: "UNPAID" }, false],
    ["a fee-pending order with a payment", { finalTotalCents: null, paidCents: 1000, refundedCents: 0, outstandingCents: null, paymentStatus: "PENDING_FEE" }, true],
    ["a partly paid order", { finalTotalCents: 2500, paidCents: 1000, refundedCents: 0, outstandingCents: 1500, paymentStatus: "UNPAID" }, true],
    ["a partially refunded order", { finalTotalCents: 2500, paidCents: 2500, refundedCents: 500, outstandingCents: 0, paymentStatus: "PARTIALLY_REFUNDED" }, true],
  ])("%s", async (_label, payment, protectedOrder) => {
    await act(async () => root.render(createElement(OrdersListing, { initialOrders: [order(payment)] as never, initialView: "ALL", canExport: false, canCreate: false, canTransition: false, canDelete: true })));
    const deleteButton = [...container.querySelectorAll("button")].find((button) => button.textContent === "Delete Order");
    expect(deleteButton, "Delete Order action").toBeDefined();
    await act(async () => deleteButton!.click());
    const dialog = container.textContent ?? "";
    expect(dialog).toContain("Permanently Delete Orders");
    expect(dialog.includes("Protected from Deletion")).toBe(protectedOrder);
    expect(dialog.includes("permanently delete the following 1 unpaid order(s)")).toBe(!protectedOrder);
  });
});
