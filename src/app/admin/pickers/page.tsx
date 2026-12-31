import { hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { PickersWorkspace } from "./pickers-workspace";

export const dynamic = "force-dynamic";

export default async function PickersPage() {
  if (!(await hasAdminPermission("pickers.read"))) return <AdminRouteFrame permission="pickers.read" title="Pickers">{null}</AdminRouteFrame>;
  return (
    <AdminRouteFrame permission="pickers.read" title="Pickers">
      <PickersWorkspace permissions={{ canManage: await hasAdminPermission("pickers.manage"), canOpenSettings: await hasAdminPermission("settings.read") }} />
    </AdminRouteFrame>
  );
}
