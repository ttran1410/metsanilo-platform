import { AdminRouteFrame } from "../route-frame";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { StorefrontTheme } from "./storefront-theme";

export const dynamic = "force-dynamic";

/** The storefront theme and its history on their own page, so `theme.manage` reaches them without Settings (#603). */
export default async function ThemePage({ searchParams }: { searchParams: Promise<{ view?: string | string[] }> }) {
  await adminContext();
  const { view } = await searchParams;
  return (
    <AdminRouteFrame permission="theme.manage" title="Storefront theme" heading="Storefront" back={{ href: "/admin", label: "Back to the start" }}>
      <StorefrontTheme view={view === "history" ? "history" : "theme"} access={{ photos: await hasAdminPermission("media.read"), theme: true }} />
    </AdminRouteFrame>
  );
}
