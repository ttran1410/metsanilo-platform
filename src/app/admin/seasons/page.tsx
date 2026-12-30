import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { adminContext, adminLocation, adminModuleAccess, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { SeasonsWorkspace } from "./seasons-workspace";

export const dynamic = "force-dynamic";

export default async function SeasonsPage() {
  await adminContext();
  const { SHARED_SEASONS_ENFORCED } = env();
  const access = {
    canManage: await hasAdminPermission("catalog.product.write"),
    canPlanCapacity: await hasAdminPermission("availability.read") && await hasAdminPermission("availability.write"),
    canLinkOrders: await hasAdminPermission("orders.season_link"),
    moduleAccess: await adminModuleAccess(),
  };
  return <AdminRouteFrame permission="catalog.product.read" title="Seasons"><SeasonsWorkspace access={access} enforced={SHARED_SEASONS_ENFORCED} today={todayInTimezone((await adminLocation()).timezone)} /></AdminRouteFrame>;
}
