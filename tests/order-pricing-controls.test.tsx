// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { OrderDetailView } from "@/app/admin/orders/[id]/order-detail-view";
import { OrderEditForm } from "@/app/admin/orders/[id]/edit/order-edit-view";

type Detail = Parameters<typeof OrderDetailView>[0]["initial"];
const order = {
  id: "order-1", publicReference: "ORD-1001", status: "CONFIRMED", version: 1, customerName: "Aino Korhonen", mobile: "+358401234567", email: null,
  fulfillmentDate: "2099-08-14", fulfillmentMethod: "DELIVERY", productId: "product-1", packageId: "package-1", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "1 L", packageLabelEn: "1 L",
  volumeMl: 1000, quantity: 1, itemSubtotalCents: 2000, deliveryFeeCents: null, finalTotalCents: null, streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki",
  orderSource: "WEBSITE", facebookProfile: null, pickupLocationSnapshotJson: null, deliveryOriginSnapshotJson: null, createdAt: "2026-12-19T08:00:00.000Z", updatedAt: "2026-12-19T08:00:00.000Z",
};
const products = [{ product: { id: "product-1", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2099-01-01", availableThrough: "2099-12-31", active: true }, packages: [{ id: "package-1", labelFi: "1 L", labelEn: "1 L", volumeMl: 1000, priceCents: 2500, active: true }] }];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: {} })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("item price controls follow orders.pricing (#603)", () => {
  it("keeps the item price read-only in Adjust Pricing / Fee without orders.pricing, while the pending fee stays editable", async () => {
    for (const canChangeItemPrice of [false, true]) {
      const capabilities = { canUpdate: true, canTransition: false, canRecordPayment: false, canDelete: false, canOverrideDeliveryFee: false, canChangeItemPrice };
      await act(async () => root.render(createElement(OrderDetailView, { key: String(canChangeItemPrice), initial: { order, notes: [], payments: [], audit: [] } as unknown as Detail, capabilities })));
      await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Adjust Pricing / Fee"))!.click());
      const price = container.querySelector<HTMLInputElement>('input[name="itemEuros"]')!;
      expect(price.readOnly, `canChangeItemPrice=${canChangeItemPrice}`).toBe(!canChangeItemPrice);
      expect(container.textContent?.includes("Change agreed item prices permission")).toBe(!canChangeItemPrice);
      expect(container.querySelector<HTMLInputElement>('input[name="feeEuros"]')!.readOnly).toBe(false);
    }
  });

  it("locks the agreed price on the edit form without orders.pricing", async () => {
    for (const canChangeItemPrice of [false, true]) {
      await act(async () => root.render(createElement(OrderEditForm, { key: String(canChangeItemPrice), initial: order as never, products: products as never, canChangeItemPrice })));
      const override = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((input) => input.closest("label")?.textContent?.includes("Override catalog price"))!;
      // The order's agreed 20,00 € differs from the 25,00 € catalog price, so the override starts on.
      expect(override.checked).toBe(true);
      const agreed = [...container.querySelectorAll<HTMLInputElement>('input[type="number"]')].find((input) => input.closest("label")?.textContent?.includes("Agreed items price"))!;
      expect(agreed.disabled, `canChangeItemPrice=${canChangeItemPrice}`).toBe(!canChangeItemPrice);
      // Turning the override off (back to the catalog price) stays allowed either way.
      expect(override.disabled).toBe(false);
    }
  });
});
