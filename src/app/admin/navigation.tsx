"use client";

import type { Role } from "@/domain/access";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AlertCircle, Bell, ChevronLeft, Plus, Search, X } from "lucide-react";
import { useAdminDialogFocus } from "./presentation";
import { AdminMenu, formatAlertCount, onVisit, type MenuCounts } from "./menu";
import { AdminButton, AdminButtonLink, AdminIconButton } from "./ui/admin-controls";
import { checkAdminConnection } from "./ui/admin-connection-bar";
import { adminNavigationHref, type AdminNavigationItem } from "./shared/admin-links";
import { visitFromMenu } from "./shared/menu-visit";
import { clearNavigationReadErrorQuery, createNavigationAlertsController, type TeamAlert } from "./navigation-alerts";

type OrderResult = { id: string; publicReference: string; customerName: string; mobile: string | null; status: string };

export function AdminNavigation({ role, displayName, items, title, back }: { role: Role; displayName: string; items: AdminNavigationItem[]; title?: ReactNode; back?: { href: string; label: string } }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [orders, setOrders] = useState<OrderResult[]>([]);
  const [orderSearchStatus, setOrderSearchStatus] = useState<"loading" | "ready" | "error">("ready");
  const [orderSearchRevision, setOrderSearchRevision] = useState(0);
  const [triageCount, setTriageCount] = useState(0);
  const [summaryStatus, setSummaryStatus] = useState<"loading" | "ready" | "error">("loading");
  const [unreadCount, setUnreadCount] = useState(0);
  const [menuCounts, setMenuCounts] = useState<MenuCounts>({});
  const [alertsOpen, setAlertsOpen] = useState(false);
  const summaryRequestRef = useRef<AbortController | null>(null);
  const alertsDialogRef = useAdminDialogFocus(alertsOpen, () => setAlertsOpen(false));
  const paletteDialogRef = useAdminDialogFocus(paletteOpen, () => setPaletteOpen(false));
  const helpDialogRef = useAdminDialogFocus(helpOpen, () => setHelpOpen(false));
  const searchRef = useRef<HTMLInputElement>(null);
  const firstResultRef = useRef<HTMLAnchorElement>(null);
  const canReadNotifications = items.some((item) => item.id === "notifications" && item.enabled);
  const canReadOrders = items.some((item) => item.id === "orders" && item.enabled);
  // The dashboard lists these orders itself.
  const showTriage = canReadOrders && !items.some((item) => item.id === "dashboard" && item.enabled);
  const canReadReviews = items.some((item) => item.id === "reviews" && item.enabled);
  const countsDuplicates = items.some((item) => item.id === "customers" && item.enabled && item.shortcuts?.some(({ id }) => id === "duplicates"));
  const countsProducts = items.some((item) => item.id === "products" && item.enabled);
  const canCreateOrders = items.some((item) => item.id === "manual-orders" && item.enabled);

  const refreshBadges = useCallback(async () => {
    if (!canReadOrders && !canReadNotifications && !canReadReviews && !countsDuplicates && !countsProducts) {
      // Nothing to count, but this person must also hear that the server cannot be reached.
      void checkAdminConnection();
      return;
    }
    if (summaryRequestRef.current) {
      // The previous request still has no answer, so the connection may be lost without an error.
      summaryRequestRef.current.abort();
      void checkAdminConnection();
    }
    const request = new AbortController();
    summaryRequestRef.current = request;
    setSummaryStatus("loading");
    try {
      const response = await fetch("/api/admin/navigation-summary", { cache: "no-store", signal: request.signal, headers: { "x-admin-request-scope": "navigation-summary" } });
      if (!response.ok) throw new Error("Navigation summary unavailable");
      const { data: summary } = await response.json();
      if (!Number.isInteger(summary?.triageCount) || summary.triageCount < 0 || !Number.isInteger(summary?.unreadCount) || summary.unreadCount < 0) throw new Error("Invalid navigation summary");
      if (request.signal.aborted) return;
      setTriageCount(summary.triageCount);
      setUnreadCount(summary.unreadCount);
      setMenuCounts(summary);
      setSummaryStatus("ready");
    } catch (error) {
      if (request.signal.aborted) return;
      setSummaryStatus("error");
      if (error instanceof TypeError) void checkAdminConnection();
    } finally {
      if (summaryRequestRef.current === request) summaryRequestRef.current = null;
    }
  }, [canReadOrders, canReadNotifications, canReadReviews, countsDuplicates, countsProducts]);

  const [alertsController] = useState(() => createNavigationAlertsController());
  const alertsState = useSyncExternalStore(alertsController.subscribe, alertsController.getSnapshot, alertsController.getSnapshot);
  const { alerts, status: alertsStatus, error: alertsError, pendingIds: pendingAlertIds, markingAll: markingAllAlerts } = alertsState;

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setPaletteOpen(true); }
      if (event.key === "?" && !isTyping(event.target)) { event.preventDefault(); setHelpOpen(true); }
      if (event.key === "Escape") { setPaletteOpen(false); setHelpOpen(false); setAlertsOpen(false); }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  async function openAlerts() {
    setAlertsOpen(true);
    await alertsController.load();
  }

  async function markAlertsRead(id?: string) {
    const updated = await alertsController.markRead(id, refreshBadges);
    if (updated) clearNavigationReadError(id);
  }

  function clearNavigationReadError(notificationId?: string) {
    const queryString = clearNavigationReadErrorQuery(searchParams.toString(), notificationId);
    if (queryString === null) return;
    router.replace(`${pathname}${queryString ? `?${queryString}` : ""}`, { scroll: false });
  }

  async function retryAlerts() {
    if (!alertsError) return;
    if (alertsError.action === "load") await alertsController.load();
    else if (alertsError.action === "read") await markAlertsRead(alertsError.id);
    else await markAlertsRead();
  }

  async function retryNavigationRead() {
    const navigationReadFailureId = searchParams.get("notificationReadError");
    if (!navigationReadFailureId) return;
    const updated = await alertsController.markRead(navigationReadFailureId, refreshBadges);
    if (!updated) {
      alertsController.clearReadError(navigationReadFailureId);
      return;
    }
    clearNavigationReadError(navigationReadFailureId);
  }

  function openAlertOrder(alert: TeamAlert) {
    const href = alert.deepLink;
    if (!alert.orderId || !href) return;
    void alertsController.openOrder(alert.id, href, (destination) => {
      visitFromMenu(destination);
      router.push(destination);
      setAlertsOpen(false);
    }, refreshBadges);
  }

  useEffect(() => { if (paletteOpen) window.setTimeout(() => searchRef.current?.focus(), 0); }, [paletteOpen]);

  useEffect(() => {
    const initial = window.setTimeout(() => void refreshBadges(), 0);
    const syncOrders = () => { void refreshBadges(); setOrderSearchRevision((revision) => revision + 1); };
    const syncNotifications = (event: Event) => setUnreadCount((event as CustomEvent<number>).detail);
    window.addEventListener("metsanilo:orders-refreshed", syncOrders);
    window.addEventListener("metsanilo:notifications-updated", syncNotifications);
    window.addEventListener("metsanilo:reviews-updated", refreshBadges);
    window.addEventListener("metsanilo:customers-updated", refreshBadges);
    window.addEventListener("metsanilo:products-updated", refreshBadges);
    const interval = window.setInterval(() => { if (!document.hidden) void refreshBadges(); }, 30_000);
    return () => {
      summaryRequestRef.current?.abort();
      summaryRequestRef.current = null;
      window.clearTimeout(initial);
      window.clearInterval(interval);
      window.removeEventListener("metsanilo:orders-refreshed", syncOrders);
      window.removeEventListener("metsanilo:notifications-updated", syncNotifications);
      window.removeEventListener("metsanilo:reviews-updated", refreshBadges);
      window.removeEventListener("metsanilo:customers-updated", refreshBadges);
      window.removeEventListener("metsanilo:products-updated", refreshBadges);
    };
  }, [pathname, refreshBadges]);

  useEffect(() => {
    if (!paletteOpen || !canReadOrders) return;
    const request = new AbortController();
    const timeout = window.setTimeout(async () => {
      setOrderSearchStatus("loading");
      try {
        const response = await fetch(`/api/admin/orders/command-search?q=${encodeURIComponent(query.trim())}`, {
          cache: "no-store",
          signal: request.signal,
          headers: { "x-admin-request-scope": "navigation-command-search" },
        });
        if (!response.ok) throw new Error("Order search unavailable");
        const body = await response.json();
        if (!Array.isArray(body.data)) throw new Error("Invalid order search response");
        if (!request.signal.aborted) { setOrders(body.data as OrderResult[]); setOrderSearchStatus("ready"); }
      } catch {
        if (!request.signal.aborted) { setOrders([]); setOrderSearchStatus("error"); }
      }
    }, 150);
    return () => { window.clearTimeout(timeout); request.abort(); };
  }, [canReadOrders, orderSearchRevision, paletteOpen, query]);

  const commands = useMemo(() => {
    const value = query.trim().toLowerCase();
    const routes = items.filter(({ id, enabled }) => enabled && id !== "storefront").map((item) => ({ id: `route-${item.id}`, label: item.label, detail: "Go to module", href: adminNavigationHref(item) }));
    const orderCommands = canReadOrders ? orders.map((order) => ({ id: `order-${order.id}`, label: `${order.publicReference} · ${order.customerName}`, detail: `${order.status.replaceAll("_", " ")}${order.mobile ? ` · ${order.mobile}` : ""}`, href: `/admin/orders/${order.id}` })) : [];
    return [...routes, ...orderCommands].filter((command) => !value || `${command.label} ${command.detail}`.toLowerCase().includes(value)).slice(0, 10);
  }, [canReadOrders, items, orders, query]);

  const triageLabel = summaryStatus === "loading" ? "Orders needing attention: loading count" : summaryStatus === "error" ? "Orders needing attention: count unavailable" : `${triageCount} orders needing attention`;

  return <>
    <AdminMenu items={items} counts={menuCounts} role={role} displayName={displayName} onOpenShortcutHelp={() => setHelpOpen(true)} />
    <header className="ui-shell-header">
    {!alertsOpen && !searchParams.get("notificationReadError") && alertsError && <div className="admin-alerts-error" role="status"><p>{alertsError.message}{alertsError.action === "read" ? " Its read state could not be confirmed." : ""}</p><button type="button" onClick={() => void retryAlerts()}>{alertsError.action === "mark-all" ? "Retry marking all unread as read" : "Retry"}</button></div>}
    {searchParams.get("notificationReadError") && <div className="admin-alerts-error" role="status"><p>The order is open, but the notification’s read state could not be confirmed. Retry to mark it as read.</p><button type="button" onClick={() => void retryNavigationRead()}>Retry</button></div>}
    <div className="ui-header-row">
      <Link className="admin-brand" href="/admin" onClick={onVisit("/admin")} aria-label="Metsänilo operations home"><span className="admin-brand-mark" aria-hidden="true"><i /><i /><i /></span><strong>Metsänilo</strong></Link>
      <span id="ui-header-back" className="ui-header-back-step" />
      {back && <AdminButtonLink kind="quiet" className="ui-button-icon ui-header-back" href={back.href} aria-label={back.label} title={back.label} icon={<ChevronLeft aria-hidden="true" />} />}
      {title && <h1 className="ui-header-title">{title}</h1>}
      {/* Shown only while the phone menu covers the page. */}
      <h1 className="ui-header-menu-title">Menu</h1>
      <AdminButton className="ui-header-search" icon={<Search aria-hidden="true" />} onClick={() => setPaletteOpen(true)}><span>Search</span><kbd aria-hidden="true">⌘K</kbd></AdminButton>
      {showTriage && <Link className={`ui-button ui-button-second ui-button-medium ui-button-icon ui-header-count ui-header-triage${summaryStatus === "ready" && triageCount > 0 ? " is-attention" : ""}`} href="/admin/orders?view=TRIAGE" onClick={onVisit("/admin/orders?view=TRIAGE")} aria-label={triageLabel} title={triageLabel}>
        <AlertCircle aria-hidden="true" />
        <span className="sr-only" role="status" aria-atomic="true">{triageLabel}</span>
        {(summaryStatus !== "ready" || triageCount > 0) && <span className="admin-header-badge" aria-hidden="true">{summaryStatus === "loading" ? "…" : summaryStatus === "error" ? "!" : formatAlertCount(triageCount)}</span>}
      </Link>}
      {canReadNotifications && <AdminIconButton className="ui-header-count" label={`${unreadCount} unread notifications`} icon={<><Bell aria-hidden="true" />{unreadCount > 0 && <span className="admin-header-badge" aria-hidden="true">{formatAlertCount(unreadCount)}</span>}</>} onClick={() => void openAlerts()} />}
      {canCreateOrders && <AdminButtonLink className="ui-header-new" kind="main" href="/admin/manual-orders" onClick={onVisit("/admin/manual-orders")} icon={<Plus aria-hidden="true" />}><span>New order</span></AdminButtonLink>}
      <div id="ui-header-actions" className="ui-header-actions" />
    </div>
    </header>
    {alertsOpen && <div className="admin-command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAlertsOpen(false); }}><section ref={alertsDialogRef} className="admin-shortcut-help admin-alerts-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-alerts-title">
      <div className="section-inline-heading"><div><p className="eyebrow">Operations inbox</p><h2 id="admin-alerts-title">Recent unread</h2></div><button type="button" onClick={() => setAlertsOpen(false)} aria-label="Close notifications"><X aria-hidden="true" /></button></div>
      {alertsError && <div role="alert" className="admin-alerts-error"><p>{alertsError.message}</p><button type="button" onClick={() => void retryAlerts()}>{alertsError.action === "mark-all" ? "Retry marking all unread as read" : "Retry"}</button></div>}
      {(alertsStatus === "idle" || alertsStatus === "loading") && alerts.length === 0
        ? <p className="muted" role="status">Loading alerts…</p>
        : alerts.length === 0
          ? alertsStatus === "ready" ? <p className="muted">You’re all caught up.</p> : null
          : <div className="admin-alerts-list">
              {alerts.map((alert) => <article key={alert.id}><div><strong>{alert.title}</strong><p>{alert.body}</p><small>{new Date(alert.createdAt).toLocaleString("en-FI")}</small></div><div className="admin-alert-actions">{alert.deepLink && alert.orderId && <Link href={alert.deepLink} aria-disabled={pendingAlertIds.size > 0 || markingAllAlerts} onClick={(event) => {
                // The page holds the link to ask about unsaved text first.
                if (event.defaultPrevented) { setAlertsOpen(false); return; }
                event.preventDefault();
                if (pendingAlertIds.size > 0 || markingAllAlerts) return;
                openAlertOrder(alert);
              }}>View order</Link>}{alert.orderId && alert.relatedOrderState === "UNAVAILABLE" && <small role="status">Related order unavailable</small>}{alert.orderId && alert.relatedOrderState === "UNKNOWN" && <small role="status">Order access required</small>}<button type="button" disabled={pendingAlertIds.size > 0 || markingAllAlerts} aria-busy={pendingAlertIds.has(alert.id)} onClick={() => void markAlertsRead(alert.id)}>{pendingAlertIds.has(alert.id) ? "Marking…" : "Mark read"}</button></div></article>)}
            </div>}
      {alerts.length > 0 && <p className="muted admin-alerts-scope-note">Showing your 6 most recent unread notifications. Mark all applies every unread notification to your account.</p>}
      <div className="admin-alerts-footer">{alerts.length > 0 && <button className="btn btn-secondary" type="button" disabled={pendingAlertIds.size > 0 || markingAllAlerts} aria-busy={markingAllAlerts} title="Marks every unread notification for your account, not only the recent alerts shown here." onClick={() => void markAlertsRead()}>{markingAllAlerts ? "Marking all unread…" : "Mark all unread as read"}</button>}<Link className="btn" href="/admin/notifications" onClick={(event) => { setAlertsOpen(false); onVisit("/admin/notifications")(event); }}>Open inbox</Link></div>
    </section></div>}
    {paletteOpen && <div className="admin-command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPaletteOpen(false); }}><section ref={paletteDialogRef} className="admin-command-palette" role="dialog" aria-modal="true" aria-labelledby="admin-command-title"><h2 id="admin-command-title" className="sr-only">Command search</h2><label><span aria-hidden="true"><Search className="w-4 h-4 text-slate-400" /></span><input ref={searchRef} maxLength={160} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); firstResultRef.current?.click(); } }} placeholder="Search orders or go to a module…" /></label><div className="admin-command-results">{commands.map((command, index) => <Link ref={index === 0 ? firstResultRef : undefined} href={command.href} key={command.id} onClick={(event) => { setPaletteOpen(false); onVisit(command.href)(event); }}><span><strong>{command.label}</strong><small>{command.detail}</small></span><kbd>↵</kbd></Link>)}{orderSearchStatus === "loading" && canReadOrders && <p role="status">Searching orders…</p>}{orderSearchStatus === "error" && canReadOrders && <p role="status">Order search unavailable. <button type="button" onClick={() => setOrderSearchRevision((revision) => revision + 1)}>Retry</button></p>}{commands.length === 0 && orderSearchStatus === "ready" && <p>No matching commands.</p>}</div><footer><span>Type to search · Enter opens first result</span><span><kbd>Esc</kbd> close</span></footer></section></div>}
    {helpOpen && <div className="admin-command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setHelpOpen(false); }}><section ref={helpDialogRef} className="admin-shortcut-help" role="dialog" aria-modal="true" aria-labelledby="shortcut-help-title"><div className="section-inline-heading"><div><p className="eyebrow">Operations</p><h2 id="shortcut-help-title">Keyboard shortcuts</h2></div><button type="button" onClick={() => setHelpOpen(false)} aria-label="Close shortcuts"><X aria-hidden="true" /></button></div><dl><div><dt><kbd>⌘/Ctrl K</kbd></dt><dd>Search orders and modules</dd></div><div><dt><kbd>Enter</kbd></dt><dd>Open the focused row</dd></div><div><dt><kbd>Esc</kbd></dt><dd>Close the active panel</dd></div><div><dt><kbd>?</kbd></dt><dd>Show this shortcut list</dd></div></dl></section></div>}
  </>;
}

function isTyping(target: EventTarget | null) { return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable); }
