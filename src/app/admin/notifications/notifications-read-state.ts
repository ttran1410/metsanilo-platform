import type { InboxData, NotificationItem } from "./notifications-query";

export function applyNotificationReadState(
  data: InboxData,
  itemId: string,
  read: boolean,
): InboxData {
  return {
    ...data,
    unreadCount: Math.max(0, data.unreadCount + (read ? -1 : 1)),
    matchingUnreadCount: Math.max(0, data.matchingUnreadCount + (read ? -1 : 1)),
    items: data.items.map((row) => row.id === itemId
      ? { ...row, readAt: read ? new Date().toISOString() : null }
      : row),
  };
}

export async function mutateNotificationReadState({
  item,
  read,
  previousData,
  mutationRevision,
  getListRevision,
  setData,
  onError,
}: {
  item: NotificationItem;
  read: boolean;
  previousData: InboxData;
  mutationRevision: number;
  getListRevision: () => number;
  setData: (updater: (current: InboxData) => InboxData) => void;
  onError: (message: string) => void;
}) {
  setData((current) => applyNotificationReadState(current, item.id, read));
  try {
    const response = await fetch(`/api/admin/notifications/${item.id}/${read ? "read" : "unread"}`, {
      method: "POST",
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.message ?? body.code ?? "Notification update failed");
    return true;
  } catch (error) {
    if (mutationRevision === getListRevision()) setData(() => previousData);
    onError(error instanceof Error ? error.message : "Notification update failed");
    return false;
  }
}
