import { hasAdminPermission } from "../../portal-auth";
import { AdminRouteFrame } from "../../route-frame";
import { TripsWorkspace } from "./trips-workspace";

export const dynamic = "force-dynamic";

export default async function TripsPage() {
  if (!(await hasAdminPermission("picking.read"))) return <AdminRouteFrame permission="picking.read" title="Trips">{null}</AdminRouteFrame>;
  const access = { canManage: await hasAdminPermission("pickers.manage"), canAnswer: await hasAdminPermission("picking.write"), canPay: await hasAdminPermission("picking.pay") };
  return <AdminRouteFrame permission="picking.read" title="Trips"><TripsWorkspace access={access} /></AdminRouteFrame>;
}
