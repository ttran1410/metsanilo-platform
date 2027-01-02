// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
// Like Next, useSearchParams follows pushState, replaceState and Back.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const listeners = new Set<() => void>();
  for (const name of ["pushState", "replaceState"] as const) {
    const original = window.history[name].bind(window.history);
    window.history[name] = (...args) => { original(...args); listeners.forEach((notify) => notify()); };
  }
  const subscribe = (notify: () => void) => { listeners.add(notify); window.addEventListener("popstate", notify); return () => { listeners.delete(notify); window.removeEventListener("popstate", notify); }; };
  return { useRouter: () => router, useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)), usePathname: () => "/admin/products" };
});

import { ProductPage } from "@/app/admin/products/[id]/product-page";
import type { ProductDetail, ProductItem, ProductPackage } from "@/app/admin/products/product-presentation";
import type { ProductWorkspaceCapabilities } from "@/app/admin/products/product-workspace-capabilities";
import { ProductsWorkspace } from "@/app/admin/products/products-workspace";
import { movedProductsUrl, productsRequestPath, PRODUCTS_ADDRESS } from "@/app/admin/products/url-state";
import { parseAdminListAddress } from "@/app/admin/shared/use-admin-list";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { shownText } from "./shown-text";

type Values = Record<string, unknown>;
const everything: ProductWorkspaceCapabilities = { canEditCopy: true, canEditProducts: true, canDeleteProducts: true, canManagePackages: true, canManageMedia: true, canManageSeasons: true, canPlanCapacity: true };
const nothing = Object.fromEntries(Object.keys(everything).map((name) => [name, false])) as ProductWorkspaceCapabilities;
const noUse = { openOrders: 0, orders: 0, harvests: 0, plannedDays: 0, photos: 0, reviews: 0, waitingPlaces: 0, pickingTrips: 0, berryPurchases: 0 };

let container: HTMLDivElement;
let root: Root;
let phone: boolean;
let shop: ProductItem[];
let impact: ProductDetail["impact"];
let peopleWaiting: number | null;
let reads: string[];
let writes: Array<{ request: string; body: Values }>;
/** Answers instead of the server, by "METHOD path after /api/admin/". Used once. `"lost"` saves and then drops the answer. */
let instead: Record<string, Response | "lost" | "offline">;

const pack = (id: string, litres: number, priceCents: number, values: Partial<ProductPackage> = {}): ProductPackage => ({ id, shopId: "s", productId: "blue", labelFi: `${litres} litraa`, labelEn: `${litres} litres`, volumeMl: litres * 1000, priceCents, active: true, sortOrder: litres, isDefault: false, ...values });
const berry = (id: string, nameEn: string, values: Partial<ProductItem> = {}, fields: Partial<ProductItem["product"]> = {}): ProductItem => ({
  product: { id, shopId: "s", code: id.toUpperCase(), slug: id, nameFi: `${nameEn}-fi`, nameEn, descriptionFi: "Teksti", descriptionEn: "Text", availableFrom: "2026-06-01", availableThrough: "2026-08-31", active: true, showOnHomepage: true, showOnReserve: true, offSeasonDisplay: "SHOW", sortOrder: 0, color: "blue", ...fields },
  packages: [pack(`${id}-5`, 5, 4000, { isDefault: true }), pack(`${id}-10`, 10, 7500)], media: [], gaps: [], selling: true,
  sales: { state: "IN_SEASON", windows: [{ assignmentId: "h", startDate: "2026-06-01", endDate: "2026-08-31", status: "ACTIVE" }], datesEditable: false, hiddenOffSeason: false }, ...values,
});
const find = (id: string) => shop.find(({ product }) => product.id === id)!;
/** A colleague saves while this page stays as it is. */
const elsewhere = (values: Partial<ProductItem["product"]>) => { shop = shop.map((item) => item.product.id === "blue" ? { ...item, product: { ...item.product, ...values } } : item); };
const refusal = (code: string, more: Values = {}, status = 409) => Response.json({ code, message: "Refused", ...more }, { status });
const stale = (current: Values, expected: Values = {}) => {
  const changedFields = Object.keys(expected).filter((field) => expected[field] !== current[field]);
  return changedFields.length > 0 ? refusal("STALE_VERSION", { detail: { changedFields, updatedBy: "Maija", updatedAt: "2026-07-01T10:05:00.000Z" } }) : null;
};

function change(method: string, [kind, id, part]: string[], body: Values): Response {
  if (kind === "packages") {
    const item = shop.find(({ packages }) => packages.some((one) => one.id === id))!;
    const refused = stale(item.packages.find((one) => one.id === id)!, body.expected as Values);
    if (refused) return refused;
    if (method === "DELETE") item.packages = item.packages.filter((one) => one.id !== id);
    else item.packages = item.packages.map((one) => body.action === "default" ? { ...one, isDefault: one.id === id } : one.id === id ? { ...one, ...(body.package as Partial<ProductPackage>) } : one);
    return Response.json({ data: {} });
  }
  if (method === "POST" && !id) {
    shop = [...shop, berry("new", String(body.nameEn), { gaps: ["HARVEST", "CAPACITY", "PHOTO"], selling: false })];
    return Response.json({ data: find("new") }, { status: 201 });
  }
  if (!id) return Response.json({ data: { moved: true } });
  const item = find(id);
  if (part === "packages") {
    if (method === "POST") item.packages = [...item.packages, pack("added", 1, 1000, body as Partial<ProductPackage>)];
    else item.packages = (body.packageIds as string[]).map((one, sortOrder) => ({ ...item.packages.find((row) => row.id === one)!, sortOrder }));
    return Response.json({ data: {} });
  }
  if (method === "DELETE") { shop = shop.filter((one) => one !== item); return Response.json({ data: {} }); }
  const refused = stale(item.product, body.expected as Values);
  if (refused) return refused;
  shop = shop.map((one) => one === item ? { ...one, product: { ...one.product, ...(body.action === "active" ? { active: body.active as boolean } : body.product as Values) } } : one);
  return Response.json({ data: find(id) });
}
async function server(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), "http://localhost");
  const path = url.pathname.replace("/api/admin/", "");
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) as Values : {};
  const planned = instead[`${method} ${path}`];
  delete instead[`${method} ${path}`];
  if (method === "GET") reads.push(`${path}${url.search}`); else writes.push({ request: `${method} ${path}`, body });
  if (planned === "offline") throw new TypeError("Failed to fetch");
  if (planned instanceof Response) return planned;
  if (method !== "GET") {
    const answer = change(method, path.split("/"), body);
    if (planned === "lost") throw new TypeError("Failed to fetch");
    return answer;
  }
  if (path === "seasons") return Response.json({ data: [] });
  if (path.endsWith("/seasons") || path === "health") return Response.json({ data: [] });
  const [, id] = path.split("/");
  if (!id) return Response.json({ data: { items: shop, total: shop.length, viewCounts: { all: shop.length, selling: 1, needsWork: 2, archived: 0 } } });
  if (!find(id)) return refusal("NOT_FOUND", {}, 404);
  return Response.json({ data: { ...find(id), impact, peopleWaiting, week: { from: "2026-07-01", to: "2026-07-07", reservedMl: 105_000, leftMl: 735_000 } } satisfies ProductDetail });
}

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(5); });
const render = async (screen: ReactNode) => {
  await act(async () => root.render(createElement("div", null,
    createElement("a", { href: "/admin/orders" }, "Orders"), createElement("h1", { id: "ui-header-heading" }), createElement("div", { id: "ui-header-actions" }), screen, createElement(AdminToastRegion))));
  await settle();
};
async function openList(query = "", capabilities = everything) {
  window.history.replaceState(null, "", `/admin/products${query}`);
  await render(createElement(ProductsWorkspace, { capabilities }));
}
async function openProduct(section = "", capabilities = everything, id = "blue") {
  window.history.replaceState(null, "", `/admin/products/${id}${section && `?section=${section}`}`);
  const products = shop.map(({ product: { id: own, nameFi, nameEn, color } }) => ({ id: own, nameFi, nameEn, color }));
  await render(createElement(ProductPage, { productId: id, products, capabilities, enforced: true, today: "2026-07-01" }));
}
const clean = (text: string | null) => (text ?? "").replace(/[  ]/g, " ");
const text = (selector = "body") => { const element = document.querySelector(selector); return element ? clean(shownText(element)) : ""; };
const control = (label: string) => [...document.querySelectorAll<HTMLElement>("button, a, [role=menuitem]")].findLast((item) => clean(item.getAttribute("aria-label") ?? shownText(item)) === label);
async function press(label: string) {
  const found = control(label);
  expect(found, label).toBeDefined();
  await act(async () => found!.click());
  await settle();
}
/** The field or box with this label, inside `block` when several have it. */
function field(label: string, block = "body") {
  const found = [...document.querySelector(block)!.querySelectorAll("label")].findLast((item) => clean(shownText(item)).startsWith(label));
  const input = found?.htmlFor ? document.getElementById(found.htmlFor) : found?.querySelector("input");
  expect(input, label).toBeTruthy();
  return input as HTMLInputElement;
}
async function type(label: string, value: string, block?: string) {
  const input = field(label, block);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const tick = (label: string) => act(async () => field(label).click());
const errorOf = (label: string, block?: string) => (field(label, block).getAttribute("aria-describedby") ?? "").split(" ").map((id) => clean(document.getElementById(id)?.textContent ?? "")).join(" ").trim();
const menuItems = () => [...document.querySelectorAll("[role=menuitem]")].map((item) => clean(shownText(item)));
const saveState = () => text(".ui-settings-save p");
const FI = '[aria-label="Finnish"]';
const EN = '[aria-label="English"]';

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  phone = false; reads = []; writes = []; instead = {}; impact = { ...noUse }; peopleWaiting = 0;
  shop = [
    berry("blue", "Blueberry"),
    berry("rasp", "Raspberry", { gaps: ["DESCRIPTION_EN"] }, { color: "pink", descriptionEn: "" }),
    berry("straw", "Strawberry", { gaps: ["PACKAGE", "HARVEST", "CAPACITY", "PHOTO"], selling: false, packages: [], sales: { state: "NO_HARVEST", windows: [], datesEditable: false, hiddenOffSeason: false } }, { color: "teal" }),
  ];
  Object.values(router).forEach((mock) => mock.mockReset());
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: phone, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockImplementation(server as typeof fetch);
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

describe("addresses", () => {
  it("asks the server for the view, the season, the search and the page", () => {
    const path = (query: string) => productsRequestPath(parseAdminListAddress(new URLSearchParams(query), PRODUCTS_ADDRESS));
    expect(path("")).toBe("/api/admin/products?view=all&pageSize=25");
    expect(path("view=needs_work&q= blue &seasonId=s-1&page=2&pageSize=50")).toBe("/api/admin/products?view=needs_work&q=blue&seasonId=s-1&page=2&pageSize=50");
    expect(path("view=hidden&seasonId=a b&page=0")).toBe("/api/admin/products?view=all&pageSize=25");
  });

  it("leads the addresses from before to the product, its section or the view", () => {
    expect(movedProductsUrl({ product: "blue", tab: "media" })).toBe("/admin/products/blue?section=photos");
    expect(movedProductsUrl({ product: "a/b", tab: "general", status: "all" })).toBe("/admin/products/a%2Fb");
    expect(movedProductsUrl({ status: "archived", q: "berry" })).toBe("/admin/products?view=archived&q=berry");
    expect(movedProductsUrl({ status: "in_season" })).toBe("/admin/products");
    expect(movedProductsUrl({ view: "needs_work", q: "berry", open: "blue" })).toBeNull();
  });
});

describe("the list", () => {
  it("says what stops the sale first, and what else is missing under it", async () => {
    await openList();
    expect(text(".ui-list-views")).toContain("Needs work2");
    const rows = [...document.querySelectorAll("tbody tr")].map((row) => clean(shownText(row)));
    expect(rows[0]).toContain("Selling5 L 40 €, 10 L 75 €");
    expect(rows[1]).toContain("English text missing");
    expect(rows[2]).toContain("Package missingHarvest missing, Litres missing, Photo missing");
  });

  it("is headed by the name of the Needs work view (#1518)", async () => {
    await openList();
    expect(text("#ui-header-heading")).toBe("Products");
    await openList("?view=needs_work");
    expect(text("#ui-header-heading")).toBe("Needs work");
  });

  it("shows the packages, the week and the gaps beside the list", async () => {
    await openList("?open=rasp");
    expect(text(".ui-list-preview")).toContain("English visitors see no description.");
    expect(text(".ui-list-preview")).toContain("Reserved105 LLeft to sell735 L");
    expect(control("View in shop")!.getAttribute("href")).toBe("/fi/reserve?product=rasp");
  });

  it("links to the shop only where customers find the product (#801)", async () => {
    shop[0].product.showOnReserve = false;
    await openList("?open=blue");
    expect(control("View in shop")!.getAttribute("href")).toBe("/fi");
    await openList("?open=straw");
    expect(control("View in shop")).toBeUndefined();
  });

  it.each([
    ["archived", { active: false }, "This product is archived."],
    ["hidden", { showOnReserve: false, showOnHomepage: false }, "This product is hidden from customers."],
  ])("says why an %s product cannot be viewed in the shop (#801)", async (_state, fields, reason) => {
    Object.assign(shop[1].product, fields);
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    await openList("?open=rasp");
    expect(text(".ui-list-preview")).toContain(`Not in the shop. ${reason}`);
    await press("More actions for Raspberry");
    const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((one) => shownText(one).startsWith("View in shop"))!;
    expect(clean(shownText(item))).toBe(`View in shop${reason}`);
    expect(item.getAttribute("aria-disabled")).toBe("true");
    // The arrow keys reach it, so a screen reader reads the reason.
    expect(item.hasAttribute("disabled")).toBe(false);
    await act(async () => item.click());
    expect(opened).not.toHaveBeenCalled();
    expect(menuItems()).not.toEqual([]);
  });

  it("says where the shop does not show a product out of season, and saves the choice (#1066)", async () => {
    Object.assign(shop[0], { selling: false, gaps: ["HARVEST"], sales: { state: "NO_HARVEST", windows: [], datesEditable: false, hiddenOffSeason: true } });
    shop[0].product.offSeasonDisplay = "HIDE";
    const reason = "It is out of season and hidden until its next harvest.";
    await openList("?open=blue");
    expect(text("tbody tr")).toContain("Hidden, out of season");
    expect(text("tbody tr")).toContain("Harvest missing");
    expect(text(".ui-list-preview")).toContain(`Not in the shop. ${reason}`);
    await openProduct();
    expect(text(".ui-product-sell")).toContain(`Not in the shop. ${reason}`);
    expect(control("View in shop")).toBeUndefined();
    await openProduct("visibility");
    const choice = document.querySelector<HTMLSelectElement>("select[name=offSeasonDisplay]")!;
    expect(choice.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)?.textContent)).toContain(`Customers do not see it now. ${reason}`);
    expect(choice.value).toBe("HIDE");
    await act(async () => { choice.value = "SHOW"; choice.dispatchEvent(new Event("change", { bubbles: true })); });
    await press("Save changes");
    expect(writes.at(-1)!.body).toMatchObject({ product: { offSeasonDisplay: "SHOW" }, expected: { offSeasonDisplay: "HIDE" } });
    // Hidden by its own boxes, the season is not the reason.
    Object.assign(shop[0].product, { showOnReserve: false, showOnHomepage: false });
    await openList("?open=blue");
    expect(text(".ui-list-preview")).toContain("Not in the shop. This product is hidden from customers.");
  });

  it("says that a product without a package is not in the shop", async () => {
    await openList("?open=straw");
    expect(text(".ui-list-preview")).toContain("Not in the shop. Customers can choose no package.");
  });

  it("says on its page that an unfinished product is also hidden", async () => {
    Object.assign(shop[2].product, { showOnReserve: false, showOnHomepage: false });
    shop[2].packages = [pack("straw-5", 5, 4000)];
    await openProduct("", everything, "straw");
    expect(text(".ui-product-sell")).toContain("Not in the shop. This product is hidden from customers.");
  });

  it.each([
    ["Staff orders only", true, "Customers see it on the front page, but only staff can take orders for it."],
    ["Hidden", false, "Customers do not see it. Staff can still take orders for it."],
  ])("says %s for a product that is not on the reservation page, and leads to the setting (#1067)", async (state, showOnHomepage, reason) => {
    Object.assign(shop[0].product, { showOnReserve: false, showOnHomepage });
    shop[0].selling = false;
    await openList();
    expect(text("tbody tr")).toContain(state);
    await openProduct();
    expect(text(".ui-product-sell")).toContain(state);
    expect(text(".ui-product-sell")).toContain(reason);
    expect(text(".ui-product-sell")).not.toContain("On sale");
    await press("Change who can order it");
    expect(window.location.search).toContain("section=visibility");
    const box = document.querySelector<HTMLInputElement>("input[name=showOnReserve]")!;
    expect(document.getElementById(box.getAttribute("aria-describedby")!)!.textContent).toBe("When this is off, only staff can take orders for it.");
    await openProduct("", nothing);
    expect(control("Change who can order it")).toBeUndefined();
  });

  it("says why in the list's preview too, and leads to the setting for staff who may change it (#1067)", async () => {
    const preview = () => text(".ui-list-preview");
    // A screen that stays open keeps what it loaded.
    const openFresh = async (capabilities = everything) => { await render(null); await openList("?open=blue", capabilities); };
    const reason = "Customers see it on the front page, but only staff can take orders for it.";
    Object.assign(shop[0], { selling: false, gaps: ["PHOTO"] });
    shop[0].product.showOnReserve = false;
    await openFresh();
    expect(preview()).toContain(reason);
    expect(control("Change who can order it")!.getAttribute("href")).toBe("/admin/products/blue?section=visibility");
    await openFresh({ ...nothing, canEditCopy: true });
    expect(preview()).toContain(reason);
    expect(control("Change who can order it")).toBeUndefined();
    // On neither page, the preview already says that it is hidden.
    shop[0].product.showOnHomepage = false;
    await openFresh();
    expect(preview()).toContain("Not in the shop. This product is hidden from customers.");
    expect(control("Change who can order it")).toBeDefined();
    // What stops staff too comes first.
    shop[0].product.showOnHomepage = true;
    for (const stop of [{ gaps: ["PACKAGE"] }, { gaps: [], sales: { ...shop[0].sales, state: "PAUSED" } }]) {
      Object.assign(shop[0], stop);
      await openFresh();
      expect(preview()).not.toContain(reason);
    }
  });

  it.each([["UPCOMING", "Staff orders only", true], ["PAUSED", "Paused", false]] as const)("does not promise that a staff-only product sells when its harvest is %s (#1067)", async (state, title, change) => {
    shop[0].product.showOnReserve = false;
    Object.assign(shop[0], { selling: false, sales: { ...shop[0].sales, state } });
    await openProduct();
    expect(text(".ui-product-sell")).toContain(title);
    expect(text(".ui-product-sell")).not.toContain("It sells when");
    expect(Boolean(control("Change who can order it"))).toBe(change);
  });

  it("opens the product page at the section its address names (#1067)", async () => {
    const seen = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    await openProduct("visibility");
    await settle();
    expect(seen.mock.contexts.map((element) => (element as HTMLElement).id)).toEqual(["product-visibility"]);
    expect(document.activeElement?.textContent).toBe("Visibility");
    seen.mockClear();
    await openProduct();
    await settle();
    expect(seen).not.toHaveBeenCalled();
  });

  it("opens the shop from the row menu without access to this page (#801)", async () => {
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    await openList();
    await press("More actions for Raspberry");
    await press("View in shop");
    expect(opened).toHaveBeenCalledExactlyOnceWith("/fi/reserve?product=rasp", "_blank", "noopener");
  });

  it("offers moving only where every product shows", async () => {
    await openList();
    await press("More actions for Blueberry");
    expect(menuItems()).toEqual(["Edit product", "View in shop", "Move up", "Move down", "Archive", "Delete"]);
    await press("Move down");
    expect(writes).toEqual([{ request: "PATCH products", body: { action: "move", productId: "blue", direction: "down" } }]);
    await openList("?view=selling");
    await press("More actions for Blueberry");
    expect(menuItems()).toEqual(["Edit product", "View in shop", "Archive", "Delete"]);
  });

  it("archives at once and offers the way back", async () => {
    await openList();
    await press("More actions for Blueberry");
    await press("Archive");
    expect(find("blue").product.active).toBe(false);
    expect(text(".ui-toast")).toContain("Blueberry archived");
    await press("Bring it back");
    expect(find("blue").product.active).toBe(true);
  });

  it("only shows products to somebody who can change nothing", async () => {
    await openList("", nothing);
    expect(control("New product")).toBeUndefined();
    expect(text()).toContain("You can look, but not change products.");
    await press("More actions for Blueberry");
    expect(menuItems()).toEqual(["Open product", "View in shop"]);
  });

  it("needs both permissions for a new product, because its first package has a price", async () => {
    await openList("", { ...everything, canManagePackages: false });
    expect(control("New product")).toBeUndefined();
  });
});

describe("a new product", () => {
  const fill = async () => {
    await type("Name in Finnish", " Mansikka ");
    await type("Name in English", "Strawberry");
    await type("Package in Finnish", "2,5 litraa");
    await type("Package in English", "2.5 litres");
    await type("Litres", "2,5");
    await type("Price", "24,90");
  };

  it("names every wrong field and moves to the first one", async () => {
    await openList();
    // A phone hides the inner part, so it reads "New" (#1117).
    expect(document.querySelector(".ui-header-new > span > span")?.textContent).toBe(" product");
    await press("New product");
    await fill();
    await type("Name in English", " ");
    await type("Price", "cheap");
    await press("Create product");
    expect(writes).toEqual([]);
    expect(text('[role="dialog"]')).toContain("Fix 2 fields.");
    expect(document.activeElement).toBe(field("Name in English"));
    expect(errorOf("Price")).toContain("Write a price");
  });

  it("is made with its first package in cents and millilitres, and opens its page", async () => {
    await openList();
    await press("New product");
    await fill();
    await press("Create product");
    expect(writes).toEqual([{ request: "POST products", body: { nameFi: "Mansikka", nameEn: "Strawberry", packages: [{ labelFi: "2,5 litraa", labelEn: "2.5 litres", volumeMl: 2500, priceCents: 2490 }] } }]);
    expect(router.push).toHaveBeenCalledWith("/admin/products/new");
  });

  it("shows a refusal of the server at its field, and does not claim to know after a lost answer", async () => {
    await openList();
    await press("New product");
    await fill();
    instead["POST products"] = refusal("VALIDATION_ERROR", { fieldErrors: { "packages.0.volumeMl": "Too much" } }, 422);
    await press("Create product");
    expect(errorOf("Litres")).toContain("Too much");
    instead["POST products"] = "offline";
    await press("Create product");
    expect(text('[role="dialog"]')).toContain("It is not known if the product was created.");
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe("one save button (#726)", () => {
  it("saves the changed fields of all sections, each with what was loaded", async () => {
    await openProduct();
    expect(saveState()).toBe("All changes saved");
    await type("Description", "Sweet ", EN);
    await tick("Green");
    await tick("Show on the front page");
    await type("Code", "blue-2");
    expect(saveState()).toBe("4 changes not saved");
    await press("Save changes");
    expect(writes).toEqual([{ request: "PATCH products/blue", body: {
      action: "update",
      product: { descriptionEn: "Sweet", color: "green", showOnHomepage: false, code: "BLUE-2" },
      expected: { descriptionEn: "Text", color: "blue", showOnHomepage: true, code: "BLUE" },
    } }]);
    expect(saveState()).toBe("All changes saved");
  });

  it("drops a change that goes back to the old value, and all of them with Discard", async () => {
    await openProduct();
    await type("Name", "Bilberry", EN);
    await type("Name", "Blueberry", EN);
    expect(saveState()).toBe("All changes saved");
    await type("Name", "Bilberry", EN);
    await press("Discard");
    expect(field("Name", EN).value).toBe("Blueberry");
    expect(writes).toEqual([]);
  });

  it("does not overwrite a colleague, not even after the page loaded the newer product", async () => {
    await openProduct();
    await type("Name", "Bilberry", EN);
    await type("Name", "Metsämustikka", FI);
    elsewhere({ nameEn: "Wild blueberry" });
    await act(async () => { window.dispatchEvent(new Event("metsanilo:products-updated")); });
    await settle();
    expect(field("Name", EN).value).toBe("Bilberry");
    // Typing on must not take the newer product for what this person began with.
    await type("Name", "Bilberries", EN);
    await press("Save changes");
    expect(writes[0].body.expected).toEqual({ nameEn: "Blueberry", nameFi: "Blueberry-fi" });
    expect(find("blue").product.nameEn).toBe("Wild blueberry");
    expect(text(".ui-settings-banner")).toContain("Maija changed Name in English");

    await press("Load the latest version");
    expect(field("Name", EN).value).toBe("Wild blueberry");
    expect(field("Name", FI).value).toBe("Metsämustikka");
    await press("Save changes");
    expect(find("blue").product).toMatchObject({ nameEn: "Wild blueberry", nameFi: "Metsämustikka" });
  });

  /** The answer comes while React still has to draw what it changes, as in a browser. */
  const answerLater = () => vi.mocked(fetch).mockImplementation(async (...request) => {
    await new Promise((resolve) => { setTimeout(resolve, 1); });
    return server(...request);
  });
  const banner = () => document.querySelector(".ui-settings-banner");

  it("brings a refusal into view and moves the focus to it, also when it says the same again (#952)", async () => {
    await openProduct("visibility");
    answerLater();
    const seen = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    await type("Web name", "mine");
    elsewhere({ slug: "theirs" });
    for (const time of [1, 2]) {
      field("Web name").focus();
      await press("Save changes");
      expect(text(".ui-settings-banner")).toContain("Maija changed Web name");
      expect(document.activeElement).toBe(banner());
      expect(seen.mock.contexts).toEqual(Array(time).fill(banner()));
    }
  });

  it("does the same when the shop does not answer, twice in a row (#952)", async () => {
    await openProduct();
    answerLater();
    await type("Name", "Bilberry", EN);
    for (const request of ["PATCH products/blue", "GET products/blue"]) {
      instead[request] = "offline";
      field("Name", EN).focus();
      await press("Save changes");
      expect(text(".ui-settings-banner")).toContain("It is not known if this was saved.");
      expect(document.activeElement).toBe(banner());
    }
  });

  it("asks what was saved after a lost answer and does not send it twice", async () => {
    await openProduct();
    await type("Name", "Bilberry", EN);
    instead["PATCH products/blue"] = "lost";
    await press("Save changes");
    expect(text(".ui-settings-banner")).toContain("It is not known if this was saved.");
    await press("Save changes");
    expect(writes.filter(({ request }) => request === "PATCH products/blue")).toHaveLength(1);
    expect(saveState()).toBe("All changes saved");
  });

  it("sends nothing wrong, and names the field", async () => {
    await openProduct();
    await type("Name", " ", FI);
    await type("Web name", "two words");
    await press("Save changes");
    expect(writes).toEqual([]);
    expect(text(".ui-settings-banner")).toContain("Fix 2 fields: Name in Finnish, Web name.");
    expect(document.activeElement).toBe(field("Name", FI));
    await type("Web name", "two-words");
    expect(errorOf("Web name")).not.toContain("Use 2 to 80");
  });

  it("copies Finnish only into what is empty", async () => {
    await openProduct("", everything, "rasp");
    await press("Copy Finnish");
    expect(field("Description", EN).value).toBe("Teksti");
    expect(field("Name", EN).value).toBe("Raspberry");
    expect(control("Copy Finnish")).toBeUndefined();
  });
});

describe("what a product still needs", () => {
  it("lists each check and leads to its section", async () => {
    await openProduct("", everything, "straw");
    expect(text(".ui-product-sell")).toContain("Before you can sell2 of 6 done");
    await press("Add: Package with a price");
    expect(window.location.search).toBe("?section=packages");
    expect(text("#product-packages")).toContain("Customers cannot order without one.");
  });

  it("treats a missing text as advice for a product that sells, and leads to the empty field", async () => {
    await openProduct("", everything, "rasp");
    expect(text(".ui-product-sell")).toContain("On sale now");
    expect(text(".ui-product-sell")).toContain("The product also sells without them.");
    await press("Write: English text");
    expect(document.activeElement).toBe(field("Description", EN));
  });

  it("says who uses a colour, and still lets two products share it", async () => {
    await openProduct();
    expect(text(".ui-product-colors")).toContain("PinkUsed by Raspberry");
    await tick("Pink");
    await press("Save changes");
    expect(find("blue").product.color).toBe("pink");
  });
});

describe("packages", () => {
  it("sends only the changed price with the one that was read", async () => {
    await openProduct();
    await press("Edit 10 litres");
    await type("Price", "80");
    await press("Save package");
    expect(writes).toEqual([{ request: "PATCH packages/blue-10", body: { action: "update", package: { priceCents: 8000 }, expected: { priceCents: 7500 } } }]);
    expect(text("#product-packages")).toContain("80 €8 €/L");
  });

  // What the second person typed in the other fields stays (#812). That the server refuses the old price: "never puts an old price back" in products-api.test.ts.
  it("[CAT-05] Two people change the same price: the second sees the first one's price before saving", async () => {
    await openProduct();
    await press("Edit 10 litres");
    await type("Price", "80");
    await type("Package in English", "Big box");
    find("blue").packages = find("blue").packages.map((one) => one.id === "blue-10" ? { ...one, priceCents: 9000 } : one);
    await press("Save package");
    expect(text('[role="dialog"]')).toContain("Maija changed the price");
    expect(field("Price").value).toBe("90");
    expect(field("Package in English").value).toBe("Big box");
    await press("Save package");
    expect(find("blue").packages[1]).toMatchObject({ priceCents: 9000, labelEn: "Big box" });
  });

  it("keeps the first package in use, and offers another one first from its menu (#734)", async () => {
    await openProduct();
    await press("Edit 10 litres");
    // The server ignores a default sent with an edit, so the form must not offer it: this is its only box.
    expect([...document.querySelectorAll("[role=dialog] label:has(input[type=checkbox])")].map((label) => clean(shownText(label)))).toEqual(["Customers can choose it"]);
    await press("Cancel");
    await press("Edit 5 litres");
    expect(field("Customers can choose it").disabled).toBe(true);
    await press("Cancel");
    await press("More actions for 10 litres");
    expect(menuItems()).toEqual(["Offer first", "Move up", "Delete"]);
    await press("Offer first");
    expect(find("blue").packages.map(({ isDefault }) => isDefault)).toEqual([false, true]);
  });

  it("keeps unsaved text while a package is saved", async () => {
    await openProduct();
    await type("Name", "Bilberry", EN);
    await press("More actions for 10 litres");
    await press("Move up");
    expect(writes.at(-1)).toEqual({ request: "PATCH products/blue/packages", body: { packageIds: ["blue-10", "blue-5"] } });
    expect(field("Name", EN).value).toBe("Bilberry");
    expect(saveState()).toBe("1 change not saved");
  });
});

describe("deleting", () => {
  it("offers to archive a product with orders, and deletes nothing", async () => {
    impact = { ...noUse, orders: 12, harvests: 1 };
    await openProduct();
    await press("More actions");
    await press("Delete product");
    expect(text('[role="dialog"], [role="alertdialog"]')).toContain("12 orders and 1 harvest use it. Deleting it would break their history.Archive it instead. Customers no longer see it, the orders stay, and you can bring it back.");
    await press("Archive product");
    expect(writes).toEqual([{ request: "PATCH products/blue", body: { action: "active", active: false } }]);
  });

  it("does not speak of orders when there are none, nor of archiving what is archived", async () => {
    impact = { ...noUse, harvests: 1 };
    await openProduct();
    await press("More actions");
    await press("Delete product");
    expect(text('[role="dialog"], [role="alertdialog"]')).toContain("Archive it instead. Customers no longer see it, and you can bring it back.");
    await press("Keep selling");
    await press("More actions");
    await press("Archive product");
    await press("More actions");
    await press("Delete product");
    expect(text('[role="dialog"], [role="alertdialog"]')).toContain("1 harvest uses it.");
    expect(text('[role="dialog"], [role="alertdialog"]')).not.toContain("Archive it instead");
  });

  it("counts places in line as use, so a product somebody waits for is not deleted (#1195)", async () => {
    impact = { ...noUse, waitingPlaces: 2 };
    await openProduct();
    await press("More actions");
    await press("Delete product");
    expect(text('[role="dialog"], [role="alertdialog"]')).toContain("2 places in line use it. They would be lost.");
  });

  it("counts picking trips as use, so a berry with a trip is only archived (#1189)", async () => {
    impact = { ...noUse, pickingTrips: 1 };
    await openProduct();
    await press("More actions");
    await press("Delete product");
    expect(text('[role="dialog"], [role="alertdialog"]')).toContain("1 picking trip uses it. Deleting it would break its history.");
  });

  it("deletes an unused product after a question and goes back to the list", async () => {
    await openProduct();
    await press("More actions");
    await press("Delete product");
    expect(writes).toEqual([]);
    await press("Delete product");
    expect(writes).toEqual([{ request: "DELETE products/blue", body: {} }]);
    expect(router.replace).toHaveBeenCalledWith("/admin/products");
  });

  it("tells somebody without the right to archive which permission it needs", async () => {
    impact = { ...noUse, reviews: 1 };
    await openProduct("", { ...nothing, canDeleteProducts: true });
    await press("More actions");
    await press("Delete product");
    expect(text('[role="dialog"], [role="alertdialog"]')).toContain("You can archive it with the permission");
    expect(text('[role="dialog"], [role="alertdialog"]')).not.toContain("Archive it instead");
    expect(control("Archive product")).toBeUndefined();
  });
});

describe("archiving a berry that somebody waits for or ordered (#1504)", () => {
  const question = () => text('[role="alertdialog"]');
  const places: Array<[string, () => Promise<void>, string]> = [["the list", openList, "More actions for Blueberry"], ["the berry's page", openProduct, "More actions"]];
  const archive = async (open: () => Promise<void>, menu: string) => {
    await open();
    await press(menu);
    await press(menu === "More actions" ? "Archive product" : "Archive");
  };

  it.each(places)("asks first in %s, with the numbers, and archives only after a yes", async (_, open, menu) => {
    impact = { ...noUse, openOrders: 3, orders: 9, waitingPlaces: 7 };
    peopleWaiting = 2;
    await archive(open, menu);
    expect(question()).toContain("Archive Blueberry?3 open orders go on. 2 people are waiting, and nobody can be asked while it is archived.");
    expect(writes).toEqual([]);
    await press("Keep it");
    expect([question(), writes]).toEqual(["", []]);
    await press(menu);
    await press(menu === "More actions" ? "Archive product" : "Archive");
    await press("Archive product");
    expect(writes).toEqual([{ request: "PATCH products/blue", body: { action: "active", active: false } }]);
    expect(question()).toBe("");
    expect(text(".ui-toast")).toContain("Blueberry archived");
    await press("Bring it back");
    expect(find("blue").product.active).toBe(true);
  });

  it("names only what there is, one or several", async () => {
    impact = { ...noUse, openOrders: 1, orders: 1 };
    await archive(openList, "More actions for Blueberry");
    expect(question()).toContain("1 open order goes on.");
    expect(question()).not.toContain("waiting");
    await press("Keep it");
    impact = { ...noUse, waitingPlaces: 1 };
    peopleWaiting = 1;
    await archive(openList, "More actions for Blueberry");
    expect(question()).toContain("1 person is waiting, and nobody can be asked while it is archived.");
    expect(question()).not.toContain("open order");
  });

  it.each(places)("asks nothing in %s when the orders are finished and the places are in the Archive", async (_, open, menu) => {
    impact = { ...noUse, orders: 9, waitingPlaces: 7 };
    await archive(open, menu);
    expect(question()).toBe("");
    expect(find("blue").product.active).toBe(false);
  });

  it.each(places)("says in %s that the numbers could not be read, and leaves the choice to staff", async (_, open, menu) => {
    await open();
    await press(menu);
    instead["GET products/blue"] = "offline";
    await press(menu === "More actions" ? "Archive product" : "Archive");
    expect(question()).toContain("We could not check the open orders and the waiting list.");
    expect(question()).not.toMatch(/\b0\b/);
    expect(writes).toEqual([]);
    await press("Archive product");
    expect(find("blue").product.active).toBe(false);
  });

  it("says so when somebody may not see the waiting list, instead of taking it for zero", async () => {
    peopleWaiting = null;
    impact = { ...noUse, waitingPlaces: 1 };
    await archive(openList, "More actions for Blueberry");
    expect(question()).toContain("You need the permission “See the waiting list and its phone numbers” to see if people are waiting.");
    expect(writes).toEqual([]);
    await press("Keep it");
    // Without any place in line nobody can be waiting.
    impact = { ...noUse };
    await archive(openList, "More actions for Blueberry");
    expect([question(), find("blue").product.active]).toEqual(["", false]);
  });

  it("moves to the message when the shop refuses after a yes", async () => {
    impact = { ...noUse, openOrders: 1, orders: 1 };
    await archive(openProduct, "More actions");
    instead["PATCH products/blue"] = refusal("FORBIDDEN", {}, 403);
    await press("Archive product");
    expect(question()).toBe("");
    expect(text(".ui-settings-banner")).toContain("Blueberry was not archived.");
    expect(document.activeElement?.className).toBe("ui-settings-banner");
  });

  it("gives the same numbers when a delete is refused and archiving is offered", async () => {
    impact = { ...noUse, openOrders: 3, orders: 9, waitingPlaces: 7 };
    peopleWaiting = 2;
    await openProduct();
    await press("More actions");
    await press("Delete product");
    expect(question()).toContain("3 open orders go on. 2 people are waiting, and nobody can be asked while it is archived.");
    await press("Archive product");
    expect([question(), find("blue").product.active]).toEqual(["", false]);
  });
});

describe("a price of 0 € (#1504)", () => {
  it("is refused at the field before sending, for a new berry, a new size and a changed price", async () => {
    await openList();
    await press("New product");
    for (const [label, value] of [["Name in Finnish", "Mansikka"], ["Name in English", "Strawberry"], ["Package in Finnish", "5 litraa"], ["Package in English", "5 litres"], ["Litres", "5"], ["Price", "0"]]) await type(label, value);
    await press("Create product");
    expect(errorOf("Price")).toContain("The price must be more than 0 €.");
    await openProduct();
    await press("Edit 10 litres");
    await type("Price", "0,00");
    await press("Save package");
    expect(errorOf("Price")).toContain("The price must be more than 0 €.");
    await press("Cancel");
    await press("Add package");
    for (const [label, value] of [["Package in Finnish", "1 litra"], ["Package in English", "1 litre"], ["Litres", "1"], ["Price", "0"]]) await type(label, value);
    await press("Add package");
    expect(errorOf("Price")).toContain("The price must be more than 0 €.");
    expect(writes).toEqual([]);
  });

  it("does not stop a new name for a size that already costs 0 €", async () => {
    find("blue").packages[1].priceCents = 0;
    await openProduct();
    await press("Edit 10 litres");
    await type("Package in English", "Taste");
    await press("Save package");
    expect(writes).toEqual([{ request: "PATCH packages/blue-10", body: { action: "update", package: { labelEn: "Taste" }, expected: { labelEn: "10 litres" } } }]);
  });
});

describe("permissions on the page", () => {
  it("lets a copy editor write texts and read the rest (#603)", async () => {
    await openProduct("", { ...nothing, canEditCopy: true });
    expect(field("Name", EN).disabled).toBe(false);
    expect([field("Code"), field("Show on the front page")].map(({ disabled }) => disabled)).toEqual([true, true]);
    expect(text("#product-visibility")).toContain("you need the permission “Edit product codes, dates and visibility”");
    expect(text("#product-packages")).toContain("you need the permission “Edit packages and prices”");
    expect(text("#product-text")).not.toContain("You can only read this.");
    expect(control("Add package")).toBeUndefined();
    expect(control("More actions")).toBeUndefined();
  });

  it("says once that somebody can change nothing", async () => {
    await openProduct("", nothing);
    expect(text().match(/You can look, but not change products/g)).toHaveLength(1);
    expect(text()).not.toContain("You can only read this.");
    expect(control("Save changes")).toBeUndefined();
    expect([...document.querySelectorAll<HTMLInputElement>("#product-text :is(input, textarea)")].every((input) => input.disabled || input.closest("fieldset")?.disabled)).toBe(true);
  });
});

describe("opening and leaving the page", () => {
  it("tells a missing product from one that did not load, and tries again (#588)", async () => {
    await openProduct("", everything, "gone");
    expect(text("main")).toContain("This product does not exist");
    expect(control("Try again")).toBeUndefined();
    await act(async () => root.unmount());
    root = createRoot(container);
    instead["GET products/blue"] = new Response("<html>502</html>", { status: 502 });
    await openProduct();
    expect(text("main")).toContain("The product did not load");
    expect(text("main")).not.toMatch(/JSON|<html>/);
    await press("Try again");
    expect(field("Name", EN).value).toBe("Blueberry");
  });

  it("keeps the shape of the page while the product loads (#1118)", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    await openProduct();
    const loading = document.querySelector("main [role=status]")!;
    expect(loading.textContent).toBe("Loading the product");
    expect(loading.querySelectorAll("i")).toHaveLength(4);
  });

  it("asks before a link loses changes, and can save on the way", async () => {
    await openProduct();
    await type("Name", "Bilberry", EN);
    await press("Orders");
    expect(text('[role="dialog"]')).toContain("1 change will be lost: Name in English, Bilberry.");
    expect(router.replace).not.toHaveBeenCalled();
    await press("Save and leave");
    expect(find("blue").product.nameEn).toBe("Bilberry");
    expect(router.replace).toHaveBeenCalledWith("/admin/orders");
  });

  it("stays on the page when saving on the way is refused", async () => {
    await openProduct();
    await type("Name", "Bilberry", EN);
    field("Name", EN).focus();
    await press("Orders");
    elsewhere({ nameEn: "Wild blueberry" });
    await press("Save and leave");
    expect(router.replace).not.toHaveBeenCalled();
    expect(text(".ui-settings-banner")).toContain("Maija changed Name in English");
    // The question gives the focus back to the field first.
    expect(document.activeElement).toBe(document.querySelector(".ui-settings-banner"));
    expect(field("Name", EN).value).toBe("Bilberry");
  });

  it("shows one section at a time on a phone and saves changes of another", async () => {
    phone = true;
    await openProduct();
    expect(document.querySelectorAll(".ui-product-card")).toHaveLength(1);
    await type("Name", "Bilberry", EN);
    await press("Visibility");
    expect(document.querySelector("#product-text")).toBeNull();
    await type("Code", "BB");
    await press("Save changes");
    expect(writes[0].body.product).toEqual({ nameEn: "Bilberry", code: "BB" });
  });
});
