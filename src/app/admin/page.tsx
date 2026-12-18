import { AdminDashboard } from "./dashboard/dashboard-workspace";
import { resolveDashboardCapabilities } from "./dashboard/dashboard-capabilities";
import { AdminRouteFrame } from "./route-frame";
import { adminContext, hasAdminPermission } from "./portal-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function ManagerPage() {
  const { request } = await adminContext();
  if (!(await hasAdminPermission(request, "dashboard.read"))) {
    return <AdminRouteFrame><main className="shell py-10"><p className="card" role="alert">You do not have access to the dashboard.</p></main></AdminRouteFrame>;
  }
  const capabilities = await resolveDashboardCapabilities((permission) => hasAdminPermission(request, permission));
  return <AdminRouteFrame><AdminDashboard capabilities={capabilities} /></AdminRouteFrame>;
}
