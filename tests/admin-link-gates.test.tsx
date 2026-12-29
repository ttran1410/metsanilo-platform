// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { ReviewsWorkspace } from "@/app/admin/reviews/reviews-workspace";
import { canOpenAdminHref } from "@/app/admin/shared/admin-links";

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
    expect(canOpenAdminHref("/admin/customers/c1", access)).toBe(true);
    expect(canOpenAdminHref("/admin/profile", access)).toBe(true);
    expect(canOpenAdminHref("/api/admin/reports/sales?format=csv", access)).toBe(true);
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
});
