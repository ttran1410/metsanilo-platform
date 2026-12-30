"use client";

import { useState } from "react";
import { CheckCheck, CircleDot, Clock, Info } from "lucide-react";
import type { listNotifications } from "@/domain/notifications";
import { dateKeyInTimezone, subtractCalendarDays } from "@/lib/format";
import { orderDay, orderLitres, orderMoment } from "../orders/list/order-presentation";
import { SHOP_TIMEZONE, shopToday } from "../orders/list/orders-url-state";
import { canOpenAdminHref, type AdminModuleAccess } from "../shared/admin-links";
import { useAdminListAddress, useAdminListData } from "../shared/use-admin-list";
import { AdminButton, AdminButtonLink } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import { AdminList, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminConfirmDialog } from "../ui/primitives";
import { NOTIFICATION_TYPES, notificationFilters, NOTIFICATIONS_ADDRESS, notificationsRequestPath } from "./url-state";
import "./notifications.css";

type NotificationPage = Awaited<ReturnType<typeof listNotifications>>;
type Item = NotificationPage["items"][number];

const isOrderGone = (item: Item) => item.relatedOrderState === "UNAVAILABLE";
/** Nobody can act on an order that is gone, so its notification never waits. */
const isUnread = (item: Item) => !item.readAt && !isOrderGone(item);
const titleOf = (item: Item) => NOTIFICATION_TYPES.find(({ value }) => value === item.category)?.label ?? item.title;
function about(item: Item, phone: boolean) {
  const { order } = item;
  if (!order) return isOrderGone(item) ? `${item.body} The order was deleted.` : item.body;
  const berry = `${order.productNameEn.charAt(0).toLowerCase()}${order.productNameEn.slice(1)} ${orderLitres(order.volumeMl)}`;
  return [!phone && order.publicReference, order.customerName, berry].filter(Boolean).join(", ");
}
/** 11.20, Yesterday or 26 Dec, by the shop's day. */
export function notificationTime(at: string) {
  const day = dateKeyInTimezone(SHOP_TIMEZONE, at);
  const today = shopToday();
  return day === today ? orderMoment(at) : day === subtractCalendarDays(today, 1) ? "Yesterday" : orderDay(day, { names: false });
}

function TypeIcon({ item }: { item: Item }) {
  const Icon = item.category === "NEW_ORDER" ? CircleDot : Clock;
  return <span className="ui-notification-icon" data-tone={!isUnread(item) ? undefined : item.category === "NEW_ORDER" ? "new" : "needs"}><Icon aria-hidden="true" /></span>;
}
const Time = ({ at }: { at: string }) => <time dateTime={at} title={orderMoment(at, { dated: true })}>{notificationTime(at)}</time>;

async function post(path: string, body?: unknown) {
  // `keepalive`: opening the order leaves this page before the answer comes.
  const response = await fetch(`/api/admin/notifications${path}`, { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  if (!response.ok) throw new Error("Not marked as read");
  window.dispatchEvent(new Event("metsanilo:notifications-updated"));
  return (await response.json()).data;
}

export function NotificationsList({ canConfirm, moduleAccess }: { canConfirm: boolean; moduleAccess: AdminModuleAccess }) {
  const [address, change] = useAdminListAddress(NOTIFICATIONS_ADDRESS);
  const list = useAdminListData<NotificationPage>(notificationsRequestPath(address), "notifications-list", "Notifications");
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const phone = usePhone();
  const waiting = list.data?.matchingUnreadCount ?? 0;

  const linkOf = ({ deepLink }: Item) => deepLink && canOpenAdminHref(deepLink, moduleAccess) ? deepLink : null;
  async function markRead(item: Item) {
    if (!isUnread(item)) return;
    try { await post(`/${encodeURIComponent(item.id)}/read`); setFailed(false); list.reload(); } catch { setFailed(true); }
  }
  async function markAll() {
    try {
      const { count } = await post("", { action: "mark-filtered-read", filters: notificationFilters(address) }) as { count: number };
      setFailed(false);
      showAdminToast(`${count} ${count === 1 ? "notification" : "notifications"} marked as read`);
      list.reload();
    } catch { setFailed(true); }
    setAsking(false);
  }
  const markOne = (item: Item) => isUnread(item) && !linkOf(item) && <AdminButton size="small" onClick={() => void markRead(item)}>Mark as read</AdminButton>;

  return (
    <main className="contents">
      {waiting > 0 && <AdminHeaderActions><AdminButton icon={!phone && <CheckCheck aria-hidden="true" />} onClick={() => setAsking(true)}>{phone ? "Mark all read" : "Mark all as read"}</AdminButton></AdminHeaderActions>}
      <div className="ui-notifications contents">
        <AdminList
          one="notification"
          many="notifications"
          views={[{ id: "UNREAD", label: "Unread", count: list.latest?.unreadCount }, { id: "ALL", label: "All", count: list.latest?.allCount }]}
          view={address.view}
          search={{ label: "Order or customer", value: address.q }}
          filters={[{ name: "category", label: "Type", value: address.filters.category, options: NOTIFICATION_TYPES }]}
          rows={list.data?.items ?? null}
          total={list.data?.total ?? 0}
          page={list.data?.page ?? address.page}
          pageSize={address.pageSize}
          failure={list.failure}
          onRetry={list.retry}
          onChange={change}
          rowId={({ id }) => id}
          rowLink={{ href: linkOf, onOpen: (item) => void markRead(item) }}
          columns={[
            { id: "what", label: "Notification", cell: (item) => <span className="ui-notification" data-unread={isUnread(item) || undefined}><TypeIcon item={item} /><span><strong>{titleOf(item)}</strong>{isUnread(item) && <span className="sr-only">, not read</span>}<small>{about(item, false)}</small></span></span> },
            { id: "time", label: "Time", width: "110px", align: "right", cell: (item) => <small><Time at={item.createdAt} /></small> },
            { id: "action", label: "Action", width: "160px", align: "right", cell: (item) => { const href = linkOf(item); return href ? <AdminButtonLink size="small" href={href} onClick={() => void markRead(item)} aria-label={`${canConfirm && item.order?.status === "NEW" ? "Open and confirm" : "Open"}: ${about(item, false)}`}>{canConfirm && item.order?.status === "NEW" ? "Open and confirm" : "Open"}</AdminButtonLink> : markOne(item); } },
          ]}
          phoneRow={(item) => <span className="ui-notification" data-unread={isUnread(item) || undefined}><TypeIcon item={item} /><span><strong>{titleOf(item)}</strong>{isUnread(item) && <span className="sr-only">, not read</span>}<small>{about(item, true)}</small>{markOne(item)}</span><Time at={item.createdAt} /></span>}
          empty={address.view === "UNREAD"
            ? { done: true, title: "You are up to date", text: "New orders and orders that wait too long appear here.", action: moduleAccess.orders && <AdminButtonLink href="/admin/orders">Go to orders</AdminButtonLink> }
            : { title: "No notifications", text: "New orders and orders that wait too long appear here." }}
          notice={failed && <AdminNote kind="partial-failure" title="Not marked as read." text="Check your connection and try again. The orders are not affected." onClose={() => setFailed(false)} />}
          openId=""
        />
      </div>
      <AdminConfirmDialog open={asking} title={`Mark ${waiting} ${waiting === 1 ? "notification" : "notifications"} as read?`} confirmLabel="Mark as read" onCancel={() => setAsking(false)} onConfirm={markAll}>
        <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>{moduleAccess.orders ? "The orders still wait for you under “To confirm”." : "The orders do not change."}</p></div>
      </AdminConfirmDialog>
    </main>
  );
}
