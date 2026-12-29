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
import { shownText } from "./shown-text";

const customer = { id: "c1", name: "Aino Asiakas", mobile: "0401234567", email: "aino@example.com", notes: null, createdAt: "2026-08-01T08:00:00.000Z", version: 1, marketingConsentStatus: "UNKNOWN" };
const order = { id: "o1", publicReference: "MN-1", productNameFi: "Mustikka", packageLabelFi: "1 l", status: "PICKED_UP", fulfillmentDate: "2026-08-02", fulfillmentMethod: "PICKUP", volumeMl: 1000, finalTotalCents: 2500, createdAt: "2026-08-01T08:00:00.000Z" };
const profile = {
  customer, orders: [order], timelineBySeason: [
    { sharedSeasonId: "s1", nameFi: "Kesä", nameEn: "Summer", startDate: "2026-06-01", endDate: "2026-08-31", archivedAt: "2026-10-01", orderCount: 1, fulfilledMl: 1000, orders: [order] },
    { sharedSeasonId: "s2", nameFi: "Kesä", nameEn: "Summer", startDate: "2026-05-01", endDate: "2026-05-31", archivedAt: null, orderCount: 1, fulfilledMl: 0, orders: [{ ...order, id: "o2", publicReference: "MN-2", status: "CANCELLED" }] },
    { sharedSeasonId: null, nameFi: null, nameEn: null, startDate: null, endDate: null, archivedAt: null, orderCount: 1, fulfilledMl: 1000, orders: [{ ...order, id: "o3", publicReference: "MN-3", fulfillmentDate: "2025-08-02" }] },
  ], audit: [], identityConflicts: [],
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

async function renderProfile(links: CustomerProfileLinks, canAnonymize = false) {
  await act(async () => root.render(createElement(CustomersWorkspace, {
    initialCustomers: [customer] as never, canEdit: false, canResolveIdentity: false, canAnonymize, canRetention: false, links,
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

it("dates a review from the night by the shop's clock (#987)", async () => {
  const review = { ...profile.reviews[0], createdAt: "2026-12-28T23:30:00.000Z" };
  vi.mocked(globalThis.fetch).mockImplementation(async () => new Response(JSON.stringify({ data: { ...profile, reviews: [review] } })));
  await renderProfile({ createOrder: false, orders: false, reviews: true });
  expect(container.textContent).toContain("Hyvät marjat");
  expect(container.textContent).toContain("2026-12-29");
  expect(container.textContent).not.toContain("2026-12-28");
});

it.each([["winter", "2026-12-28T23:40:00.000Z", "2026-12-29"], ["summer", "2026-07-14T21:30:00.000Z", "2026-07-15"]])("dates the shop's reply from a %s night by the shop's clock (#1002)", async (_, sellerRepliedAt, day) => {
  const review = { ...profile.reviews[0], sellerReplyText: "Kiitos", sellerRepliedAt };
  vi.mocked(globalThis.fetch).mockImplementation(async () => new Response(JSON.stringify({ data: { ...profile, reviews: [review] } })));
  await renderProfile({ createOrder: false, orders: false, reviews: true });
  expect(container.textContent).toContain(`Store reply (${day})`);
});

describe("seasonal buying timeline (#487)", () => {
  it("shows same-named seasons apart, fulfilled litres, and unassigned orders with only their year", async () => {
    await renderProfile({ createOrder: false, orders: false, reviews: false });
    const groups = [...container.querySelectorAll("h4")].filter((heading) => /Summer|Unassigned/.test(heading.textContent ?? "")).map((heading) => heading.parentElement!.parentElement!.textContent);
    expect(groups).toEqual([
      "Summer (Kesä)1 Jun 2026 – 31 Aug 2026 · Archived1 order · 1 L fulfilled",
      "Summer (Kesä)1 May 2026 – 31 May 20261 order · 0 L fulfilled",
      "UnassignedNot linked to a season · 20251 order · 1 L fulfilled",
    ]);
  });

  it("opens a long season in steps, each order once (#756)", async () => {
    const many = Array.from({ length: 45 }, (_, index) => ({ ...order, id: `m${index}`, publicReference: `LONG-${index}.` }));
    vi.mocked(globalThis.fetch).mockImplementation(async () => new Response(JSON.stringify({ data: { ...profile, orders: many, timelineBySeason: [{ ...profile.timelineBySeason[0], orderCount: 45, orders: many }] } })));
    await renderProfile({ createOrder: false, orders: false, reviews: false });
    const shown = () => container.textContent!.match(/LONG-\d+\./g)!;
    const more = () => [...container.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Show "));
    expect(container.textContent).toContain("45 orders");
    expect(shown()).toHaveLength(20);
    expect(more()!.textContent).toBe("Show 20 more (25 left)");
    await act(async () => more()!.click());
    expect(more()!.textContent).toBe("Show 5 more (5 left)");
    await act(async () => more()!.click());
    expect(shown()).toEqual(many.map((item) => item.publicReference));
    expect(more()).toBeUndefined();
  });
});

describe("anonymization on the profile (#818, #819)", () => {
  const noLinks = { createOrder: false, orders: false, reviews: false };
  const start = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Start anonymization");
  const showProfile = async (change: { mobile?: string; retentionHoldUntil?: string; orders?: Array<typeof order> }) => {
    const { orders = profile.orders, ...values } = change;
    vi.mocked(globalThis.fetch).mockImplementation(async () => new Response(JSON.stringify({ data: { ...profile, customer: { ...customer, ...values }, orders } })));
    await renderProfile(noLinks, true);
  };

  it("explains a hold and open orders in place of the button", async () => {
    await showProfile({ retentionHoldUntil: "2099-01-01T23:59:59.000Z", orders: [order, { ...order, id: "o4", status: "NEW" }, { ...order, id: "o5", status: "READY" }] });
    expect(start()).toBeUndefined();
    expect(container.textContent).toContain("There is a retention hold until 2099-01-01. Release the hold first.");
    expect(container.textContent).toContain("There are 2 open orders. Complete or cancel them first.");
  });

  it("offers it after the hold expired and the orders closed, and the dialog covers reviews", async () => {
    await showProfile({ retentionHoldUntil: "2020-01-01T23:59:59.000Z" });
    await act(async () => start()!.click());
    const dialog = container.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain("show as anonymous");
    expect(dialog.textContent).toContain("Check this customer's reviews for text that names someone.");
  });

  describe("after it is done (#908)", () => {
    const button = (label: string) => [...container.querySelectorAll("button")].find((item) => shownText(item) === label)!;
    const anonymize = async (respond: () => Response) => {
      let saved: object = customer;
      vi.mocked(globalThis.fetch).mockImplementation(async (_input, init) => {
        if (init?.method !== "POST") return new Response(JSON.stringify({ data: { ...profile, customer: saved } }));
        const response = respond();
        if (response.ok) saved = { ...customer, name: "Anonymized customer", mobile: "ANONYMIZED-c1", email: null };
        return response;
      });
      await renderProfile(noLinks, true);
      await act(async () => start()!.click());
      await act(async () => button("Anonymize customer").click());
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    };

    it("moves to the success message and no longer offers anonymization", async () => {
      await anonymize(() => new Response(JSON.stringify({ data: { anonymized: true } })));
      const notice = document.activeElement!;
      expect(notice.getAttribute("role")).toBe("status");
      // happy-dom focuses any element; a browser needs the tabindex.
      expect(notice.getAttribute("tabindex")).toBe("-1");
      expect(notice.textContent).toContain("Customer personal contact data anonymized.");
      expect(start()).toBeUndefined();
      expect(container.textContent).toContain("This customer is already anonymized.");
    });

    it("moves to the error message and keeps offering it when it fails", async () => {
      await anonymize(() => new Response(JSON.stringify({ message: "This customer has open orders." }), { status: 409 }));
      expect(document.activeElement!.getAttribute("role")).toBe("alert");
      expect(document.activeElement!.textContent).toBe("This customer has open orders.");
      expect(start()).toBeDefined();
    });
  });

  it("says a customer is already anonymized, even with a hold and open orders (#908)", async () => {
    await showProfile({ mobile: "ANONYMIZED-c1", retentionHoldUntil: "2099-01-01T23:59:59.000Z", orders: [{ ...order, status: "NEW" }] });
    expect(start()).toBeUndefined();
    expect(container.textContent).toContain("This customer is already anonymized.");
    expect(container.textContent).not.toContain("Anonymization is not available yet.");
  });
});
