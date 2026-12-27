import type { Permission } from "@/lib/permissions";

export type ProductWorkspaceCapabilities = {
  /** Names and descriptions (`catalog.product.copy`); `canEditProducts` covers codes, dates, and visibility (#603). */
  canEditCopy: boolean;
  canEditProducts: boolean;
  canDeleteProducts: boolean;
  canManagePackages: boolean;
  canManageMedia: boolean;
  canManageSeasons: boolean;
  /** Opens and changes capacity in Availability. */
  canPlanCapacity: boolean;
};

export async function getProductWorkspaceCapabilities(
  hasPermission: (permission: Permission) => Promise<boolean>,
): Promise<ProductWorkspaceCapabilities> {
  const [canEditCopy, canEditProducts, canDeleteProducts, canManagePackages, canManageMedia, canReadAvailability, canWriteAvailability] = await Promise.all([
    hasPermission("catalog.product.copy"),
    hasPermission("catalog.product.write"),
    hasPermission("catalog.product.delete"),
    hasPermission("catalog.package.write"),
    hasPermission("media.write"),
    hasPermission("availability.read"),
    hasPermission("availability.write"),
  ]);

  return {
    canEditCopy,
    canEditProducts,
    canDeleteProducts,
    canManagePackages,
    canManageMedia,
    canManageSeasons: canEditProducts,
    canPlanCapacity: canReadAvailability && canWriteAvailability,
  };
}
