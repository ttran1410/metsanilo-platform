// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/admin/reports", useSearchParams: () => new URLSearchParams() }));

import { SearchEverything } from "@/app/admin/search-everything";

const modules = ["customers", "orders", "reviews", "products", "reports"].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), enabled: true }));
const found: Record<string, unknown[]> = {
  customers: [{ id: "c1", name: "Äijälä Matti", mobile: "+358401234567", email: null, metrics: { totalOrders: 6 } }],
  orders: [{ id: "o1", publicReference: "R-1", customerName: "Äijälä Matti", productId: "p1", productNameEn: "Blueberry", volumeMl: 5000, fulfillmentMethod: "PICKUP", status: "NEW", amountDueCents: 4000, itemSubtotalCents: 4000 }],
  reviews: [{ id: "r1", displayName: "Aino Laine", rating: 5, originalText: "Very fresh berries", displayText: null }],
  products: [{ product: { id: "p1", nameEn: "Blueberry", nameFi: "Mustikka", active: true, color: "blue" } }],
};
let container: HTMLDivElement;
let root: Root;
let asked: string[];
let answer: (list: string, q: string) => Response | Promise<Response>;
const onClose = vi.fn();
const listOf = (url: string) => new URL(url, "http://localhost").pathname.split("/").pop()!;

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const input = () => container.querySelector<HTMLInputElement>("input")!;
const headings = () => [...container.querySelectorAll("h2")].map((heading) => heading.textContent);
const links = () => [...container.querySelectorAll<HTMLAnchorElement>(".ui-search-results a")].map((link) => link.getAttribute("href"));
async function type(text: string, wait = 300) {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text); input().dispatchEvent(new Event("input", { bubbles: true })); });
  await pass(wait);
}
const press = (key: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const open = async (items = modules) => { await act(async () => root.render(createElement(SearchEverything, { items, onClose }))); await pass(1); asked.length = 0; };

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
  onClose.mockReset();
  asked = [];
  answer = (list) => Response.json({ data: { items: found[list], total: found[list].length } });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => { const url = String(input); asked.push(url); return answer(listOf(url), new URL(url, "http://localhost").searchParams.get("q") ?? ""); }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  container.addEventListener("click", (event) => event.preventDefault());
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Search everything (#961)", () => {
  it("groups what every list finds, and each result leads to its record", async () => {
    await open();
    await type("0401234567");
    expect(asked.map(listOf)).toEqual(["customers", "orders", "reviews", "products"]);
    expect(asked.every((url) => url.includes("q=0401234567"))).toBe(true);
    expect(headings()).toEqual(["Customers", "Orders", "Reviews", "Products"]);
    expect(links()).toEqual(["/admin/customers/c1", "/admin/orders/o1", "/admin/reviews?status=all&open=r1", "/admin/products/p1"]);
  });

  it("shows what the server found although the typed text is not in it, such as a local phone number", async () => {
    answer = (list) => Response.json({ data: { items: list === "orders" ? found.orders : [], total: list === "orders" ? 1 : 0 } });
    await open();
    await type("0401234567");
    expect(headings()).toEqual(["Orders"]);
    expect(container.textContent).toContain("Äijälä Matti");
  });

  it("says which second name was found (#1175)", async () => {
    answer = (list) => Response.json({ data: { items: list === "customers" ? [{ ...found.customers[0] as object, secondNames: ["Sari Äijälä"] }] : [], total: 1 } });
    await open();
    await type("sari");
    expect(container.textContent).toContain("Also orders: Sari Äijälä");
    await type("matti");
    expect(container.textContent).not.toContain("Also orders");
  });

  it("asks only the lists the person may open", async () => {
    await open(modules.map((item) => ({ ...item, enabled: item.id === "products" || item.id === "reports" })));
    await type("must");
    expect(asked.map(listOf)).toEqual(["products"]);
    expect(headings()).toEqual(["Products"]);
  });

  it("asks nobody for a single letter, and once when typing stops", async () => {
    await open();
    await type("a");
    expect(asked).toEqual([]);
    await type("ai", 100);
    await type("ain", 100);
    await type("aino");
    expect(asked.length).toBe(4);
  });

  it("finds pages by name, and says when nothing matches", async () => {
    answer = () => Response.json({ data: { items: [], total: 0 } });
    await open();
    await type("repo");
    expect(headings()).toEqual(["Pages"]);
    expect(links()).toEqual(["/admin/reports"]);
    await type("zzz");
    expect(container.querySelector(".ui-search-none")?.textContent).toBe("Nothing matches “zzz”.");
  });

  it("links to the whole list when there are more", async () => {
    answer = (list) => Response.json({ data: { items: list === "orders" ? found.orders : [], total: list === "orders" ? 31 : 0 } });
    await open();
    await type("äijälä");
    expect(container.querySelector(".ui-search-all")?.textContent).toBe("See all 31 orders");
    expect(container.querySelector(".ui-search-all")?.getAttribute("href")).toBe("/admin/orders?view=ALL&archive=ALL&q=%C3%A4ij%C3%A4l%C3%A4");
  });

  it("says which list failed, keeps the others and asks again", async () => {
    let broken = true;
    answer = (list) => list === "orders" && broken ? Response.json({ message: "No", correlationId: "search-7f3a" }, { status: 500 }) : Response.json({ data: { items: found[list], total: 1 } });
    await open();
    await type("aino");
    expect(container.querySelector(".ui-search-failed")?.textContent).toContain("Orders did not load.");
    expect(container.querySelector(".ui-search-failed details")?.textContent).toContain("Support ID search-7f3a");
    expect(links()).toContain("/admin/customers/c1");
    broken = false;
    await act(async () => container.querySelector<HTMLButtonElement>(".ui-search-failed > button")!.click());
    await pass(300);
    expect(container.querySelector(".ui-search-failed")).toBeNull();
    expect(links()).toContain("/admin/orders/o1");
  });

  it("does not read a failure out as no results", async () => {
    answer = () => Response.json({ message: "No" }, { status: 500 });
    await open(modules.filter(({ id }) => id !== "reports"));
    await type("aino");
    expect(container.querySelector("[role=status]")?.textContent).toBe("Customers, Orders, Reviews, Products did not load. 0 results");
  });

  it("asks what the list behind \"See all\" shows", async () => {
    await open();
    await type("aino");
    // Orders link to archived ones too, products to those that are not archived.
    expect(new URL(asked[1], "http://localhost").searchParams.has("archived")).toBe(false);
    expect(new URL(asked[3], "http://localhost").searchParams.get("view")).toBe("all");
  });

  it("keeps Tab inside, without a hidden button in the way", async () => {
    await open();
    await type("aino");
    const all = [...container.querySelectorAll<HTMLElement>(".ui-search-results a")];
    expect(container.querySelector(".ui-search-back")).toBeNull();
    all.at(-1)!.focus();
    await press("Tab");
    expect(document.activeElement).toBe(input());
    await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(all.at(-1));
  });

  it("opens the first result with Enter, but never one of the search before", async () => {
    await open();
    await type("aino");
    const first = container.querySelector<HTMLAnchorElement>(".ui-search-results a")!;
    const clicked = vi.spyOn(first, "click");
    input().focus();
    await type("mikko", 0);
    await press("Enter");
    expect(clicked).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await pass(300);
    await press("Enter");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("moves through the results with the arrows and back to the field", async () => {
    await open();
    await type("aino");
    input().focus();
    await press("ArrowDown");
    expect(document.activeElement?.getAttribute("href")).toBe("/admin/customers/c1");
    await press("ArrowDown");
    expect(document.activeElement?.getAttribute("href")).toBe("/admin/orders/o1");
    await press("ArrowUp");
    await press("ArrowUp");
    expect(document.activeElement).toBe(input());
  });
});
