import { redirect } from "next/navigation";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { AdminHeadingSlot } from "../ui/admin-header-actions";
import { getProductWorkspaceCapabilities } from "./product-workspace-capabilities";
import { ProductsWorkspace } from "./products-workspace";
import { movedProductsUrl } from "./url-state";

export const dynamic = "force-dynamic";

export default async function ProductsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await adminContext();
  if (!(await hasAdminPermission("catalog.product.read"))) return <AdminRouteFrame permission="catalog.product.read" title="Products">{null}</AdminRouteFrame>;
  const moved = movedProductsUrl(await searchParams);
  if (moved) redirect(moved);
  return (
    <AdminRouteFrame permission="catalog.product.read" title="Products" heading={<AdminHeadingSlot />}>
      <ProductsWorkspace capabilities={await getProductWorkspaceCapabilities(hasAdminPermission)} />
    </AdminRouteFrame>
  );
}
