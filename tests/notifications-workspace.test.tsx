// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn() }), usePathname: () => "/admin/notifications", useSearchParams: () => new URLSearchParams(window.location.search) }));

import { notificationTime, notificationType, type NotificationItem } from "@/app/admin/notifications/notification-text";
import { NotificationsWorkspace } from "@/app/admin/notifications/notifications-workspace";
import { setShopLocation } from "@/app/admin/shared/shop-location";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { PORI } from "./shop-location-setup";

const order = { publicReference: "R-3191D7C10", customerName: "Aino Laine", status: "NEW" as const, productNameEn: "Blueberry", productNameFi: "Mustikka", volumeMl: 5000 };
const fresh: NotificationItem = { id: "n1", category: "NEW_ORDER", title: "New order", body: "Order R-3191D7C10", relatedOrderState: "AVAILABLE", order, deepLink: "/admin/orders/o1", readAt: null, createdAt: "2026-12-28T09:20:00.000Z" };
const everything = { canReadOrders: true, canReadAvailability: true, canReadReviews: true, canConfirm: true };

let container: HTMLDivElement;
let root: Root;
let items: NotificationItem[];
let calls: Array<{ url: string; method: string; body: unknown }>;
let respond: (url: string, method: string) => Response | Promise<Response> | undefined;
let bell: unknown[];
const hear = (event: Event) => bell.push((event as CustomEvent).detail);

const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, a")].find((element) => element.textContent?.trim() === name);
const click = (element: Element | null | undefined) => act(async () => { element!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
const unread = () => items.filter((item) => !item.readAt && item.relatedOrderState !== "UNAVAILABLE").length;

async function show(props = everything, search = "") {
  window.history.replaceState(null, "", `/admin/notifications${search}`);
  await act(async () => root.render(createElement("div", null, createElement("div", { id: "ui-header-actions" }), createElement("div", { id: "ui-header-back" }), createElement(NotificationsWorkspace, props), createElement(AdminToastRegion))));
  await settle();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  items = [fresh];
  calls = [];
  bell = [];
  respond = () => undefined;
  push.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const own = await respond(url, method);
    if (own) return own;
    if (url.endsWith("/read")) { items = items.map((item) => url.includes(item.id) ? { ...item, readAt: "2026-12-28T10:00:00.000Z" } : item); return Response.json({ data: {} }); }
    if (method === "POST") { const count = unread(); items = items.map((item) => ({ ...item, readAt: item.readAt ?? "2026-12-28T10:00:00.000Z" })); return Response.json({ data: { count } }); }
    const shown = url.includes("state=ALL") ? items : items.filter((item) => !item.readAt);
    return Response.json({ data: { items: shown, page: 1, pageSize: 25, total: shown.length, unreadCount: unread(), matchingUnreadCount: unread(), allCount: items.length, categories: ["NEW_ORDER", "NEW_ORDER_OVERDUE"] } });
  }));
  window.addEventListener("metsanilo:notifications-updated", hear);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  container.addEventListener("click", (event) => event.preventDefault());
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.removeEventListener("metsanilo:notifications-updated", hear);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Notifications (#961)", () => {
  it("asks to choose the customer on a new order that waits for it (#921)", async () => {
    items = [{ ...fresh, order: { ...order, needsCustomer: true } }];
    await show();
    expect(find('[data-row="n1"] strong')!.textContent).toBe("New order, choose the customer");
  });

  it("names the order, the customer and the berry, and a click reads it and leads to the order", async () => {
    await show();
    const row = find('[data-row="n1"]')!;
    expect(row.textContent).toContain("Unread");
    expect(row.textContent).toContain("R-3191D7C10, Aino Laine, blueberry 5 L");
    expect(row.hasAttribute("aria-expanded")).toBe(false);
    await click(row);
    expect(push.mock.calls).toEqual([["/admin/orders/o1"]]);
    expect(calls.at(-1)).toMatchObject({ url: "/api/admin/notifications/n1/read", method: "POST" });
  });

  it("opens the order even when marking it as read fails", async () => {
    respond = (_url, method) => method === "POST" ? Response.json({ message: "No" }, { status: 500 }) : undefined;
    await show();
    await click(find('[data-row="n1"]'));
    expect(push).toHaveBeenCalledWith("/admin/orders/o1");
  });

  it("does not mark a read one again", async () => {
    items = [{ ...fresh, readAt: "2026-12-28T10:00:00.000Z" }];
    await show(everything, "?state=all");
    await click(find('[data-row="n1"]'));
    expect(push).toHaveBeenCalledWith("/admin/orders/o1");
    expect(calls.some(({ method }) => method === "POST")).toBe(false);
  });

  it("says Open and confirm only when the order still waits and the person may confirm it", async () => {
    items = [fresh, { ...fresh, id: "n2", order: { ...order, status: "CONFIRMED" } }];
    await show();
    expect([...document.querySelectorAll("td a")].map((link) => link.textContent)).toEqual(["Open and confirm", "Open"]);
    await act(async () => root.render(null));
    await show({ ...everything, canConfirm: false });
    expect([...document.querySelectorAll("td a")].map((link) => link.textContent)).toEqual(["Open", "Open"]);
  });

  it("opens the waiting list from its alert, which names nobody (#1197)", async () => {
    items = [{ ...fresh, category: "WAITING_LIST_FREE", title: "Litres free for the waiting list", body: "1 person on the waiting list can get bilberry for Fri 1 Jan.", order: null, relatedOrderState: null, deepLink: "/admin/waiting-list" }];
    await show({ ...everything, canReadOrders: false });
    expect([...document.querySelectorAll("td a")].map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["Open", "/admin/waiting-list"]]);
  });

  it("says whether the customer can't come or can't take the delivery (#1221)", async () => {
    items = ["Customer can’t come", "Customer can’t take the delivery"].map((title, index) => ({ ...fresh, id: `n${index}`, category: "CANCEL_ASKED", title }));
    await show();
    expect([...document.querySelectorAll("td strong")].map((name) => name.textContent).filter((name) => name?.startsWith("Customer"))).toEqual(["Customer can’t come", "Customer can’t take the delivery"]);
    expect(notificationType("CANCEL_ASKED")).toBe("Customer asks to cancel");
    // The order still waits to be confirmed, but this alert does not lead to that.
    expect([...document.querySelectorAll("td a")].map((link) => link.textContent)).toEqual(["Open", "Open"]);
  });

  it("opens the inbox from the alert of a new conversation (#1203)", async () => {
    items = [{ ...fresh, category: "NEW_CONVERSATION", title: "New conversation", body: "Somebody wrote in the website chat.", order: null, relatedOrderState: null, deepLink: "/admin/inbox" }];
    await show({ ...everything, canReadOrders: false });
    expect([...document.querySelectorAll("td a")].map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["Open", "/admin/inbox"]]);
  });

  it("keeps a notification whose order is gone as history, without a link and never unread", async () => {
    items = [{ ...fresh, order: null, relatedOrderState: "UNAVAILABLE", deepLink: null }];
    await show(everything, "?state=all");
    const row = find('[data-row="n1"]')!;
    expect(row.textContent).toContain("The order is no longer here.");
    expect(row.textContent).not.toContain("Unread");
    await click(row);
    expect(push).not.toHaveBeenCalled();
    expect(calls.some(({ method }) => method === "POST")).toBe(false);
    expect(document.querySelector("td a, td:last-child button")).toBeNull();
    expect(button("Mark all as read")).toBeUndefined();
  });

  it("shows a person without orders the message, and lets them mark it as read", async () => {
    items = [{ ...fresh, order: null, relatedOrderState: "UNKNOWN", deepLink: null }];
    await show({ ...everything, canReadOrders: false });
    expect(find('[data-row="n1"]')!.textContent).toContain("Order R-3191D7C10");
    await click(button("Mark as read"));
    await settle();
    expect(push).not.toHaveBeenCalled();
    expect(find(".ui-list-state")?.textContent).toContain("You are up to date");
    expect(button("Go to orders")).toBeUndefined();
  });

  it("says when marking one as read failed", async () => {
    items = [{ ...fresh, order: null, relatedOrderState: "UNKNOWN", deepLink: null }];
    respond = (_url, method) => method === "POST" ? Response.json({ message: "No" }, { status: 500 }) : undefined;
    await show({ ...everything, canReadOrders: false });
    await click(button("Mark as read"));
    expect(find("[role=alert]")?.textContent).toContain("still unread");
  });

  it("says how many it marks and that the orders still wait, then that everything is read", async () => {
    items = [fresh, { ...fresh, id: "n2" }];
    await show();
    await click(button("Mark all as read"));
    const dialog = find("[role=dialog]")!;
    expect(dialog.textContent).toContain("Mark 2 notifications as read?");
    expect(dialog.textContent).toContain("The orders still wait for you under “To confirm”.");
    expect(dialog.textContent).not.toContain("match your search");
    expect(calls.some(({ method }) => method === "POST")).toBe(false);
    await act(async () => { dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await settle();
    expect(calls.find(({ method }) => method === "POST")).toEqual({ url: "/api/admin/notifications", method: "POST", body: { action: "mark-filtered-read", filters: { state: "UNREAD" } } });
    expect(find("[role=dialog]")).toBeNull();
    expect(find(".ui-toast")?.textContent).toContain("2 notifications marked as read");
    expect(find(".ui-list-state")?.textContent).toContain("You are up to date");
    expect(button("Mark all as read")).toBeUndefined();
    expect(bell.at(-1)).toBe(0);
  });

  it("marks only what the search leaves, and says so", async () => {
    await show(everything, "?q=aino");
    await click(button("Mark all as read"));
    expect(find("[role=dialog]")!.textContent).toContain("Mark 1 notification as read?");
    expect(find("[role=dialog]")!.textContent).toContain("Only those that match your search and type.");
    await act(async () => { find("[role=dialog] form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await settle();
    expect(calls.find(({ method }) => method === "POST")?.body).toMatchObject({ filters: { state: "UNREAD", query: "aino" } });
  });

  it("does not claim success when marking all fails", async () => {
    respond = (_url, method) => method === "POST" ? Response.json({ message: "No" }, { status: 500 }) : undefined;
    await show();
    await click(button("Mark all as read"));
    await act(async () => { find("[role=dialog] form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await settle();
    expect(find("[role=alert]")?.textContent).toContain("It is not known whether the notifications were marked as read");
    expect(find('[data-row="n1"]')).not.toBeNull();
  });

  it("tells the bell the number only after the list answered", async () => {
    let answer!: (response: Response) => void;
    respond = () => new Promise<Response>((resolve) => { answer = resolve; });
    await show();
    expect(bell).toEqual([]);
    respond = () => undefined;
    await act(async () => answer(Response.json({ data: { items: [fresh], page: 1, pageSize: 25, total: 1, unreadCount: 4, matchingUnreadCount: 4, allCount: 6, categories: [] } })));
    await settle();
    expect(bell).toEqual([4]);
    expect([...document.querySelectorAll(".ui-list-views button")].map((view) => view.textContent)).toEqual(["Unread4", "All6"]);
  });

  it("does not tell the bell anything when the list fails", async () => {
    respond = () => Response.json({ message: "Unavailable" }, { status: 500 });
    await show();
    expect(bell).toEqual([]);
    expect(find("[role=alert]")?.textContent).toContain("Notifications did not load");
  });

  it("shows a new one when the tab is looked at again, as the bell does", async () => {
    items = [];
    await show();
    expect(find(".ui-list-state")?.textContent).toContain("You are up to date");
    items = [fresh];
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(find('[data-row="n1"]')).not.toBeNull();
  });

  it("takes no longer search than the server", async () => {
    await show();
    expect(find('input[type="search"]')?.getAttribute("maxlength")).toBe("120");
  });
});

describe("words for a notification", () => {
  it("gives the time today, else Yesterday, else the day, also across daylight-saving changes", () => {
    const at = (time: string, now: string) => notificationTime(time, new Date(now));
    expect(at("2026-12-28T09:20:00.000Z", "2026-12-28T12:00:00.000Z")).toBe("11.20");
    expect(at("2026-10-25T21:30:00.000Z", "2026-10-26T00:30:00.000Z")).toBe("Yesterday");
    expect(at("2026-03-29T10:00:00.000Z", "2026-03-30T10:00:00.000Z")).toBe("Yesterday");
    expect(at("2026-12-01T10:00:00.000Z", "2026-12-28T10:00:00.000Z")).toBe("1 Dec");
    expect(at("2025-12-01T10:00:00.000Z", "2026-12-28T10:00:00.000Z")).toBe("1 Dec 2025");
  });

  it("uses the shop's timezone, not the browser's", () => {
    const now = new Date("2026-08-23T22:30:00.000Z");
    expect(notificationTime("2026-08-23T10:00:00.000Z", now)).toBe("Yesterday");
    setShopLocation({ ...PORI, timezone: "America/Los_Angeles" });
    expect(notificationTime("2026-08-23T10:00:00.000Z", now)).toBe("03.00");
    setShopLocation(PORI);
  });

  it("writes a type it does not know as words", () => {
    expect(notificationType("NEW_ORDER_OVERDUE")).toBe("Order waiting over 15 minutes");
    expect(notificationType("CAPACITY_LOW")).toBe("Capacity low");
  });
});
