import Link from "next/link";
import { AdminRouteFrame } from "../../../route-frame";
import { adminContext, hasAdminPermission } from "../../../portal-auth";
import { OrderEditQueryLoader } from "./query-loader";


export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function EditOrderPage({ params }: { params: Promise<{ id: string }> }) {
  await adminContext();
  const id = (await params).id;
  if (!(await hasAdminPermission("orders.update"))) return <AdminRouteFrame permission="orders.update"><div /></AdminRouteFrame>;
  return (
    <AdminRouteFrame permission="orders.update">
      <main className="shell admin-profile-page">
        <div className="admin-page-heading">
          <Link className="back-link" href={`/admin/orders/${id}`}>← Order detail</Link>
          <p className="eyebrow">ORDER EDIT</p>
          <h1>Edit order</h1>
          <p>Open orders can be fully edited. On completed and closed orders, only Order Source, Facebook Profile, and customer contact info can change.</p>
        </div>
        <OrderEditQueryLoader orderId={id} canOverrideDeliveryFee={await hasAdminPermission("delivery.override")} canChangeItemPrice={await hasAdminPermission("orders.pricing")} />
      </main>
    </AdminRouteFrame>
  );
}
