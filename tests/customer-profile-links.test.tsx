// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams("view=split"),
  usePathname: () => "/admin/customers",
}));

import { CustomersWorkspace, type CustomerProfileLinks } from "@/app/admin/customers/customers-workspace";

const customer = { id: "c1", name: "Aino Asiakas", mobile: "0401234567", email: "aino@example.com", notes: null, createdAt: "2026-08-01T08:00:00.000Z", version: 1, marketingConsentStatus: "UNKNOWN" };
const order = { id: "o1", publicReference: "MN-1", productNameFi: "Mustikka", packageLabelFi: "1 l", status: "PICKED_UP", fulfillmentDate: "2026-08-02", fulfillmentMethod: "PICKUP", volumeMl: 1000, finalTotalCents: 2500, createdAt: "2026-08-01T08:00:00.000Z" };
const profile = {
  customer, orders: [order], timelineByYear: { "Summer 2026": [order] }, audit: [], identityConflicts: [],
  reviews: [{ id: "r1", rating: 5, originalText: "Hyvät marjat", status: "APPROVED", featured: false, verifiedBuyer: true, orderId: "o1", createdAt: "2026-08-03T08:00:00.000Z" }],
  metrics: { lifetimeLitres: 1000, totalSpendCents: 2500, totalOrders: 1, completedOrders: 1, noShowCount: 0, reliabilityRatePercent: 100, isVip: false, preferredMethod: "PICKUP", lastFulfillmentDate: "2026-08-02", reviewCount: 1, averageRating: 5, primaryAddress: null },
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ data: profile })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function renderProfile(links: CustomerProfileLinks) {
  await act(async () => root.render(createElement(CustomersWorkspace, {
    initialCustomers: [customer] as never, canEdit: false, canResolveIdentity: false, canAnonymize: false, canRetention: false, links,
  })));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

const orderLinks = () => container.querySelectorAll('a[href^="/admin/orders/"]').length;

describe("customer profile links follow the target's permission (#604 C1)", () => {
  it("hides New Order, order links, and the reviews card from a customers-only reader", async () => {
    await renderProfile({ createOrder: false, orders: false, reviews: false });
    expect(container.textContent).toContain("MN-1");
    expect(container.textContent).not.toContain("New Order");
    expect(container.textContent).not.toContain("Manage reviews");
    expect(orderLinks()).toBe(0);
  });

  it("shows each link when its permission is present", async () => {
    await renderProfile({ createOrder: true, orders: true, reviews: true });
    expect(container.textContent).toContain("New Order");
    expect(container.textContent).toContain("Manage reviews");
    expect(orderLinks()).toBeGreaterThan(0);
  });
});
