"use client";

import { ProductsWorkspace, type ProductRow } from "./products-workspace";
import type { ProductWorkspaceCapabilities } from "./product-workspace-capabilities";

export function ProductModule({
  initialProducts,
  canEditProducts,
  canDeleteProducts,
  canManagePackages,
  canManageMedia,
  canManageSeasons,
  loadInitialFromApi = false,
}: {
  initialProducts: ProductRow[];
  canEditProducts: boolean;
  canDeleteProducts: boolean;
  canManagePackages: boolean;
  canManageMedia: boolean;
  canManageSeasons: boolean;
  loadInitialFromApi?: boolean;
}) {
  const capabilities: ProductWorkspaceCapabilities = {
    canEditProducts,
    canDeleteProducts,
    canManagePackages,
    canManageMedia,
    canManageSeasons,
  };
  return <ProductsWorkspace initialProducts={initialProducts} {...capabilities} loadInitialFromApi={loadInitialFromApi} />;
}
