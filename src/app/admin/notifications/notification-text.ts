import type { listNotifications } from "@/domain/notifications";
import { dateKeyInTimezone, formatStorefrontDate, localTimeInTimezone, subtractCalendarDays } from "@/lib/format";
import { shopTimezone } from "../shared/shop-location";

type Loaded = Awaited<ReturnType<typeof listNotifications>>;
export type NotificationItem = Pick<Loaded["items"][number], "id" | "category" | "title" | "body" | "relatedOrderState" | "order" | "deepLink"> & { readAt: string | null; createdAt: string };
export type NotificationPage = Omit<Loaded, "items"> & { items: NotificationItem[] };

const TYPES: Record<string, string> = { NEW_ORDER: "New order", NEW_ORDER_OVERDUE: "Order waiting over 15 minutes", READY_REVIEW: "Still being picked at 19.00", NEW_PICKER: "New picker application", WAITING_LIST_FREE: "Litres free for the waiting list", NEW_CONVERSATION: "New conversation", CANCEL_ASKED: "Customer asks to cancel" };

/** The customer asks to cancel (#1221). Its own title says more than its type: that they can't come, or can't take the delivery. */
export const CANCEL_ASKED = "CANCEL_ASKED";

/** The name of a type; one this version does not know is written as words. */
export const notificationType = (category: string) => TYPES[category] ?? category.charAt(0) + category.slice(1).toLowerCase().replaceAll("_", " ");
export function notificationTitle({ category, title, order }: Pick<NotificationItem, "category" | "title" | "order">) {
  if (category === CANCEL_ASKED) return title;
  // A website order waits without a customer until staff say who ordered (#921).
  if (category === "NEW_ORDER" && order?.needsCustomer) return "New order, choose the customer";
  return TYPES[category] ?? title;
}

/** Its order is gone, so there is nothing to open and it never counts as unread. */
export const isPast = ({ relatedOrderState }: Pick<NotificationItem, "relatedOrderState">) => relatedOrderState === "UNAVAILABLE";
export const isUnread = (item: Pick<NotificationItem, "readAt" | "relatedOrderState">) => !item.readAt && !isPast(item);

/** 11.20 today, else Yesterday, else 28 Dec, as clocks in the shop's timezone say. */
export function notificationTime(at: string, now = new Date()) {
  const timezone = shopTimezone();
  const day = dateKeyInTimezone(timezone, at);
  const today = dateKeyInTimezone(timezone, now);
  if (day === today) return localTimeInTimezone(timezone, new Date(at)).replace(":", ".");
  if (day === subtractCalendarDays(today, 1)) return "Yesterday";
  return formatStorefrontDate(day, "en", { day: "numeric", month: "short", ...(day.slice(0, 4) !== today.slice(0, 4) && { year: "numeric" }) });
}
