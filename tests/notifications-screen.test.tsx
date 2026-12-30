// @vitest-environment happy-dom
import { act, createElement, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownText } from "./shown-text";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(useSyncExternalStore((listener) => { window.addEventListener("test:address", listener); return () => window.removeEventListener("test:address", listener); }, () => window.location.search)),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => window.location.pathname,
}));

import { NotificationsList, notificationTime } from "@/app/admin/notifications/notifications-list";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";

const item = (id: string, values: Record<string, unknown> = {}) => ({
  id, category: "NEW_ORDER", title: "Stored title", body: "Stored text.", createdAt: "2026-12-28T09:20:00.000Z", readAt: null, relatedOrderState: "AVAILABLE", deepLink: `/admin/orders/${id}`,
  order: { publicReference: `R-${id}`, customerName: "Aino Laine", status: "NEW", productNameEn: "Blueberry", productNameFi: "Mustikka", volumeMl: 5000 }, ...values,
});
const gone = item("gone", { order: null, deepLink: null, relatedOrderState: "UNAVAILABLE" });
const secret = item("secret", { order: null, deepLink: null, relatedOrderState: "UNKNOWN" });

let container: HTMLDivElement;
let root: Root;
let rows: Array<ReturnType<typeof item>>;
let matching: number;
let refuses: boolean;
let phone: boolean;
let asked: string[];
let sent: Array<[string, unknown]>;
const updated = vi.fn();

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.useFakeTimers({ now: new Date("2026-12-28T12:00:00.000Z") });
  rows = [item("o1"), item("o2", { category: "NEW_ORDER_OVERDUE" })];
  matching = 2; refuses = false; phone = false; asked = []; sent = [];
  updated.mockClear();
  window.addEventListener("metsanilo:notifications-updated", updated);
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: phone, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((...args) => { original(...args); window.dispatchEvent(new Event("test:address")); });
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (init?.method === "POST") {
      sent.push([String(input), JSON.parse(String(init.body))]);
      return refuses ? new Response(null, { status: 500 }) : Response.json({ data: { count: matching } });
    }
    asked.push(String(input));
    return Response.json({ data: { items: rows, total: rows.length, page: 1, unreadCount: 2, allCount: 6, matchingUnreadCount: matching } });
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
  window.removeEventListener("metsanilo:notifications-updated", updated);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
async function show(address = "", { canConfirm = true, orders = true } = {}) {
  window.history.replaceState(null, "", `/admin/notifications${address}`);
  await act(async () => root.render(createElement("div", null, createElement("div", { id: "ui-header-actions" }), createElement(NotificationsList, { canConfirm, moduleAccess: { orders } }), createElement(AdminToastRegion))));
  await settle();
}
const text = () => (shownText(container) ?? "").replaceAll(" ", " ");
const button = (name: string) => [...container.querySelectorAll("button")].find((element) => (element.getAttribute("aria-label") ?? shownText(element)) === name);
const click = async (element: HTMLElement | null | undefined) => { await act(async () => element!.click()); await settle(); };
const row = (id: string) => container.querySelector<HTMLElement>(`a[data-row="${id}"]`);

describe("notifications (#961)", () => {
  it("says the order, the customer and the berry, and leads to the order", async () => {
    await show();
    expect(asked).toEqual(["/api/admin/notifications?state=UNREAD&page=1&pageSize=25"]);
    expect(text()).toContain("New order, not readR-o1, Aino Laine, blueberry 5 L");
    expect(text()).toContain("Order waiting over 15 minutes");
    expect(row("o1")?.getAttribute("href")).toBe("/admin/orders/o1");
    expect(text()).toContain("Unread2All6");
    expect(text()).toContain("Open and confirm");
  });

  it("marks one as read when it is opened, also with a click beside the text, but not one that was read", async () => {
    rows = [item("o1"), item("o2", { readAt: "2026-12-28T10:00:00.000Z" })];
    await show("?state=ALL");
    await click(row("o2"));
    expect(sent).toEqual([]);
    await click(row("o1")!.closest("tr")!.querySelector<HTMLElement>("td:nth-child(2)"));
    expect(sent).toEqual([["/api/admin/notifications/o1/read", {}]]);
    expect(updated).toHaveBeenCalledTimes(1);
  });

  it("only opens an order for a person who may not confirm it", async () => {
    await show("", { canConfirm: false });
    expect(text()).toContain("Open");
    expect(text()).not.toContain("confirm");
  });

  it("does not lead anywhere from a deleted order or without access to orders, and lets the second be marked", async () => {
    rows = [gone, secret];
    await show("?state=ALL", { orders: false });
    expect(container.querySelector("tbody a")).toBeNull();
    expect(text()).toContain("New orderStored text. The order was deleted.");
    expect([...container.querySelectorAll("tbody button")].map(shownText)).toEqual(["Mark as read"]);
    await click(button("Mark as read"));
    expect(sent).toEqual([["/api/admin/notifications/secret/read", {}]]);
  });

  it("asks with the number before it marks all, and marks what the search and filter show", async () => {
    matching = 3;
    await show("?q=%20aino&category=NEW_ORDER");
    await click(button("Mark all as read"));
    const question = container.querySelector('[role="alertdialog"]');
    expect(shownText(question!)).toContain("Mark 3 notifications as read?The orders still wait for you under “To confirm”.");
    expect(sent).toEqual([]);
    await click(button("Mark as read"));
    expect(sent).toEqual([["/api/admin/notifications", { action: "mark-filtered-read", filters: { state: "UNREAD", category: "NEW_ORDER", query: "aino" } }]]);
    expect(asked.at(-1)).toBe("/api/admin/notifications?state=UNREAD&category=NEW_ORDER&q=aino&page=1&pageSize=25");
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
    expect(text()).toContain("3 notifications marked as read");
    expect(updated).toHaveBeenCalledTimes(1);
  });

  it("says so when nothing was marked, and keeps the number on the bell", async () => {
    refuses = true;
    await show();
    await click(button("Mark all as read"));
    await click(button("Mark as read"));
    expect(text()).toContain("Not marked as read.");
    expect(updated).not.toHaveBeenCalled();
  });

  it("is up to date without unread ones, and then has nothing to mark", async () => {
    rows = []; matching = 0;
    await show();
    expect(text()).toContain("You are up to date");
    expect(button("Mark all as read")).toBeUndefined();
  });

  it("opens the order with a tap on the row on a phone", async () => {
    phone = true;
    await show();
    const link = container.querySelector<HTMLAnchorElement>('.ui-list-phone-row[href="/admin/orders/o1"]');
    expect(link?.textContent?.replaceAll(" ", " ")).toContain("Aino Laine, blueberry 5 L");
    await click(link);
    expect(sent).toEqual([["/api/admin/notifications/o1/read", {}]]);
  });
});

it.each([
  ["today, by the shop's clock", "2026-12-27T22:05:00.000Z", "00.05"],
  ["yesterday", "2026-12-27T21:55:00.000Z", "Yesterday"],
  ["earlier", "2026-12-26T10:00:00.000Z", "26 Dec"],
])("gives the time of a notification from %s", (_name, at, shown) => {
  expect(notificationTime(at)).toBe(shown);
});
