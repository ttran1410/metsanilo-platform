"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, Bell, CheckCheck, Circle, CircleCheck, Clock3, ExternalLink, Inbox, Info, Search } from "lucide-react";
import { NOTIFICATION_FILTER_LIMITS } from "@/domain/notification-filter-limits";
import type { NotificationSeverity } from "@/domain/notifications";
import { dateKeyInTimezone, subtractCalendarDays } from "@/lib/format";
import { AdminConfirmDialog, AdminNotice, AdminPageHeader } from "../presentation";
import {
  createNotificationsRequestGuard,
  loadNotificationsInbox,
  notificationsInboxUrl,
  type InboxData,
  type InboxFilters,
  type NotificationItem,
} from "./notifications-query";
import { createNotificationReadStateGate, hasNotificationReadStateTransition, mutateNotificationReadState } from "./notifications-read-state";
import { readAdminResponse } from "@/app/admin/shared/admin-response";

function labelCategory(value: string) {
  return value.toLowerCase().replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
}

function labelSeverity(value: NotificationSeverity) {
  return value.toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
}

export function notificationTimeGroup(value: string, timezone: string, now = new Date()) {
  const day = dateKeyInTimezone(timezone, value);
  const today = dateKeyInTimezone(timezone, now);
  if (day === today) return "Today";
  if (day === subtractCalendarDays(today, 1)) return "Yesterday";
  return "Earlier";
}

function formatTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat("en-FI", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  }).format(new Date(value));
}

function SeverityIcon({ severity }: { severity: NotificationSeverity }) {
  if (severity === "HIGH") return <AlertTriangle aria-hidden="true" />;
  if (severity === "STANDARD") return <Bell aria-hidden="true" />;
  return <Info aria-hidden="true" />;
}

export function NotificationsWorkspace({
  initialData,
  initialFilters,
  permissions,
  loadInitialFromApi = false,
  timezone = "Europe/Helsinki",
}: {
  initialData: InboxData;
  initialFilters: InboxFilters;
  permissions: { canReadOrders: boolean; canReadAvailability: boolean; canReadReviews: boolean };
  loadInitialFromApi?: boolean;
  timezone?: string;
}) {
  const [confirmMarkAll, setConfirmMarkAll] = useState(false);
  const router = useRouter();
  const [data, setData] = useState(initialData);
  const [filters, setFilters] = useState<InboxFilters>(initialFilters);
  const [queryInput, setQueryInput] = useState(initialFilters.query ?? "");
  const [selectedId, setSelectedId] = useState(initialData.items[0]?.id ?? null);
  const [selectedSnapshot, setSelectedSnapshot] = useState<NotificationItem | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<"success" | "error">("success");
  const [pendingItemIds, setPendingItemIds] = useState<ReadonlySet<string>>(() => new Set());
  const requestGuardRef = useRef<ReturnType<typeof createNotificationsRequestGuard> | null>(null);
  const requestGuard = requestGuardRef.current ??= createNotificationsRequestGuard();
  const readStateGateRef = useRef<ReturnType<typeof createNotificationReadStateGate> | null>(null);
  const readStateGate = readStateGateRef.current ??= createNotificationReadStateGate();
  const latestRequestRef = useRef({ filters: initialFilters, page: initialData.page });
  const listRevisionRef = useRef(0);
  const mutationGenerationRef = useRef(0);
  const selectedIdRef = useRef(initialData.items[0]?.id ?? null);
  const selectedSnapshotRef = useRef<NotificationItem | null>(null);

  useEffect(() => () => requestGuard.cancel(), [requestGuard]);

  const selected = useMemo(
    () => data.items.find((item) => item.id === selectedId)
      ?? (selectedSnapshot?.id === selectedId ? selectedSnapshot : null)
      ?? data.items[0]
      ?? null,
    [data.items, selectedId, selectedSnapshot],
  );

  function canOpenLink(href: string | null) {
    if (!href) return false;
    if (href.startsWith("/admin/orders")) return permissions.canReadOrders;
    if (href.startsWith("/admin/availability")) return permissions.canReadAvailability;
    if (href.startsWith("/admin/reviews")) return permissions.canReadReviews;
    return false;
  }

  async function load(
    next: InboxFilters,
    page = 1,
    options: {
      preserveSelection?: boolean;
      clearMessage?: boolean;
      reportError?: boolean;
      isStillValid?: () => boolean;
    } = {},
  ) {
    const request = requestGuard.begin();
    latestRequestRef.current = { filters: next, page };
    if (options.clearMessage !== false) setMessage("");
    await loadNotificationsInbox({
      filters: next,
      page,
      signal: request.signal,
      isCurrentRequest: request.isCurrentRequest,
      onLoadingChange: setLoading,
      onSuccess: (nextData) => {
        if (options.isStillValid && !options.isStillValid()) return;
        listRevisionRef.current += 1;
        latestRequestRef.current = { filters: next, page: nextData.page };
        setData(nextData);
        window.dispatchEvent(new CustomEvent("metsanilo:notifications-updated", { detail: nextData.unreadCount }));
        setFilters(next);
        if (options.preserveSelection) {
          const currentSelectedId = selectedIdRef.current;
          if (!currentSelectedId || (!nextData.items.some((item) => item.id === currentSelectedId) && selectedSnapshotRef.current?.id !== currentSelectedId)) {
            const first = nextData.items[0] ?? null;
            selectedIdRef.current = first?.id ?? null;
            setSelectedId(first?.id ?? null);
            selectedSnapshotRef.current = first;
            setSelectedSnapshot(first);
          }
        } else {
          selectedIdRef.current = nextData.items[0]?.id ?? null;
          setSelectedId(nextData.items[0]?.id ?? null);
          selectedSnapshotRef.current = null;
          setSelectedSnapshot(null);
          setDetailOpen(false);
        }
        router.replace(notificationsInboxUrl(next, nextData), { scroll: false });
      },
      onError: (errorMessage) => {
        if (options.reportError === false) return;
        setTone("error");
        setMessage(errorMessage);
      },
    });
  }

  useEffect(() => {
    if (loadInitialFromApi) queueMicrotask(() => void load(initialFilters, initialData.page));
    // Initial JSON load intentionally runs once for the URL-derived state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadInitialFromApi]);

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    const query = queryInput.trim();
    if (query.length > NOTIFICATION_FILTER_LIMITS.maxQueryLength) {
      setTone("error");
      setMessage(`Search is limited to ${NOTIFICATION_FILTER_LIMITS.maxQueryLength} characters.`);
      return;
    }
    void load({ ...filters, query: query || undefined });
  }

  function setItemPending(itemId: string, pending: boolean) {
    setPendingItemIds((current) => {
      const next = new Set(current);
      if (pending) next.add(itemId);
      else next.delete(itemId);
      return next;
    });
  }

  function rememberSelected(item: NotificationItem) {
    selectedSnapshotRef.current = item;
    setSelectedSnapshot(item);
  }

  async function setReadState(item: NotificationItem, read: boolean) {
    if (!hasNotificationReadStateTransition(item, read)) return;
    if (!readStateGate.tryBegin(item.id)) return;
    mutationGenerationRef.current += 1;
    setItemPending(item.id, true);
    if (selectedIdRef.current === item.id) rememberSelected({ ...item, readAt: read ? new Date().toISOString() : null });
    try {
      const updated = await mutateNotificationReadState({
        item,
        read,
        mutationRevision: listRevisionRef.current,
        getListRevision: () => listRevisionRef.current,
        setData,
        onSuccessItem: (serverItem) => {
          if (selectedIdRef.current === serverItem.id) rememberSelected(serverItem);
        },
        onError: (errorMessage) => {
          setTone("error");
          setMessage(errorMessage);
        },
      });
      if (updated) {
        setTone("success");
        setMessage(read ? "Notification marked read." : "Notification marked unread.");
      } else if (selectedIdRef.current === item.id) {
        rememberSelected(item);
      }
    } finally {
      readStateGate.end(item.id);
      setItemPending(item.id, false);
      if (readStateGate.pendingCount() === 0) {
        const latest = latestRequestRef.current;
        const generation = mutationGenerationRef.current;
        await load(latest.filters, latest.page, {
          preserveSelection: true,
          clearMessage: false,
          reportError: false,
          isStillValid: () => generation === mutationGenerationRef.current,
        });
      }
    }
  }

  function selectNotification(item: NotificationItem) {
    selectedIdRef.current = item.id;
    setSelectedId(item.id);
    rememberSelected(item);
    setDetailOpen(true);
    if (!item.readAt && item.relatedOrderState !== "UNAVAILABLE") void setReadState(item, true);
  }

  async function markFilteredRead() {
    setConfirmMarkAll(false);
    const request = requestGuard.begin();
    setLoading(true);
    try {
      const response = await fetch("/api/admin/notifications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "mark-filtered-read", filters }),
      });
      const body = await readAdminResponse(response);
      if (!response.ok) throw new Error(body.message ?? body.code ?? "Could not update the filtered notifications");
      setTone("success");
      setMessage(`${body.data.count} notification${body.data.count === 1 ? "" : "s"} marked read.`);
      await load(latestRequestRef.current.filters);
    } catch (error) {
      setTone("error");
      setMessage(error instanceof Error ? error.message : "Could not update the filtered notifications");
    } finally {
      if (request.isCurrentRequest()) setLoading(false);
    }
  }

  const hasActiveFilters = Boolean(filters.query || filters.category || filters.severity);
  const pageCount = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <>
    <main className="shell notification-inbox-shell">
      <AdminPageHeader
        eyebrow="Operations inbox"
        title="Notifications"
        description="Read means you have seen the notification; it does not acknowledge, assign, or change the related work."
        meta={<span>{data.unreadCount} unread</span>}
      />
      {message && <AdminNotice tone={tone} live>{message}</AdminNotice>}

      <section className="notification-filter-bar" aria-label="Notification filters">
        <div className="notification-state-tabs" role="tablist" aria-label="Read state">
          {(["UNREAD", "ALL", "READ"] as const).map((state) => (
            <button key={state} type="button" role="tab" aria-selected={filters.state === state} className={filters.state === state ? "is-active" : ""} onClick={() => void load({ ...filters, state })}>
              {state === "UNREAD" ? `Unread (${data.unreadCount})` : state === "ALL" ? "All" : "Read"}
            </button>
          ))}
        </div>
        <form className="notification-search" onSubmit={submitSearch}>
          <Search aria-hidden="true" />
          <input value={queryInput} maxLength={NOTIFICATION_FILTER_LIMITS.maxQueryLength} onChange={(event) => setQueryInput(event.target.value)} placeholder="Search notification history" aria-label="Search notification history" />
        </form>
        <label><span>Category</span><select value={filters.category ?? "ALL"} onChange={(event) => void load({ ...filters, category: event.target.value === "ALL" ? undefined : event.target.value })}><option value="ALL">All categories</option>{data.categories.map((category) => <option value={category} key={category}>{labelCategory(category)}</option>)}</select></label>
        <label><span>Severity</span><select value={filters.severity ?? ""} onChange={(event) => void load({ ...filters, severity: event.target.value ? event.target.value as NotificationSeverity : undefined })}><option value="">All severities</option><option value="HIGH">High</option><option value="STANDARD">Standard</option><option value="INFO">Info</option></select></label>
        {data.matchingUnreadCount > 0 && <button type="button" className="btn btn-secondary notification-mark-filtered" disabled={loading} onClick={() => setConfirmMarkAll(true)}><CheckCheck aria-hidden="true" />Mark filtered read ({data.matchingUnreadCount})</button>}
      </section>

      <div className={`notification-workspace${detailOpen ? " is-detail-open" : ""}`} aria-busy={loading}>
        <section className="notification-list-panel" aria-label="Notification history">
          <div className="notification-list-summary"><span>{data.total} matching event{data.total === 1 ? "" : "s"}</span>{loading && <span role="status">Updating…</span>}</div>
          {data.items.length ? (
            <div className="notification-event-list">
              {data.items.map((item, index) => {
                const group = notificationTimeGroup(item.createdAt, timezone);
                const showGroup = index === 0 || notificationTimeGroup(data.items[index - 1].createdAt, timezone) !== group;
                const isHistorical = item.relatedOrderState === "UNAVAILABLE";
                return (
                  <div key={item.id}>
                    {showGroup && <h2>{group}</h2>}
                    <button type="button" className={`notification-event${selected?.id === item.id ? " is-selected" : ""}${isHistorical ? " is-historical" : item.readAt ? " is-read" : " is-unread"}`} onClick={() => selectNotification(item)}>
                      <span className={`notification-severity is-${item.severity.toLowerCase()}`}><SeverityIcon severity={item.severity} /></span>
                      <span className="notification-event-copy"><strong>{item.title}</strong><span>{item.body}</span><small>{labelCategory(item.category)} · {formatTime(item.createdAt, timezone)}{isHistorical ? " · History" : ""}</small></span>
                      <span className="notification-read-indicator" aria-label={isHistorical ? "Historical; related order unavailable" : item.readAt ? "Read" : "Unread"}>{isHistorical ? <Info /> : item.readAt ? <CircleCheck /> : <Circle />}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="notification-empty-state"><Inbox aria-hidden="true" /><strong>{filters.state === "UNREAD" && !hasActiveFilters ? "No unread notifications" : "No notifications match these filters"}</strong><span>{filters.state === "UNREAD" && !hasActiveFilters ? "New operational events will appear here." : "Reset the filters or search the complete history."}</span>{hasActiveFilters && <button type="button" className="btn btn-secondary" onClick={() => { setQueryInput(""); void load({ state: "ALL" }); }}>Reset filters</button>}</div>
          )}
          {data.total > data.pageSize && <nav className="notification-pagination" aria-label="Notification history pages"><button type="button" className="btn btn-secondary" disabled={data.page <= 1 || loading} onClick={() => void load(filters, data.page - 1)}>Previous</button><span>Page {data.page} of {pageCount}</span><button type="button" className="btn btn-secondary" disabled={data.page >= pageCount || loading} onClick={() => void load(filters, data.page + 1)}>Next</button></nav>}
        </section>

        <aside className="notification-detail-panel" aria-label="Notification detail">
          {selected ? (
            <>
              <button type="button" className="notification-mobile-back" onClick={() => setDetailOpen(false)}><ArrowLeft aria-hidden="true" />Back to notifications</button>
              <header><div className={`notification-detail-icon is-${selected.severity.toLowerCase()}`}><SeverityIcon severity={selected.severity} /></div><div><span>{labelSeverity(selected.severity)} priority</span><h2>{selected.title}</h2></div></header>
              <p className="notification-detail-body">{selected.body}</p>
              <dl><div><dt>Category</dt><dd>{labelCategory(selected.category)}</dd></div><div><dt>Received</dt><dd><Clock3 aria-hidden="true" />{formatTime(selected.createdAt, timezone)}</dd></div><div><dt>State</dt><dd>{selected.relatedOrderState === "UNAVAILABLE" ? "History (related order unavailable)" : selected.readAt ? "Read" : "Unread"}</dd></div></dl>
              {selected.relatedOrderState !== "UNAVAILABLE" && <div className="notification-detail-actions">
                <button type="button" className="btn btn-secondary" disabled={pendingItemIds.has(selected.id)} aria-busy={pendingItemIds.has(selected.id)} onClick={() => void setReadState(selected, !selected.readAt)}>{selected.readAt ? <Circle aria-hidden="true" /> : <CircleCheck aria-hidden="true" />}{pendingItemIds.has(selected.id) ? "Updating…" : selected.readAt ? "Mark unread" : "Mark read"}</button>
                {selected.deepLink && canOpenLink(selected.deepLink) && <Link className="btn" href={selected.deepLink}>Open related record <ExternalLink aria-hidden="true" /></Link>}
              </div>}
              {selected.orderId && !permissions.canReadOrders && <AdminNotice>You can read this notification, but the related workspace requires additional access.</AdminNotice>}
              {selected.orderId && permissions.canReadOrders && selected.relatedOrderState === "UNAVAILABLE" && <AdminNotice tone="warning">The related order is unavailable. This notification remains in history.</AdminNotice>}
              {!selected.orderId && selected.deepLink && !canOpenLink(selected.deepLink) && <AdminNotice>You can read this notification, but the related workspace requires additional access.</AdminNotice>}
            </>
          ) : (
            <div className="notification-detail-empty"><Bell aria-hidden="true" /><strong>Select a notification</strong><span>Details and the permitted next action will appear here.</span></div>
          )}
        </aside>
      </div>
      </main>
      <AdminConfirmDialog open={confirmMarkAll} title="Mark filtered notifications as read?" description={`Mark ${data.matchingUnreadCount} matching unread notification${data.matchingUnreadCount === 1 ? "" : "s"} as read?`} confirmLabel="Mark as read" onCancel={() => setConfirmMarkAll(false)} onConfirm={markFilteredRead} />
    </>
  );
}
