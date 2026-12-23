import { adminContext, hasAdminPermission } from "../../portal-auth";
import { AdminRouteFrame } from "../../route-frame";
import { ReconciliationView } from "./reconciliation-view";

export const dynamic = "force-dynamic";

export default async function SeasonReconciliationPage() {
  await adminContext();
  return <AdminRouteFrame permission="orders.season_link">
    <ReconciliationView canReadOrders={await hasAdminPermission("orders.read")} canReadSeasons={await hasAdminPermission("catalog.product.read")} />
  </AdminRouteFrame>;
}
