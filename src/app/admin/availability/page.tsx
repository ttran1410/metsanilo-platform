import { db } from "@/db/client";
import { listProductLabels } from "@/domain/products";
import { todayInTimezone } from "@/lib/format";
import { adminContext, adminLocation, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { AdminHeadingSlot } from "../ui/admin-header-actions";
import { Availability } from "./availability-page";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function AvailabilityPage() {
  const { actor } = await adminContext();
  const [canManage, canClose, canOverrideCutoff, canReadOrders, canReadProducts, canReadWaitingList] = await Promise.all([
    hasAdminPermission("availability.write"), hasAdminPermission("availability.sold_out"), hasAdminPermission("availability.cutoff.override"), hasAdminPermission("orders.read"), hasAdminPermission("catalog.product.read"), hasAdminPermission("waiting_list.read"),
  ]);
  return <AdminRouteFrame permission="availability.read" title="Availability" heading={<AdminHeadingSlot />}>
    <Availability products={await listProductLabels(db(), actor.shopId)} today={todayInTimezone((await adminLocation()).timezone)} permissions={{ canManage, canClose, canOverrideCutoff, canReadOrders, canReadProducts, canReadWaitingList }} />
  </AdminRouteFrame>;
}
