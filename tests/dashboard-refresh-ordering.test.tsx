// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminDashboard } from "@/app/admin/dashboard/dashboard-workspace";
import type { DashboardData } from "@/app/admin/dashboard/dashboard-data";

function dashboard(businessDate: string): DashboardData {
  return {
    businessDate,
    asOf: "2026-08-20T09:42:00.000Z",
    unreadNotifications: 0,
    attentionCount: 0,
    overdueNew: [{ id: "order-1", publicReference: "MN-1", customerName: "Liisa", createdAt: "2026-08-20T09:00:00.000Z", ageMinutes: 42, mobile: null, version: 1 }],
    unconfirmedDeliveryCount: 0,
    funnel: { intake: { count: 1, volumeLitres: 1 }, confirm: { count: 0, volumeLitres: 0 }, packing: { count: 0, volumeLitres: 0 }, ready: { count: 0, volumeLitres: 0 }, done: { count: 0, volumeLitres: 0 } },
    volume: { capacityLitres: 10, reservedLitres: 1, remainingLitres: 9, percentage: 10, pickupVolumeLitres: 1, pickupCrates: 1, deliveryVolumeLitres: 0, deliveryCrates: 0 },
    financials: { grossBookedCents: 1000, collectedCents: 0, outstandingCents: 1000, collectedPercentage: 0, fulfilledSalesCents: 0, fulfilledLitres: 0 },
    lookahead: [],
    attention: [],
    activity: [],
  };
}

const capabilities = { canReadOrders: true, canReadAvailability: true, canReadReports: true, canReadNotifications: true, canTransitionOrders: true };
const ok = (body: unknown) => new Response(JSON.stringify(body));

describe("Dashboard refresh ordering", () => {
  let container: HTMLDivElement;
  let root: Root;
  let pending: { url: string; signal?: AbortSignal | null; resolve: (response: Response) => void; reject: (error: unknown) => void }[];

  beforeEach(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    pending = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((path, init) =>
      new Promise<Response>((resolve, reject) => pending.push({ url: String(path), signal: init?.signal, resolve, reject })));
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(createElement(AdminDashboard, { initialData: dashboard("INITIAL-DAY"), capabilities })));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  async function click(label: string) {
    const button = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent === label);
    await act(async () => button!.click());
  }

  // Request A is a manual refresh; request B is the reload after a successful Quick confirm.
  async function startRefreshThenActionReload() {
    await click("Refresh");
    await click("Quick confirm");
    await act(async () => pending[1].resolve(ok({ data: {} })));
    expect(pending.map((request) => request.url)).toEqual(["/api/admin/dashboard", "/api/admin/orders/order-1/status", "/api/admin/dashboard"]);
    return { a: pending[0], b: pending[2] };
  }

  it("keeps the newer reload's data when an older refresh completes last", async () => {
    const { a, b } = await startRefreshThenActionReload();
    expect(a.signal?.aborted).toBe(true);

    await act(async () => b.resolve(ok({ data: dashboard("NEWER-DAY") })));
    await act(async () => a.resolve(ok({ data: dashboard("OLDER-DAY") })));

    expect(container.textContent).toContain("NEWER-DAY");
    expect(container.textContent).not.toContain("OLDER-DAY");
    expect(container.textContent).not.toContain("Refreshing…");
  });

  it("does not let an older failure show an error or end the newer request's refresh", async () => {
    const { a, b } = await startRefreshThenActionReload();

    await act(async () => a.reject(new DOMException("Aborted", "AbortError")));
    expect(container.textContent).not.toContain("Aborted");
    expect(container.textContent).toContain("Refreshing…");

    await act(async () => b.resolve(ok({ data: dashboard("NEWER-DAY") })));
    expect(container.textContent).toContain("NEWER-DAY");
    expect(container.textContent).not.toContain("Refreshing…");
  });

  it("does not let an older success hide the newer request's error", async () => {
    const { a, b } = await startRefreshThenActionReload();

    await act(async () => b.resolve(new Response(JSON.stringify({ message: "Dashboard store offline" }), { status: 503 })));
    await act(async () => a.resolve(ok({ data: dashboard("OLDER-DAY") })));

    expect(container.textContent).toContain("Dashboard store offline");
    expect(container.textContent).not.toContain("OLDER-DAY");
  });

  it("shows a plain failure message, not the JSON parser's text, when a refresh fails with a non-JSON body", async () => {
    await click("Refresh");

    await act(async () => pending[0].resolve(new Response("Not Found", { status: 404, headers: { "content-type": "text/plain" } })));

    expect(container.textContent).toContain("Dashboard unavailable");
    expect(container.textContent).not.toContain("JSON");
    expect(container.textContent).not.toContain("Refreshing…");
  });

  it("aborts an in-flight refresh when the Dashboard unmounts", async () => {
    await click("Refresh");

    await act(async () => root.unmount());
    root = createRoot(container);

    expect(pending[0].signal?.aborted).toBe(true);
  });
});
