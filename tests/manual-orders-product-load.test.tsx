// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/admin/manual-orders",
}));

import { ManualOrdersWorkspace } from "@/app/admin/manual-orders/manual-orders-workspace";
import { invalidateAdminQuery } from "@/app/admin/shared/query-cache";

const catalog = [{ product: { id: "p1", nameFi: "Mustikka", nameEn: "Blueberry" }, packages: [{ id: "k1", labelFi: "10 l", volumeMl: 10_000, priceCents: 4500 }] }];

let container: HTMLDivElement;
let root: Root;
let productsResponse: () => Response;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  invalidateAdminQuery("admin-products-options");
  productsResponse = () => new Response(JSON.stringify({ data: catalog }));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => String(input).startsWith("/api/admin/products")
    ? productsResponse()
    : new Response(JSON.stringify({ data: [] })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const render = (props: Partial<Parameters<typeof ManualOrdersWorkspace>[0]> & { key?: string } = {}) =>
  act(async () => root.render(createElement(ManualOrdersWorkspace, { products: [], loadInitialFromApi: true, ...props })));
const text = () => container.textContent ?? "";
const submitButtons = () => [...container.querySelectorAll<HTMLButtonElement>('button[type="submit"]')];
const productOptions = () => container.querySelectorAll('select[name="productId"] option').length;

describe("manual order product load (#589)", () => {
  it("blocks order entry while products load, then allows it once they arrive", async () => {
    let resolve: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementation((input) => String(input).startsWith("/api/admin/products")
      ? new Promise<Response>((done) => { resolve = done; })
      : Promise.resolve(new Response(JSON.stringify({ data: [] }))));
    await render();
    expect(submitButtons()).toHaveLength(2);
    expect(submitButtons().every((button) => button.disabled)).toBe(true);
    expect(text()).toContain("Loading products");

    await act(async () => resolve(new Response(JSON.stringify({ data: catalog }))));
    expect(productOptions()).toBe(1);
    expect(container.querySelector("select[name='productId'] option")!.textContent).toBe("Blueberry (Mustikka)");
    expect(submitButtons().every((button) => !button.disabled)).toBe(true);
    expect(text()).not.toContain("Loading products");
  });

  it("shows an error with Retry and disables submit when products fail, and enables submit after a successful retry", async () => {
    productsResponse = () => new Response(JSON.stringify({ code: "INTERNAL", message: "Unable to load products" }), { status: 500 });
    await render();
    expect(text()).toContain("Unable to load products");
    const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry");
    expect(retry).toBeDefined();
    expect(submitButtons().every((button) => button.disabled)).toBe(true);

    productsResponse = () => new Response(JSON.stringify({ data: catalog }));
    await act(async () => retry!.click());
    expect(text()).not.toContain("Unable to load products");
    expect(productOptions()).toBe(1);
    expect(submitButtons().every((button) => !button.disabled)).toBe(true);
  });

  it("shows a distinct no-products notice and disables submit when the catalog is empty", async () => {
    productsResponse = () => new Response(JSON.stringify({ data: [] }));
    await render();
    expect(text()).toContain("No products are available. Add a product before creating an order.");
    expect(text()).not.toContain("Unable to load products");
    expect(submitButtons().every((button) => button.disabled)).toBe(true);
    expect(container.querySelector('a[href="/admin/products"]')).toBeNull();

    await render({ key: "reader", canReadProducts: true });
    expect(container.querySelector('a[href="/admin/products"]')).not.toBeNull();
  });

  it("uses products passed from the server without loading them", async () => {
    await render({ products: catalog, loadInitialFromApi: false });
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith("/api/admin/products"))).toBe(false);
    expect(productOptions()).toBe(1);
    expect(submitButtons().every((button) => !button.disabled)).toBe(true);
  });
});

describe("override closed day (#712)", () => {
  const box = () => [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((input) => input.closest("label")?.textContent?.includes("Override closed day"));
  it("is offered only with the permission, starts off, and never applies to a historical record", async () => {
    await render();
    expect(box()).toBeUndefined();
    await render({ canOverrideClosedDay: true, key: "allowed" });
    expect(box()?.checked).toBe(false);
    await act(async () => box()!.click());
    expect(box()?.checked).toBe(true);
    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Historical Record"))!.click());
    expect(box()).toBeUndefined();
    // The page remounts the form for the next order, so the choice is not remembered.
    await render({ canOverrideClosedDay: true, key: "next-order" });
    expect(box()?.checked).toBe(false);
  });
});
