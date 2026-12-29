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
import { invalidateAdminQuery } from "@/app/admin/shared/query-cache";

// #488: choosing a season in Orders.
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
  invalidateAdminQuery("admin-order-filters");
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input), "http://localhost");
    requests.push(url);
    const data = url.pathname.endsWith("/filters") ? { products: [], seasons, sources: [{ key: "WEBSITE", label: "Website" }] }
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
async function click(label: string) {
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.startsWith(label))!.click());
  await settle();
}
const last = (path: string) => Object.fromEntries(requests.filter((url) => url.pathname === path).at(-1)!.searchParams);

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
