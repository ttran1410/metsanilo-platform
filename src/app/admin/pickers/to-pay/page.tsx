import { hasAdminPermission } from "../../portal-auth";
import { AdminRouteFrame } from "../../route-frame";
import { PurchasesWorkspace } from "./purchases-workspace";

export const dynamic = "force-dynamic";

export default async function ToPayPage() {
  if (!(await hasAdminPermission("picking.pay"))) return <AdminRouteFrame permission="picking.pay" title="To pay">{null}</AdminRouteFrame>;
  return <AdminRouteFrame permission="picking.pay" title="To pay"><PurchasesWorkspace canOpenTrips={await hasAdminPermission("picking.read")} /></AdminRouteFrame>;
}
