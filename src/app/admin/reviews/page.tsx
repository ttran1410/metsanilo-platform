import { hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { ReviewsWorkspace } from "./reviews-workspace";

export const dynamic = "force-dynamic";

export default async function ReviewsPage() {
  const canModerate = await hasAdminPermission("reviews.moderate");
  const canChooseBuyer = await hasAdminPermission("orders.read") && await hasAdminPermission("customers.read");
  return (
    <AdminRouteFrame permission="reviews.read" title="Reviews">
      <ReviewsWorkspace
        canCreate={await hasAdminPermission("reviews.create")}
        canModerate={canModerate}
        canFeature={await hasAdminPermission("reviews.feature")}
        canChooseBuyer={canChooseBuyer}
        canLinkIdentity={canModerate && canChooseBuyer}
        canReadVisibility={await hasAdminPermission("reviews.visibility")}
        canOpenSettings={await hasAdminPermission("settings.read")}
      />
    </AdminRouteFrame>
  );
}
