import type { AdminListAddress } from "../shared/use-admin-list";

const views = ["unread", "all"] as const;
export type NotificationView = (typeof views)[number];
type NotificationsAddress = AdminListAddress<NotificationView, "category">;

/** What the address of Notifications may say. `state` and `category` keep their old names, so saved links still work. */
export const NOTIFICATIONS_ADDRESS = { views, viewKey: "state", filters: { category: /^[A-Z_]{1,80}$/ } };

export function notificationsRequestPath({ view, q, filters, page, pageSize }: NotificationsAddress) {
  return `/api/admin/notifications?${new URLSearchParams({ state: view.toUpperCase(), ...(q.trim() && { q: q.trim() }), ...(filters.category && { category: filters.category }), page: String(page), pageSize: String(pageSize) })}`;
}

/** What "Mark all as read" covers: every unread notification, or those the search and the type leave. */
export const markAllFilters = ({ q, filters }: Pick<NotificationsAddress, "q" | "filters">) => ({ state: "UNREAD" as const, ...(q.trim() && { query: q.trim() }), ...(filters.category && { category: filters.category }) });
