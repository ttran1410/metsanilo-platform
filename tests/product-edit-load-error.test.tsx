// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));

const product = {
  id: "product-1", code: "BLB", slug: "blueberry", nameFi: "Mustikka", nameEn: "Blueberry", descriptionFi: "", descriptionEn: "",
  availableFrom: "2026-07-01", availableThrough: "2026-09-30", active: true, showOnHomepage: true, showOnReserve: true,
};

describe("Product edit view loading (#588)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let responses: Array<() => Response>;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    responses = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => responses.shift()!());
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
    const { ProductEditView } = await import("@/app/admin/products/[id]/edit/product-edit-view");
    await act(async () => root.render(createElement(ProductEditView, { productId: "product-1", loadInitialFromApi: true })));
  }

  const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const backLink = () => container.querySelector<HTMLAnchorElement>('a[href="/admin/products"]');
  const retryButton = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry");

  it("shows a not-found message with a link back to the list for a 404", async () => {
    responses.push(json({ code: "NOT_FOUND", message: "Product not found", correlationId: "corr-404" }, 404));
    await mount();

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Product not found");
    expect(alert?.textContent).not.toContain("could not be loaded");
    expect(container.textContent).not.toContain("Loading product");
    expect(backLink()).not.toBeNull();
    expect(retryButton()).toBeUndefined();
  });

  it("shows the API message, a Retry button, and a back link for a 500", async () => {
    responses.push(json({ code: "INTERNAL", message: "Catalog database unavailable", correlationId: "corr-500" }, 500));
    await mount();

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Product could not be loaded");
    expect(alert?.textContent).toContain("Catalog database unavailable");
    expect(alert?.textContent).toContain("corr-500");
    expect(container.textContent).not.toContain("Loading product");
    expect(retryButton()).toBeDefined();
    expect(backLink()).not.toBeNull();
  });

  it("does not show a JSON parser message for an HTML gateway error", async () => {
    responses.push(() => new Response("<html><body>502 Bad Gateway</body></html>", { status: 502, headers: { "content-type": "text/html" } }));
    await mount();

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Product could not be loaded");
    expect(alert?.textContent).toContain("HTTP 502");
    expect(alert?.textContent).not.toMatch(/JSON|Unexpected token|<html>/);
    expect(retryButton()).toBeDefined();
  });

  it("shows a connection message for a network failure", async () => {
    responses.push(() => { throw new TypeError("Failed to fetch"); });
    await mount();

    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Check your connection");
    expect(retryButton()).toBeDefined();
  });

  it("renders the form after Retry succeeds", async () => {
    responses.push(json({ code: "INTERNAL", message: "Catalog database unavailable" }, 500));
    responses.push(json({ data: { product, impact: { activeOrders: 2, availabilityRows: 5 }, sales: { state: "UPCOMING", windows: [], datesEditable: true } } }));
    await mount();

    await act(async () => retryButton()!.click());

    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector("form")).not.toBeNull();
    expect(container.querySelector<HTMLInputElement>('input[name="nameFi"]')?.value).toBe("Mustikka");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
