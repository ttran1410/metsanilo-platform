// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/admin/reviews",
}));

import { AdminNavigation } from "@/app/admin/navigation";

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
  await act(async () => root.render(createElement(AdminNavigation, { role: "CONTENT_CREATOR", displayName: "Creator", email: null, items })));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
}

const summaryRequests = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/api/admin/navigation-summary"));

describe("header badges follow the permission of each count (#604 B5)", () => {
  it("shows no triage link and requests no summary without orders or notifications access", async () => {
    await renderNavigation([item("reviews", true), item("orders", false), item("notifications", false)]);
    expect(container.querySelector('a[href="/admin/orders?view=TRIAGE"]')).toBeNull();
    expect(summaryRequests()).toHaveLength(0);
  });

  it("shows the triage count to an order reader", async () => {
    await renderNavigation([item("orders", true), item("notifications", false)]);
    expect(container.querySelector('a[href="/admin/orders?view=TRIAGE"]')?.getAttribute("aria-label")).toBe("3 orders needing attention");
    expect(summaryRequests()).toHaveLength(1);
  });
});
