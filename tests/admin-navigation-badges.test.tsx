// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/admin/reviews",
}));

import { AdminNavigation } from "@/app/admin/navigation";
import { AdminConnectionBar } from "@/app/admin/ui/admin-connection-bar";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: { triageCount: 3, unreadCount: 0 } })));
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

const item = (id: string, enabled: boolean) => ({ id, label: id, group: "Work", enabled });

async function renderNavigation(items: ReturnType<typeof item>[]) {
  await act(async () => root.render(createElement(AdminNavigation, { role: "CONTENT_CREATOR", displayName: "Creator", items })));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
}

const summaryRequests = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/api/admin/navigation-summary"));

describe("header badges follow the permission of each count (#604 B5)", () => {
  it("shows no triage link and requests no summary without a module that has a count", async () => {
    await renderNavigation([item("seasons", true), item("products", false), item("orders", false), item("notifications", false)]);
    expect(container.querySelector('a[href="/admin/orders?view=TRIAGE"]')).toBeNull();
    expect(summaryRequests()).toHaveLength(0);
  });

  it("shows the triage count to an order reader", async () => {
    await renderNavigation([item("orders", true), item("notifications", false)]);
    expect(container.querySelector('a[href="/admin/orders?view=TRIAGE"]')?.getAttribute("aria-label")).toBe("3 orders needing attention");
    expect(summaryRequests()).toHaveLength(1);
  });

  it("leaves the triage link out for a person whose dashboard lists these orders (#949)", async () => {
    await renderNavigation([item("orders", true), item("dashboard", true)]);
    expect(container.querySelector('a[href="/admin/orders?view=TRIAGE"]')).toBeNull();
  });
});

it("shows the number of orders needing attention in white (#977)", async () => {
  // The real stylesheet: a general rule for bold text in the admin made the number near-black.
  const style = document.createElement("style");
  style.textContent = readFileSync("src/app/globals.css", "utf8").replace('@import "tailwindcss";', "");
  document.head.append(style);
  container.className = "admin-app";
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ data: { triageCount: 3, unreadCount: 0 } })));
  await renderNavigation([item("orders", true)]);
  const numbers = [...container.querySelectorAll(".admin-header-badge")].map((badge) => [badge.textContent, getComputedStyle(badge).color]);
  style.remove();
  expect(numbers).toEqual([["3", "white"]]);
});

it("has a dot on the bell while something is unread, and says how many to screen readers (#961)", async () => {
  const bell = () => container.querySelector('a[href="/admin/notifications"].ui-header-bell')!;
  let unreadCount = 7;
  vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ data: { triageCount: 0, unreadCount } })));
  await renderNavigation([item("notifications", true)]);
  expect(bell().getAttribute("aria-label")).toBe("Notifications, 7 unread");
  expect(bell().querySelector("i")).not.toBeNull();
  // The page of notifications says so after it marked some as read.
  unreadCount = 0;
  await act(async () => { window.dispatchEvent(new Event("metsanilo:notifications-updated")); await vi.advanceTimersByTimeAsync(1); });
  expect(bell().getAttribute("aria-label")).toBe("Notifications");
  expect(bell().querySelector("i")).toBeNull();
});

describe("connection bar (#942)", () => {
  /** The next summary requests and health checks fail as given; both answer again after `online()`. */
  async function lose(summary: () => Promise<Response>, items = [item("orders", true)]) {
    let online = false;
    vi.mocked(fetch).mockImplementation((url) => online ? Promise.resolve(new Response(JSON.stringify({ data: { triageCount: 0, unreadCount: 0 } }))) : String(url).includes("/api/health") ? Promise.reject(new TypeError("Failed to fetch")) : summary());
    await act(async () => root.render(createElement("div", null, createElement(AdminNavigation, { role: "STAFF", displayName: "Staff", items }), createElement(AdminConnectionBar))));
    return () => { online = true; };
  }
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it.each([
    ["fails", () => Promise.reject(new TypeError("Failed to fetch")), 1],
    ["hangs", () => new Promise<Response>(() => {}), 30_001],
  ])("appears when the menu's request %s, and leaves when the server answers", async (_case, summary, afterMs) => {
    const online = await lose(summary);
    await pass(afterMs);
    expect(container.textContent).toContain("No connection since");
    online();
    await pass(15_000);
    expect(container.textContent).not.toContain("No connection since");
  });

  const healthChecks = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/api/health"));
  const hideTab = (hidden: boolean) => vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);

  it("appears within 30 seconds for a person who reads neither orders nor notifications, and leaves when the server answers (#971)", async () => {
    await act(async () => root.render(createElement("div", null, createElement(AdminNavigation, { role: "CONTENT_CREATOR", displayName: "Creator", items: [item("theme", true)] }), createElement(AdminConnectionBar))));
    await pass(1);
    expect(container.textContent).not.toContain("No connection since");
    const online = await lose(() => Promise.reject(new Error("not requested")), [item("theme", true)]);
    await pass(30_000);
    expect(container.textContent).toContain("No connection since");
    expect(summaryRequests()).toHaveLength(0);
    online();
    await pass(15_000);
    expect(container.textContent).not.toContain("No connection since");
  });

  it("checks nothing extra in a hidden tab, or beside the menu's own request (#971)", async () => {
    await renderNavigation([item("theme", true)]);
    hideTab(true);
    vi.mocked(fetch).mockClear();
    await pass(120_000);
    expect(fetch).not.toHaveBeenCalled();

    hideTab(false);
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ data: { triageCount: 0, unreadCount: 0 } })));
    await renderNavigation([item("orders", true)]);
    await pass(60_000);
    expect(summaryRequests()).toHaveLength(3);
    expect(healthChecks()).toHaveLength(0);
  });
});
