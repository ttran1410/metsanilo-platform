import { redirect } from "next/navigation";
import { db } from "@/db/client";
import { listProductLabels } from "@/domain/products";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { customerPermissions } from "./customer-permissions";
import { CustomersWorkspace } from "./customers-workspace";
import { movedCustomersUrl } from "./url-state";

export const dynamic = "force-dynamic";

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { actor } = await adminContext();
  if (!(await hasAdminPermission("customers.read"))) return <AdminRouteFrame permission="customers.read" title="Customers">{null}</AdminRouteFrame>;
  const moved = movedCustomersUrl(await searchParams);
  if (moved) redirect(moved);
  return (
    <AdminRouteFrame permission="customers.read" title="Customers">
      <CustomersWorkspace products={await listProductLabels(db(), actor.shopId)} permissions={await customerPermissions()} />
    </AdminRouteFrame>
  );
}
