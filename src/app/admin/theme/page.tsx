import { AdminRouteFrame } from "../route-frame";
import { AdminPageHeader } from "../presentation";
import { adminContext } from "../portal-auth";
import { StorefrontThemeManager } from "../settings/storefront-theme-manager";

export const dynamic = "force-dynamic";

/** The storefront theme manager on its own page, so `theme.manage` reaches it without Settings (#603). */
export default async function ThemePage() {
  await adminContext();
  return (
    <AdminRouteFrame permission="theme.manage">
      <main className="shell pb-10 flex flex-col gap-5">
        <AdminPageHeader eyebrow="Content" title="Storefront theme" description="Draft, preview, and publish the storefront theme." />
        <StorefrontThemeManager canManageTheme />
      </main>
    </AdminRouteFrame>
  );
}
