import { beforeEach, describe, expect, it, vi } from "vitest";

const { archiveProduct, deleteProduct, moveProduct, restoreProduct } = vi.hoisted(() => ({
  archiveProduct: vi.fn(),
  deleteProduct: vi.fn(),
  moveProduct: vi.fn(),
  restoreProduct: vi.fn(),
}));

vi.mock("@/app/admin/products/actions/product-admin-actions", () => ({
  archiveProduct,
  deleteProduct,
  moveProduct,
  restoreProduct,
}));

import { getProductWorkspaceCapabilities } from "@/app/admin/products/product-workspace-capabilities";
import { useProductActionController } from "@/app/admin/products/actions/use-product-action-controller";
import type { ProductRow } from "@/app/admin/products/products-workspace";

describe("product workspace permissions", () => {
  it.each([
    ["catalog.product.delete", { canEditCopy: false, canEditProducts: false, canDeleteProducts: true, canManagePackages: false, canManageMedia: false, canManageSeasons: false, canPlanCapacity: false }],
    ["catalog.package.write", { canEditCopy: false, canEditProducts: false, canDeleteProducts: false, canManagePackages: true, canManageMedia: false, canManageSeasons: false, canPlanCapacity: false }],
    ["media.write", { canEditCopy: false, canEditProducts: false, canDeleteProducts: false, canManagePackages: false, canManageMedia: true, canManageSeasons: false, canPlanCapacity: false }],
    ["catalog.product.write", { canEditCopy: false, canEditProducts: true, canDeleteProducts: false, canManagePackages: false, canManageMedia: false, canManageSeasons: true, canPlanCapacity: false }],
    ["catalog.product.copy", { canEditCopy: true, canEditProducts: false, canDeleteProducts: false, canManagePackages: false, canManageMedia: false, canManageSeasons: false, canPlanCapacity: false }],
  ] as const)("maps an isolated %s grant only to its matching capability", async (grantedPermission, expected) => {
    const capabilities = await getProductWorkspaceCapabilities(async (permission) => permission === grantedPermission);

    expect(capabilities).toEqual(expected);
  });

  it("plans capacity only with both reading and changing availability (#820)", async () => {
    const canPlan = async (...granted: string[]) => (await getProductWorkspaceCapabilities(async (permission) => granted.includes(permission))).canPlanCapacity;
    expect([await canPlan("availability.read"), await canPlan("availability.write"), await canPlan("availability.read", "availability.write")]).toEqual([false, false, true]);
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
      refreshProducts: vi.fn(),
      isReorderingRef: { current: false },
      setIsReordering: vi.fn(),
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
      refreshProducts: vi.fn(),
      isReorderingRef: { current: false },
      setIsReordering: vi.fn(),
      setError: vi.fn(),
      setMessage,
    });

    await controller.handleDeleteOrArchive();

    expect(archiveProduct).toHaveBeenCalledWith("p1");
    expect(setMessage).toHaveBeenCalledWith("Product has historical orders and was safely archived instead of deleted.");
  });

  it("moves by product ID and refreshes without optimistically reordering a filtered page", async () => {
    const selectedRow = { product: { id: "p1", nameFi: "Bilberry" } } as ProductRow;
    moveProduct.mockResolvedValue({ ok: true, status: 200, data: { productId: "p1", moved: true } });
    const setProductsList = vi.fn();
    const refreshProducts = vi.fn();
    const setMessage = vi.fn();
    const controller = useProductActionController({
      productsList: [selectedRow],
      selectedRow,
      canEditProducts: true,
      setProductsList,
      applyProduct: vi.fn(),
      setActive: vi.fn(),
      selectProduct: vi.fn(),
      refreshProducts,
      isReorderingRef: { current: false },
      setIsReordering: vi.fn(),
      setError: vi.fn(),
      setMessage,
    });

    await controller.handleMoveProduct("p1", "up");

    expect(moveProduct).toHaveBeenCalledWith("p1", "up");
    expect(setProductsList).not.toHaveBeenCalled();
    expect(refreshProducts).toHaveBeenCalledOnce();
    expect(setMessage).toHaveBeenCalledWith("Product display order updated.");
  });

  it("refreshes the current list after a failed move request", async () => {
    const selectedRow = { product: { id: "p1", nameFi: "Bilberry" } } as ProductRow;
    moveProduct.mockRejectedValue(new Error("Network unavailable"));
    const setProductsList = vi.fn();
    const refreshProducts = vi.fn();
    const setError = vi.fn();
    const controller = useProductActionController({
      productsList: [selectedRow],
      selectedRow,
      canEditProducts: true,
      setProductsList,
      applyProduct: vi.fn(),
      setActive: vi.fn(),
      selectProduct: vi.fn(),
      refreshProducts,
      isReorderingRef: { current: false },
      setIsReordering: vi.fn(),
      setError,
      setMessage: vi.fn(),
    });

    await controller.handleMoveProduct("p1", "down");

    expect(setProductsList).not.toHaveBeenCalled();
    expect(refreshProducts).toHaveBeenCalledOnce();
    expect(setError).toHaveBeenCalledWith("Could not save product order.");
  });

  it("refreshes the current list after the server rejects a move", async () => {
    const selectedRow = { product: { id: "p1", nameFi: "Bilberry" } } as ProductRow;
    moveProduct.mockResolvedValue({ ok: false, status: 500, message: "Could not save product order." });
    const refreshProducts = vi.fn();
    const setError = vi.fn();
    const controller = useProductActionController({
      productsList: [selectedRow],
      selectedRow,
      canEditProducts: true,
      setProductsList: vi.fn(),
      applyProduct: vi.fn(),
      setActive: vi.fn(),
      selectProduct: vi.fn(),
      refreshProducts,
      isReorderingRef: { current: false },
      setIsReordering: vi.fn(),
      setError,
      setMessage: vi.fn(),
    });

    await controller.handleMoveProduct("p1", "up");

    expect(refreshProducts).toHaveBeenCalledOnce();
    expect(setError).toHaveBeenCalledWith("Could not save product order.");
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });
});
