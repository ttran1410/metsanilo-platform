import { afterEach, describe, expect, it, vi } from "vitest";
import type { InboxData, NotificationItem } from "@/app/admin/notifications/notifications-query";
import { mutateNotificationReadState } from "@/app/admin/notifications/notifications-read-state";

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

const unreadItem: NotificationItem = {
  id: "notification-1",
  category: "NEW_ORDER",
  title: "New order",
  body: "Order is waiting for review.",
  orderId: null,
  readAt: null,
  createdAt: "2026-08-23T12:00:00.000Z",
  severity: "STANDARD",
  relatedOrderState: null,
  deepLink: null,
};

function inbox(items: NotificationItem[]): InboxData {
  return {
    items,
    page: 1,
    pageSize: 20,
    total: items.length,
    unreadCount: items.filter((item) => !item.readAt).length,
    matchingUnreadCount: items.filter((item) => !item.readAt).length,
    categories: ["NEW_ORDER"],
  };
}

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe("notification read-state mutations", () => {
  it("does not roll back a failed read mutation over a newer notification list load", async () => {
    const initialData = inbox([unreadItem]);
    let data = initialData;
    let listRevision = 0;
    const onError = vi.fn();
    const post = deferredResponse();
    vi.stubGlobal("fetch", vi.fn(() => post.promise));

    const mutation = mutateNotificationReadState({
      item: unreadItem,
      read: true,
      previousData: data,
      mutationRevision: listRevision,
      getListRevision: () => listRevision,
      setData: (updater) => {
        data = updater(data);
      },
      onError,
    });
    expect(data.items[0]?.readAt).not.toBeNull();

    listRevision += 1;
    const newerList = inbox([{ ...unreadItem, id: "filtered-out" }]);
    data = newerList;

    post.resolve(jsonResponse({ message: "Notification update failed" }, { status: 500 }));
    await expect(mutation).resolves.toBe(false);

    expect(data).toBe(newerList);
    expect(onError).toHaveBeenCalledWith("Notification update failed");
  });

  it("restores the previous snapshot when the mutation fails before a newer list load", async () => {
    const initialData = inbox([unreadItem]);
    let data = initialData;
    const onError = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      code: "CONFLICT",
      message: "Notification changed",
    }, { status: 409 })));

    const updated = await mutateNotificationReadState({
      item: unreadItem,
      read: true,
      previousData: data,
      mutationRevision: 0,
      getListRevision: () => 0,
      setData: (updater) => {
        data = updater(data);
      },
      onError,
    });

    expect(updated).toBe(false);
    expect(data).toBe(initialData);
    expect(onError).toHaveBeenCalledWith("Notification changed");
  });
});
