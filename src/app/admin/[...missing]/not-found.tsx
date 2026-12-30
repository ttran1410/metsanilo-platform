import { SearchX } from "lucide-react";
import { adminNavigation } from "../portal-auth";
import { AdminRouteFrame } from "../route-frame";
import { adminNavigationHref } from "../shared/admin-links";
import { AdminButtonLink } from "../ui/admin-controls";
import { AdminListState } from "../ui/admin-list";

/**
 * Beside its route, not in `admin/`: Next makes that one together with the shared layout, so after signing in a wrong
 * address would show what a signed-out person gets, the sign-in page.
 */
export default async function AdminNotFound() {
  const open = (await adminNavigation()).find((item) => item.enabled);
  return <AdminRouteFrame title="Page not found"><main><AdminListState icon={<SearchX aria-hidden="true" />} title="This page does not exist" text="The link may be old or not complete.">{open && <AdminButtonLink kind="main" href={adminNavigationHref(open)}>Go to {open.label.toLowerCase()}</AdminButtonLink>}</AdminListState></main></AdminRouteFrame>;
}
