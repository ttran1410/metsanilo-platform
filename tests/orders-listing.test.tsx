// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Like Next, useSearchParams follows pushState, replaceState and Back.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (notify: () => void) => { window.addEventListener("popstate", notify); return () => window.removeEventListener("popstate", notify); };
  return {
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
    usePathname: () => "/admin/orders",
  };
});
// Row menus render their items only when opened.
vi.mock("@/app/admin/ui/admin-row-action-menu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/admin/ui/admin-row-action-menu")>()),
  AdminRowActionMenu: ({ items }: { items: { label: string; onClick: () => void }[] }) => createElement("div", null, items.map((item) => createElement("button", { key: item.label, type: "button", onClick: item.onClick }, item.label))),
}));

import * as referenceData from "@/app/admin/shared/reference-data-cache";
import { OrdersListing } from "@/app/admin/orders/list/orders-listing";
import { presetDates } from "@/app/admin/orders/list/orders-url-state";
import { shopToday } from "@/app/admin/shared/shop-location";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { subtractCalendarDays } from "@/lib/format";
import { shownText } from "./shown-text";

type Order = Record<string, unknown> & { id: string; status: string; version: number };
type Payment = { isTest?: boolean; finalTotalCents: number | null; paidCents?: number; refundedCents?: number; outstandingCents?: number | null; paymentStatus?: string };
const order = (id: string, status = "NEW", values: Record<string, unknown> = {}): Order => ({
  id, publicReference: `R-${id}`, status, version: 1, customerName: `Customer ${id}`, mobile: "+358400000000", fulfillmentMethod: "PICKUP", fulfillmentDate: shopToday(), productId: "p1", productNameEn: "Blueberry", volumeMl: 5000,
  itemSubtotalCents: 4000, deliveryFeeCents: 0, finalTotalCents: 4000, paidCents: 0, refundedCents: 0, outstandingCents: 4000, paymentStatus: "UNPAID", orderSource: "WEBSITE", archived: false, createdAt: "2026-12-28T08:00:00.000Z", ...values,
});

let container: HTMLDivElement;
let root: Root;
let orders: Order[];
let refusals: Record<string, Response | Error>;
let steps: Array<{ id: string; body: Record<string, unknown> }>;
let requests: URL[];
let handovers: Array<{ id: string; body: Record<string, unknown> }>;
/** Answers for the next handovers, first to last; without one the handover succeeds. */
let handoverAnswers: Array<Response | Error>;

/** Small on purpose: it knows only search, so a view must ask for the right thing itself. */
async function server(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input), "http://localhost");
  requests.push(url);
  const step = /orders\/([^/]+)\/status$/.exec(url.pathname)?.[1];
  if (step) {
    const body = JSON.parse(String(init!.body));
    steps.push({ id: step, body });
    const refusal = refusals[step];
    if (refusal instanceof Error) throw refusal;
    if (refusal) return refusal;
    orders = orders.map((item) => item.id === step ? { ...item, status: body.status, version: item.version + 1 } : item);
    return Response.json({ data: {} });
  }
  const handed = /orders\/([^/]+)\/handover$/.exec(url.pathname)?.[1];
  if (handed) {
    handovers.push({ id: handed, body: JSON.parse(String(init!.body)) });
    const answer = handoverAnswers.shift();
    if (answer instanceof Error) throw answer;
    if (answer) return answer;
    orders = orders.map((item) => item.id === handed ? { ...item, status: item.fulfillmentMethod === "PICKUP" ? "PICKED_UP" : "DELIVERED", version: item.version + 1 } : item);
    return Response.json({ data: {} });
  }
  if (url.pathname.endsWith("/counts")) { const from = url.searchParams.get("from"); const tomorrow = presetDates("TOMORROW").from; return Response.json({ data: { TODAY: 9, NEEDS_CONFIRMATION: 4, IN_PROGRESS: from === tomorrow ? 6 : 3, READY: 2, DELIVERY: 1, UNPAID: 7, ALL: 40 } }); }
  if (url.pathname.endsWith("/filters")) return Response.json({ data: { seasons: [] } });
  if (url.pathname.endsWith("/order-sources")) return Response.json({ data: [] });
  if (url.pathname !== "/api/admin/orders") return Response.json({ data: { outcomes: [{ id: orders[0]?.id, status: "skipped", reason: "Not finished" }] } });
  const { q, from, status, archived } = Object.fromEntries(url.searchParams);
  const items = orders.filter((item) => (!q || String(item.customerName).includes(q)) && (!from || item.fulfillmentDate === from) && (!status || status.split(",").includes(item.status)) && (!archived || String(item.archived) === archived));
  return Response.json({ data: { items, total: items.length, hasNextPage: false } });
}

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function open(query = "", props: object = {}) {
  window.history.replaceState(null, "", `/admin/orders${query && `?${query}`}`);
  await act(async () => root.render(createElement("div", null,
    createElement("div", { id: "ui-header-actions" }),
    createElement(OrdersListing, { key: query, products: [{ id: "p1", nameFi: "Mustikka", nameEn: "Blueberry", color: "blue" }], canExport: false, canTransition: true, ...props }),
    createElement(AdminToastRegion))));
  await settle();
}
const text = () => shownText(container) ?? "";
const address = () => Object.fromEntries(new URLSearchParams(window.location.search));
const button = (label: string, scope: ParentNode = container) => [...scope.querySelectorAll("button")].find((item) => (item.getAttribute("aria-label") ?? shownText(item)) === label);
async function press(label: string, scope?: ParentNode) {
  const found = button(label, scope);
  expect(found, label).toBeDefined();
  await act(async () => found!.click());
  await settle();
}
const write = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const pick = (id: string) => act(async () => container.querySelector<HTMLInputElement>(`input[aria-label="Select R-${id}"]`)!.click());
async function choose(label: string, value: string) {
  const select = container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
}
const dialog = () => container.querySelector<HTMLElement>("[role=alertdialog], [role=dialog]");
/** Answers how the customer was contacted, which every Confirm asks first (#925). */
const contacted = (way = "Phone") => act(async () => [...dialog()!.querySelectorAll("label")].find((label) => shownText(label) === way)!.querySelector("input")!.click());
const preview = () => container.querySelector<HTMLElement>(".ui-list-preview");
const currentTab = () => container.querySelector(".ui-list-views [aria-current]")?.textContent;
/** The requests for rows. Those for one row only count matches elsewhere or in the archive. */
const lists = () => requests.filter(({ pathname, searchParams }) => pathname === "/api/admin/orders" && searchParams.get("pageSize") !== "1");
const lastList = () => Object.fromEntries(lists().at(-1)!.searchParams);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // The test DOM has no popovers, which the tooltips use.
  Object.assign(HTMLElement.prototype, { showPopover: () => {}, hidePopover: () => {} });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  orders = [];
  refusals = {};
  steps = [];
  requests = [];
  handovers = [];
  handoverAnswers = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(server as typeof fetch);
  for (const write of ["pushState", "replaceState"] as const) {
    const original = window.history[write].bind(window.history);
    vi.spyOn(window.history, write).mockImplementation((...args) => { original(...args); window.dispatchEvent(new Event("popstate")); });
  }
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

describe("views and days", () => {
  it("shows six tabs with their counts, and no Unpaid or money owed without payment access", async () => {
    orders = [order("a", "NEW", { paymentStatus: undefined, outstandingCents: undefined })];
    await open();
    const tabs = () => [...container.querySelectorAll(".ui-list-views button")].map((tab) => tab.textContent);
    expect(tabs()).toEqual(["Today9", "To confirm4", "In progress3", "Ready2", "Unpaid7", "All orders40"]);
    await open("view=UNPAID", { canReadPayments: false });
    expect(tabs()).toHaveLength(5);
    expect(lastList()).not.toHaveProperty("unpaid");
    expect(container.querySelector("thead")!.textContent).toContain("Total");
    expect(text()).not.toMatch(/due|Paid|Unpaid/);
  });

  it("leaves the Today tab for another day, comes back to it, and keeps the day in other tabs", async () => {
    await open();
    await choose("Day", "TOMORROW");
    expect(address()).toEqual({ view: "ALL", preset: "TOMORROW" });
    expect(currentTab()).toBe("All orders40");
    // It is open now, so it stays: only Today is always today (#1168).
    await choose("Day", "TODAY");
    expect(address()).toEqual({ view: "ALL", preset: "TODAY" });
    expect(currentTab()).toBe("All orders40");
    await press("Today9");
    expect(address()).toEqual({});
    await press("Ready2");
    await choose("Day", "");
    expect(address()).toEqual({ view: "READY", preset: "ALL" });
    expect(lastList()).toMatchObject({ status: "READY_STAGE" });
    expect(lastList()).not.toHaveProperty("from");
  });

  it("keeps the chosen day in the tabs of one day, and counts it there (#1019)", async () => {
    const lastCounts = () => Object.fromEntries(requests.filter(({ pathname }) => pathname.endsWith("/counts")).at(-1)!.searchParams);
    const tomorrow = presetDates("TOMORROW");
    const today = { from: shopToday(), to: shopToday() };
    await open();
    expect(lastCounts()).toEqual(today);
    await choose("Day", "TOMORROW");
    expect(lastCounts()).toEqual(tomorrow);
    await press("In progress6");
    expect(address()).toEqual({ view: "IN_PROGRESS", preset: "TOMORROW" });
    expect(lastList()).toMatchObject({ status: "IN_PROGRESS", ...tomorrow });
    await press("Ready2");
    expect(address()).toEqual({ view: "READY", preset: "TOMORROW" });
    await choose("Day", "");
    expect(lastCounts()).toEqual({});

    // To confirm covers every day, so the day is no longer chosen after it.
    await press("To confirm4");
    expect(address()).toEqual({ view: "NEEDS_CONFIRMATION" });
    expect(lastCounts()).toEqual(today);
    await press("In progress3");
    expect(lastList()).toMatchObject({ status: "IN_PROGRESS", ...today });
    await choose("Day", "TOMORROW");
    await press("Today9");
    expect(address()).toEqual({});

    // All orders is every day without anybody choosing one, so the work of today comes after it (#1168).
    await choose("Day", "");
    expect(address()).toEqual({ view: "ALL" });
    expect(lastCounts()).toEqual(today);
    await press("In progress3");
    expect(address()).toEqual({ view: "IN_PROGRESS" });
    expect(lastList()).toMatchObject(today);
  });

  it("keeps the litres out of the part of a berry's label that can be shortened (#992)", async () => {
    orders = [order("a", "NEW", { productNameEn: "Sea buckthorn", volumeMl: 10_000 })];
    await open();
    const label = container.querySelector(".ui-list-table .ui-product")!;
    expect(label.textContent).toBe("Sea buckthorn 10 L");
    expect(label.querySelector(".ui-product-name")?.textContent).toBe("Sea buckthorn");
  });

  it("keeps the sort of a clicked heading in the address, also on the next page, and starts another sort at page one (#989)", async () => {
    orders = Array.from({ length: 30 }, (_, index) => order(String(index)));
    const heading = (label: string) => [...container.querySelectorAll("th")].find((item) => shownText(item) === label)!;
    await open();
    await press("Customer", heading("Customer"));
    expect(address()).toEqual({ sort: "customer" });
    expect(heading("Customer").getAttribute("aria-sort")).toBe("ascending");
    expect(lastList()).toMatchObject({ sort: "customer", direction: "asc", page: "1" });

    await press("Customer", heading("Customer"));
    await press("Next page");
    expect(address()).toEqual({ sort: "-customer", page: "2" });
    expect(heading("Customer").getAttribute("aria-sort")).toBe("descending");
    expect(lastList()).toMatchObject({ sort: "customer", direction: "desc", page: "2" });

    await press("Order", heading("Order"));
    expect(address()).toEqual({ sort: "ref" });
    expect(heading("Customer").hasAttribute("aria-sort")).toBe(false);
    expect(lastList()).toMatchObject({ sort: "ref", direction: "asc", page: "1" });
  });

  it("offers the orders of all days when the search finds nothing here (#931)", async () => {
    orders = [order("later", "NEW", { fulfillmentDate: "2099-01-01", customerName: "Aino" })];
    await open("q=Aino");
    expect(text()).toContain("No order matches “Aino”");
    expect(text()).toContain("1 order matches on another day or in another view.");
    await press("Show it");
    expect(address()).toEqual({ view: "ALL", archive: "ALL", q: "Aino" });
    expect(text()).toContain("R-later");

    await open("q=Nobody");
    expect(text()).toContain("No order matches “Nobody”");
    expect(text()).not.toContain("on another day");
  });
});

describe("all orders and the archive (#1168)", () => {
  const archived = { archived: true };
  const mark = (id: string) => [...container.querySelectorAll("tbody tr")].find((row) => row.textContent!.includes(`R-${id}`))?.textContent?.includes("Archived");

  it("says how many archived orders are hidden, shows them with one press, and marks them", async () => {
    orders = [order("open"), order("old", "PICKED_UP", archived), order("older", "PICKED_UP", archived)];
    await open();
    expect(text()).not.toContain("hidden");
    await press("All orders40");
    expect(address()).toEqual({ view: "ALL" });
    expect(text()).toContain("2 archived orders are hidden.");
    expect(mark("old")).toBeUndefined();
    await press("Show them");
    expect(address()).toEqual({ view: "ALL", archive: "ALL" });
    expect(text()).not.toContain("hidden.");
    expect([mark("open"), mark("old"), mark("older")]).toEqual([false, true, true]);
  });

  it("counts only the archived orders that match the search and filters", async () => {
    orders = [order("open", "READY"), order("old", "PICKED_UP", archived), order("cancelled", "CANCELLED", archived)];
    await open("view=ALL&status=READY,PICKED_UP");
    expect(text()).toContain("1 archived order also matches.");
    await press("Show it");
    expect(address()).toEqual({ view: "ALL", status: "READY,PICKED_UP", archive: "ALL" });
    await open("view=ALL&status=PICKED_UP");
    expect(text()).toContain("1 archived order matches.");
    await open("view=ALL&status=READY,NEW");
    expect(text()).not.toMatch(/archived orders? (also )?match/);
  });

  it("offers archived matches once when the search finds nothing else", async () => {
    orders = [order("old", "PICKED_UP", { ...archived, customerName: "Aino" })];
    await open("view=ALL&q=Aino");
    expect(text()).toContain("No order matches “Aino”");
    expect(text().match(/1 archived order matches\./g)).toHaveLength(1);
    await press("Show it");
    expect(address()).toEqual({ view: "ALL", archive: "ALL", q: "Aino" });
  });

  it("counts the hidden orders again after a change", async () => {
    orders = [order("a", "PICKED_UP"), order("b", "PICKED_UP")];
    await open("view=ALL");
    expect(text()).not.toContain("archived order");
    orders = [orders[0], { ...orders[1], archived: true }];
    await act(async () => { window.dispatchEvent(new Event("metsanilo:orders-refreshed")); });
    await settle();
    expect(text()).toContain("1 archived order is hidden.");
  });

  it("has the archive filter in the row only in All orders", async () => {
    await open("view=ALL");
    expect([...container.querySelectorAll('select[aria-label="Archived orders"] option')].map((option) => option.textContent)).toEqual(["Archived: hidden", "Archived: shown too", "Only archived"]);
    await open();
    expect(container.querySelector('select[aria-label="Archived orders"]')).toBeNull();
    await press("More");
    expect([...dialog()!.querySelectorAll("label")].map((label) => label.textContent)).toContain("Archived orders");
  });

  it("takes orders out of the archive when every selected one is archived", async () => {
    orders = [order("open"), order("old", "PICKED_UP", archived)];
    await open("view=ALL&archive=ALL", { canArchive: true });
    await pick("old");
    expect(button("Take out of archive")).toBeDefined();
    await pick("open");
    expect(button("Take out of archive")).toBeUndefined();
    expect(button("Archive")).toBeDefined();
  });

  it("keeps All orders marked while only the orders that need a person show", async () => {
    await open("view=TRIAGE");
    expect(currentTab()).toBe("All orders40");
    expect(lastList()).toMatchObject({ triage: "true" });
  });

  it("says that the printer prints today when the list covers more days", async () => {
    await open("view=ALL");
    expect(button("Print today's slips")).toBeDefined();
    await open("view=READY&preset=TOMORROW");
    expect(button("Print packing slip")).toBeDefined();
  });
});

describe("several statuses (#1167)", () => {
  const box = (label: string) => [...container.querySelectorAll<HTMLLabelElement>(".ui-list-checks label")].find((item) => item.textContent === label)!.querySelector("input")!;
  const tick = async (label: string) => { await act(async () => box(label).click()); await settle(); };
  const ticked = () => [...container.querySelectorAll<HTMLLabelElement>(".ui-list-checks label:not(.ui-list-checks-group)")].filter((label) => label.querySelector("input")!.checked).map((label) => label.textContent);

  it("lists every ticked status, and stays open while somebody chooses", async () => {
    orders = [order("a", "NEW"), order("b", "CONFIRMED"), order("c", "READY")];
    await open("view=ALL");
    await press("Status");
    await tick("Ready");
    expect(button("Status: Ready")).toBeDefined();
    await tick("New");
    expect(address()).toEqual({ view: "ALL", status: "NEW,READY" });
    expect(lastList()).toMatchObject({ status: "NEW,READY" });
    expect(text()).toContain("1–2 of 2 orders");
    expect(button("Status: 2")!.getAttribute("aria-expanded")).toBe("true");
    await press("Clear", container.querySelector(".ui-list-multi")!);
    expect(address()).toEqual({ view: "ALL" });
    await press("Close", container.querySelector(".ui-list-multi")!);
    expect(container.querySelector(".ui-list-checks")).toBeNull();
    expect(document.activeElement).toBe(button("Status"));
  });

  it("ticks a whole group, and shows a line when only some of it are ticked", async () => {
    await open("view=ALL");
    await press("Status");
    await tick("Handed over");
    expect(address()).toEqual({ view: "ALL", status: "PICKED_UP,DELIVERED" });
    await tick("Delivered");
    expect(address()).toEqual({ view: "ALL", status: "PICKED_UP" });
    expect([box("Handed over").checked, box("Handed over").indeterminate]).toEqual([false, true]);
    await tick("Handed over");
    await tick("Handed over");
    expect(address()).toEqual({ view: "ALL" });
  });

  it("ticks the statuses of an older link with a group", async () => {
    await open("view=TODAY&status=FULFILLED&archive=ALL");
    expect(lastList()).toMatchObject({ status: "FULFILLED" });
    await press("Status: 3");
    expect(ticked()).toEqual(["Picked up", "Delivered", "Refunded"]);
    await tick("Refunded");
    expect(address()).toEqual({ status: "PICKED_UP,DELIVERED", archive: "ALL" });
  });

  it("names the shop's own order source in the preview (#1430)", async () => {
    vi.spyOn(referenceData, "getAdminOrderSources").mockResolvedValue([{ key: "MARKET", labelEn: "Market stall", active: true }] as never);
    orders = [order("market", "NEW", { orderSource: "MARKET" })];
    await open("open=market");
    expect(preview()!.textContent).toContain("Market stall");
  });

  it("closes with Escape and gives the focus back, without closing the open order", async () => {
    orders = [order("a")];
    await open("open=a");
    // Safari leaves the focus on the page after a click.
    for (const focused of [() => box("New"), () => document.body]) {
      await press("Status");
      focused().focus();
      await act(async () => { focused().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      expect(container.querySelector(".ui-list-checks")).toBeNull();
      expect(document.activeElement).toBe(button("Status"));
      expect(preview()).not.toBeNull();
    }
  });

  it("names the statuses when nothing matches", async () => {
    await open("view=ALL&status=NEW,READY");
    expect(text()).toContain("You are looking at All orders, new or ready only.");
  });

  it("has no status filter where the tab is a status", async () => {
    for (const view of ["NEEDS_CONFIRMATION", "IN_PROGRESS", "READY"]) {
      await open(`view=${view}`);
      expect(button("Status"), view).toBeUndefined();
    }
  });

  it("closes on a press or focus outside, not inside", async () => {
    await open("view=ALL");
    const down = (target: Element) => act(async () => { target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    const leave = (to: Element) => act(async () => { box("New").dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: to })); });
    const panel = () => container.querySelector(".ui-list-checks");
    await press("Status");
    await down(box("New"));
    await leave(box("Ready"));
    expect(panel()).not.toBeNull();
    await down(document.body);
    expect(panel()).toBeNull();
    await press("Status");
    await leave(container.querySelector('select[aria-label="Berry"]')!);
    expect(panel()).toBeNull();
  });

  it("has the statuses, the archive line and the mark on a phone (#1167, #1168)", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    orders = [order("open", "READY"), order("old", "PICKED_UP", { archived: true })];
    await open("view=ALL");
    expect(text()).toContain("1 archived order is hidden.");
    await press("Filter");
    expect([...dialog()!.querySelectorAll("option")].map((option) => option.textContent)).toEqual(expect.arrayContaining(["Hidden", "Shown too", "Only archived"]));
    await press("Status: All", dialog()!);
    const ready = [...dialog()!.querySelectorAll<HTMLLabelElement>(".ui-list-checks label")].find((label) => label.textContent === "Ready")!;
    await act(async () => ready.querySelector("input")!.click());
    await settle();
    expect(address()).toEqual({ view: "ALL", status: "READY" });
    expect(button("Status: Ready", dialog()!)!.getAttribute("aria-expanded")).toBe("true");

    await open("view=ALL&archive=ALL");
    expect([...container.querySelectorAll(".ui-list-phone-row")].map((row) => shownText(row)!.includes("Archived"))).toEqual([false, true]);
  });
});

describe("one order", () => {
  it("shows what the order is and takes the next step from the preview", async () => {
    orders = [order("a")];
    await open("open=a");
    for (const fact of ["R-a", "New", "Customer a", "+358 40 000 0000", "Blueberry 5 L", "Pickup, today"]) expect(preview()!.textContent).toContain(fact);
    expect(preview()!.textContent!.replace(/\s/g, " ")).toContain("40 € due");
    await press("Confirm", preview()!);
    await press("Confirm order", dialog()!);
    expect(dialog()!.textContent).toContain("Choose how you contacted Customer.");
    expect(steps).toEqual([]);
    await contacted("WhatsApp");
    await press("Confirm order", dialog()!);
    expect(steps).toEqual([{ id: "a", body: { status: "CONFIRMED", expectedVersion: 1, contactChannel: "WHATSAPP" } }]);
    expect(text()).toContain("Order confirmed");
    expect(button("Start picking", preview()!)).toBeDefined();
  });

  it("marks an order with a message from the customer, and shows the text in the preview (#1156)", async () => {
    orders = [order("a", "NEW", { notes: "I will come at 17.30." }), order("b", "NEW", { notes: "  " }), order("past", "PICKED_UP", { notes: "Sold at the market", historicalEntry: true })];
    await open("open=a");
    const marks = [...container.querySelectorAll('.ui-list-table [role="img"][aria-label="Message from the customer"]')];
    expect(marks.map((mark) => mark.closest("tr")!.textContent!.includes("R-a"))).toEqual([true]);
    expect(shownText(preview()!)).toContain("Message from the customerI will come at 17.30.");
    for (const id of ["b", "past"]) {
      await open(`open=${id}`);
      expect(shownText(preview()!)).toContain(`R-${id}`);
      expect(shownText(preview()!)).not.toMatch(/Message from the customer|Sold at the market/);
    }
  });

  it("says Message in words on a phone (#1156)", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    orders = [order("a", "NEW", { notes: "I will come at 17.30." }), order("b")];
    await open();
    const rows = [...container.querySelectorAll(".ui-list-phone-row")].map((row) => shownText(row));
    expect(rows[0]).toContain("Message from the customer");
    expect(rows[1]).not.toContain("Message");
  });

  it("asks before the berries leave the shop, and says when they are not paid", async () => {
    orders = [order("a", "READY")];
    await open("open=a");
    await press("Hand over", preview()!);
    expect(steps).toEqual([]);
    expect(dialog()!.textContent).toContain("One order is not paid.");
    await press("Hand over", dialog()!);
    expect(steps.map(({ body }) => body.status)).toEqual(["PICKED_UP"]);
  });

  it("says that an order is not paid also without payment access, and names no amount owed (#924)", async () => {
    const hidden = { paidCents: undefined, refundedCents: undefined, outstandingCents: undefined, paymentStatus: undefined };
    const unpaid = (id: string) => order(id, "READY", { ...hidden, handoverUnpaid: true });
    orders = [unpaid("a"), unpaid("b"), order("paid", "READY", hidden)];
    await open("open=a", { canReadPayments: false });
    await press("Hand over", preview()!);
    expect(dialog()!.textContent).toContain("One order is not paid.");
    expect(dialog()!.textContent).not.toMatch(/due|owe|to collect/i);
    await press("Back", dialog()!);
    for (const id of ["a", "b", "paid"]) await pick(id);
    await press("Hand over 3 orders");
    expect(dialog()!.textContent).toContain("2 orders are not paid.");
    await open("open=paid", { canReadPayments: false });
    await press("Hand over", preview()!);
    expect(dialog()!.textContent).not.toContain("not paid");
    // An order that is not in the list comes from the order page's answer.
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).endsWith("/api/admin/orders/away")
      ? Response.json({ data: { order: order("away", "READY", hidden), notes: [], audit: [], handoverUnpaid: true } }) : server(input as string, init));
    await open("open=away", { canReadPayments: false });
    await press("Hand over", preview()!);
    expect(dialog()!.textContent).toContain("One order is not paid.");
  });

  it("warns that an order is for a later day before it leaves the shop, not before other steps (#924)", async () => {
    const tomorrow = subtractCalendarDays(shopToday(), -1);
    orders = [order("a", "READY", { fulfillmentDate: tomorrow }), order("b", "READY", { fulfillmentDate: tomorrow }), order("c", "READY", { fulfillmentDate: subtractCalendarDays(shopToday(), -9) }), order("today", "READY"), order("new", "NEW", { fulfillmentDate: tomorrow }), order("new2", "NEW", { fulfillmentDate: tomorrow })];
    const ask = async (ids: string[], step = `Hand over ${ids.length} orders`) => {
      await open("view=ALL", { key: ids.join() });
      for (const id of ids) await pick(id);
      await press(step);
      return dialog()!.textContent;
    };
    await open("view=ALL&open=a");
    await press("Hand over", preview()!);
    expect(dialog()!.textContent).toContain("This order is for tomorrow.");
    expect(steps).toEqual([]);
    expect(await ask(["a", "today"])).toContain("One order is for tomorrow.");
    expect(await ask(["a", "b", "today"])).toContain("2 orders are for tomorrow.");
    expect(await ask(["a", "b", "c"])).toContain("3 orders are for a later day.");
    await open("view=ALL&open=today");
    await press("Hand over", preview()!);
    expect(dialog()!.textContent).toContain("R-today");
    expect(dialog()!.textContent).not.toContain("Check that");
    expect(await ask(["new", "new2"], "Confirm 2 orders")).not.toContain("Check that");
  });

  it("says why an order has to wait instead of offering a step that would be refused", async () => {
    orders = [order("who", "NEW", { pendingIdentityReview: true }), order("fee", "READY", { fulfillmentMethod: "DELIVERY", deliveryFeeCents: null, finalTotalCents: null, paymentStatus: "PENDING_FEE" })];
    await open("open=who");
    expect(button("Confirm", preview()!)).toBeUndefined();
    expect(preview()!.textContent).toContain("choose who the customer is");
    await open("open=fee");
    expect(button("Send out", preview()!)).toBeUndefined();
    expect(preview()!.textContent).toContain("Set the delivery fee");
  });

  it("explains a refused step in the preview and shows the order as it is now", async () => {
    orders = [order("a")];
    refusals = { a: Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 }) };
    await open("open=a");
    await press("Confirm", preview()!);
    await contacted();
    await press("Confirm order", dialog()!);
    expect(preview()!.querySelector("[role=alert]")!.textContent).toContain("Changed by someone else while you were working.");
    expect(button("Confirm", preview()!)!.getAttribute("aria-disabled")).toBeNull();
  });

  it("lets a person without rights look, but offers no change", async () => {
    orders = [order("a")];
    await open("open=a", { canTransition: false });
    expect(preview()!.textContent).toContain("Customer a");
    expect(container.querySelector("input[type=checkbox]")).toBeNull();
    for (const label of ["Confirm", "Edit order", "Delete for good"]) expect(button(label), label).toBeUndefined();
    expect(text()).toContain("You can look, but not change orders.");
  });

  it.each([["CANCELLED", "Nothing owed"], ["NO_SHOW", "Nothing owed"], ["PICKED_UP", "40 € due"]])("shows what a %s order owes (#718)", async (status, owes) => {
    orders = [order("a", status)];
    await open();
    expect(text().replace(/\s/g, " ")).toContain(owes);
  });

  it.each(["READY", "PICKED_UP"])("names the edit action of a %s order by what can be changed (#455)", async (status) => {
    orders = [order("a", status)];
    await open("", { canUpdate: true });
    expect(button("Edit order") !== undefined).toBe(status === "READY");
    expect(button("Edit details") !== undefined).toBe(status === "PICKED_UP");
  });

  // The server refuses a real order that was ever paid, also when all of it was returned, and never a test order (#1509).
  it.each<[string, Payment, boolean]>([
    ["fee pending, nothing paid", { finalTotalCents: null, outstandingCents: null, paymentStatus: "PENDING_FEE" }, false],
    ["fully refunded", { finalTotalCents: 2500, paidCents: 2500, refundedCents: 2500, outstandingCents: 0, paymentStatus: "REFUNDED" }, true],
    ["a test order that was paid", { finalTotalCents: 2500, paidCents: 2500, outstandingCents: 0, paymentStatus: "PAID", isTest: true }, false],
    ["fee pending with a payment", { finalTotalCents: null, paidCents: 1000, outstandingCents: null, paymentStatus: "PENDING_FEE" }, true],
    ["partly refunded", { finalTotalCents: 2500, paidCents: 2500, refundedCents: 500, outstandingCents: 0, paymentStatus: "PARTIALLY_REFUNDED" }, true],
  ])("deletes only a test order or one that nobody paid: %s", async (_label, payment, kept) => {
    orders = [order("a", "CONFIRMED", payment)];
    await open("", { canDelete: true });
    await press("Delete for good");
    expect(dialog()!.textContent).toContain(kept ? "cannot be deleted" : "for good?");
    expect(button("Delete for good", dialog()!) === undefined).toBe(kept);
  });

  it("deletes from the list only with a reason and the order's number, and keeps both after a refusal (#1120)", async () => {
    orders = [order("a", "CONFIRMED")];
    await open("", { canDelete: true });
    await press("Delete for good");
    const sent: unknown[] = [];
    let refuse = true;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (!String(input).endsWith("/batch-delete")) return server(input as RequestInfo, init);
      sent.push(JSON.parse(String(init!.body)));
      return refuse ? Response.json({ code: "RATE_LIMITED", message: "Try again later." }, { status: 429 }) : Response.json({ data: { outcomes: [{ id: "a", status: "succeeded" }] } });
    });
    const [reason, number] = dialog()!.querySelectorAll("input");
    const send = async () => { await act(async () => { dialog()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
    await send();
    await write(number, "R-b");
    await write(reason, "Test order");
    await send();
    expect(sent).toEqual([]);
    await write(number, "R-a");
    await send();
    expect(sent).toEqual([{ orders: [{ id: "a", publicReference: "R-a" }], reason: "Test order" }]);
    expect(dialog()!.textContent).toContain("Try again later.");
    expect(reason.value).toBe("Test order");
    refuse = false;
    await send();
    expect(dialog()).toBeNull();
    expect(text()).toContain("Deleted 1");
  });
});

describe("payment and handover of one order (#1113)", () => {
  const cashier = { canRecordPayment: true, paymentMethods: ["CASH", "MOBILEPAY"] };
  const plain = (scope: Element) => (shownText(scope) ?? "").replace(/\u00a0/g, " ");
  const panel = () => container.querySelector<HTMLElement>("[role=dialog]");
  const take = (what = "hand over") => [...panel()!.querySelectorAll("button")].find((item) => plain(item) === `Take 40 € and ${what}`);
  async function pay(what?: string) {
    expect(take(what)).toBeDefined();
    await act(async () => take(what)!.click());
    await settle();
  }

  it.each([["the preview", "open=a"], ["the row menu", ""], ["the selection", "selected"]])("takes the money in the same step from %s", async (_from, query) => {
    orders = [order("a", "READY")];
    await open(query, cashier);
    if (query === "selected") await pick("a");
    await press("Hand over", query === "selected" ? container.querySelector(".ui-list-selection")! : query ? preview()! : container.querySelector("tbody")!);
    expect(container.querySelector("[role=alertdialog]")).toBeNull();
    expect(plain(panel()!)).toContain("To collect40 €");
    await act(async () => panel()!.querySelector<HTMLInputElement>('input[value="CASH"]')!.click());
    await pay();
    expect(handovers).toEqual([{ id: "a", body: { expectedVersion: 1, idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/), payment: { amountCents: 4000, method: "CASH" } } }]);
    expect(steps).toEqual([]);
    expect(panel()).toBeNull();
    expect(plain(container)).toContain("40 € recorded. Handed over.");
  });

  it("offers it when a delivery is marked delivered, and only asks when it is sent out", async () => {
    orders = [order("a", "OUT_FOR_DELIVERY", { fulfillmentMethod: "DELIVERY" }), order("b", "READY", { fulfillmentMethod: "DELIVERY" })];
    await open("open=a", cashier);
    await press("Mark delivered", preview()!);
    await pay("mark delivered");
    expect(handovers[0]).toMatchObject({ id: "a", body: { payment: { amountCents: 4000 } } });
    await open("view=ALL&open=b", cashier);
    await press("Send out", preview()!);
    expect(panel()).toBeNull();
    expect(dialog()!.textContent).toContain("One order is not paid.");
  });

  it("still hands over without the money, after asking", async () => {
    orders = [order("a", "READY")];
    await open("open=a", cashier);
    await press("Hand over", preview()!);
    await press("Hand over, pay later", panel()!);
    expect(handovers).toEqual([]);
    await press("Hand over, pay later", panel()!);
    expect(handovers).toEqual([{ id: "a", body: { expectedVersion: 1, idempotencyKey: expect.any(String) } }]);
  });

  it("warns about a later day, and only then", async () => {
    orders = [order("a", "READY", { fulfillmentDate: subtractCalendarDays(shopToday(), -1) }), order("b", "READY")];
    await open("view=ALL&open=a", cashier);
    await press("Hand over", preview()!);
    expect(panel()!.textContent).toContain("This order is for tomorrow.");
    await open("view=ALL&open=b", cashier);
    await press("Hand over", preview()!);
    expect(panel()!.textContent).not.toContain("This order is for");
  });

  it("keeps the present question for paid orders, several orders, no turned-on method and nobody who may record payments", async () => {
    orders = [order("a", "READY"), order("b", "READY"), order("paid", "READY", { paidCents: 4000, outstandingCents: 0, paymentStatus: "PAID" })];
    for (const [id, props] of [["paid", cashier], ["a", { ...cashier, paymentMethods: [] }], ["a", {}]] as const) {
      await open(`view=ALL&open=${id}`, { ...props, key: JSON.stringify([id, props]) });
      await press("Hand over", preview()!);
      expect(panel()).toBeNull();
      expect(dialog()).not.toBeNull();
    }
    await open("view=ALL", cashier);
    for (const id of ["a", "b"]) await pick(id);
    await press("Hand over 2 orders");
    expect(panel()).toBeNull();
    expect(dialog()!.textContent).toContain("2 orders are not paid.");
  });

  it("tries again with the same key after a lost answer", async () => {
    orders = [order("a", "READY")];
    await open("open=a", cashier);
    await press("Hand over", preview()!);
    handoverAnswers = [new TypeError("Failed to fetch")];
    await pay();
    expect(plain(panel()!)).toContain("It is not known whether this was saved.");
    await pay();
    expect(handovers).toHaveLength(2);
    expect(handovers[1]).toEqual(handovers[0]);
    expect(panel()).toBeNull();
  });

  it("goes on with the newest version after somebody else changed the order, also when it left the list", async () => {
    orders = [order("a", "READY")];
    // The small server filters by the literal status, so the view is all orders here.
    await open("view=ALL", cashier);
    await press("Hand over", container.querySelector("tbody")!);
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).endsWith("/api/admin/orders/a")
      ? Response.json({ data: { order: order("a", "READY", { version: 2 }), notes: [], audit: [], paymentSummary: { paidCents: 0, refundedCents: 0, outstandingCents: 4000, status: "UNPAID" } } }) : server(input as string, init));
    handoverAnswers = [Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 })];
    orders = [];
    await pay();
    await settle();
    expect(plain(panel()!)).toContain("Someone else changed this order.");
    await pay();
    expect(handovers.map(({ body }) => body.expectedVersion)).toEqual([1, 2]);
  });

  it("goes on with the newest version of an order that was never in the list", async () => {
    let version = 1;
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).endsWith("/api/admin/orders/away")
      ? Response.json({ data: { order: order("away", "READY", { version }), notes: [], audit: [], paymentSummary: { paidCents: 0, refundedCents: 0, outstandingCents: 4000, status: "UNPAID" } } }) : server(input as string, init));
    await open("open=away", cashier);
    await press("Hand over", preview()!);
    handoverAnswers = [Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 })];
    version = 2;
    await pay();
    await pay();
    expect(handovers.map(({ body }) => body.expectedVersion)).toEqual([1, 2]);
  });
});

describe("several orders", () => {
  it("lists the orders first, then changes them and says so", async () => {
    orders = [order("a"), order("b"), order("c")];
    await open();
    await pick("a");
    await pick("b");
    await press("Confirm 2 orders");
    expect(steps).toEqual([]);
    expect(dialog()!.textContent).toContain("10 L in total, all for today");
    for (const name of ["Customer a", "Customer b"]) expect(dialog()!.textContent).toContain(name);
    expect(dialog()!.textContent).not.toContain("Customer c");
    await press("Confirm 2 orders", dialog()!);
    expect(steps).toEqual([]);
    // One answer for all of them (#925), with the same ways as for one order (#1263).
    expect([...dialog()!.querySelectorAll('[role="radiogroup"] label')].map((label) => label.textContent?.trim())).toEqual(["Phone", "Text message", "WhatsApp", "Facebook"]);
    await contacted("Text message");
    await press("Confirm 2 orders", dialog()!);
    expect(steps.map(({ id, body }) => [id, body.contactChannel])).toEqual([["a", "SMS"], ["b", "SMS"]]);
    expect(text()).toContain("2 orders confirmed");
    expect(container.querySelector(".ui-list-selection")).toBeNull();
  });

  it("names the orders whose customers asked to cancel before several are confirmed, and still confirms them (#1401)", async () => {
    const cancelAskedAt = "2026-12-20T07:50:00.000Z";
    orders = [order("a"), order("b", "NEW", { cancelAskedAt }), order("c", "NEW", { cancelAskedAt })];
    await open();
    for (const id of ["a", "b"]) await pick(id);
    await press("Confirm 2 orders", container.querySelector(".ui-list-selection")!);
    const warning = () => shownText(dialog()!.querySelector(".ui-note")!);
    expect(warning()).toContain("1 of 2 customers asks to cancel. R\u2011b, Customer b.");
    await press("Cancel", dialog()!);
    await pick("c");
    await press("Confirm 3 orders", container.querySelector(".ui-list-selection")!);
    expect(warning()).toContain("2 of 3 customers ask to cancel. R\u2011b, Customer b; R\u2011c, Customer c.");
    await contacted();
    await press("Confirm 3 orders", dialog()!);
    expect(steps.map(({ id }) => id)).toEqual(["a", "b", "c"]);
  });

  it("forgets a selected order that was confirmed while its preview is open (#925)", async () => {
    orders = [order("a"), order("b")];
    await open("open=a");
    await pick("a");
    await press("Confirm", container.querySelector(".ui-list-selection")!);
    await contacted();
    await press("Confirm order", dialog()!);
    expect(steps).toHaveLength(1);
    expect(container.querySelector(".ui-list-selection")).toBeNull();
  });

  it("counts the progress while it runs", async () => {
    orders = [order("a"), order("b")];
    await open();
    await pick("a");
    await pick("b");
    const answers: Array<() => void> = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).endsWith("/status")) await new Promise<void>((done) => { answers.push(done); });
      return server(input as RequestInfo, init);
    });
    await press("Confirm 2 orders");
    await contacted();
    await press("Confirm 2 orders", dialog()!);
    expect(text()).toContain("Confirming 1 of 2");
    await act(async () => answers[0]());
    await settle();
    expect(text()).toContain("Confirming 2 of 2");
    await act(async () => answers[1]());
    await settle();
    expect(text()).not.toContain("Confirming");
  });

  it("goes on after a refusal, names the order and the reason, and keeps it selected", async () => {
    orders = [order("a"), order("b"), order("c")];
    refusals = { b: Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 }) };
    await open();
    for (const id of ["a", "b", "c"]) await pick(id);
    await press("Confirm 3 orders");
    await contacted();
    await press("Confirm 3 orders", dialog()!);
    expect(steps.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    const note = container.querySelector(".ui-orders-result")!;
    expect(note.textContent).toContain("2 confirmed, 1 not. R-b, Customer b: changed by someone else while you were working.");
    expect(note.querySelector("a")!.getAttribute("href")).toBe("/admin/orders/b");
    expect([...container.querySelectorAll<HTMLInputElement>("tbody input:checked")].map((input) => input.getAttribute("aria-label"))).toEqual(["Select R-b"]);
  });

  it("stops when the server is gone, and says which orders were not tried", async () => {
    orders = [order("a"), order("b"), order("c")];
    refusals = { b: new TypeError("Failed to fetch") };
    await open();
    for (const id of ["a", "b", "c"]) await pick(id);
    await press("Confirm 3 orders");
    await contacted();
    await press("Confirm 3 orders", dialog()!);
    expect(steps.map(({ id }) => id)).toEqual(["a", "b"]);
    const note = container.querySelector(".ui-orders-result")!.textContent;
    expect(note).toContain("1 confirmed, 2 not.");
    expect(note).toContain("R-b, Customer b: the server did not answer");
    expect(note).toContain("R-c, Customer c: not tried");
  });

  it("moves only orders with the same next step together, and forgets the selection in another view", async () => {
    orders = [order("a"), order("b", "CONFIRMED")];
    await open();
    await pick("a");
    await pick("b");
    expect(text()).toContain("Select orders with the same next step");
    await press("To confirm4");
    expect(container.querySelector(".ui-list-selection")).toBeNull();
  });

  it("says what the selected orders wait for when none of them can move (#993)", async () => {
    const noFee = { fulfillmentMethod: "DELIVERY", deliveryFeeCents: null, finalTotalCents: null };
    orders = [order("a", "READY", noFee), order("b", "READY", noFee), order("c", "NEW", { pendingIdentityReview: true }), order("d", "CONFIRMED")];
    const selection = () => container.querySelector(".ui-list-selection")!.textContent;
    await open();
    await pick("a");
    expect(selection()).toContain("Set the delivery fee before the order leaves.");
    expect(selection()).not.toContain("same next step");
    await pick("b");
    expect(selection()!.split("Set the delivery fee")).toHaveLength(2);
    await pick("c");
    expect(selection()).toContain("Set the delivery fee before the order leaves. Open the order and choose who the customer is");
    // One that can move: choosing others helps again.
    await pick("d");
    expect(selection()).toContain("Select orders with the same next step");
  });

  it("says that From is after To instead of only finding nothing (#993)", async () => {
    await open("view=ALL&preset=CUSTOM&from=2027-01-05&to=2026-12-29");
    expect(text()).toContain("From is after To. Choose an earlier From or a later To.");
    await open("view=ALL&preset=CUSTOM&from=2026-12-29&to=2026-12-29");
    expect(text()).not.toContain("From is after To");
  });

  it("archives only with orders.archive, and names what was skipped", async () => {
    orders = [order("a")];
    await open("", { canArchive: false });
    await pick("a");
    expect(button("Archive")).toBeUndefined();
    await open("view=ALL", { canArchive: true });
    await pick("a");
    await press("Archive");
    expect(container.querySelector(".ui-orders-result")!.textContent).toContain("Skipped 1. R-a: Not finished");
  });

  it.each<[string, () => Response, string, boolean]>([
    ["the connection is lost", () => { throw new TypeError("Failed to fetch"); }, "It is not known if the order", true],
    ["the server fails", () => Response.json({ code: "INTERNAL_ERROR", message: "Unexpected" }, { status: 500 }), "It is not known if the order", true],
    ["something else answers", () => new Response("<html>Not found</html>", { status: 404 }), "It is not known if the order", true],
    ["the shop refuses", () => Response.json({ code: "FORBIDDEN", message: "Permission required" }, { status: 403 }), "Nothing was changed. Permission required", false],
  ])("says what is known about a bulk archive or delete when %s (#1113)", async (_case, answer, says, reloads) => {
    orders = [order("a")];
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).includes("/batch-") ? answer() : server(input as string, init));
    for (const change of ["Archive", "Delete for good"]) {
      await open("view=ALL", { canArchive: true, canDelete: true, key: change });
      if (change === "Archive") await pick("a");
      const before = lists().length;
      await press(change);
      if (change !== "Archive") {
        const [reason, number] = dialog()!.querySelectorAll("input");
        await write(reason, "Test order");
        await write(number, "R-a");
        await act(async () => { dialog()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
        await settle();
        // The popup keeps what was typed and says it there.
        expect(reason.value).toBe("Test order");
      }
      const result = shownText(change === "Archive" ? container.querySelector(".ui-orders-result")! : dialog()!)!;
      expect(result).toContain(says);
      if (reloads) expect(result).not.toContain("Nothing was changed");
      expect(lists().length - before).toBe(reloads ? 1 : 0);
    }
  });
});

it("does not say that nothing changed when the list cannot load after a bulk archive without an answer (#1113)", async () => {
  orders = [order("a")];
  await open("view=ALL", { canArchive: true });
  await pick("a");
  vi.mocked(fetch).mockRejectedValue(new TypeError("Failed to fetch"));
  await press("Archive");
  expect(text()).toContain("It is not known if the orders were archived.");
  expect(text()).toContain("Orders did not load");
  expect(text()).not.toMatch(/Nothing was (lost|changed)/);
});

describe("keyboard focus after a change (#1015)", () => {
  const five = () => ["a", "b", "c", "d", "e"].map((id) => order(id));
  const row = (id: string) => container.querySelector<HTMLElement>(`[data-row="${id}"]`)!;
  const focused = () => document.activeElement as HTMLElement;
  /** Like a person at a keyboard: the button has the focus when it is pressed. The answers take a moment, as on a real server. */
  async function pressByKey(target: HTMLElement | undefined) {
    expect(target).toBeDefined();
    await act(async () => { target!.focus(); target!.click(); });
    await settle(50);
  }
  beforeEach(() => {
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      await new Promise((done) => setTimeout(done, 10));
      const id = /^\/api\/admin\/orders\/([a-e])$/.exec(String(input))?.[1];
      return id ? Response.json({ data: { order: orders.find((item) => item.id === id), notes: [], audit: [] } }) : server(input as RequestInfo, init);
    });
  });
  async function change(label: string, ...ids: string[]) {
    for (const id of ids) await pick(id);
    await pressByKey(button(label));
    await contacted();
    await pressByKey(button(label, dialog()!));
    await settle(50);
  }

  it("goes to the row now in the place of the changed orders, and to the title when none is left", async () => {
    orders = five();
    await open("view=NEEDS_CONFIRMATION");
    await settle(50);
    await change("Confirm 2 orders", "b", "c");
    expect(focused().dataset.row).toBe("d");
    await change("Confirm 3 orders", "a", "d", "e");
    expect(focused().textContent).toBe(container.querySelector(".ui-list-rows h2")!.textContent);
  });

  it("goes to the first changed order when they stay in the list", async () => {
    orders = five();
    await open();
    await settle(50);
    await change("Confirm 2 orders", "b", "c");
    expect(focused().dataset.row).toBe("b");
  });

  it("stays on the button while the change runs, and when an order was refused", async () => {
    const inBar = () => button("Confirm", container.querySelector(".ui-list-selection")!);
    orders = five();
    refusals = { b: Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 }) };
    await open();
    await settle(50);
    await pick("b");
    await pressByKey(inBar());
    await contacted();
    await act(async () => { button("Confirm order", dialog()!)!.click(); });
    await settle(5);
    expect(text()).toContain("Confirming 1 of 1");
    // A browser takes the focus from a disabled button; happy-dom does not.
    expect(inBar()!.disabled).toBe(false);
    expect(inBar()!.getAttribute("aria-disabled")).toBe("true");
    expect(focused()).toBe(inBar());
    await pressByKey(inBar());
    expect(dialog()).toBeNull();
    await settle(50);
    expect(focused()).toBe(inBar());
  });

  it("goes back to the list when the selection is cleared", async () => {
    orders = five();
    await open();
    await settle(50);
    await pick("c");
    await pressByKey(button("Clear"));
    expect(focused().dataset.row).toBe("c");
  });

  it("stays near the row when its own checkbox leaves with it", async () => {
    orders = five();
    await open("view=NEEDS_CONFIRMATION");
    await settle(50);
    await act(async () => container.querySelector<HTMLElement>('input[aria-label="Select R-c"]')!.focus());
    orders = orders.filter(({ id }) => id !== "c");
    await act(async () => { window.dispatchEvent(new Event("metsanilo:orders-refreshed")); });
    await settle(50);
    expect(focused().dataset.row).toBe("d");
  });

  it("keeps the preview and its focus when the step takes the order out of the view", async () => {
    orders = five();
    await open("view=NEEDS_CONFIRMATION");
    await settle(50);
    await pressByKey(row("d"));
    const before = preview();
    await pressByKey(button("Confirm", preview()!));
    await contacted();
    await pressByKey(button("Confirm order", dialog()!));
    await settle(50);
    expect(row("d")).toBeNull();
    expect(preview()).toBe(before);
    expect(focused()).toBe(button("Start picking", preview()!));
    // The order is not in the list any more, so closing goes to its place.
    await pressByKey(button("Close preview"));
    expect(focused().dataset.row).toBe("e");
  });

  it("goes to the title of the preview when no step is left", async () => {
    orders = [order("a", "READY"), order("b", "READY")];
    await open();
    await settle(50);
    await pressByKey(row("b"));
    await pressByKey(button("Hand over", preview()!));
    await pressByKey(button("Hand over", dialog()!));
    await settle(50);
    expect(button("Hand over", preview()!)).toBeUndefined();
    expect(focused().textContent).toBe("R-b");
    expect(focused().getAttribute("tabindex")).toBe("-1");
    expect(preview()!.contains(focused())).toBe(true);
  });
});

describe("confirmation of a new manual order (#824)", () => {
  const createdOrder = { id: "later", publicReference: "R-LATER", fulfillmentDate: "2027-07-20" };
  const toast = () => container.querySelector(".ui-toast");
  afterEach(async () => { await settle(10_000); });

  it("names and links the order, leaves the view alone, and tells it once", async () => {
    await open("view=UNPAID&method=PICKUP&created=later", { createdOrder });
    expect(toast()!.textContent).toContain("Order R-LATER for 20 Jul 2027 was created.");
    expect(toast()!.querySelector("a")!.getAttribute("href")).toBe("/admin/orders/later");
    expect(address()).toEqual({ view: "UNPAID", method: "PICKUP" });
  });

  it("says nothing when Back restores the page, or about an order of another shop", async () => {
    await open("view=UNPAID", { createdOrder });
    expect(toast()).toBeNull();
    await open("created=someone-elses");
    expect(toast()).toBeNull();
    expect(address()).toEqual({});
  });
});
