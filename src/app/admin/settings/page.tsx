import { OperationsSettings } from "./settings-module";
import { AdminRouteFrame } from "../route-frame";
import { adminContext, hasAdminPermission } from "../portal-auth";
export const dynamic = "force-dynamic";
export default async function SettingsPage() { const { request } = await adminContext(); const [canManageSettings, canManageFulfillment, canManageSources, canManageMedia, canManageTheme] = await Promise.all([hasAdminPermission(request, "settings.operational"), hasAdminPermission(request, "settings.fulfillment.manage"), hasAdminPermission(request, "settings.sources.manage"), hasAdminPermission(request, "media.write"), hasAdminPermission(request, "theme.manage")]); return <AdminRouteFrame permission="settings.read"><OperationsSettings canManageSettings={canManageSettings} canManageFulfillment={canManageFulfillment} canManageSources={canManageSources} canManageMedia={canManageMedia} canManageTheme={canManageTheme} /></AdminRouteFrame>; }
