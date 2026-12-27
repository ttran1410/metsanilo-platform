import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { ProductModule } from "./products-module";
import { AdminRouteFrame } from "../route-frame";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { getProductWorkspaceCapabilities } from "./product-workspace-capabilities";
export const dynamic = "force-dynamic";

export default async function ProductsPage() {
  await adminContext();
  if (!(await hasAdminPermission("catalog.product.read"))) {
    return <AdminRouteFrame permission="catalog.product.read"><div /></AdminRouteFrame>;
  }

  const capabilities = await getProductWorkspaceCapabilities((permission) => hasAdminPermission(permission));
  return (
    <AdminRouteFrame permission="catalog.product.read">
      <ProductModule initialProducts={[]} loadInitialFromApi enforced={env().SHARED_SEASONS_ENFORCED} today={todayInTimezone(env().SHOP_TIMEZONE)} {...capabilities} />
    </AdminRouteFrame>
  );
}
