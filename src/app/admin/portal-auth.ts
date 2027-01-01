import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db/client";
import { currentUser, listUserPermissions, type Permission } from "@/domain/access";
import { DomainError } from "@/domain/errors";
import { inboxInUse } from "@/domain/inbox/views";
import { shopLocation } from "@/domain/shop-location";
import type { AdminNavigationItem } from "./shared/admin-links";
import { ADMIN_REQUESTED_PATH_HEADER, adminLoginPath, getSafeAdminRedirect } from "@/lib/safe-redirect";

// React `cache` is scoped to one server request, so the session and permissions below load once per page render
// no matter how many components ask. Route handlers keep their own server-side permission checks.
const loadAdminSession = cache(async () => {
  const request = new Request("http://internal/admin", { headers: await headers() });
  try {
    return { request, actor: await currentUser(db(), request), error: null };
  } catch (error) {
    return { request, actor: null, error };
  }
});

/** The signed-in user's effective permissions for this request; empty when the lookup fails (fails closed). */
const loadAdminPermissions = cache(async (): Promise<ReadonlySet<Permission>> => {
  const { actor } = await loadAdminSession();
  if (!actor) return new Set();
  try {
    return new Set(await listUserPermissions(db(), actor));
  } catch {
    return new Set();
  }
});

/** The shop's country, usual city and time zone, read once per page. */
export const adminLocation = cache(async () => shopLocation(db(), (await adminContext()).actor.shopId));

/** Every admin page asks for its menu, so a failed lookup leaves the inbox out instead of failing the page. */
const shopUsesInbox = cache(async () => {
  const { actor } = await loadAdminSession();
  return actor ? inboxInUse(db(), actor.shopId).catch(() => false) : false;
});

/** `firstPassword` is for the one page that somebody with a first password may open. */
export async function adminContext({ firstPassword = false } = {}) {
  const { request, actor, error } = await loadAdminSession();
  const requestedPath = request.headers.get(ADMIN_REQUESTED_PATH_HEADER);
  if (!actor) {
    if (error instanceof DomainError && error.code === "UNAUTHORIZED") {
      redirect(adminLoginPath(requestedPath));
    }
    throw error;
  }
  if (actor.mustChangePassword && !firstPassword) redirect(`/admin/change-password?next=${encodeURIComponent(getSafeAdminRedirect(requestedPath))}`);
  return { actor, request };
}

export const adminPermissions = async () => [...await loadAdminPermissions()];

export async function hasAdminPermission(permission: Permission) {
  return (await loadAdminPermissions()).has(permission);
}

const REPORT_PERMISSIONS = ["reports.sales.read", "reports.capacity.read", "reports.payments.read", "reports.customers.read"] as const;

/** Whether this user can open each admin module (navigation ids, such as "orders"); see `canOpenAdminHref` (#604). */
export async function adminModuleAccess(): Promise<Record<string, boolean>> {
  return Object.fromEntries((await adminNavigation()).map((item) => [item.id, item.enabled]));
}

/**
 * Every admin module this user may or may not open, in menu order. A module without a `group` is not in the left menu:
 * it opens from the header or from a shortcut. Shortcuts the user may not open are left out.
 */
export async function adminNavigation(): Promise<AdminNavigationItem[]> {
  const can = hasAdminPermission;
  const readsPayments = await can("orders.payment.read") || await can("orders.payment.write");
  const photos = await can("media.read");
  const theme = await can("theme.manage");
  const pickers = await can("pickers.read");
  const trips = await can("picking.read");
  const pays = await can("picking.pay");
  return [
    { id: "dashboard", label: "Dashboard", group: "Daily work", enabled: await can("dashboard.read") },
    { id: "notifications", label: "Notifications", enabled: await can("notifications.read") },
    { id: "orders", label: "Orders", group: "Daily work", enabled: await can("orders.read"), shortcuts: [
      { id: "to-confirm", label: "To confirm", href: "/admin/orders?view=NEEDS_CONFIRMATION" },
      { id: "packing", label: "Packing", href: "/admin/orders?mode=KANBAN" },
      { id: "pickup", label: "Pickup desk", href: "/admin/orders?mode=TERMINAL" },
      ...(readsPayments ? [{ id: "unpaid", label: "Unpaid", href: "/admin/orders?view=UNPAID" }] : []),
      ...(await can("waiting_list.read") ? [{ id: "waiting-list", label: "Waiting list", href: "/admin/waiting-list" }] : []),
    ] },
    // An empty inbox stays out of the menu while the chat is off (#1203). Once it is on, staff find the bot's answers here (#1206).
    { id: "inbox", label: "Inbox", group: "Daily work", enabled: await can("inbox.read") && await shopUsesInbox(), shortcuts: [
      { id: "needs-reply", label: "Needs reply", href: "/admin/inbox" },
      { id: "bot-answers", label: "Bot answers", href: "/admin/inbox/bot-answers" },
    ] },
    // A phone has Orders as a tab, without its shortcuts, so there the waiting list is a menu item of its own (#1211).
    { id: "waiting-list", label: "Waiting list", group: "Daily work", phoneOnly: true, enabled: await can("waiting_list.read") },
    { id: "availability", label: "Availability", group: "Daily work", enabled: await can("availability.read"), shortcuts: await can("availability.write") ? [{ id: "plan-capacity", label: "Plan capacity", href: "/admin/availability?plan=1" }] : [] },
    { id: "manual-orders", label: "New order", enabled: await can("orders.create") },
    { id: "customers", label: "Customers", group: "Daily work", enabled: await can("customers.read"), shortcuts: [
      ...(await can("customers.identity.resolve") ? [{ id: "duplicates", label: "Possible duplicates", href: "/admin/customers?view=duplicates" }] : []),
      ...(await can("customers.retention.manage") ? [{ id: "data-ends", label: "Data ends soon", href: "/admin/customers?view=ending" }] : []),
    ] },
    // Somebody who may see only the trips, or only what is owed, opens that from Pickers (#1189, #1191).
    { id: "pickers", label: "Pickers", group: "Daily work", ...(!pickers && (trips || pays) && { href: trips ? "/admin/pickers/trips" : "/admin/pickers/to-pay" }), enabled: pickers || trips || pays, shortcuts: [
      ...(pickers ? [{ id: "to-decide", label: "To decide", href: "/admin/pickers?view=decide" }] : []),
      ...(trips ? [{ id: "trips", label: "Trips", href: "/admin/pickers/trips" }] : []),
      ...(pays ? [{ id: "to-pay", label: "To pay", href: "/admin/pickers/to-pay" }] : []),
    ] },
    { id: "products", label: "Products", group: "Catalog", enabled: await can("catalog.product.read"), shortcuts: [{ id: "needs-work", label: "Needs work", href: "/admin/products?view=needs_work" }] },
    { id: "seasons", label: "Seasons", group: "Catalog", enabled: await can("catalog.product.read") },
    { id: "reviews", label: "Reviews", group: "Catalog", enabled: await can("reviews.read") },
    // Content work without Settings (#603): two pages with their own permissions behind one menu item.
    { id: "media", label: "Storefront photos", enabled: photos },
    { id: "theme", label: "Storefront theme", enabled: theme },
    { id: "storefront", label: "Storefront", group: "Catalog", href: photos ? "/admin/media" : "/admin/theme", enabled: photos || theme, shortcuts: [
      ...(photos ? [{ id: "photos", label: "Photos", href: "/admin/media" }] : []),
      ...(theme ? [{ id: "theme", label: "Look and theme", href: "/admin/theme" }] : []),
    ] },
    // The Reports page opens with any one report permission (#604 C8).
    { id: "reports", label: "Reports", group: "Manage", enabled: (await Promise.all(REPORT_PERMISSIONS.map(can))).some(Boolean) },
    { id: "users", label: "Users", group: "Manage", enabled: await can("shop_users.read") },
    { id: "audit", label: "Audit log", group: "Manage", enabled: await can("audit.read") },
    { id: "settings", label: "Settings", group: "Manage", enabled: await can("settings.read") },
  ];
}
