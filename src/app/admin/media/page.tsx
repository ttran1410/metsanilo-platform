import { permissionLabel } from "@/lib/permissions";
import { AdminRouteFrame } from "../route-frame";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminNote } from "../ui/admin-messages";
import { StorefrontTabs } from "../theme/storefront-tabs";
import { ShopPhotos } from "./shop-photos";

export const dynamic = "force-dynamic";

/** The pictures of the shop itself on their own page, so `media.read` reaches them without Settings (#603). */
export default async function MediaPage() {
  await adminContext();
  const canEdit = await hasAdminPermission("media.write");
  return (
    <AdminRouteFrame permission="media.read" title="Storefront photos" heading="Storefront" back={{ href: "/admin", label: "Back to the start" }}>
      <main className="ui-photos-page">
        <StorefrontTabs current="photos" access={{ photos: true, theme: await hasAdminPermission("theme.manage") }} />
        {!canEdit && <AdminNote kind="information" id="shop-photos-view-only" title="You can look, but not change photos." text={`Ask an admin for the permission “${permissionLabel("media.write")}”.`} />}
        <ShopPhotos canEdit={canEdit} />
      </main>
    </AdminRouteFrame>
  );
}
