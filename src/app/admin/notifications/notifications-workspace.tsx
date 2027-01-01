"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, ChevronLeft, CircleDot, Clock, Inbox, Info, ListOrdered, Trees } from "lucide-react";
import { NOTIFICATION_FILTER_LIMITS } from "@/domain/notification-filter-limits";
import { orderLitres } from "../orders/list/order-presentation";
import { useAdminListAddress, useAdminListData } from "../shared/use-admin-list";
import { AdminButton, AdminButtonLink, AdminIconButton } from "../ui/admin-controls";
import { AdminHeaderActions, AdminHeaderBack } from "../ui/admin-header-actions";
import { AdminList, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { CANCEL_ASKED, isPast, isUnread, notificationTime, notificationTitle, notificationType, type NotificationItem, type NotificationPage } from "./notification-text";
import { markAllFilters, NOTIFICATIONS_ADDRESS, notificationsRequestPath } from "./url-state";
import "./notifications.css";

const count = (n: number) => `${n} ${n === 1 ? "notification" : "notifications"}`;

/** The bell follows: with the number when it is known, else it asks for it. */
const tellBell = (unread?: number) => window.dispatchEvent(new CustomEvent("metsanilo:notifications-updated", { detail: unread }));

async function send(path: string, body?: unknown) {
  // It must arrive although the page is already leaving for the order.
  const response = await fetch(path, { method: "POST", keepalive: true, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }).catch(() => null);
  return response?.ok ? await response.json().catch(() => null) as { data?: { count?: number } } | null : null;
}

function TypeIcon({ item }: { item: NotificationItem }) {
  const Icon = item.category === "NEW_ORDER" ? CircleDot : item.category === "NEW_ORDER_OVERDUE" || item.category === "READY_REVIEW" || item.category === "CANCEL_ASKED" ? Clock : item.category === "NEW_PICKER" ? Trees : item.category === "WAITING_LIST_FREE" ? ListOrdered : item.category === "NEW_CONVERSATION" ? Inbox : Bell;
  return <Icon className="ui-notification-icon" data-tone={isUnread(item) ? Icon === Clock ? "needs" : "new" : undefined} aria-hidden="true" />;
}

export function NotificationsWorkspace({ canReadOrders, canReadAvailability, canReadReviews, canConfirm }: { canReadOrders: boolean; canReadAvailability: boolean; canReadReviews: boolean; /** Without `orders.transition` an order can only be looked at. */ canConfirm: boolean }) {
  const router = useRouter();
  const phone = usePhone();
  const [address, change] = useAdminListAddress(NOTIFICATIONS_ADDRESS);
  const list = useAdminListData<NotificationPage>(notificationsRequestPath(address), "notifications-list", "Notifications");
  const [confirming, setConfirming] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");

  const unread = list.data?.unreadCount;
  useEffect(() => { if (unread !== undefined) tellBell(unread); }, [unread, list.data]);

  // The bell asks every 30 seconds, so the page does too: they must not say different things.
  const { reload } = list;
  useEffect(() => {
    const reloadWhenSeen = () => { if (!document.hidden) reload(); };
    const interval = window.setInterval(reloadWhenSeen, 30_000);
    document.addEventListener("visibilitychange", reloadWhenSeen);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", reloadWhenSeen); };
  }, [reload]);

  // The server lists a picker's notification only to readers of pickers, and drops its link once the picker is deleted.
  const linkOf = ({ deepLink }: NotificationItem) => deepLink && (deepLink.startsWith("/admin/orders") ? canReadOrders : deepLink.startsWith("/admin/availability") ? canReadAvailability : deepLink.startsWith("/admin/reviews") ? canReadReviews : deepLink.startsWith("/admin/pickers") || deepLink.startsWith("/admin/waiting-list") || deepLink.startsWith("/admin/inbox")) ? deepLink : null;

  async function markRead(item: NotificationItem, stays: boolean) {
    if (!isUnread(item)) return;
    setFailed("");
    const done = await send(`/api/admin/notifications/${encodeURIComponent(item.id)}/read`);
    if (!stays) { if (done) tellBell(); return; }
    if (done) list.reload(); else setFailed("The notification is still unread. Try again.");
  }

  function open(id: string) {
    const item = list.data?.items.find((row) => row.id === id);
    if (!item) return;
    const href = linkOf(item);
    void markRead(item, !href);
    if (href) router.push(href);
  }

  async function markAll() {
    setBusy(true);
    setFailed("");
    const done = await send("/api/admin/notifications", { action: "mark-filtered-read", filters: markAllFilters(address) });
    setBusy(false);
    setConfirming(null);
    list.reload();
    if (typeof done?.data?.count === "number") showAdminToast(`${count(done.data.count)} marked as read`);
    else setFailed("It is not known whether the notifications were marked as read. Trying again is safe.");
  }

  const markable = list.data?.matchingUnreadCount ?? 0;
  const narrowed = Boolean(address.q.trim() || address.filters.category);
  const line = (item: NotificationItem) => {
    if (!item.order) return isPast(item) ? "The order is no longer here." : item.body;
    const { publicReference, customerName, productNameEn, volumeMl } = item.order;
    return `${phone ? "" : `${publicReference}, `}${customerName}, ${productNameEn.toLowerCase()} ${orderLitres(volumeMl)}`;
  };
  const text = (item: NotificationItem) => <span className="ui-notification" data-unread={isUnread(item) || undefined}>
    {isUnread(item) && <i><span className="sr-only">Unread: </span></i>}
    <TypeIcon item={item} />
    <span><strong>{notificationTitle(item)}</strong><small>{line(item)}</small></span>
    {phone && <time dateTime={item.createdAt}>{notificationTime(item.createdAt)}</time>}
  </span>;
  const step = (item: NotificationItem) => {
    const href = linkOf(item);
    if (href) return <Link className="ui-button ui-button-second ui-button-small" href={href} onClick={() => void markRead(item, false)}>{canConfirm && item.order?.status === "NEW" && item.category !== CANCEL_ASKED ? "Open and confirm" : "Open"}</Link>;
    return isUnread(item) && <AdminButton size="small" onClick={() => void markRead(item, true)}>Mark as read</AdminButton>;
  };

  return (
    <main className="contents ui-notification-page">
      {phone && <AdminHeaderBack><AdminIconButton className="ui-notifications-back" kind="quiet" label="Back" icon={<ChevronLeft aria-hidden="true" />} onClick={() => { if (window.history.length > 1) router.back(); else router.push("/admin"); }} /></AdminHeaderBack>}
      {markable > 0 && <AdminHeaderActions><AdminButton kind={phone ? "quiet" : "second"} icon={!phone && <CheckCheck aria-hidden="true" />} onClick={() => setConfirming(markable)}>{phone ? "Mark all read" : "Mark all as read"}</AdminButton></AdminHeaderActions>}
      <AdminList
        one="notification"
        many="notifications"
        views={[{ id: "unread", label: "Unread", count: list.latest?.unreadCount }, { id: "all", label: "All", count: list.latest?.allCount }]}
        view={address.view}
        search={{ label: "Order or customer", value: address.q, maxLength: NOTIFICATION_FILTER_LIMITS.maxQueryLength }}
        filters={[{ name: "category", label: "Type", value: address.filters.category, options: [...new Set([...list.latest?.categories ?? [], address.filters.category])].filter(Boolean).map((value) => ({ value, label: notificationType(value) })) }]}
        rows={list.data?.items ?? null}
        total={list.data?.total ?? 0}
        page={list.data?.page ?? address.page}
        pageSize={address.pageSize}
        failure={list.failure}
        onRetry={list.retry}
        onChange={(next) => { if (next.open) open(next.open); else change(next); }}
        rowId={({ id }) => id}
        leadsAway
        columns={[
          { id: "what", label: "Notification", cell: text },
          { id: "when", label: "When", width: "110px", align: "right", cell: (item) => <time dateTime={item.createdAt}>{notificationTime(item.createdAt)}</time> },
          { id: "step", label: "Next step", width: "172px", align: "right", cell: step },
        ]}
        phoneRow={text}
        empty={address.view === "unread"
          ? { done: true, title: "You are up to date", text: "New orders and orders that wait too long appear here.", action: canReadOrders && <AdminButtonLink href="/admin/orders">Go to orders</AdminButtonLink> }
          : { title: "No notifications yet", text: "New orders and orders that wait too long appear here." }}
        notice={failed && <AdminNote kind="partial-failure" text={failed} onClose={() => setFailed("")} />}
        openId=""
      />
      {confirming !== null && <AdminDialog title={`Mark ${count(confirming)} as read?`} busy={busy} onClose={() => setConfirming(null)} onSubmit={() => void markAll()} actions={<AdminButton kind="main" type="submit" saving={busy}>Mark as read</AdminButton>}>
        <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>{narrowed && "Only those that match your search and type. "}The orders still wait for you under “To confirm”.</p></div>
      </AdminDialog>}
    </main>
  );
}
