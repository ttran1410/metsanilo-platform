import { AdminRouteFrame } from "../route-frame";
import { adminContext, adminModuleAccess, hasAdminPermission } from "../portal-auth";
import { ReportsWorkspace } from "./reports-workspace";

export default async function ReportsPage() {
  await adminContext();
  const permissions = {
    sales: await hasAdminPermission("reports.sales.read"),
    capacity: await hasAdminPermission("reports.capacity.read"),
    payments: await hasAdminPermission("reports.payments.read"),
    customers: await hasAdminPermission("reports.customers.read"),
    visits: await hasAdminPermission("reports.sales.read"),
  };
  return <AdminRouteFrame title="Reports" back={{ href: "/admin", label: "Back to the start" }}><ReportsWorkspace permissions={permissions} moduleAccess={await adminModuleAccess()} /></AdminRouteFrame>;
}
