import { ProductModule } from "./products-module";
import { AdminRouteFrame } from "../route-frame";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { getProductWorkspaceCapabilities } from "./product-workspace-capabilities";
export const dynamic = "force-dynamic";

export default async function ProductsPage() {
  const { request } = await adminContext();
  if (!(await hasAdminPermission(request, "catalog.product.read"))) {
    return <AdminRouteFrame permission="catalog.product.read"><div /></AdminRouteFrame>;
  }

  const capabilities = await getProductWorkspaceCapabilities((permission) => hasAdminPermission(request, permission));
  return (
    <AdminRouteFrame permission="catalog.product.read">
      <ProductModule initialProducts={[]} loadInitialFromApi {...capabilities} />
    </AdminRouteFrame>
  );
}
