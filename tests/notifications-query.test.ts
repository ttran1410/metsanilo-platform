import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createNotificationsRequestGuard,
  loadNotificationsInbox,
  notificationsInboxUrl,
  type InboxData,
  type InboxFilters,
} from "@/app/admin/notifications/notifications-query";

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

function inbox(id: string, page = 1, unreadCount = 1): InboxData {
  return {
    items: [{
      id,
      category: "NEW_ORDER",
      title: id,
      body: "Notification body",
      orderId: null,
      readAt: null,
      createdAt: "2026-08-23T12:00:00.000Z",
      severity: "STANDARD",
      relatedOrderState: null,
      deepLink: null,
    }],
    page,
    pageSize: 20,
    total: 1,
    unreadCount,
    matchingUnreadCount: unreadCount,
    categories: ["NEW_ORDER"],
  };
}

function createHarness() {
  const guard = createNotificationsRequestGuard();
  const events: string[] = [];
  const publishedCounts: number[] = [];
  const load = (filters: InboxFilters, page = 1) => {
    const request = guard.begin();
    return loadNotificationsInbox({
      filters,
      page,
      signal: request.signal,
      isCurrentRequest: request.isCurrentRequest,
      onLoadingChange: (loading) => events.push(`loading:${loading}`),
      onSuccess: (data) => {
        events.push(`success:${data.items[0]?.id ?? "empty"}`);
        publishedCounts.push(data.unreadCount);
      },
      onError: (message) => events.push(`error:${message}`),
    });
  };
  return { guard, events, load, publishedCounts };
}

function deferredResponse() {
  let resolve!: (response: Response) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Response>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe("notification inbox request loading", () => {
  it("ignores an older delayed filter response that resolves after the newer filter", async () => {
    const older = deferredResponse();
    const newer = deferredResponse();
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => older.promise)
      .mockImplementationOnce(() => newer.promise);
    vi.stubGlobal("fetch", fetchMock);
    const { events, load } = createHarness();

    const oldLoad = load({ state: "UNREAD" });
    const newLoad = load({ state: "READ", category: "NEW_ORDER", severity: "HIGH" });

    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/notifications?state=UNREAD");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/admin/notifications?state=READ&category=NEW_ORDER&severity=HIGH");
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);

    newer.resolve(jsonResponse({ data: inbox("newer-filter") }));
    await newLoad;
    older.resolve(jsonResponse({ data: inbox("older-filter") }));
    await oldLoad;

    expect(events).toEqual(["loading:true", "loading:true", "success:newer-filter", "loading:false"]);
  });

  it("ignores an older delayed search response that resolves after the newer search", async () => {
    const older = deferredResponse();
    const newer = deferredResponse();
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => older.promise)
      .mockImplementationOnce(() => newer.promise);
    vi.stubGlobal("fetch", fetchMock);
    const { events, load } = createHarness();

    const oldLoad = load({ state: "ALL", query: "old" });
    const newLoad = load({ state: "ALL", query: "new" });

    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/notifications?state=ALL&q=old");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/admin/notifications?state=ALL&q=new");

    newer.resolve(jsonResponse({ data: inbox("newer-search") }));
    await newLoad;
    older.resolve(jsonResponse({ data: inbox("older-search") }));
    await oldLoad;

    expect(events).toEqual(["loading:true", "loading:true", "success:newer-search", "loading:false"]);
  });

  it("ignores an older delayed pagination response that resolves after the newer page", async () => {
    const older = deferredResponse();
    const newer = deferredResponse();
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => older.promise)
      .mockImplementationOnce(() => newer.promise);
    vi.stubGlobal("fetch", fetchMock);
    const { events, load } = createHarness();

    const oldLoad = load({ state: "ALL" }, 1);
    const newLoad = load({ state: "ALL" }, 2);

    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/notifications?state=ALL");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/admin/notifications?state=ALL&page=2");

    newer.resolve(jsonResponse({ data: inbox("newer-page", 2) }));
    await newLoad;
    older.resolve(jsonResponse({ data: inbox("older-page", 1) }));
    await oldLoad;

    expect(events).toEqual(["loading:true", "loading:true", "success:newer-page", "loading:false"]);
  });

  it("keeps loading active and ignores stale errors and finally completions", async () => {
    const older = deferredResponse();
    const newer = deferredResponse();
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => older.promise)
      .mockImplementationOnce(() => newer.promise);
    vi.stubGlobal("fetch", fetchMock);
    const { events, load } = createHarness();

    const oldLoad = load({ state: "UNREAD" });
    const newLoad = load({ state: "ALL" });

    older.resolve(jsonResponse({ code: "INTERNAL_ERROR", message: "Old request failed" }, { status: 500 }));
    await oldLoad;
    expect(events).toEqual(["loading:true", "loading:true"]);

    newer.resolve(jsonResponse({ data: inbox("current") }));
    await newLoad;
    expect(events).toEqual(["loading:true", "loading:true", "success:current", "loading:false"]);
  });

  it("preserves a post-mutation refresh while ignoring the earlier in-flight response", async () => {
    const older = deferredResponse();
    const refreshed = deferredResponse();
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => older.promise)
      .mockImplementationOnce(() => refreshed.promise);
    vi.stubGlobal("fetch", fetchMock);
    const { events, load, publishedCounts } = createHarness();
    const filters: InboxFilters = { state: "UNREAD", query: "refund" };

    const oldLoad = load(filters);
    const refreshLoad = load(filters);

    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/notifications?state=UNREAD&q=refund");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/admin/notifications?state=UNREAD&q=refund");

    refreshed.resolve(jsonResponse({ data: inbox("after-mutation", 1, 0) }));
    await refreshLoad;
    older.resolve(jsonResponse({ data: inbox("before-mutation") }));
    await oldLoad;

    expect(events).toEqual(["loading:true", "loading:true", "success:after-mutation", "loading:false"]);
    expect(publishedCounts).toEqual([0]);
  });

  it("reports current failures and clears loading for the latest request", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      code: "FORBIDDEN",
      message: "Missing permission: notifications.read.",
    }, { status: 403 })));
    const { events, load } = createHarness();

    await load({ state: "UNREAD" });

    expect(events).toEqual(["loading:true", "error:Missing permission: notifications.read.", "loading:false"]);
  });

  it("builds the workspace URL from the server-corrected page", () => {
    expect(notificationsInboxUrl({ state: "UNREAD" }, { page: 1 })).toBe("/admin/notifications?state=UNREAD");
    expect(notificationsInboxUrl({ state: "UNREAD", query: "refund" }, { page: 1 })).toBe("/admin/notifications?state=UNREAD&q=refund");
    expect(notificationsInboxUrl({ state: "UNREAD" }, { page: 2 })).toBe("/admin/notifications?state=UNREAD&page=2");
  });

  it("ignores aborted loads without surfacing errors or clearing a newer load", async () => {
    const aborted = deferredResponse();
    const current = deferredResponse();
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => aborted.promise)
      .mockImplementationOnce(() => current.promise);
    vi.stubGlobal("fetch", fetchMock);
    const { events, load } = createHarness();

    const abortedLoad = load({ state: "UNREAD" });
    const currentLoad = load({ state: "READ" });

    aborted.reject(new DOMException("Aborted", "AbortError"));
    await abortedLoad;
    expect(events).toEqual(["loading:true", "loading:true"]);

    current.resolve(jsonResponse({ data: inbox("current-read") }));
    await currentLoad;
    expect(events).toEqual(["loading:true", "loading:true", "success:current-read", "loading:false"]);
  });
});
