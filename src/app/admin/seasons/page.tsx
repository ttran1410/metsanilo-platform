import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { SeasonsWorkspace } from "./seasons-workspace";

export const dynamic = "force-dynamic";

export default async function SeasonsPage() {
  await adminContext();
  return <AdminRouteFrame permission="catalog.product.read"><SeasonsWorkspace canManage={await hasAdminPermission("catalog.product.write")} canLinkOrders={await hasAdminPermission("orders.season_link")} enforced={env().SHARED_SEASONS_ENFORCED} today={todayInTimezone(env().SHOP_TIMEZONE)} /></AdminRouteFrame>;
}
