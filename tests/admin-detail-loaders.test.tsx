// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The loaded views are out of scope here; each stub only shows that the loader rendered it.
vi.mock("@/app/admin/orders/[id]/edit/order-edit-view", () => ({ OrderEditForm: () => createElement("form", null, "Edit form") }));
vi.mock("@/app/admin/orders/[id]/order-detail-view", () => ({ OrderDetailView: () => createElement("article", null, "Order detail") }));

import { OrderEditQueryLoader } from "@/app/admin/orders/[id]/edit/query-loader";
import { OrderDetailQueryLoader } from "@/app/admin/orders/[id]/detail-query-loader";
import { ProductDetailView } from "@/app/admin/products/[id]/product-detail-view";

const correlationId = "6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60";
const noCapabilities = { canUpdate: false, canTransition: false, canRecordPayment: false, canRecordRefund: false, canOverrideRefundWindow: false, canDelete: false, canOverrideDeliveryFee: false, canChangeItemPrice: false };

const loaders: Array<{ name: string; element: ReactElement; notFound: string; failure: string; data: unknown; loaded: string }> = [
  {
    name: "order edit",
    element: createElement(OrderEditQueryLoader, { orderId: "order-1", canOverrideDeliveryFee: false, canChangeItemPrice: false }),
    notFound: "Order not found.",
    failure: "Could not load order.",
    data: { detail: { order: { id: "order-1" } }, products: [], availabilityList: [] },
    loaded: "Edit form",
  },
  {
    name: "order detail",
    element: createElement(OrderDetailQueryLoader, { orderId: "order-1", capabilities: noCapabilities }),
    notFound: "Order not found.",
    failure: "Could not load order.",
    data: { order: { id: "order-1" } },
    loaded: "Order detail",
  },
  {
    name: "product detail",
    element: createElement(ProductDetailView, { productId: "product-1", loadInitialFromApi: true, canEditProduct: false, canEditPackages: false, canMedia: false }),
    notFound: "Product not found.",
    failure: "Could not load product.",
    data: { product: { id: "product-1", code: "BLB", nameFi: "Mustikka", nameEn: "Blueberry", active: true }, packages: [], media: [], sales: { state: "NO_HARVEST", windows: [], datesEditable: false }, availabilityRows: [] },
    loaded: "Mustikka",
  },
];

describe.each(loaders)("$name loader errors (#655)", ({ element, notFound, failure, data, loaded }) => {
  let container: HTMLDivElement;
  let root: Root;
  let respond: () => Response;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => respond());
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  async function mount() {
    await act(async () => root.render(element));
  }

  const envelope = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const alertText = () => (container.querySelector('[role="alert"] h2') ?? container.querySelector('[role="alert"]'))?.textContent ?? "";

  it("shows the API message and correlation ID for a 500, not the not-found message", async () => {
    respond = envelope(500, { code: "INTERNAL_ERROR", message: "Unexpected server error", correlationId });
    await mount();

    expect(alertText()).toContain("Unexpected server error");
    expect(alertText()).toContain(correlationId);
    expect(alertText()).not.toContain(notFound);
  });

  it("shows the not-found message for a 404 NOT_FOUND", async () => {
    respond = envelope(404, { code: "NOT_FOUND", message: "Record not found", correlationId });
    await mount();

    expect(alertText()).toBe(notFound);
  });

  it("shows the permission message for a 403", async () => {
    respond = envelope(403, { code: "FORBIDDEN", message: "You do not have permission to do this", correlationId });
    await mount();

    expect(alertText()).toContain("You do not have permission to do this");
    expect(alertText()).not.toContain(notFound);
  });

  it("shows the screen's failure message, not a JSON parser message, for an HTML gateway error", async () => {
    respond = () => new Response("<html><body>502 Bad Gateway</body></html>", { status: 502, headers: { "content-type": "text/html", "x-correlation-id": correlationId } });
    await mount();

    expect(alertText()).toBe(`${failure} (Reference: ${correlationId})`);
  });

  it("keeps the could-not-load message for a network failure", async () => {
    respond = () => { throw new TypeError("Failed to fetch"); };
    await mount();

    expect(alertText()).toBe(failure);
  });

  it("renders the loaded view on success", async () => {
    respond = envelope(200, { data });
    await mount();

    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain(loaded);
  });
});
