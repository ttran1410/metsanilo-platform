// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownText } from "./shown-text";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin", useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { AdminNavigation } from "@/app/admin/navigation";

const order = (values: Record<string, unknown> = {}) => ({ id: "o1", status: "NEW", customerName: "Aino Laine", productNameEn: "Blueberry", productId: "p1", productColor: "blue", volumeMl: 5000, fulfillmentMethod: "PICKUP", fulfillmentDate: "2026-12-31", finalTotalCents: 4000, paymentStatus: "UNPAID", outstandingCents: 4000, ...values });
const everything: Record<string, unknown[]> = {
  customers: [{ id: "c1", name: "Aino Laine", mobile: "+358409992010", matchStatus: "MATCHED", metrics: { totalOrders: 1 } }],
  orders: [order()],
  products: [{ product: { id: "p1", nameEn: "Blueberry", color: "blue", active: true, showOnReserve: true }, packages: [{ volumeMl: 5000, priceCents: 4000, active: true }], sales: { hiddenOffSeason: false, state: "IN_SEASON", windows: [] }, gaps: [], selling: true }],
  reviews: [{ id: "r1", displayName: "Aino Laine", rating: 1, originalText: "Late.", displayText: null }],
};
const modules = ["orders", "customers", "products", "reviews"].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), group: "Work", enabled: true }));
const packing = { id: "packing", label: "Packing", href: "/admin/orders?mode=KANBAN" };

let container: HTMLDivElement;
let root: Root;
let found: Record<string, unknown[]>;
let totals: Record<string, number>;
let fails: string[];
let delay: number;
let asked: string[];

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.useFakeTimers({ now: new Date("2026-12-30T10:00:00.000Z") });
  found = everything; totals = {}; fails = []; delay = 0; asked = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const { pathname, searchParams } = new URL(String(input), "http://localhost");
    const list = pathname.split("/").at(-1)!;
    if (!(list in everything)) return Response.json({ data: { triageCount: 0, unreadCount: 0 } });
    asked.push(`${list}: ${searchParams.get("q")}`);
    if (delay) await new Promise((resolve) => { setTimeout(resolve, delay); });
    if (fails.includes(list)) return Response.json({ message: "No" }, { status: 500 });
    const items = found[list] ?? [];
    return Response.json({ data: { items, total: totals[list] ?? items.length } });
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  // Links do not leave the test page.
  container.addEventListener("click", (event) => event.preventDefault());
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]');
const input = () => dialog()!.querySelector("input")!;
const press = (key: string, init: KeyboardEventInit = {}) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); });
async function type(value: string, wait = 300) {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value); input().dispatchEvent(new Event("input", { bubbles: true })); });
  await pass(wait);
}
async function openSearch(items: Array<(typeof modules)[number] & { shortcuts?: Array<typeof packing> }> = modules) {
  await act(async () => root.render(createElement(AdminNavigation, { items, role: "STAFF", displayName: "Mika Salonen" })));
  await pass(1);
  await press("k", { ctrlKey: true });
}
/** What each group says, with ordinary spaces. */
const groups = () => Object.fromEntries([...dialog()!.querySelectorAll("section")].map((group) => [group.getAttribute("aria-label"), [...group.querySelectorAll("li, p")].map((row) => shownText(row)!.replaceAll(" ", " "))]));
const links = () => [...dialog()!.querySelectorAll(".ui-search-results a")].map((link) => link.getAttribute("href"));

describe("search everything (#961)", () => {
  it("groups what it finds, says what each one is and leads to it", async () => {
    await openSearch();
    expect(document.activeElement).toBe(input());
    await type("  aino ");
    expect(asked).toEqual(["customers: aino", "orders: aino", "products: aino", "reviews: aino"]);
    expect(groups()).toEqual({
      Customers: ["Aino Laine+358409992010, 1 order"],
      Orders: ["Aino LaineBlueberry 5 L, pickup tomorrowNew40 € due"],
      Products: ["Blueberry5 L 40 €Selling"],
      Reviews: ["Aino Laine, 1 starLate."],
    });
    expect(links()).toEqual(["/admin/customers/c1", "/admin/orders/o1", "/admin/products/p1", "/admin/reviews?status=all&open=r1"]);
    expect(dialog()!.querySelector('[role="status"]')?.textContent).toBe("4 results");
  });

  it("asks only the lists the person may read", async () => {
    await openSearch(modules.map((module) => ({ ...module, enabled: module.id === "reviews" })));
    await type("aino");
    expect(asked).toEqual(["reviews: aino"]);
    expect(Object.keys(groups())).toEqual(["Reviews"]);
  });

  it("shows only the total to a person who may not see payments", async () => {
    found = { orders: [order({ paymentStatus: undefined, outstandingCents: undefined })] };
    await openSearch();
    await type("aino");
    expect(groups().Orders).toEqual(["Aino LaineBlueberry 5 L, pickup tomorrowNew40 €"]);
  });

  it("asks once typing stops, and not for a single letter", async () => {
    await openSearch();
    await type("a");
    expect(asked).toEqual([]);
    expect(shownText(dialog()!)).toContain("Type at least 2 letters.");
    await type("ai", 50);
    await type("ain", 50);
    await type("aino");
    expect(asked).toHaveLength(4);
  });

  it("keeps the other groups when one list fails, and asks only that one again", async () => {
    fails = ["orders"];
    await openSearch();
    await type("aino");
    expect(groups()).toMatchObject({ Customers: [expect.any(String)], Orders: ["Orders did not load.Try again"], Reviews: [expect.any(String)] });
    fails = []; asked = [];
    await act(async () => [...dialog()!.querySelectorAll("button")].find((button) => button.textContent === "Try again")!.click());
    await pass(1);
    expect(asked).toEqual(["orders: aino"]);
    expect(groups().Orders).toEqual([expect.stringContaining("Aino Laine")]);
  });

  it("leads to the whole list when there is more, with archived orders in it", async () => {
    totals = { orders: 12 };
    await openSearch();
    await type("Mäki & co");
    expect(groups().Orders.at(-1)).toBe("Show all 12");
    const all = new URL(links()[2]!, "http://localhost");
    expect([all.pathname, Object.fromEntries(all.searchParams)]).toEqual(["/admin/orders", { view: "ALL", archive: "ALL", q: "Mäki & co" }]);
  });

  it("says when nothing is found, but not while a list still failed", async () => {
    found = {};
    await openSearch();
    await type("xyz");
    expect(shownText(dialog()!)).toContain("Nothing found for “xyz”");
    fails = ["reviews"];
    await type("xyzz");
    expect(shownText(dialog()!)).not.toContain("Nothing found");
    expect(shownText(dialog()!)).toContain("Reviews did not load.");
  });

  it("finds a page or a shortcut by its name, and lists the modules before anything is typed", async () => {
    found = {};
    await openSearch([{ ...modules[0], shortcuts: [packing] }, { ...modules[1], enabled: false }]);
    expect(groups()).toEqual({ Pages: ["Orders"] });
    await type("PACK");
    expect(groups()).toEqual({ Pages: ["PackingOrders"] });
    expect(links()).toEqual([packing.href]);
  });

  it("opens the first result with Enter, but never one of the text before", async () => {
    const opened: string[] = [];
    container.addEventListener("click", (event) => { const link = (event.target as Element).closest("a"); if (link) opened.push(link.getAttribute("href")!); });
    await openSearch();
    await type("aino");
    delay = 1000;
    found = { customers: [{ ...(everything.customers[0] as object), id: "c2", name: "Jari Salo" }] };
    await type("jari");
    await press("Enter");
    expect(opened).toEqual([]);
    await pass(1000);
    await press("Enter");
    expect(opened).toEqual(["/admin/customers/c2"]);
    expect(dialog()).toBeNull();
  });

  it("moves between the box and the results with the arrow keys, and gives the focus back on Escape", async () => {
    await openSearch();
    container.querySelector<HTMLElement>(".ui-header-search")!.focus();
    await press("Escape");
    expect(dialog()).toBeNull();
    container.querySelector<HTMLElement>(".ui-header-search")!.focus();
    await press("k", { metaKey: true });
    await type("aino");
    const at = () => document.activeElement!.getAttribute("href") ?? document.activeElement!.tagName;
    const steps = [];
    for (const key of ["ArrowUp", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp"]) { await press(key); steps.push(at()); }
    expect(steps).toEqual(["INPUT", "/admin/customers/c1", "/admin/orders/o1", "/admin/customers/c1", "INPUT"]);
    await press("Escape");
    expect(dialog()).toBeNull();
    expect(document.activeElement?.className).toContain("ui-header-search");
  });
});
