// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FormattedAuditItem } from "@/domain/audit";

const navigation = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => navigation.params,
  usePathname: () => "/admin",
}));
// Row menus render their items only when opened; list them so their labels can be asserted.
vi.mock("@/app/admin/ui/admin-row-action-menu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/admin/ui/admin-row-action-menu")>()),
  AdminRowActionMenu: ({ items }: { items: { label: string }[] }) => createElement("ul", null, items.map((item) => createElement("li", { key: item.label }, item.label))),
}));

import { MasterAuditWorkspace } from "@/app/admin/audit/master-audit-workspace";
import { CustomersWorkspace } from "@/app/admin/customers/customers-workspace";
import { ManualOrdersWorkspace } from "@/app/admin/manual-orders/manual-orders-workspace";
import { OrderRecordRow } from "@/app/admin/orders/list/order-record-row";
import { ProductDetailView } from "@/app/admin/products/[id]/product-detail-view";
import { ReviewsWorkspace } from "@/app/admin/reviews/reviews-workspace";
import { canOpenAdminHref } from "@/app/admin/shared/admin-links";
import { UsersWorkspace } from "@/app/admin/users/users-workspace";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  navigation.params = new URLSearchParams();
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: { items: [], sessions: [], audit: [] } })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const render = (element: ReturnType<typeof createElement>) => act(async () => root.render(element));
const text = () => container.textContent ?? "";
const requested = (path: string) => vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith(path));

describe("links and requests follow the permission of their target (#604)", () => {
  it("opens /admin/<module> links only for modules the user can open, and leaves other links alone (C4, C6)", () => {
    const access = { orders: false, customers: true };
    expect(canOpenAdminHref("/admin/orders?view=ALL", access)).toBe(false);
    expect(canOpenAdminHref("/admin/orders/o1", access)).toBe(false);
    expect(canOpenAdminHref("/admin/customers?customer=c1", access)).toBe(true);
    expect(canOpenAdminHref("/admin/profile", access)).toBe(true);
    expect(canOpenAdminHref("/api/admin/reports/sales?format=csv", access)).toBe(true);
  });

  it("offers Jump to entity in the audit log only when the target module opens (C6)", async () => {
    const item: FormattedAuditItem = {
      id: "a1", actor: "system", actorInfo: { name: "System", type: "SYSTEM" }, action: "order.updated", actionTitle: "Record updated", actionIcon: "Pencil",
      entityType: "order", entityId: "o1", targetInfo: { label: "Order MN-1", href: "/admin/orders/o1" }, detailsJson: "{}", createdAt: "2026-12-01T10:00:00.000Z",
      severity: "STANDARD", category: "ORDERS", diff: { summary: "Updated" },
    };
    const initialData = { items: [item], total: 1, page: 1, limit: 20, totalPages: 1, actors: ["system"], metrics: { highRisk: 0, sensitiveEdits: 0, opsActions: 1, failedLogins: 0, total7Days: 1 } };
    for (const orders of [false, true]) {
      await render(createElement(MasterAuditWorkspace, { key: String(orders), initialData, moduleAccess: { orders } }));
      expect(text().includes("Jump to entity"), `orders=${orders}`).toBe(orders);
      expect(Boolean(container.querySelector('a[href="/admin/orders/o1"]')), `orders=${orders}`).toBe(orders);
    }
  });

  it("links the order row's customer only with customers.read (C5)", () => {
    const order = { id: "o1", publicReference: "MN-1", customerId: "c1", customerName: "Aino", mobile: "040", createdAt: "2026-08-01T08:00:00.000Z", status: "NEW", items: [], fulfillmentMethod: "PICKUP", fulfillmentDate: "2026-08-02", finalTotalCents: 2500 };
    const row = (canReadCustomers: boolean) => renderToStaticMarkup(createElement("table", null, createElement("tbody", null, createElement(OrderRecordRow, {
      order: order as never, selected: false, canUpdate: false, canTransition: false, canDelete: false, canReadCustomers, nextAction: null as never,
      onToggleSelected: () => {}, onCopy: () => {}, onInspect: () => {}, onEdit: () => {}, onQuickTransition: () => {}, onDelete: () => {},
    }))));
    expect(row(false)).not.toContain('href="/admin/customers/c1"');
    expect(row(false)).toContain("Aino");
    expect(row(true)).toContain('href="/admin/customers/c1"');
  });

  it("offers Resolve Conflict only to users who can resolve identities (C2)", async () => {
    const customer = { id: "c1", name: "Aino Asiakas", mobile: "040", email: null, notes: null, createdAt: "2026-08-01T08:00:00.000Z", version: 1, marketingConsentStatus: "UNKNOWN", matchStatus: "CONFLICT_REVIEW" };
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ message: "Not loaded in this test" }), { status: 404 }));
    navigation.params = new URLSearchParams("view=table");
    for (const canResolveIdentity of [false, true]) {
      await render(createElement(CustomersWorkspace, { key: String(canResolveIdentity), initialCustomers: [customer] as never, canEdit: false, canResolveIdentity, canAnonymize: false, canRetention: false }));
      expect(text().includes("Resolve Conflict"), `canResolveIdentity=${canResolveIdentity}`).toBe(canResolveIdentity);
    }
  });

  it("requests storefront review visibility only with reviews.visibility, and links Settings only with settings.read (C7)", async () => {
    await render(createElement(ReviewsWorkspace, { canCreate: false, canModerate: false, canFeature: false }));
    expect(requested("/api/admin/reviews/visibility")).toBe(false);

    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ data: { visible: false, items: [], total: 0 } })));
    await render(createElement(ReviewsWorkspace, { key: "hidden", canCreate: false, canModerate: false, canFeature: false, canReadVisibility: true }));
    expect(requested("/api/admin/reviews/visibility")).toBe(true);
    expect(text()).toContain("Reviews are hidden in the shop.");
    expect(container.querySelector('a[href="/admin/settings"]')).toBeNull();

    await render(createElement(ReviewsWorkspace, { key: "settings", canCreate: false, canModerate: false, canFeature: false, canReadVisibility: true, canOpenSettings: true }));
    expect(container.querySelector('a[href="/admin/settings"]')).not.toBeNull();
  });

  it("keeps a manual order without orders.read on the form, with no link back to Orders (C8)", async () => {
    await render(createElement(ManualOrdersWorkspace, { products: [], canReadOrders: false }));
    expect(container.querySelector('a[href="/admin/orders"]')).toBeNull();
    await render(createElement(ManualOrdersWorkspace, { key: "reader", products: [], canReadOrders: true }));
    expect(container.querySelector('a[href="/admin/orders"]')).not.toBeNull();
  });

  it("shows the permission matrix only with shop_permissions.read (C9)", async () => {
    const usersPage = { items: [{ id: "u1", displayName: "Staff Member", email: "u1@example.test", role: "STAFF" as const, permissions: [] }], total: 1, page: 1, pageSize: 20, totalPages: 1, hasNextPage: false };
    const props = { usersPage, actorRole: "MANAGER" as const, actorId: "manager", canManageUsers: false, canAssignPermissions: false, canResetPasswords: false, onRefreshUsers: async () => {} };
    await render(createElement(UsersWorkspace, { ...props, canReadPermissions: false }));
    expect(text()).not.toContain("Permissions by operational domain");
    await render(createElement(UsersWorkspace, { ...props, key: "reader", canReadPermissions: true }));
    expect(text()).toContain("Permissions by operational domain");
  });

  it("links Manage Harvest Dates only with availability.read (C12)", async () => {
    const product = { id: "p1", shopId: "s", code: "BERRY-01", slug: "mustikka", nameFi: "Mustikka", nameEn: "Blueberry", descriptionFi: "", descriptionEn: "", availableFrom: "2026-07-01", availableThrough: "2026-09-30", active: true, showOnHomepage: true, showOnReserve: true, sortOrder: 0 };
    const initial = { product, packages: [], media: [], sales: { state: "IN_SEASON" as const, windows: [], datesEditable: true } };
    for (const canReadAvailability of [false, true]) {
      await render(createElement(ProductDetailView, { key: String(canReadAvailability), initial: initial as never, availabilityRows: [], canEditProduct: false, canEditPackages: false, canMedia: false, canReadAvailability }));
      expect(text().includes("Manage Harvest Dates"), `canReadAvailability=${canReadAvailability}`).toBe(canReadAvailability);
      // The calendar reads `productId`; `product` opened it unfiltered (#485).
      expect(container.querySelector('a[href="/admin/availability?productId=p1"]') !== null).toBe(canReadAvailability);
    }
  });
});
