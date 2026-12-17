import type { InboxData, NotificationItem } from "./notifications-query";

export function createNotificationReadStateGate() {
  const pending = new Set<string>();
  return {
    isPending(id: string) {
      return pending.has(id);
    },
    tryBegin(id: string) {
      if (pending.has(id)) return false;
      pending.add(id);
      return true;
    },
    end(id: string) {
      pending.delete(id);
    },
    pendingCount() {
      return pending.size;
    },
  };
}

export function hasNotificationReadStateTransition(
  item: Pick<NotificationItem, "readAt">,
  read: boolean,
) {
  return read ? item.readAt === null : item.readAt !== null;
}

export function applyNotificationReadState(
  data: InboxData,
  itemId: string,
  read: boolean,
  readAt: string | null = read ? new Date().toISOString() : null,
): InboxData {
  const item = data.items.find((row) => row.id === itemId);
  if (!item || !hasNotificationReadStateTransition(item, read)) return data;
  const delta = read ? -1 : 1;
  return {
    ...data,
    unreadCount: Math.max(0, data.unreadCount + delta),
    matchingUnreadCount: Math.max(0, data.matchingUnreadCount + delta),
    items: data.items.map((row) => row.id === itemId ? { ...row, readAt } : row),
  };
}

export function reconcileNotificationReadState(
  data: InboxData,
  itemId: string,
  serverItem: NotificationItem,
): InboxData {
  const read = serverItem.readAt !== null;
  const reconciled = applyNotificationReadState(data, itemId, read, serverItem.readAt);
  const currentItem = reconciled.items.find((row) => row.id === itemId);
  if (!currentItem || currentItem.readAt === serverItem.readAt) return reconciled;
  return {
    ...reconciled,
    items: reconciled.items.map((row) => row.id === itemId ? { ...row, readAt: serverItem.readAt } : row),
  };
}

export async function mutateNotificationReadState({
  item,
  read,
  mutationRevision,
  getListRevision,
  setData,
  onSuccessItem,
  onError,
}: {
  item: NotificationItem;
  read: boolean;
  mutationRevision: number;
  getListRevision: () => number;
  setData: (updater: (current: InboxData) => InboxData) => void;
  onSuccessItem?: (item: NotificationItem) => void;
  onError: (message: string) => void;
}) {
  setData((current) => applyNotificationReadState(current, item.id, read));
  try {
    const response = await fetch(`/api/admin/notifications/${item.id}/${read ? "read" : "unread"}`, {
      method: "POST",
    });
    const body = await response.json().catch(() => null) as {
      data?: NotificationItem | null;
      message?: string;
      code?: string;
    } | null;
    if (!response.ok) throw new Error(body?.message ?? body?.code ?? "Notification update failed");
    const serverItem = body?.data;
    if (serverItem) {
      setData((current) => reconcileNotificationReadState(current, item.id, serverItem));
      onSuccessItem?.(serverItem);
    }
    return true;
  } catch (error) {
    if (mutationRevision === getListRevision()) {
      setData((current) => applyNotificationReadState(current, item.id, !read, read ? null : item.readAt));
    }
    onError(error instanceof Error ? error.message : "Notification update failed");
    return false;
  }
}
