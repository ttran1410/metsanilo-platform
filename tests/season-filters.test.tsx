// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Like Next, useSearchParams follows pushState, replaceState and Back/Forward.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (notify: () => void) => {
    window.addEventListener("popstate", notify);
    return () => window.removeEventListener("popstate", notify);
  };
  return {
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
    usePathname: () => "/admin",
  };
});

import { OrdersListing } from "@/app/admin/orders/list/orders-listing";
import { ReportsWorkspace } from "@/app/admin/reports/reports-workspace";
import { invalidateAdminQuery } from "@/app/admin/shared/query-cache";

// #488: choosing a season in Reports and Orders.
let container: HTMLDivElement;
let root: Root;
let requests: URL[];
const seasons = [{ id: "s1", nameFi: "Kesä", nameEn: "Summer", startDate: "2027-06-01", endDate: "2027-08-31" }];

const openUrl = (query: string) => window.history.replaceState(null, "", `/admin?${query}`);
const address = () => Object.fromEntries(new URLSearchParams(window.location.search));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  requests = [];
  openUrl("");
  for (const write of ["pushState", "replaceState"] as const) {
    const original = window.history[write].bind(window.history);
    vi.spyOn(window.history, write).mockImplementation((...args) => { original(...args); window.dispatchEvent(new Event("popstate")); });
  }
  for (const scope of ["admin-order-filters", "admin-report-filters"]) invalidateAdminQuery(scope);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input), "http://localhost");
    requests.push(url);
    const sales = { fulfilledOrders: 1, fulfilledLitresMl: 1000, fulfilledSalesCents: 1000, averageOrderValueCents: 1000, deliveryFeeCents: 0, cancelledOrders: 0, timeline: [], productMix: [], methodMix: [], sourceMix: [] };
    if (url.searchParams.get("sharedSeasonId") === "unknown") return new Response(JSON.stringify({ code: "NOT_FOUND", message: "Season not found" }), { status: 404 });
    const bySeason = url.searchParams.has("sharedSeasonId");
    const data = url.pathname.endsWith("/filters") ? { products: [], seasons, sources: [{ key: "WEBSITE", label: "Website" }, { key: "FACEBOOK", label: "Facebook message" }] }
      : url.pathname.includes("/reports/") ? { meta: { from: "2027-06-01", to: "2027-08-31", season: bySeason ? seasons[0] : null, groupBy: "day", timezone: "Europe/Helsinki", generatedAt: "2027-09-01T00:00:00.000Z", formulaVersion: "v1" }, sales, capacity: { configuredMl: 0, reservedMl: 0, remainingMl: 0, utilizationPercent: 0, rows: [] }, ...(bySeason ? {} : { comparison: { from: "2027-01-01", to: "2027-01-07", fulfilledSalesCents: 500, fulfilledLitresMl: 500, fulfilledOrders: 1 } }) }
        : url.pathname.endsWith("/counts") ? { TODAY: 1, TRIAGE: 0, IDENTITY_REVIEW: 0, NEEDS_CONFIRMATION: 0, PICKUP_TODAY: 0, DELIVERY: 0, UNPAID: 7, ALL: 9, ARCHIVED: 0 }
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

  const reports = { permissions: { sales: true, capacity: true, payments: false, customers: false }, moduleAccess: { orders: true } };
  const exported = () => Object.fromEntries(new URL(container.querySelector<HTMLAnchorElement>("a[download]")!.href).searchParams);

  // #759: a reload fell back to the last seven days.
  it("restores the season and other filters from the URL for the figures and the export", async () => {
    openUrl("sharedSeasonId=s1&from=2027-01-01&to=2027-01-07&method=PICKUP");
    await act(async () => root.render(createElement(ReportsWorkspace, reports)));
    await settle();
    expect(selectLabelled("Season").value).toBe("s1");
    expect([...selectLabelled("Source").options].map(({ value }) => value)).toEqual(["", "WEBSITE", "FACEBOOK"]);
    expect(last("/api/admin/reports/sales")).toEqual({ sharedSeasonId: "s1", groupBy: "day", method: "PICKUP" });
    expect(exported()).toEqual({ ...last("/api/admin/reports/sales"), format: "csv" });

    await click("Capacity");
    expect(address()).toEqual({ report: "capacity", sharedSeasonId: "s1", method: "PICKUP" });
  });

  // The URL follows each key too late, so a year being typed was wiped and the period lost.
  it("keeps the period until a typed date is complete", async () => {
    openUrl("from=2027-01-01&to=2027-01-07");
    await act(async () => root.render(createElement(ReportsWorkspace, reports)));
    await settle();
    const from = container.querySelector<HTMLInputElement>("input[type=date]")!;
    const type = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(from, value);
      from.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (const value of ["", "0002-01-05", "0202-01-05"]) {
      await type(value);
      expect(from.value).toBe(value);
      expect(address()).toEqual({ from: "2027-01-01", to: "2027-01-07" });
    }
    await type("2026-01-05");
    await settle();
    expect(last("/api/admin/reports/sales")).toMatchObject({ from: "2026-01-05", to: "2027-01-07" });
  });

  it("follows Back between a date preset and the season", async () => {
    openUrl("sharedSeasonId=s1");
    await act(async () => root.render(createElement(ReportsWorkspace, reports)));
    await settle();
    await click("7 days");
    expect(Object.keys(address())).toEqual(["from", "to"]);
    expect(window.history.pushState).toHaveBeenCalledTimes(1);

    await act(async () => openUrl("sharedSeasonId=s1"));
    await settle();
    expect(selectLabelled("Season").value).toBe("s1");
    expect(last("/api/admin/reports/sales")).toEqual({ sharedSeasonId: "s1", groupBy: "day" });
  });

  it("says when the season in the URL is not available, and leaves it with a preset", async () => {
    openUrl("sharedSeasonId=unknown");
    await act(async () => root.render(createElement(ReportsWorkspace, reports)));
    await settle();
    expect(container.querySelector(".admin-state-card")?.textContent).toContain("Season not available");
    expect(selectLabelled("Season").value).toBe("unknown");
    expect(container.querySelector("a[download]")).toBeNull();

    await click("7 days");
    expect(container.textContent).not.toContain("Season not available");
    expect(container.querySelector("a[download]")).not.toBeNull();
  });
});

describe("season filter in Orders", () => {
  const labelled = (label: string) => [...container.querySelectorAll("label")].find((item) => item.textContent === label)!;
  it("restores from the URL, keeps the chosen view and its shop-wide counts, exports the same orders, and clears with a tab", async () => {
    openUrl("view=UNPAID&sharedSeasonId=s1");
    await act(async () => root.render(createElement("div", null, createElement("div", { id: "ui-header-actions" }), createElement(OrdersListing, { canExport: true, canTransition: false }))));
    await settle();
    expect(last("/api/admin/orders")).toMatchObject({ unpaid: "true", sharedSeasonId: "s1" });
    expect([...requests.find((url) => url.pathname.endsWith("/counts"))!.searchParams.keys()]).toEqual(["from", "to"]);

    await click("More");
    const season = document.getElementById(labelled("Season").htmlFor) as HTMLSelectElement;
    expect([...season.options].map((option) => option.value)).toEqual(["", "UNASSIGNED", "s1"]);
    await act(async () => { season.value = "UNASSIGNED"; season.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(last("/api/admin/orders")).toMatchObject({ unpaid: "true", sharedSeasonId: "UNASSIGNED" });
    expect(address()).toEqual({ view: "UNPAID", sharedSeasonId: "UNASSIGNED" });

    const exported = Object.fromEntries(new URL(container.querySelector<HTMLAnchorElement>("a[download]")!.href).searchParams);
    expect({ ...exported, page: "1", pageSize: "25" }).toEqual(last("/api/admin/orders"));

    await click("Today");
    expect(last("/api/admin/orders")).not.toHaveProperty("sharedSeasonId");
  });
});
