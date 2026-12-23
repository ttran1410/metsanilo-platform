// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { search } = vi.hoisted(() => ({ search: { current: "" } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.current),
  usePathname: () => "/admin",
}));

import { OrdersListing } from "@/app/admin/orders/list/orders-listing";
import { ReportsWorkspace } from "@/app/admin/reports/reports-workspace";
import { invalidateAdminQuery } from "@/app/admin/shared/query-cache";

// #488: choosing a season in Reports and Orders.
let container: HTMLDivElement;
let root: Root;
let requests: URL[];
const seasons = [{ id: "s1", nameFi: "Kesä", nameEn: "Summer", startDate: "2027-06-01", endDate: "2027-08-31" }];

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  requests = [];
  for (const scope of ["admin-order-filters", "admin-report-filters"]) invalidateAdminQuery(scope);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input), "http://localhost");
    requests.push(url);
    const sales = { fulfilledOrders: 1, fulfilledLitresMl: 1000, fulfilledSalesCents: 1000, averageOrderValueCents: 1000, deliveryFeeCents: 0, cancelledOrders: 0, timeline: [], productMix: [], methodMix: [], sourceMix: [] };
    const bySeason = url.searchParams.has("sharedSeasonId");
    const data = url.pathname.endsWith("/filters") ? { products: [], seasons }
      : url.pathname.endsWith("/reports/sales") ? { meta: { from: "2027-06-01", to: "2027-08-31", season: bySeason ? seasons[0] : null, groupBy: "day", timezone: "Europe/Helsinki", generatedAt: "2027-09-01T00:00:00.000Z", formulaVersion: "v1" }, sales, ...(bySeason ? {} : { comparison: { from: "2027-01-01", to: "2027-01-07", fulfilledSalesCents: 500, fulfilledLitresMl: 500, fulfilledOrders: 1 } }) }
        : url.pathname.endsWith("/counts") ? { TODAY: 1, TRIAGE: 0, IDENTITY_REVIEW: 0, NEEDS_CONFIRMATION: 0, PICKUP_TODAY: 0, DELIVERY_TODAY: 0, UNPAID: 7, ALL: 9, ARCHIVED: 0 }
          : { items: [], total: 0 };
    return new Response(JSON.stringify({ data }));
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(500); });
const selectLabelled = (label: string) => [...container.querySelectorAll("label")].find((item) => item.querySelector("span")?.textContent === label)?.querySelector("select") as HTMLSelectElement;
async function choose(label: string, value: string) {
  await act(async () => {
    const select = selectLabelled(label);
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
}
async function click(label: string) {
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.startsWith(label))!.click());
  await settle();
}
const last = (path: string) => Object.fromEntries(requests.filter((url) => url.pathname === path).at(-1)!.searchParams);

describe("season in Reports", () => {
  it("replaces the dates and the comparison until a date preset is chosen", async () => {
    await act(async () => root.render(createElement(ReportsWorkspace, { permissions: { sales: true, capacity: false, payments: false, customers: false }, moduleAccess: { orders: true } })));
    await settle();
    expect(container.textContent).toContain("vs previous period");
    expect(container.querySelectorAll("input[type=date]")).toHaveLength(2);

    await choose("Season", "s1");
    expect(last("/api/admin/reports/sales")).toEqual({ sharedSeasonId: "s1", groupBy: "day" });
    expect(container.querySelectorAll("input[type=date]")).toHaveLength(0);
    expect(container.textContent).not.toContain("previous period");
    expect(container.textContent).toContain("Orders that count towards this season");

    await click("7 days");
    expect(selectLabelled("Season").value).toBe("");
    expect(last("/api/admin/reports/sales")).not.toHaveProperty("sharedSeasonId");
    expect(container.querySelectorAll("input[type=date]")).toHaveLength(2);
  });
});

describe("season filter in Orders", () => {
  const listing = { initialView: "UNPAID" as const, canExport: true, canCreate: false, canTransition: false, loadInitialFromApi: true };

  it("restores from the URL, keeps the chosen view and its shop-wide counts, and clears with a quick view", async () => {
    search.current = "view=UNPAID&sharedSeasonId=s1";
    await act(async () => root.render(createElement(OrdersListing, listing)));
    await settle();
    expect(last("/api/admin/orders")).toMatchObject({ unpaid: "true", sharedSeasonId: "s1" });
    expect(requests.find((url) => url.pathname.endsWith("/counts"))!.search).toBe("");

    await click("Filters");
    expect([...selectLabelled("Season Filter").options].map((option) => option.value)).toEqual(["", "UNASSIGNED", "s1"]);
    await choose("Season Filter", "UNASSIGNED");
    expect(last("/api/admin/orders")).toMatchObject({ unpaid: "true", sharedSeasonId: "UNASSIGNED" });
    expect(new URLSearchParams(window.location.search).get("sharedSeasonId")).toBe("UNASSIGNED");

    const exported = Object.fromEntries(new URL(container.querySelector<HTMLAnchorElement>("a[download]")!.href).searchParams);
    expect({ ...exported, page: "1", pageSize: "20" }).toEqual(last("/api/admin/orders"));

    await click("All orders");
    expect(last("/api/admin/orders")).not.toHaveProperty("sharedSeasonId");
  });
});
