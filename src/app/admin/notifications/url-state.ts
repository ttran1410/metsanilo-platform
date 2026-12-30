import type { AdminListAddress } from "../shared/use-admin-list";

const views = ["UNREAD", "ALL"] as const;
/** What the shop is told about, with the words for it. Older rows can hold other categories, which keep their own title. */
export const NOTIFICATION_TYPES = [
  { value: "NEW_ORDER", label: "New order" },
  { value: "NEW_ORDER_OVERDUE", label: "Order waiting over 15 minutes" },
  { value: "READY_REVIEW", label: "Still being picked at 19.00" },
];

/** What the address of Notifications may say. */
export const NOTIFICATIONS_ADDRESS = { views, viewKey: "state", filters: { category: NOTIFICATION_TYPES.map(({ value }) => value) as readonly string[] } };
type NotificationsAddress = AdminListAddress<(typeof views)[number], "category">;

/** The rows that are shown, and the ones that "Mark all as read" changes. */
export const notificationFilters = ({ view, q, filters }: NotificationsAddress) => ({ state: view, ...(filters.category && { category: filters.category }), ...(q.trim() && { query: q.trim() }) });
export function notificationsRequestPath(address: NotificationsAddress) {
  const { query, ...rest } = notificationFilters(address);
  return `/api/admin/notifications?${new URLSearchParams({ ...rest, ...(query && { q: query }), page: String(address.page), pageSize: String(address.pageSize) })}`;
}
