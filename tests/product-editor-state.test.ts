import { useProductActionController } from "@/app/admin/products/actions/use-product-action-controller";
import { useProductEditorController } from "@/app/admin/products/actions/use-product-editor-controller";

import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProductRow } from "@/app/admin/products/products-workspace";
import { createProductUpdates, getProductEditorHydration, resolveSelectedProductRow } from "@/app/admin/products/product-editor-state";

function productRow(id: string, nameFi: string): ProductRow {
  return {
    product: {
      id,
      shopId: "shop-1",
      code: `CODE-${id}`,
      slug: `slug-${id}`,
      nameFi,
      nameEn: `English ${id}`,
      descriptionFi: `Kuvaus ${id}`,
      descriptionEn: `Description ${id}`,
      availableFrom: "2026-06-01",
      availableThrough: "2026-08-31",
      active: false,
      showOnHomepage: false,
      showOnReserve: false,
      sortOrder: 1,
      color: null,
    },
    packages: [],
    sales: { state: "IN_SEASON" as const, windows: [], datesEditable: true },
  };
}

describe("Product editor hydration", () => {
  it("keeps the selected row when a new list page omits it", () => {
    const selected = productRow("p-1", "Mansikka");
    const other = productRow("p-2", "Mustikka");

    expect(resolveSelectedProductRow([other], "p-1", selected)).toBe(selected);
    expect(resolveSelectedProductRow([other], "p-1")).toBeUndefined();
  });

  it("resolves and hydrates a separately loaded product outside the list page", () => {
    const page = [productRow("p-1", "Mustikka")];
    expect(resolveSelectedProductRow(page, "p-25")).toBeUndefined();
    const detail = productRow("p-25", "Mansikka");
    const selected = resolveSelectedProductRow(page, "p-25", detail);
    expect(selected).toBe(detail);
    expect(getProductEditorHydration(null, selected!)?.values.nameFi).toBe("Mansikka");
  });

  it("hydrates a deep-linked product when the initially empty list loads", () => {
    const hydration = getProductEditorHydration(null, productRow("p-2", "Mansikka"));

    expect(hydration).toEqual({
      productId: "p-2",
      values: {
        code: "CODE-p-2",
        slug: "slug-p-2",
        nameFi: "Mansikka",
        nameEn: "English p-2",
        descriptionFi: "Kuvaus p-2",
        descriptionEn: "Description p-2",
        availableFrom: "2026-06-01",
        availableThrough: "2026-08-31",
        active: false,
        showOnHomepage: false,
        showOnReserve: false,
      },
    });
  });

  it("hydrates when switching products but ignores refreshes for the same product", () => {
    expect(getProductEditorHydration("p-1", productRow("p-2", "Mustikka"))?.values.nameFi).toBe("Mustikka");

    const refreshedRow = productRow("p-2", "Updated server value");
    expect(getProductEditorHydration("p-2", refreshedRow)).toBeNull();
    expect(getProductEditorHydration("p-2", refreshedRow, true)?.values.nameFi).toBe("Updated server value");
  });
});

vi.mock("react", () => ({ useState: () => [false, vi.fn()] }));

describe("off-page product mutations", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the editor current across detail refreshes, saves and status changes", async () => {
    const other = productRow("p-1", "Mustikka");
    let page = [other];
    let snapshot: ProductRow | undefined = productRow("p-25", "Mansikka");
    const { applyProduct, refreshProduct } = createProductUpdates(
      (next) => { page = typeof next === "function" ? next(page) : next; },
      (next) => { snapshot = typeof next === "function" ? next(snapshot) : next; },
    );
    const selected = () => resolveSelectedProductRow(page, "p-25", snapshot)!;
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    const media = [{ id: "image", url: "/berry.jpg", altFi: "", altEn: "", isPrimary: true }];
    request.mockResolvedValueOnce(Response.json({ data: { ...selected(), media } }));
    await refreshProduct("p-25");
    expect(selected().media).toEqual(media);

    const options = { applyProduct, setError: vi.fn(), setMessage: vi.fn() };
    const saved = { ...selected(), product: { ...selected().product, nameFi: "Uusi" } };
    request.mockResolvedValueOnce(Response.json({ data: saved }));
    await useProductEditorController({
      ...options, selectedRow: selected(), values: getProductEditorHydration(null, saved)!.values,
    }).handleSaveChanges();
    expect(selected().product.nameFi).toBe("Uusi");

    const actions = useProductActionController({
      ...options, selectedRow: selected(), productsList: page, canEditProducts: true,
      setProductsList: vi.fn(), setActive: vi.fn(), selectProduct: vi.fn(),
      refreshProducts: vi.fn(), isReorderingRef: { current: false }, setIsReordering: vi.fn(),
    });
    for (const active of [true, false]) {
      request.mockResolvedValueOnce(Response.json({ data: { ...saved, product: { ...saved.product, active } } }));
      await actions.handleToggleActive(active);
      expect(selected().product.active).toBe(active);
    }
    request.mockResolvedValueOnce(Response.json({ data: saved }));
    const pending = refreshProduct("p-25");
    snapshot = other;
    await pending;
    expect(snapshot).toBe(other);
    expect(page).toEqual([other]);
  });
});
