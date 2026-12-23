import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db/client";
import { currentUser, listUserPermissions, type Permission } from "@/domain/access";
import { DomainError } from "@/domain/errors";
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

export async function adminContext() {
  const { request, actor, error } = await loadAdminSession();
  const requestedPath = request.headers.get(ADMIN_REQUESTED_PATH_HEADER);
  if (!actor) {
    if (error instanceof DomainError && error.code === "UNAUTHORIZED") {
      redirect(adminLoginPath(requestedPath));
    }
    throw error;
  }
  if (actor.mustChangePassword) redirect(`/admin/change-password?next=${encodeURIComponent(getSafeAdminRedirect(requestedPath))}`);
  return { actor, request };
}

export async function hasAdminPermission(permission: Permission) {
  return (await loadAdminPermissions()).has(permission);
}

const REPORT_PERMISSIONS = ["reports.sales.read", "reports.capacity.read", "reports.payments.read", "reports.customers.read"] as const;

/** Whether this user can open each admin module (navigation ids, such as "orders"); see `canOpenAdminHref` (#604). */
export async function adminModuleAccess(): Promise<Record<string, boolean>> {
  return Object.fromEntries((await adminNavigation()).map((item) => [item.id, item.enabled]));
}

export async function adminNavigation() {
  return [
    { id: "dashboard", label: "Dashboard", group: "Operations", enabled: await hasAdminPermission("dashboard.read") },
    { id: "notifications", label: "Notifications", group: "Operations", enabled: await hasAdminPermission("notifications.read") },
    { id: "orders", label: "Orders", group: "Operations", enabled: await hasAdminPermission("orders.read") },
    { id: "availability", label: "Harvest availability", group: "Operations", enabled: await hasAdminPermission("availability.read") },
    { id: "manual-orders", label: "New order", group: "Operations", enabled: await hasAdminPermission("orders.create") },
    // The Reports page opens with any one report permission (#604 C8).
    { id: "reports", label: "Reports", group: "Operations", enabled: (await Promise.all(REPORT_PERMISSIONS.map(hasAdminPermission))).some(Boolean) },
    { id: "products", label: "Product catalog", group: "Catalog & customers", enabled: await hasAdminPermission("catalog.product.read") },
    { id: "seasons", label: "Seasons", group: "Catalog & customers", enabled: await hasAdminPermission("catalog.product.read") },
    { id: "customers", label: "Customers", group: "Catalog & customers", enabled: await hasAdminPermission("customers.read") },
    { id: "reviews", label: "Reviews", group: "Catalog & customers", enabled: await hasAdminPermission("reviews.read") },
    // Content work without Settings (#603).
    { id: "media", label: "Storefront media", group: "Catalog & customers", enabled: await hasAdminPermission("media.read") },
    { id: "theme", label: "Storefront theme", group: "Catalog & customers", enabled: await hasAdminPermission("theme.manage") },
    { id: "settings", label: "Settings", group: "Administration", enabled: await hasAdminPermission("settings.read") },
    { id: "users", label: "Users & permissions", group: "Administration", enabled: await hasAdminPermission("shop_users.read") },
    { id: "audit", label: "Security & audit", group: "Administration", enabled: await hasAdminPermission("audit.read") },
  ];
}
