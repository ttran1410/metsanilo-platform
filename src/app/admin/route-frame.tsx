import type { ReactNode } from "react";
import type { Permission } from "@/domain/access";
import { AdminNavigation } from "./navigation";
import { adminContext, adminNavigation, hasAdminPermission } from "./portal-auth";
import { AdminPermissionState } from "./presentation";
import { DatePickerBootstrap } from "./date-picker-bootstrap";
import { SessionGuard } from "./session-guard";
import { adminFont } from "./ui/admin-font";
import { AdminConnectionBar } from "./ui/admin-connection-bar";

export async function AdminRouteFrame({ children, permission }: { children: ReactNode; permission?: Permission }) {
  const { actor } = await adminContext();
  const allowed = permission ? await hasAdminPermission(permission) : true;
  return (
    <div className={`admin-app ${adminFont.variable}`} data-theme="operations">
      <DatePickerBootstrap />
      <SessionGuard />
      <AdminNavigation role={actor.role} displayName={actor.displayName} email={actor.email} items={await adminNavigation()} />
      <div className="admin-shell-content"><AdminConnectionBar />{allowed ? children : <AdminPermissionState />}</div>
    </div>
  );
}
