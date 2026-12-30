import { db } from "@/db/client";
import { listProductLabels } from "@/domain/products";
import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { adminContext, adminLocation, hasAdminPermission } from "../../portal-auth";
import { AdminRouteFrame } from "../../route-frame";
import { AdminHeadingSlot } from "../../ui/admin-header-actions";
import { getProductWorkspaceCapabilities } from "../product-workspace-capabilities";
import { ProductPage } from "./product-page";

export const dynamic = "force-dynamic";

export default async function ProductDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await adminContext();
  if (!(await hasAdminPermission("catalog.product.read"))) return <AdminRouteFrame permission="catalog.product.read" title="Products">{null}</AdminRouteFrame>;
  const { id } = await params;
  const { SHARED_SEASONS_ENFORCED } = env();
  return (
    <AdminRouteFrame permission="catalog.product.read" title="Product" heading={<AdminHeadingSlot />} back={{ href: "/admin/products", label: "Back to products" }}>
      <ProductPage key={id} productId={id} products={await listProductLabels(db(), actor.shopId)} capabilities={await getProductWorkspaceCapabilities(hasAdminPermission)} enforced={SHARED_SEASONS_ENFORCED} today={todayInTimezone((await adminLocation()).timezone)} />
    </AdminRouteFrame>
  );
}
