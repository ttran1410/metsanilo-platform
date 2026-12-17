import { afterEach, describe, expect, it, vi } from "vitest";
import type { InboxData, NotificationItem } from "@/app/admin/notifications/notifications-query";
import {
  applyNotificationReadState,
  createNotificationReadStateGate,
  mutateNotificationReadState,
  reconcileNotificationReadState,
} from "@/app/admin/notifications/notifications-read-state";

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

const secondUnreadItem: NotificationItem = {
  ...unreadItem,
  id: "notification-2",
  title: "Second order",
};

const originalReadAt = "2026-08-20T10:00:00.000Z";

const readItem: NotificationItem = {
  ...unreadItem,
  id: "notification-read",
  title: "Previously read order",
  readAt: originalReadAt,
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

function createHarness(initialData: InboxData) {
  let data = initialData;
  const onError = vi.fn();
  return {
    get data() {
      return data;
    },
    onError,
    setData(updater: (current: InboxData) => InboxData) {
      data = updater(data);
    },
  };
}

describe("notification read-state state helpers", () => {
  it("applies a transition once and ignores repeated same-state applications", () => {
    const initial = inbox([unreadItem, secondUnreadItem]);
    const read = applyNotificationReadState(initial, unreadItem.id, true);
    expect(read.unreadCount).toBe(1);
    expect(read.matchingUnreadCount).toBe(1);
    expect(read.items.find((item) => item.id === unreadItem.id)?.readAt).not.toBeNull();

    const repeatedRead = applyNotificationReadState(read, unreadItem.id, true);
    expect(repeatedRead).toBe(read);

    const unread = applyNotificationReadState(repeatedRead, unreadItem.id, false);
    expect(unread.unreadCount).toBe(2);
    expect(unread.matchingUnreadCount).toBe(2);
    expect(unread.items.find((item) => item.id === unreadItem.id)?.readAt).toBeNull();

    const repeatedUnread = applyNotificationReadState(unread, unreadItem.id, false);
    expect(repeatedUnread).toBe(unread);
  });

  it("ignores transitions for items outside the current list", () => {
    const initial = inbox([unreadItem]);
    expect(applyNotificationReadState(initial, "missing-notification", true)).toBe(initial);
  });

  it("reconciles server state without double-counting an already-applied transition", () => {
    const initial = inbox([unreadItem, secondUnreadItem]);
    const serverItem = { ...unreadItem, readAt: "2026-09-01T08:00:00.000Z" };
    const reconciled = reconcileNotificationReadState(initial, unreadItem.id, serverItem);
    expect(reconciled.unreadCount).toBe(1);
    expect(reconciled.matchingUnreadCount).toBe(1);
    expect(reconciled.items.find((item) => item.id === unreadItem.id)?.readAt).toBe(serverItem.readAt);

    const repeated = reconcileNotificationReadState(reconciled, unreadItem.id, serverItem);
    expect(repeated).toBe(reconciled);
  });

  it("tracks pending work per notification so the same item cannot overlap", () => {
    const gate = createNotificationReadStateGate();
    expect(gate.tryBegin("notification-1")).toBe(true);
    expect(gate.tryBegin("notification-1")).toBe(false);
    expect(gate.tryBegin("notification-2")).toBe(true);
    expect(gate.pendingCount()).toBe(2);

    gate.end("notification-1");
    expect(gate.tryBegin("notification-1")).toBe(true);
    expect(gate.pendingCount()).toBe(2);
  });
});

describe("notification read-state mutations", () => {
  it("does not roll back a failed read mutation over a newer notification list load", async () => {
    const initialData = inbox([unreadItem]);
    const harness = createHarness(initialData);
    let listRevision = 0;
    const post = deferredResponse();
    vi.stubGlobal("fetch", vi.fn(() => post.promise));

    const mutation = mutateNotificationReadState({
      item: unreadItem,
      read: true,
      mutationRevision: listRevision,
      getListRevision: () => listRevision,
      setData: harness.setData,
      onError: harness.onError,
    });
    expect(harness.data.items[0]?.readAt).not.toBeNull();

    listRevision += 1;
    const newerList = inbox([{ ...unreadItem, id: "filtered-out" }]);
    harness.setData(() => newerList);

    post.resolve(jsonResponse({ message: "Notification update failed" }, { status: 500 }));
    await expect(mutation).resolves.toBe(false);

    expect(harness.data).toBe(newerList);
    expect(harness.onError).toHaveBeenCalledWith("Notification update failed");
  });

  it("rolls back only the failed item when another overlapping mutation succeeds", async () => {
    const initialData = inbox([unreadItem, secondUnreadItem]);
    const harness = createHarness(initialData);
    const firstPost = deferredResponse();
    const secondPost = deferredResponse();
    vi.stubGlobal("fetch", vi.fn()
      .mockImplementationOnce(() => firstPost.promise)
      .mockImplementationOnce(() => secondPost.promise));

    const firstMutation = mutateNotificationReadState({
      item: unreadItem,
      read: true,
      mutationRevision: 0,
      getListRevision: () => 0,
      setData: harness.setData,
      onError: harness.onError,
    });
    const secondMutation = mutateNotificationReadState({
      item: secondUnreadItem,
      read: true,
      mutationRevision: 0,
      getListRevision: () => 0,
      setData: harness.setData,
      onError: harness.onError,
    });
    expect(harness.data.unreadCount).toBe(0);
    expect(harness.data.matchingUnreadCount).toBe(0);

    firstPost.resolve(jsonResponse({ data: { ...unreadItem, readAt: "2026-09-01T08:00:00.000Z" } }));
    await expect(firstMutation).resolves.toBe(true);

    secondPost.resolve(jsonResponse({ message: "Notification changed concurrently" }, { status: 409 }));
    await expect(secondMutation).resolves.toBe(false);

    expect(harness.data.unreadCount).toBe(1);
    expect(harness.data.matchingUnreadCount).toBe(1);
    expect(harness.data.items.find((item) => item.id === unreadItem.id)?.readAt).toBe("2026-09-01T08:00:00.000Z");
    expect(harness.data.items.find((item) => item.id === secondUnreadItem.id)?.readAt).toBeNull();
    expect(harness.onError).toHaveBeenCalledWith("Notification changed concurrently");
  });

  it("restores the original read timestamp when a mark-unread failure overlaps a successful change", async () => {
    const initialData = inbox([readItem, unreadItem]);
    const harness = createHarness(initialData);
    const unreadPost = deferredResponse();
    const readPost = deferredResponse();
    vi.stubGlobal("fetch", vi.fn()
      .mockImplementationOnce(() => unreadPost.promise)
      .mockImplementationOnce(() => readPost.promise));

    const failedUnreadMutation = mutateNotificationReadState({
      item: readItem,
      read: false,
      mutationRevision: 0,
      getListRevision: () => 0,
      setData: harness.setData,
      onError: harness.onError,
    });
    const successfulReadMutation = mutateNotificationReadState({
      item: unreadItem,
      read: true,
      mutationRevision: 0,
      getListRevision: () => 0,
      setData: harness.setData,
      onError: harness.onError,
    });

    readPost.resolve(jsonResponse({ data: { ...unreadItem, readAt: "2026-09-01T09:00:00.000Z" } }));
    await expect(successfulReadMutation).resolves.toBe(true);
    unreadPost.resolve(jsonResponse({ message: "Notification changed concurrently" }, { status: 409 }));
    await expect(failedUnreadMutation).resolves.toBe(false);

    expect(harness.data.unreadCount).toBe(0);
    expect(harness.data.matchingUnreadCount).toBe(0);
    expect(harness.data.items.find((item) => item.id === readItem.id)?.readAt).toBe(originalReadAt);
    expect(harness.data.items.find((item) => item.id === unreadItem.id)?.readAt).toBe("2026-09-01T09:00:00.000Z");
    expect(harness.onError).toHaveBeenCalledWith("Notification changed concurrently");
  });

  it("keeps confirmed updates stable when responses finish out of order", async () => {
    const initialData = inbox([unreadItem, secondUnreadItem]);
    const harness = createHarness(initialData);
    const firstPost = deferredResponse();
    const secondPost = deferredResponse();
    vi.stubGlobal("fetch", vi.fn()
      .mockImplementationOnce(() => firstPost.promise)
      .mockImplementationOnce(() => secondPost.promise));

    const firstMutation = mutateNotificationReadState({
      item: unreadItem,
      read: true,
      mutationRevision: 0,
      getListRevision: () => 0,
      setData: harness.setData,
      onError: harness.onError,
    });
    const secondMutation = mutateNotificationReadState({
      item: secondUnreadItem,
      read: true,
      mutationRevision: 0,
      getListRevision: () => 0,
      setData: harness.setData,
      onError: harness.onError,
    });

    secondPost.resolve(jsonResponse({ data: { ...secondUnreadItem, readAt: "2026-09-01T09:00:00.000Z" } }));
    await expect(secondMutation).resolves.toBe(true);

    firstPost.resolve(jsonResponse({ message: "Notification update failed" }, { status: 500 }));
    await expect(firstMutation).resolves.toBe(false);

    expect(harness.data.unreadCount).toBe(1);
    expect(harness.data.matchingUnreadCount).toBe(1);
    expect(harness.data.items.find((item) => item.id === unreadItem.id)?.readAt).toBeNull();
    expect(harness.data.items.find((item) => item.id === secondUnreadItem.id)?.readAt).toBe("2026-09-01T09:00:00.000Z");
  });

  it("does not double-count a repeated mutation for the same item", async () => {
    const harness = createHarness(inbox([unreadItem, secondUnreadItem]));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      data: { ...unreadItem, readAt: "2026-09-01T08:00:00.000Z" },
    })));

    await expect(mutateNotificationReadState({
      item: unreadItem,
      read: true,
      mutationRevision: 0,
      getListRevision: () => 0,
      setData: harness.setData,
      onError: harness.onError,
    })).resolves.toBe(true);
    await expect(mutateNotificationReadState({
      item: unreadItem,
      read: true,
      mutationRevision: 0,
      getListRevision: () => 0,
      setData: harness.setData,
      onError: harness.onError,
    })).resolves.toBe(true);

    expect(harness.data.unreadCount).toBe(1);
    expect(harness.data.matchingUnreadCount).toBe(1);
    expect(harness.onError).not.toHaveBeenCalled();
  });

  it("reconciles the server read timestamp after a successful mutation", async () => {
    const harness = createHarness(inbox([unreadItem]));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      data: { ...unreadItem, readAt: "2026-09-01T08:00:00.000Z" },
    })));

    await expect(mutateNotificationReadState({
      item: unreadItem,
      read: true,
      mutationRevision: 0,
      getListRevision: () => 0,
      setData: harness.setData,
      onError: harness.onError,
    })).resolves.toBe(true);

    expect(harness.data.items[0]?.readAt).toBe("2026-09-01T08:00:00.000Z");
    expect(harness.data.unreadCount).toBe(0);
    expect(harness.data.matchingUnreadCount).toBe(0);
  });

  it("restores only the target item when a mutation fails before a newer list load", async () => {
    const initialData = inbox([unreadItem, secondUnreadItem]);
    const harness = createHarness(initialData);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      code: "CONFLICT",
      message: "Notification changed",
    }, { status: 409 })));

    const updated = await mutateNotificationReadState({
      item: unreadItem,
      read: true,
      mutationRevision: 0,
      getListRevision: () => 0,
      setData: harness.setData,
      onError: harness.onError,
    });

    expect(updated).toBe(false);
    expect(harness.data.unreadCount).toBe(2);
    expect(harness.data.matchingUnreadCount).toBe(2);
    expect(harness.data.items.map((item) => item.readAt)).toEqual([null, null]);
    expect(harness.onError).toHaveBeenCalledWith("Notification changed");
  });
});
