"use client";

import { ProductsWorkspace, type ProductRow } from "./products-workspace";
import type { ProductWorkspaceCapabilities } from "./product-workspace-capabilities";

export function ProductModule({
  initialProducts,
  canEditCopy,
  canEditProducts,
  canDeleteProducts,
  canManagePackages,
  canManageMedia,
  canManageSeasons,
  canPlanCapacity,
  enforced,
  today,
  loadInitialFromApi = false,
}: {
  initialProducts: ProductRow[];
  canEditCopy: boolean;
  canEditProducts: boolean;
  canDeleteProducts: boolean;
  canManagePackages: boolean;
  canManageMedia: boolean;
  canManageSeasons: boolean;
  canPlanCapacity: boolean;
  /** Whether seasons control sales (`SHARED_SEASONS_ENFORCED`). */
  enforced: boolean;
  /** Today in the shop's timezone. */
  today: string;
  loadInitialFromApi?: boolean;
}) {
  const capabilities: ProductWorkspaceCapabilities = {
    canEditCopy,
    canEditProducts,
    canDeleteProducts,
    canManagePackages,
    canManageMedia,
    canManageSeasons,
    canPlanCapacity,
  };
  return <ProductsWorkspace initialProducts={initialProducts} {...capabilities} enforced={enforced} today={today} loadInitialFromApi={loadInitialFromApi} />;
}
