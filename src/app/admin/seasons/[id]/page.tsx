import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { adminContext, adminModuleAccess, hasAdminPermission } from "../../portal-auth";
import { AdminRouteFrame } from "../../route-frame";
import { SeasonDetailView } from "./season-detail-view";

export const dynamic = "force-dynamic";

export default async function SeasonDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ complete?: string }> }) {
  await adminContext();
  const { id } = await params;
  const { SHARED_SEASONS_ENFORCED, SHOP_TIMEZONE } = env();
  return <AdminRouteFrame permission="catalog.product.read">
    <SeasonDetailView key={id} seasonId={id} canManage={await hasAdminPermission("catalog.product.write")} canPlanCapacity={await hasAdminPermission("availability.read") && await hasAdminPermission("availability.write")} moduleAccess={await adminModuleAccess()} enforced={SHARED_SEASONS_ENFORCED} today={todayInTimezone(SHOP_TIMEZONE)} openComplete={(await searchParams).complete === "1"} />
  </AdminRouteFrame>;
}
