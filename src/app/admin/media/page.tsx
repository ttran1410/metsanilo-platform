import { AdminRouteFrame } from "../route-frame";
import { AdminPageHeader } from "../presentation";
import { adminContext, hasAdminPermission } from "../portal-auth";
import { StorefrontMediaManager } from "../settings/storefront-media";

export const dynamic = "force-dynamic";

/** The storefront media gallery on its own page, so `media.read` reaches it without Settings (#603). */
export default async function MediaPage() {
  await adminContext();
  return (
    <AdminRouteFrame permission="media.read">
      <main className="shell pb-10 flex flex-col gap-5">
        <AdminPageHeader eyebrow="Content" title="Storefront media" description="Imagery for the homepage hero, How it works, and About us." />
        <StorefrontMediaManager canReadMedia canManageMedia={await hasAdminPermission("media.write")} />
      </main>
    </AdminRouteFrame>
  );
}
