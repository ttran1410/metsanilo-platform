import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import type { Permission } from "@/domain/access";
import { AdminNavigation, type AdminBack } from "./navigation";
import { adminContext, adminLocation, adminNavigation, hasAdminPermission } from "./portal-auth";
import { DatePickerBootstrap } from "./date-picker-bootstrap";
import { SessionGuard } from "./session-guard";
import { adminFont } from "./ui/admin-font";
import { AdminConnectionBar } from "./ui/admin-connection-bar";
import { AdminButtonLink } from "./ui/admin-controls";
import { AdminListState } from "./ui/admin-list";
import { adminNavigationHref } from "./shared/admin-links";
import { ShopLocation } from "./shared/shop-location";
import { roleName } from "./users/user-access";

/** `title` is the page's heading in the header row, for redesigned pages; the others still have their heading in the page. */
export async function AdminRouteFrame({ children, permission, title, heading = title, back }: { children: ReactNode; permission?: Permission; title?: string; /** When the heading follows what the page shows. */ heading?: ReactNode; /** The list this page belongs to. */ back?: AdminBack }) {
  const { actor } = await adminContext();
  const allowed = permission ? await hasAdminPermission(permission) : true;
  const items = await adminNavigation();
  const open = items.find((item) => item.enabled);
  const page = (
    <div className={`admin-app ${adminFont.variable}`} data-theme="operations">
      <DatePickerBootstrap />
      <SessionGuard />
      <AdminNavigation role={actor.role} displayName={actor.displayName} items={items} title={allowed ? heading : title} back={back} />
      <div className="ui-shell-content"><AdminConnectionBar />{allowed ? children : <main><AdminListState icon={<Lock aria-hidden="true" />} title={`You cannot open ${title ?? "this page"}`} text={`Your role is ${roleName(actor.role)}. Ask an admin if you need this page.`}>{open && <AdminButtonLink kind="main" href={adminNavigationHref(open)}>Go to {open.label.toLowerCase()}</AdminButtonLink>}</AdminListState></main>}</div>
    </div>
  );
  return <ShopLocation location={await adminLocation()}>{page}</ShopLocation>;
}
