import { adminContext, adminModuleAccess, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { AuditLog } from "./audit-log";

export const dynamic = "force-dynamic";

export default async function AuditPage() {
  await adminContext();
  return (
    <AdminRouteFrame permission="audit.read" title="Audit log" back={{ href: "/admin", label: "Back to the start" }}>
      <AuditLog canExport={await hasAdminPermission("audit.export")} moduleAccess={await adminModuleAccess()} />
    </AdminRouteFrame>
  );
}
