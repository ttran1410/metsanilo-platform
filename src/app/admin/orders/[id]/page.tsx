import { db } from "@/db/client";
import { listProductLabels } from "@/domain/products";
import { AdminRouteFrame } from "../../route-frame";
import { adminContext, hasAdminPermission } from "../../portal-auth";
import { AdminHeadingSlot } from "../../ui/admin-header-actions";
import { resolveOrderDetailCapabilities } from "../detail/order-detail-capabilities";
import { OrderDetailQueryLoader } from "./detail-query-loader";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function OrderDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ updated?: string }> }) {
  const { actor } = await adminContext();
  if (!(await hasAdminPermission("orders.read"))) return <AdminRouteFrame permission="orders.read" title="Orders">{null}</AdminRouteFrame>;
  return (
    <AdminRouteFrame permission="orders.read" title="Order" heading={<AdminHeadingSlot />} back={{ href: "/admin/orders", label: "Back to orders" }}>
      <OrderDetailQueryLoader
        orderId={(await params).id}
        updated={(await searchParams)?.updated === "1"}
        products={await listProductLabels(db(), actor.shopId)}
        capabilities={await resolveOrderDetailCapabilities((permission) => hasAdminPermission(permission))}
        canChangeCustomers={await hasAdminPermission("customers.write")}
        canReadCustomers={await hasAdminPermission("customers.read")}
        canCreateReviews={await hasAdminPermission("reviews.create")}
        canReadWaitingList={await hasAdminPermission("waiting_list.read")}
      />
    </AdminRouteFrame>
  );
}
