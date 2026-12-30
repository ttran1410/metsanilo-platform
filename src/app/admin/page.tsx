import { redirect } from "next/navigation";
import { db } from "@/db/client";
import { listProductLabels } from "@/domain/products";
import { AdminDashboard } from "./dashboard/dashboard-workspace";
import { resolveDashboardCapabilities } from "./dashboard/dashboard-capabilities";
import { AdminRouteFrame } from "./route-frame";
import { adminContext, adminNavigation, hasAdminPermission } from "./portal-auth";
import { firstPermittedAdminHref } from "./shared/admin-links";
import { AdminHeadingSlot } from "./ui/admin-header-actions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function ManagerPage() {
  const { actor } = await adminContext();
  if (!(await hasAdminPermission("dashboard.read"))) {
    // Users without the dashboard (such as Content creators) land on the first module they can open (#531).
    const destination = firstPermittedAdminHref(await adminNavigation());
    if (destination) redirect(destination);
    return <AdminRouteFrame permission="dashboard.read" title="Dashboard">{null}</AdminRouteFrame>;
  }
  const capabilities = await resolveDashboardCapabilities((permission) => hasAdminPermission(permission));
  return <AdminRouteFrame title="Dashboard" heading={<AdminHeadingSlot />}><AdminDashboard capabilities={capabilities} products={await listProductLabels(db(), actor.shopId)} /></AdminRouteFrame>;
}
