import { AdminRouteFrame } from "../../../route-frame";
import { adminContext, hasAdminPermission } from "../../../portal-auth";
import { AdminHeadingSlot } from "../../../ui/admin-header-actions";
import { OrderEditQueryLoader } from "./query-loader";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function EditOrderPage({ params }: { params: Promise<{ id: string }> }) {
  await adminContext();
  const { id } = await params;
  // The form shows the whole order, so changing one also needs the right to read it.
  for (const permission of ["orders.read", "orders.update"] as const) {
    if (!(await hasAdminPermission(permission))) return <AdminRouteFrame permission={permission} title="Edit order">{null}</AdminRouteFrame>;
  }
  return (
    <AdminRouteFrame permission="orders.update" title="Edit order" heading={<AdminHeadingSlot />} back={{ href: `/admin/orders/${id}`, label: "Back to the order" }}>
      <OrderEditQueryLoader
        orderId={id}
        canOverrideDeliveryFee={await hasAdminPermission("delivery.override")}
        canChangeItemPrice={await hasAdminPermission("orders.pricing")}
        canReadCustomers={await hasAdminPermission("customers.read")}
        canSaveProfile={await hasAdminPermission("customers.write")}
      />
    </AdminRouteFrame>
  );
}
