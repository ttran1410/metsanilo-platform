import { AdminRouteFrame } from "../route-frame";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { ReportsWorkspace } from "./reports-workspace";

export default async function ReportsPage() {
  await adminContext();
  const permissions = {
    sales: await hasAdminPermission("reports.sales.read"),
    capacity: await hasAdminPermission("reports.capacity.read"),
    payments: await hasAdminPermission("reports.payments.read"),
    customers: await hasAdminPermission("reports.customers.read"),
  };
  return <AdminRouteFrame><ReportsWorkspace permissions={permissions} /></AdminRouteFrame>;
}
