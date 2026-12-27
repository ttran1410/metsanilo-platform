// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (notify: () => void) => { window.addEventListener("popstate", notify); return () => window.removeEventListener("popstate", notify); };
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
  return {
    useRouter: () => router,
    useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
    usePathname: () => "/admin/orders",
  };
});

import { OrdersListing } from "@/app/admin/orders/list/orders-listing";

// #824: the list opens on today's orders, so an order for another day is not among its rows.
let container: HTMLDivElement;
let root: Root;
const createdOrder = { id: "o-later", publicReference: "R-LATER", fulfillmentDate: "2027-07-20" };
const link = () => container.querySelector<HTMLAnchorElement>("[role=status] a[href='/admin/orders/o-later']");
const open = async (query: string, order?: typeof createdOrder, props: object = {}) => {
  window.history.replaceState(null, "", `/admin/orders?${query}`);
  await act(async () => root.render(createElement(OrdersListing, { key: Math.random(), createdOrder: order, initialOrders: [], canExport: false, canCreate: false, canTransition: false, ...props })));
  // The list writes its state to the address after a short pause.
  await act(async () => { await new Promise((done) => setTimeout(done, 350)); });
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ data: { items: [], total: 0 } })));
  const original = window.history.replaceState.bind(window.history);
  vi.spyOn(window.history, "replaceState").mockImplementation((...args) => { original(...args); window.dispatchEvent(new Event("popstate")); });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("confirmation of a new manual order (#824)", () => {
  it("names and links an order the current filters leave out, without opening it or changing the filters", async () => {
    await open("view=UNPAID&method=PICKUP&created=o-later", createdOrder);
    expect(link()?.textContent).toBe("R-LATER");
    expect(link()!.closest("[role=status]")!.textContent).toContain("20 Jul 2027");
    expect(container.querySelector("[role=dialog]")).toBeNull();
    expect(Object.fromEntries(new URLSearchParams(window.location.search))).toMatchObject({ view: "UNPAID", method: "PICKUP" });
    expect(window.location.search).not.toContain("created");
  });

  it("does not repeat when Back restores the page after the ID left the address", async () => {
    await open("view=TODAY", createdOrder);
    expect(link()).toBeNull();
  });

  it("says nothing about an ID that is not an order of this shop, and removes it", async () => {
    await open("created=someone-elses");
    expect(container.querySelector("[role=status] a, [role=alert]")).toBeNull();
    expect(window.location.search).not.toContain("created");
  });

  it("does not return when a later message on the list is dismissed", async () => {
    const listed = { id: "o-today", publicReference: "R-TODAY", status: "NEW", fulfillmentMethod: "PICKUP", fulfillmentDate: "2027-07-18", customerName: "QA", orderSource: "PHONE", createdAt: "2027-07-18T08:00:00.000Z", itemSubtotalCents: 2500, volumeMl: 2000, items: [], version: 1 };
    vi.mocked(globalThis.fetch).mockImplementation(async () => new Response(JSON.stringify({ data: { items: [listed], total: 1, outcomes: [{ id: "o-today", status: "skipped", reason: "Not finished" }] } })));
    await open("view=ALL&created=o-later", createdOrder, { initialView: "ALL", initialOrders: [listed], canArchive: true });
    expect(link()).not.toBeNull();
    const press = async (label: RegExp) => {
      const button = [...container.querySelectorAll("button")].find((item) => label.test(item.textContent ?? ""));
      expect(button, String(label)).toBeDefined();
      await act(async () => button!.click());
    };
    await act(async () => container.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    await press(/^Archive \(1\)/);
    expect(container.textContent).toContain("Skipped 1");
    await press(/^Dismiss$/);
    expect(container.textContent).not.toContain("Skipped 1");
    expect(link()).toBeNull();
  });
});
