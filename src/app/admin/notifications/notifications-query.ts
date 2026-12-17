import type { NotificationFilters, NotificationSeverity, NotificationStateFilter, RelatedOrderState } from "@/domain/notifications";
import { isAbortError } from "../shared/admin-query-result";
import { serializeNotificationsUrlState } from "./url-state";

export type NotificationItem = {
  id: string;
  category: string;
  title: string;
  body: string;
  orderId: string | null;
  readAt: string | null;
  createdAt: string;
  severity: NotificationSeverity;
  relatedOrderState: RelatedOrderState;
  deepLink: string | null;
};

export type InboxData = {
  items: NotificationItem[];
  page: number;
  pageSize: number;
  total: number;
  unreadCount: number;
  matchingUnreadCount: number;
  categories: string[];
};

export type InboxFilters = NotificationFilters & { state: NotificationStateFilter };

export function notificationsInboxPath(filters: InboxFilters, page = 1) {
  const params = serializeNotificationsUrlState({
    state: filters.state,
    category: filters.category,
    severity: filters.severity,
    query: filters.query,
    page,
  });
  return `/api/admin/notifications?${params.toString()}`;
}

export function notificationsInboxUrl(filters: InboxFilters, data: Pick<InboxData, "page">) {
  const params = serializeNotificationsUrlState({
    state: filters.state,
    category: filters.category,
    severity: filters.severity,
    query: filters.query,
    page: data.page,
  });
  return `/admin/notifications?${params.toString()}`;
}

export function createNotificationsRequestGuard() {
  let activeRequestId = 0;
  let activeController: AbortController | null = null;

  return {
    begin() {
      const requestId = ++activeRequestId;
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      return {
        signal: controller.signal,
        isCurrentRequest: () => requestId === activeRequestId && !controller.signal.aborted,
      };
    },
    cancel() {
      activeRequestId += 1;
      activeController?.abort();
      activeController = null;
    },
  };
}

export async function loadNotificationsInbox({
  filters,
  page = 1,
  signal,
  isCurrentRequest,
  onLoadingChange,
  onSuccess,
  onError,
}: {
  filters: InboxFilters;
  page?: number;
  signal?: AbortSignal;
  isCurrentRequest: () => boolean;
  onLoadingChange: (loading: boolean) => void;
  onSuccess: (data: InboxData) => void;
  onError: (message: string) => void;
}) {
  onLoadingChange(true);
  try {
    const response = await fetch(notificationsInboxPath(filters, page), {
      cache: "no-store",
      signal,
    });
    const body = await response.json().catch(() => null) as {
      data?: InboxData;
      code?: string;
      message?: string;
    } | null;
    if (!response.ok) throw new Error(body?.message ?? body?.code ?? "Notifications unavailable");
    if (!body?.data) throw new Error("Notifications unavailable");
    if (!isCurrentRequest()) return;
    onSuccess(body.data);
  } catch (error) {
    if (!isCurrentRequest() || isAbortError(error)) return;
    onError(error instanceof Error ? error.message : "Notifications unavailable");
  } finally {
    if (isCurrentRequest()) onLoadingChange(false);
  }
}
