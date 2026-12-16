"use client";

import { archiveProduct, deleteProduct, moveProduct, restoreProduct } from "./product-admin-actions";
import type { ProductRow } from "../products-workspace";

type ProductActionControllerOptions = {
  productsList: ProductRow[];
  selectedRow: ProductRow | undefined;
  canEditProducts: boolean;
  setProductsList: React.Dispatch<React.SetStateAction<ProductRow[]>>;
  applyProduct: (row: ProductRow) => void;
  setActive: (active: boolean) => void;
  selectProduct: (row: ProductRow | null) => void;
  refreshProducts: () => void;
  isReorderingRef: { current: boolean };
  setIsReordering: (isReordering: boolean) => void;
  setError: (message: string) => void;
  setMessage: (message: string) => void;
};

export function useProductActionController({
  productsList,
  selectedRow,
  canEditProducts,
  setProductsList,
  applyProduct,
  setActive,
  selectProduct,
  refreshProducts,
  isReorderingRef,
  setIsReordering,
  setError,
  setMessage,
}: ProductActionControllerOptions) {
  async function handleMoveProduct(productId: string, direction: "up" | "down") {
    if (isReorderingRef.current) return;
    isReorderingRef.current = true;
    setIsReordering(true);
    setError("");
    setMessage("");
    try {
      const result = await moveProduct(productId, direction);
      if (!result.ok) setError(result.message ?? "Could not save product order.");
      else if (result.data?.moved === true) setMessage("Product display order updated.");
      else if (result.data?.moved === false) setMessage("Product is already at that position.");
      else setError("Could not save product order.");
    } catch {
      setError("Could not save product order.");
    } finally {
      refreshProducts();
      isReorderingRef.current = false;
      setIsReordering(false);
    }
  }

  async function handleToggleActive(targetActive: boolean) {
    if (!selectedRow) return;
    setError("");
    setMessage("");
    const result = targetActive ? await restoreProduct(selectedRow.product.id) : await archiveProduct(selectedRow.product.id);
    if (!result.ok) return setError(result.message ?? "Could not update product active status.");
    setActive(targetActive);
    applyProduct(result.data as ProductRow);
    setMessage(targetActive ? `${selectedRow.product.nameFi} is now active.` : `${selectedRow.product.nameFi} has been archived.`);
  }

  async function handleDeleteOrArchive() {
    if (!selectedRow) return;
    setError("");
    setMessage("");
    const result = await deleteProduct(selectedRow.product.id);
    if (!result.ok) {
      if (result.code === "PRODUCT_IN_USE" || result.status === 409) {
        if (!canEditProducts) {
          return setError(result.code === "PRODUCT_IN_USE"
            ? "Product has historical orders and cannot be deleted. Product edit permission is required to archive it instead."
            : result.message ?? "Could not delete product.");
        }
        const archiveResult = await archiveProduct(selectedRow.product.id);
        if (archiveResult.ok) {
          setActive(false);
          applyProduct(archiveResult.data as ProductRow);
          return setMessage("Product has historical orders and was safely archived instead of deleted.");
        }
      }
      return setError(result.message ?? "Could not delete or archive product.");
    }
    const nextList = productsList.filter((item) => item.product.id !== selectedRow.product.id);
    setProductsList(nextList);
    selectProduct(nextList[0] ?? null);
    setMessage("Product deleted.");
  }

  return { handleMoveProduct, handleToggleActive, handleDeleteOrArchive };
}
