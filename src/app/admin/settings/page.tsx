import finnishTowns from "@/domain/finnish-towns/towns.json";
import { allTimeZones } from "@/domain/shop-location";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { AdminHeadingSlot } from "../ui/admin-header-actions";
import { SettingsWorkspace } from "./settings-workspace";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  await adminContext();
  const [canManageSettings, canReadFulfillment, canManageFulfillment, canReadSources, canManageSources, canReadMedia, canManageMedia, canManageTheme, canReadCustomers, canReadPickers, canManagePickers, canReadProducts, canReadInbox] = await Promise.all([
    hasAdminPermission("settings.operational"), hasAdminPermission("settings.fulfillment.read"), hasAdminPermission("settings.fulfillment.manage"), hasAdminPermission("settings.sources.read"),
    hasAdminPermission("settings.sources.manage"), hasAdminPermission("media.read"), hasAdminPermission("media.write"), hasAdminPermission("theme.manage"), hasAdminPermission("customers.read"),
    hasAdminPermission("pickers.read"), hasAdminPermission("pickers.manage"), hasAdminPermission("catalog.product.read"), hasAdminPermission("inbox.read"),
  ]);
  return <AdminRouteFrame permission="settings.read" title="Settings" heading={<AdminHeadingSlot />} back={{ href: "/admin", label: "Back to the start", phoneOnly: true }}>
    <SettingsWorkspace timeZones={allTimeZones()} towns={finnishTowns.towns} permissions={{ canManageSettings, canReadFulfillment, canManageFulfillment, canReadSources, canManageSources, canReadMedia, canManageMedia, canManageTheme, canReadCustomers, canReadPickers, canManagePickers, canReadProducts, canReadInbox }} />
  </AdminRouteFrame>;
}
