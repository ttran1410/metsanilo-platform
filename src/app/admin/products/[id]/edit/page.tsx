import { AdminRouteFrame } from "../../../route-frame";
import { adminContext, hasAdminPermission } from "../../../portal-auth";
import { ProductEditView } from "./product-edit-view";

export const dynamic = "force-dynamic";

export default async function ProductEditPage({ params }: { params: Promise<{ id: string }> }) {
  await adminContext(); const id = (await params).id;
  const [canEditCopy, canEditProduct] = [await hasAdminPermission("catalog.product.copy"), await hasAdminPermission("catalog.product.write")];
  if (!canEditCopy && !canEditProduct) return <AdminRouteFrame permission="catalog.product.write"><div /></AdminRouteFrame>;
  return <AdminRouteFrame><main className="shell pb-10"><div className="admin-page-heading"><a className="back-link" href={`/admin/products/${id}`}>← Product detail</a><p className="eyebrow">CATALOG EDIT</p><h1>Edit product</h1><p>Changes are checked against active orders and reserved availability before saving.</p></div><ProductEditView productId={id} loadInitialFromApi canEditCopy={canEditCopy} canEditProduct={canEditProduct} /></main></AdminRouteFrame>;
}
