import { adminContext, hasAdminPermission } from "../../portal-auth";
import { AdminRouteFrame } from "../../route-frame";
import { ReconciliationView } from "./reconciliation-view";

export const dynamic = "force-dynamic";

export default async function SeasonReconciliationPage() {
  await adminContext();
  const back = await hasAdminPermission("catalog.product.read") ? { href: "/admin/seasons", label: "Back to seasons" } : { href: "/admin", label: "Back" };
  return <AdminRouteFrame permission="orders.season_link" title="Review orders" back={back}>
    <ReconciliationView canReadOrders={await hasAdminPermission("orders.read")} />
  </AdminRouteFrame>;
}
