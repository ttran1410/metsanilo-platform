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

import { OrdersListing } from "@/app/admin/orders/list/orders-listing";
import { ProductDetailView } from "@/app/admin/products/[id]/product-detail-view";
import { ReviewsWorkspace } from "@/app/admin/reviews/reviews-workspace";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  navigation.params = new URLSearchParams();
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: [] })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const text = () => container.textContent ?? "";

describe("actions follow the permission their request needs (#604)", () => {
  it("offers Un-archive on archived orders only with orders.archive (B4)", async () => {
    const order = {
      id: "o1", orderRef: "MN-1", status: "COMPLETED", fulfillmentMethod: "PICKUP", fulfillmentDate: "2026-08-01", customerName: "Aino", customerEmail: "aino@example.com", customerPhone: "",
      orderSource: "WEBSITE", archived: true, createdAt: "2026-08-01T08:00:00.000Z", finalTotalCents: 2500, items: [], version: 1,
    };
    for (const canArchive of [false, true]) {
      await act(async () => root.render(createElement(OrdersListing, { key: String(canArchive), initialOrders: [order] as never, initialView: "ARCHIVED", canExport: false, canTransition: false, canArchive })));
      const checkbox = [...container.querySelectorAll<HTMLInputElement>("tbody input[type=checkbox]")][0];
      expect(checkbox, "archived order row").toBeDefined();
      await act(async () => checkbox.click());
      expect(text().includes("Un-archive (1)"), `canArchive=${canArchive}`).toBe(canArchive);
    }
  });

  it("gates Edit product on product write and package changes on package write (B6)", async () => {
    const product = { id: "p1", shopId: "s", code: "BERRY-01", slug: "mustikka", nameFi: "Mustikka", nameEn: "Blueberry", descriptionFi: "", descriptionEn: "", availableFrom: "2026-07-01", availableThrough: "2026-09-30", active: true, showOnHomepage: true, showOnReserve: true, sortOrder: 0 };
    const initial = { product, packages: [{ id: "k1", shopId: "s", productId: "p1", labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 4800, active: true, sortOrder: 0, isDefault: true }], media: [], sales: { state: "IN_SEASON" as const, windows: [], datesEditable: true } };
    const render = (canEditProduct: boolean, canEditPackages: boolean) => act(async () => root.render(createElement(ProductDetailView, { key: `${canEditProduct}${canEditPackages}`, initial: initial as never, availabilityRows: [], canEditProduct, canEditPackages, canMedia: false })));

    await render(true, false);
    expect(text()).toContain("Edit product");
    expect(text()).not.toContain("Add package");
    await render(false, true);
    expect(text()).not.toContain("Edit product");
    expect(text()).toContain("Add package");
  });

  it("offers linking a review only to moderators who can search orders and customers (B8)", async () => {
    const review = { id: "r1", displayName: "Aino", contact: "aino@example.com", rating: 5, originalText: "Great berries.", displayText: null, source: "PUBLIC_FORM", status: "PENDING", publicationAcknowledgement: true, acknowledgementSource: "PUBLIC_FORM", acknowledgedAt: "2026-08-20T10:00:00.000Z", verifiedBuyer: false, verificationType: null, featured: false, featuredUntil: null, moderationReason: null, rejectionReason: null, sellerReplyText: null, sellerRepliedAt: null, orderId: null, createdAt: "2026-08-20T10:00:00.000Z" };
    navigation.params = new URLSearchParams("open=r1");
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ data: { items: [review], total: 1 } })));
    for (const canLinkIdentity of [false, true]) {
      await act(async () => root.render(createElement(ReviewsWorkspace, { key: String(canLinkIdentity), canCreate: false, canModerate: true, canFeature: false, canLinkIdentity })));
      expect(text().includes("Link to a buyer"), `canLinkIdentity=${canLinkIdentity}`).toBe(canLinkIdentity);
      expect(text()).toContain("Edit review");
    }
  });
});
