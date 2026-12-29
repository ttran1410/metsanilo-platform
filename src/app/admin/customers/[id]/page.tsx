import { db } from "@/db/client";
import { listProductLabels } from "@/domain/products";
import { adminContext, hasAdminPermission } from "../../portal-auth";
import { AdminRouteFrame } from "../../route-frame";
import { AdminHeadingSlot } from "../../ui/admin-header-actions";
import { customerPermissions } from "../customer-permissions";
import { CustomerPage } from "./customer-page";

export const dynamic = "force-dynamic";

export default async function CustomerProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await adminContext();
  if (!(await hasAdminPermission("customers.read"))) return <AdminRouteFrame permission="customers.read" title="Customers">{null}</AdminRouteFrame>;
  const { id } = await params;
  return (
    <AdminRouteFrame permission="customers.read" title="Customer" heading={<AdminHeadingSlot />} back={{ href: "/admin/customers", label: "Back to customers" }}>
      <CustomerPage key={id} customerId={id} products={await listProductLabels(db(), actor.shopId)} permissions={await customerPermissions()} />
    </AdminRouteFrame>
  );
}
