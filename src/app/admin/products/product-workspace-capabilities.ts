import type { Permission } from "@/lib/permissions";

export type ProductWorkspaceCapabilities = {
  canEditProducts: boolean;
  canDeleteProducts: boolean;
  canManagePackages: boolean;
  canManageMedia: boolean;
  canManageSeasons: boolean;
};

export async function getProductWorkspaceCapabilities(
  hasPermission: (permission: Permission) => Promise<boolean>,
): Promise<ProductWorkspaceCapabilities> {
  const [canEditProducts, canDeleteProducts, canManagePackages, canManageMedia] = await Promise.all([
    hasPermission("catalog.product.write"),
    hasPermission("catalog.product.delete"),
    hasPermission("catalog.package.write"),
    hasPermission("media.write"),
  ]);

  return {
    canEditProducts,
    canDeleteProducts,
    canManagePackages,
    canManageMedia,
    canManageSeasons: canEditProducts,
  };
}
