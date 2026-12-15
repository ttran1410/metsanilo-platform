import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db/client";
import { currentUser, requirePermission, type Permission } from "@/domain/access";
import { DomainError } from "@/domain/errors";

export async function adminContext() {
  const incomingHeaders = await headers();
  const request = new Request("http://internal/admin", { headers: incomingHeaders });
  let actor;
  try {
    actor = await currentUser(db(), request);
  } catch (error) {
    if (error instanceof DomainError && error.code === "UNAUTHORIZED") {
      redirect("/admin/login?next=%2Fadmin");
    }
    throw error;
  }
  if (actor.mustChangePassword) redirect("/admin/change-password");
  return { actor, request };
}

export async function hasAdminPermission(request: Request, permission: Permission) {
  try { await requirePermission(db(), request, permission); return true; } catch { return false; }
}

export async function adminNavigation(request: Request) {
  return [
    { id: "dashboard", label: "Dashboard", group: "Operations", enabled: await hasAdminPermission(request, "dashboard.read") },
    { id: "notifications", label: "Notifications", group: "Operations", enabled: await hasAdminPermission(request, "notifications.read") },
    { id: "orders", label: "Orders", group: "Operations", enabled: await hasAdminPermission(request, "orders.read") },
    { id: "availability", label: "Harvest availability", group: "Operations", enabled: await hasAdminPermission(request, "availability.read") },
    { id: "reports", label: "Reports", group: "Operations", enabled: await hasAdminPermission(request, "reports.capacity.read") },
    { id: "products", label: "Product catalog", group: "Catalog & customers", enabled: await hasAdminPermission(request, "catalog.product.read") },
    { id: "customers", label: "Customers", group: "Catalog & customers", enabled: await hasAdminPermission(request, "customers.read") },
    { id: "reviews", label: "Reviews", group: "Catalog & customers", enabled: await hasAdminPermission(request, "reviews.read") },
    { id: "settings", label: "Settings", group: "Administration", enabled: await hasAdminPermission(request, "settings.read") },
    { id: "users", label: "Users & permissions", group: "Administration", enabled: await hasAdminPermission(request, "shop_users.read") },
    { id: "audit", label: "Security & audit", group: "Administration", enabled: await hasAdminPermission(request, "audit.read") },
  ];
}
