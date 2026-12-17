import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearNavigationReadErrorQuery,
  createNavigationAlertsController,
  loadNavigationAlerts,
  markNavigationAlertsRead,
} from "@/app/admin/navigation-alerts";

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

const alert = {
  id: "notification-1",
  title: "New order",
  body: "Order is waiting for review.",
  createdAt: "2026-08-23T12:00:00.000Z",
  orderId: null,
  relatedOrderState: null,
  deepLink: null,
};

describe("navigation alert loads", () => {
  it("loads recent unread alerts from the scoped endpoint", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: [alert], correlationId: "corr-1" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(loadNavigationAlerts()).resolves.toEqual([alert]);
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/notifications?view=recent&state=UNREAD", {
      cache: "no-store",
      headers: { "x-admin-request-scope": "navigation-alerts" },
    });
  });

  it("surfaces the error envelope for failed alert loads instead of treating them as empty", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({
      code: "FORBIDDEN",
      message: "Permission required: notifications.read",
      correlationId: "corr-1",
    }, { status: 403 })));

    await expect(loadNavigationAlerts()).rejects.toThrow("Permission required: notifications.read");
  });

  it("rejects invalid alert payloads", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ data: { items: [] } })));

    await expect(loadNavigationAlerts()).rejects.toThrow("Could not load alerts. Please try again.");
  });

  it("handles network failures and succeeds on retry", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(jsonResponse({ data: [alert] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(loadNavigationAlerts()).rejects.toThrow("Could not reach the server. Check your connection and try again.");
    await expect(loadNavigationAlerts()).resolves.toEqual([alert]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("navigation alert read mutations", () => {
  it("marks a single alert read only after a successful response", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: { ...alert, readAt: "2026-09-01T08:00:00.000Z" } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(markNavigationAlertsRead(alert.id)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(`/api/admin/notifications/${alert.id}/read`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "read", id: alert.id }),
    });
  });

  it("rejects failed single-alert mutations with the server error and succeeds on retry", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ code: "CONFLICT", message: "Notification changed concurrently" }, { status: 409 }))
      .mockResolvedValueOnce(jsonResponse({ data: { ...alert, readAt: "2026-09-01T08:00:00.000Z" } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(markNavigationAlertsRead(alert.id)).rejects.toThrow("Notification changed concurrently");
    await expect(markNavigationAlertsRead(alert.id)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("marks all unread notifications read, not only the recent alerts", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: { count: 14 } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(markNavigationAlertsRead()).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/notifications", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "mark-filtered-read", filters: { state: "UNREAD" } }),
    });
  });

  it("rejects failed mark-all mutations using the error envelope code and handles network failures", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ code: "INTERNAL_ERROR" }, { status: 500 }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(jsonResponse({ data: { count: 2 } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(markNavigationAlertsRead()).rejects.toThrow("INTERNAL_ERROR");
    await expect(markNavigationAlertsRead()).rejects.toThrow("Could not reach the server. Check your connection and try again.");
    await expect(markNavigationAlertsRead()).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("navigation alert controller", () => {
  it("clears a navigation read error after individual and bulk recovery", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ data: { ...alert, readAt: "2026-09-01T08:00:00.000Z" } }))
      .mockResolvedValueOnce(jsonResponse({ data: [] }))
      .mockResolvedValueOnce(jsonResponse({ data: { count: 1 } }))
      .mockResolvedValueOnce(jsonResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const controller = createNavigationAlertsController();

    expect(await controller.markRead(alert.id)).toBe(true);
    expect(clearNavigationReadErrorQuery("notificationReadError=notification-1&view=orders", "notification-1"))
      .toBe("view=orders");
    expect(clearNavigationReadErrorQuery("notificationReadError=notification-1&view=orders", "notification-2"))
      .toBeNull();

    expect(await controller.markRead()).toBe(true);
    expect(clearNavigationReadErrorQuery("notificationReadError=notification-1&view=orders"))
      .toBe("view=orders");
  });

  it("marks an alert read before navigating to its order", async () => {
    const orderAlert = {
      ...alert,
      orderId: "order-1",
      relatedOrderState: "AVAILABLE" as const,
      deepLink: "/admin/orders/order-1",
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ data: [orderAlert] }))
      .mockResolvedValueOnce(jsonResponse({ data: { ...orderAlert, readAt: "2026-09-01T08:00:00.000Z" } }))
      .mockResolvedValueOnce(jsonResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const events: string[] = [];
    const controller = createNavigationAlertsController();

    await controller.load();
    await controller.openOrder(orderAlert.id, orderAlert.deepLink!, (href) => events.push(`navigate:${href}`), async () => {
      events.push("refresh-summary");
    });

    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method ?? "GET"])).toEqual([
      ["/api/admin/notifications?view=recent&state=UNREAD", "GET"],
      ["/api/admin/notifications/notification-1/read", "POST"],
      ["/api/admin/notifications?view=recent&state=UNREAD", "GET"],
    ]);
    expect(events).toEqual(["refresh-summary", "navigate:/admin/orders/order-1"]);
  });

  it("still navigates after a failed read mutation and retains a retryable error", async () => {
    const orderAlert = {
      ...alert,
      orderId: "order-1",
      relatedOrderState: "AVAILABLE" as const,
      deepLink: "/admin/orders/order-1",
    };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({ data: [orderAlert] }))
      .mockResolvedValueOnce(jsonResponse({ message: "Read failed" }, { status: 500 })));
    const navigated: string[] = [];
    const controller = createNavigationAlertsController();

    await controller.load();
    await controller.openOrder(orderAlert.id, orderAlert.deepLink!, (href) => navigated.push(href));

    expect(navigated).toEqual(["/admin/orders/order-1?notificationReadError=notification-1"]);
    expect(controller.getSnapshot()).toMatchObject({
      alerts: [orderAlert],
      error: null,
    });
  });

  it("keeps a failed mark-all error distinct and retries the bulk action", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ message: "Bulk read failed" }, { status: 500 }))
      .mockResolvedValueOnce(jsonResponse({ data: { count: 3 } }))
      .mockResolvedValueOnce(jsonResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const controller = createNavigationAlertsController();

    expect(await controller.markRead()).toBe(false);
    expect(controller.getSnapshot().error).toEqual({ action: "mark-all", message: "Bulk read failed" });

    expect(await controller.markRead()).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ error: null, alerts: [], markingAll: false });
    expect(fetchMock.mock.calls.slice(0, 2).map(([url, init]) => [url, init?.body])).toEqual([
      ["/api/admin/notifications", JSON.stringify({ action: "mark-filtered-read", filters: { state: "UNREAD" } })],
      ["/api/admin/notifications", JSON.stringify({ action: "mark-filtered-read", filters: { state: "UNREAD" } })],
    ]);
  });

  it("does not let a late load restore alerts after a confirmed mark-read mutation", async () => {
    const secondAlert = { ...alert, id: "notification-2", title: "Second order" };
    const staleReload = deferredResponse();
    const readPost = deferredResponse();
    const reconciledLoad = deferredResponse();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ data: [alert, secondAlert] }))
      .mockReturnValueOnce(staleReload.promise)
      .mockReturnValueOnce(readPost.promise)
      .mockReturnValueOnce(reconciledLoad.promise);
    vi.stubGlobal("fetch", fetchMock);
    const refreshSummary = vi.fn(async () => {});
    const controller = createNavigationAlertsController();

    await controller.load();
    expect(controller.getSnapshot().alerts).toEqual([alert, secondAlert]);

    const reload = controller.load();
    const mutation = controller.markRead(alert.id, refreshSummary);
    readPost.resolve(jsonResponse({ data: { ...alert, readAt: "2026-09-01T08:00:00.000Z" } }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(controller.getSnapshot().alerts).toEqual([secondAlert]);

    staleReload.resolve(jsonResponse({ data: [alert, secondAlert] }));
    await reload;
    expect(controller.getSnapshot().alerts).toEqual([secondAlert]);

    reconciledLoad.resolve(jsonResponse({ data: [secondAlert] }));
    await mutation;
    expect(controller.getSnapshot()).toMatchObject({
      alerts: [secondAlert],
      status: "ready",
      error: null,
      markingAll: false,
    });
    expect(controller.getSnapshot().pendingIds.size).toBe(0);
    expect(refreshSummary).toHaveBeenCalledTimes(1);
  });

  it("preserves confirmed alerts when a read mutation fails and retries successfully", async () => {
    const failedPost = deferredResponse();
    const retryPost = deferredResponse();
    const reconciledLoad = deferredResponse();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ data: [alert] }))
      .mockReturnValueOnce(failedPost.promise)
      .mockReturnValueOnce(retryPost.promise)
      .mockReturnValueOnce(reconciledLoad.promise);
    vi.stubGlobal("fetch", fetchMock);
    const refreshSummary = vi.fn(async () => {});
    const controller = createNavigationAlertsController();

    await controller.load();
    const mutation = controller.markRead(alert.id, refreshSummary);
    failedPost.resolve(jsonResponse({ code: "INTERNAL_ERROR", message: "Could not update notification" }, { status: 500 }));
    await mutation;

    expect(controller.getSnapshot()).toMatchObject({
      alerts: [alert],
      status: "ready",
      error: { action: "read", id: alert.id, message: "Could not update notification" },
    });
    expect(refreshSummary).not.toHaveBeenCalled();

    const retry = controller.markRead(alert.id, refreshSummary);
    retryPost.resolve(jsonResponse({ data: { ...alert, readAt: "2026-09-01T08:00:00.000Z" } }));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    reconciledLoad.resolve(jsonResponse({ data: [] }));
    await retry;

    expect(controller.getSnapshot()).toMatchObject({ alerts: [], status: "ready", error: null });
    expect(refreshSummary).toHaveBeenCalledTimes(1);
  });
});
