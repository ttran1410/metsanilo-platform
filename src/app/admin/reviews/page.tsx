import { adminContext, hasAdminPermission } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { ReviewsWorkspace } from "./reviews-workspace";

export const dynamic = "force-dynamic";
export default async function ReviewsPage() { await adminContext(); if (!(await hasAdminPermission("reviews.read"))) return <AdminRouteFrame><main className="shell py-10"><p className="card" role="alert">You do not have access to reviews.</p></main></AdminRouteFrame>; return <AdminRouteFrame><ReviewsWorkspace initial={[]} loadInitialFromApi canCreate={await hasAdminPermission("reviews.create")} canModerate={await hasAdminPermission("reviews.moderate")} canFeature={await hasAdminPermission("reviews.feature")} canLinkIdentity={await hasAdminPermission("reviews.moderate") && await hasAdminPermission("orders.read") && await hasAdminPermission("customers.read")} canReadVisibility={await hasAdminPermission("reviews.visibility")} canOpenSettings={await hasAdminPermission("settings.read")} /></AdminRouteFrame>; }
