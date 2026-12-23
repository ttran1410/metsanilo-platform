import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchProductList,
  loadProductList,
} from "@/app/admin/products/product-list-query";

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

describe("product list query loading", () => {
  it("exposes a 403 message and correlation reference", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      code: "FORBIDDEN",
      message: "Missing permission: catalog.product.read.",
      correlationId: "corr-403",
    }, { status: 403 })));

    await expect(fetchProductList("/api/admin/products")).resolves.toEqual({
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Missing permission: catalog.product.read.",
      correlationId: "corr-403",
    });
  });

  it("handles non-JSON 500 responses with an HTTP fallback", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Server error", { status: 500 })));

    await expect(fetchProductList("/api/admin/products")).resolves.toEqual({
      ok: false,
      status: 500,
      message: "Could not load products (HTTP 500).",
    });
  });

  it("rejects a successful response without product rows", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ data: {} })));

    await expect(fetchProductList("/api/admin/products")).resolves.toEqual({
      ok: false,
      status: 200,
      message: "Could not load products",
    });
  });

  it("returns products, total, and status counts on success", async () => {
    const product = { product: { id: "product-1" }, packages: [] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      data: {
        items: [product],
        total: 12,
        statusCounts: { total: 12, inSeason: 4, paused: 0, upcoming: 3, noHarvest: 2, archived: 3 },
      },
    })));

    await expect(fetchProductList("/api/admin/products")).resolves.toEqual({
      ok: true,
      data: {
        products: [product],
        total: 12,
        statusCounts: { total: 12, inSeason: 4, paused: 0, upcoming: 3, noHarvest: 2, archived: 3 },
      },
      correlationId: undefined,
    });
  });

  it("reports network failures and succeeds on a later retry", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(jsonResponse({ data: { items: [{ product: { id: "p1" }, packages: [] }], total: 1 } }));
    vi.stubGlobal("fetch", fetchMock);

    const onSuccess = vi.fn();
    const onError = vi.fn();
    const options = {
      path: "/api/admin/products",
      isCurrentRequest: () => true,
      onSuccess,
      onError,
    };

    await loadProductList(options);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith("Could not load products. Check your connection and try again.");

    await loadProductList(options);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith({
      products: [{ product: { id: "p1" }, packages: [] }],
      total: 1,
      statusCounts: null,
    });
  });

  it("ignores aborted requests and stale responses", async () => {
    const abort = new DOMException("Aborted", "AbortError");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abort));

    const onError = vi.fn();
    const onSuccess = vi.fn();
    await loadProductList({
      path: "/api/admin/products",
      isCurrentRequest: () => true,
      onSuccess,
      onError,
    });
    expect(onError).not.toHaveBeenCalled();

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ data: [] })));
    await loadProductList({
      path: "/api/admin/products",
      isCurrentRequest: () => false,
      onSuccess,
      onError,
    });
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
