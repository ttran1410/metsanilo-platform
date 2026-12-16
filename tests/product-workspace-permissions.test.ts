import { beforeEach, describe, expect, it, vi } from "vitest";

const { archiveProduct, deleteProduct, reorderProducts, restoreProduct } = vi.hoisted(() => ({
  archiveProduct: vi.fn(),
  deleteProduct: vi.fn(),
  reorderProducts: vi.fn(),
  restoreProduct: vi.fn(),
}));

vi.mock("@/app/admin/products/actions/product-admin-actions", () => ({
  archiveProduct,
  deleteProduct,
  reorderProducts,
  restoreProduct,
}));

import { getProductWorkspaceCapabilities } from "@/app/admin/products/product-workspace-capabilities";
import { useProductActionController } from "@/app/admin/products/actions/use-product-action-controller";
import type { ProductRow } from "@/app/admin/products/products-workspace";

describe("product workspace permissions", () => {
  it.each([
    ["catalog.product.delete", { canEditProducts: false, canDeleteProducts: true, canManagePackages: false, canManageMedia: false, canManageSeasons: false }],
    ["catalog.package.write", { canEditProducts: false, canDeleteProducts: false, canManagePackages: true, canManageMedia: false, canManageSeasons: false }],
    ["media.write", { canEditProducts: false, canDeleteProducts: false, canManagePackages: false, canManageMedia: true, canManageSeasons: false }],
    ["catalog.product.write", { canEditProducts: true, canDeleteProducts: false, canManagePackages: false, canManageMedia: false, canManageSeasons: true }],
  ] as const)("maps an isolated %s grant only to its matching capability", async (grantedPermission, expected) => {
    const capabilities = await getProductWorkspaceCapabilities(async (permission) => permission === grantedPermission);

    expect(capabilities).toEqual(expected);
  });

  it("does not attempt the archive fallback when a delete-only user hits a referenced product", async () => {
    deleteProduct.mockResolvedValue({ ok: false, status: 409, code: "PRODUCT_IN_USE", message: "Product is referenced" });
    const selectedRow = { product: { id: "p1", nameFi: "Bilberry" } } as ProductRow;
    const setError = vi.fn();
    const controller = useProductActionController({
      productsList: [selectedRow],
      selectedRow,
      canEditProducts: false,
      setProductsList: vi.fn(),
      applyProduct: vi.fn(),
      setActive: vi.fn(),
      selectProduct: vi.fn(),
      setError,
      setMessage: vi.fn(),
    });

    await controller.handleDeleteOrArchive();

    expect(archiveProduct).not.toHaveBeenCalled();
    expect(setError).toHaveBeenCalledWith(
      "Product has historical orders and cannot be deleted. Product edit permission is required to archive it instead.",
    );
  });

  it("retains archive fallback for users with product edit permission", async () => {
    const selectedRow = { product: { id: "p1", nameFi: "Bilberry" } } as ProductRow;
    deleteProduct.mockResolvedValue({ ok: false, status: 409, code: "PRODUCT_IN_USE" });
    archiveProduct.mockResolvedValue({ ok: true, status: 200, data: selectedRow });
    const setMessage = vi.fn();
    const controller = useProductActionController({
      productsList: [selectedRow],
      selectedRow,
      canEditProducts: true,
      setProductsList: vi.fn(),
      applyProduct: vi.fn(),
      setActive: vi.fn(),
      selectProduct: vi.fn(),
      setError: vi.fn(),
      setMessage,
    });

    await controller.handleDeleteOrArchive();

    expect(archiveProduct).toHaveBeenCalledWith("p1");
    expect(setMessage).toHaveBeenCalledWith("Product has historical orders and was safely archived instead of deleted.");
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });
});
