"use client";

import type { Role } from "@/domain/access";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  LayoutDashboard,
  BarChart3,
  AlertCircle,
  ShoppingBag,
  Calendar,
  CalendarRange,
  PlusCircle,
  Users,
  Package,
  Settings,
  Search,
  Keyboard,
  Bell,
  ChevronLeft,
  ChevronRight,
  User,
  KeyRound,
  Store,
  ChevronDown,
  Shield,
  MessageSquareQuote,
  UserCog,
  X,
  Image as ImageIcon,
  Palette,
} from "lucide-react";
import { useAdminDialogFocus } from "./presentation";
import { SignOutButton } from "./sign-out-button";
import { checkAdminConnection } from "./ui/admin-connection-bar";
import { adminNavigationHref } from "./shared/admin-links";
import { clearNavigationReadErrorQuery, createNavigationAlertsController, type TeamAlert } from "./navigation-alerts";

type NavItem = { id: string; label: string; group: string; href?: string; enabled: boolean };
type OrderResult = { id: string; publicReference: string; customerName: string; mobile: string | null; status: string };

function formatAlertCount(count: number) {
  return count > 99 ? "99+" : String(count);
}

function NavIcon({ id }: { id: string }) {
  const props = { className: "w-4 h-4 stroke-[1.8]" };
  switch (id) {
    case "dashboard": return <LayoutDashboard {...props} />;
    case "notifications": return <Bell {...props} />;
    case "reports": return <BarChart3 {...props} />;
    case "triage": return <AlertCircle {...props} />;
    case "orders": return <ShoppingBag {...props} />;
    case "availability": return <Calendar {...props} />;
    case "manual-orders": return <PlusCircle {...props} />;
    case "customers": return <Users {...props} />;
    case "reviews": return <MessageSquareQuote {...props} />;
    case "products": return <Package {...props} />;
    case "seasons": return <CalendarRange {...props} />;
    case "users": return <UserCog {...props} />;
    case "settings": return <Settings {...props} />;
    case "media": return <ImageIcon {...props} />;
    case "theme": return <Palette {...props} />;
    case "audit": return <Shield {...props} />;
    default: return <Shield {...props} />;
  }
}

export function AdminNavigation({ role, displayName, email, items }: { role: Role; displayName: string; email: string | null; items: NavItem[] }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [orders, setOrders] = useState<OrderResult[]>([]);
  const [orderSearchStatus, setOrderSearchStatus] = useState<"loading" | "ready" | "error">("ready");
  const [orderSearchRevision, setOrderSearchRevision] = useState(0);
  const [triageCount, setTriageCount] = useState(0);
  const [summaryStatus, setSummaryStatus] = useState<"loading" | "ready" | "error">("loading");
  const [unreadCount, setUnreadCount] = useState(0);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const summaryRequestRef = useRef<AbortController | null>(null);
  const alertsDialogRef = useAdminDialogFocus(alertsOpen, () => setAlertsOpen(false));
  const paletteDialogRef = useAdminDialogFocus(paletteOpen, () => setPaletteOpen(false));
  const helpDialogRef = useAdminDialogFocus(helpOpen, () => setHelpOpen(false));
  const searchRef = useRef<HTMLInputElement>(null);
  const canReadNotifications = items.some((item) => item.id === "notifications" && item.enabled);
  const canReadOrders = items.some((item) => item.id === "orders" && item.enabled);

  const refreshBadges = useCallback(async () => {
    if (!canReadOrders && !canReadNotifications) {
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
      setSummaryStatus("ready");
    } catch (error) {
      if (request.signal.aborted) return;
      setSummaryStatus("error");
      if (error instanceof TypeError) void checkAdminConnection();
    } finally {
      if (summaryRequestRef.current === request) summaryRequestRef.current = null;
    }
  }, [canReadOrders, canReadNotifications]);

  const [alertsController] = useState(() => createNavigationAlertsController());
  const alertsState = useSyncExternalStore(alertsController.subscribe, alertsController.getSnapshot, alertsController.getSnapshot);
  const { alerts, status: alertsStatus, error: alertsError, pendingIds: pendingAlertIds, markingAll: markingAllAlerts } = alertsState;

  useEffect(() => {
    const initial = window.setTimeout(() => {
      try { setCollapsed(window.localStorage.getItem("metsanilo-admin-rail") === "collapsed"); } catch { /* Preference is optional. */ }
    }, 0);
    return () => window.clearTimeout(initial);
  }, [pathname]);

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
    const interval = window.setInterval(() => { if (!document.hidden) void refreshBadges(); }, 30_000);
    return () => {
      summaryRequestRef.current?.abort();
      summaryRequestRef.current = null;
      window.clearTimeout(initial);
      window.clearInterval(interval);
      window.removeEventListener("metsanilo:orders-refreshed", syncOrders);
      window.removeEventListener("metsanilo:notifications-updated", syncNotifications);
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
    const routes = items.filter(({ enabled }) => enabled).map((item) => ({ id: `route-${item.id}`, label: item.label, detail: "Go to module", href: adminNavigationHref(item) }));
    const orderCommands = canReadOrders ? orders.map((order) => ({ id: `order-${order.id}`, label: `${order.publicReference} · ${order.customerName}`, detail: `${order.status.replaceAll("_", " ")}${order.mobile ? ` · ${order.mobile}` : ""}`, href: `/admin/orders/${order.id}` })) : [];
    return [...routes, ...orderCommands].filter((command) => !value || `${command.label} ${command.detail}`.toLowerCase().includes(value)).slice(0, 10);
  }, [canReadOrders, items, orders, query]);

  function toggleRail() {
    const next = !collapsed;
    setCollapsed(next);
    try { window.localStorage.setItem("metsanilo-admin-rail", next ? "collapsed" : "expanded"); } catch { /* Preference is optional. */ }
  }

  const triageLabel = summaryStatus === "loading" ? "Orders needing attention: loading count" : summaryStatus === "error" ? "Orders needing attention: count unavailable" : `${triageCount} orders needing attention`;

  return <header className={`admin-shell-header${collapsed ? " rail-collapsed" : ""}`} data-collapsed={collapsed || undefined}>
    {!alertsOpen && !searchParams.get("notificationReadError") && alertsError && <div className="admin-alerts-error" role="status"><p>{alertsError.message}{alertsError.action === "read" ? " Its read state could not be confirmed." : ""}</p><button type="button" onClick={() => void retryAlerts()}>{alertsError.action === "mark-all" ? "Retry marking all unread as read" : "Retry"}</button></div>}
    {searchParams.get("notificationReadError") && <div className="admin-alerts-error" role="status"><p>The order is open, but the notification’s read state could not be confirmed. Retry to mark it as read.</p><button type="button" onClick={() => void retryNavigationRead()}>Retry</button></div>}
    <div className="admin-shell-brand">
      <Link className="admin-brand" href="/admin" aria-label="Metsänilo operations home"><span className="admin-brand-mark" aria-hidden="true"><i /><i /><i /></span><span><strong>Metsänilo</strong><small>Operations</small></span></Link>
      <div className="admin-header-actions">
        <div className="admin-quick-tools" aria-label="Operations shortcuts">
          <button className="admin-quick-tool" type="button" onClick={() => setPaletteOpen(true)} aria-label="Open command search">
            <Search className="w-3.5 h-3.5" />
            <span>Quick search</span>
            <kbd>⌘K</kbd>
          </button>
          <button className="admin-quick-tool admin-icon-button" type="button" onClick={() => setHelpOpen(true)} aria-label="Open keyboard shortcuts" title="Keyboard shortcuts">
            <Keyboard className="w-3.5 h-3.5" />
          </button>
          {canReadNotifications && <button className="admin-quick-tool admin-icon-button" type="button" onClick={() => void openAlerts()} aria-label={`${unreadCount} unread notifications`} title="Notifications">
            <Bell className="w-3.5 h-3.5" />
            {unreadCount > 0 && <b className="admin-header-badge" aria-label={`${unreadCount} unread notifications`}>{formatAlertCount(unreadCount)}</b>}
          </button>}
          {canReadOrders && <Link className={`admin-quick-tool admin-icon-button${summaryStatus === "ready" && triageCount > 0 ? " is-attention" : ""}`} href="/admin/orders?view=TRIAGE" aria-label={triageLabel} title={triageLabel}>
            <AlertCircle className="w-3.5 h-3.5" />
            <span className="sr-only" role="status" aria-atomic="true">{triageLabel}</span>
            {(summaryStatus !== "ready" || triageCount > 0) && <span className="admin-header-badge" aria-hidden="true">{summaryStatus === "loading" ? "…" : summaryStatus === "error" ? "!" : formatAlertCount(triageCount)}</span>}
          </Link>}
        </div>
        <AdminUserMenu displayName={displayName} email={email} role={role} />
      </div>
      <button className="admin-menu-toggle" type="button" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-expanded={menuOpen} aria-controls="admin-navigation" onClick={() => setMenuOpen((open) => !open)}><span className="admin-menu-icon" aria-hidden="true"><i /><i /><i /></span><span>{menuOpen ? "Close" : "Menu"}</span></button>
    </div>
    <aside id="admin-navigation" className={`admin-sidebar${menuOpen ? " open" : ""}${collapsed ? " collapsed" : ""}`} data-open={menuOpen || undefined} data-collapsed={collapsed || undefined}>
      <button
        className="admin-rail-edge-toggle"
        type="button"
        onClick={toggleRail}
        aria-label={collapsed ? "Expand sidebar navigation" : "Collapse sidebar navigation"}
        title={collapsed ? "Expand sidebar navigation" : "Collapse sidebar navigation"}
      >
        {collapsed ? <ChevronRight className="w-3.5 h-3.5 stroke-[2]" /> : <ChevronLeft className="w-3.5 h-3.5 stroke-[2]" />}
      </button>

      <nav aria-label="Operations modules" className="admin-nav">
        {Array.from(new Set(items.filter((item) => item.enabled).map((item) => item.group))).map((group) => (
          <div className="admin-nav-group" key={group}>
            <span className="admin-nav-group-label">{group}</span>
            {items.filter((item) => item.enabled && item.group === group).map((item) => {
              const href = adminNavigationHref(item);
              const active = item.id === "dashboard" ? pathname === "/admin" : item.id === "orders" ? pathname === "/admin/orders" : pathname === href || pathname.startsWith(`${href}/`);
              return (
                <Link
                  className={`admin-nav-link${active ? " active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  href={href}
                  onClick={() => {
                    setMenuOpen(false);
                  }}
                  key={item.id}
                  title={collapsed ? item.label : undefined}
                >
                  <span className="admin-nav-icon" aria-hidden="true"><NavIcon id={item.id} /></span>
                  <span className="admin-nav-label">{item.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="admin-sidebar-footer">
        {!collapsed && <span>Need help?</span>}
        {!collapsed && <a href="mailto:tranthanhtuan1410@gmail.com">Contact support</a>}
      </div>
    </aside>

    {alertsOpen && <div className="admin-command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAlertsOpen(false); }}><section ref={alertsDialogRef} className="admin-shortcut-help admin-alerts-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-alerts-title">
      <div className="section-inline-heading"><div><p className="eyebrow">Operations inbox</p><h2 id="admin-alerts-title">Recent unread</h2></div><button type="button" onClick={() => setAlertsOpen(false)} aria-label="Close notifications"><X aria-hidden="true" /></button></div>
      {alertsError && <div role="alert" className="admin-alerts-error"><p>{alertsError.message}</p><button type="button" onClick={() => void retryAlerts()}>{alertsError.action === "mark-all" ? "Retry marking all unread as read" : "Retry"}</button></div>}
      {(alertsStatus === "idle" || alertsStatus === "loading") && alerts.length === 0
        ? <p className="muted" role="status">Loading alerts…</p>
        : alerts.length === 0
          ? alertsStatus === "ready" ? <p className="muted">You’re all caught up.</p> : null
          : <div className="admin-alerts-list">
              {alerts.map((alert) => <article key={alert.id}><div><strong>{alert.title}</strong><p>{alert.body}</p><small>{new Date(alert.createdAt).toLocaleString("en-FI")}</small></div><div className="admin-alert-actions">{alert.deepLink && alert.orderId && <Link href={alert.deepLink} aria-disabled={pendingAlertIds.size > 0 || markingAllAlerts} onClick={(event) => {
                event.preventDefault();
                if (pendingAlertIds.size > 0 || markingAllAlerts) return;
                openAlertOrder(alert);
              }}>View order</Link>}{alert.orderId && alert.relatedOrderState === "UNAVAILABLE" && <small role="status">Related order unavailable</small>}{alert.orderId && alert.relatedOrderState === "UNKNOWN" && <small role="status">Order access required</small>}<button type="button" disabled={pendingAlertIds.size > 0 || markingAllAlerts} aria-busy={pendingAlertIds.has(alert.id)} onClick={() => void markAlertsRead(alert.id)}>{pendingAlertIds.has(alert.id) ? "Marking…" : "Mark read"}</button></div></article>)}
            </div>}
      {alerts.length > 0 && <p className="muted admin-alerts-scope-note">Showing your 6 most recent unread notifications. Mark all applies every unread notification to your account.</p>}
      <div className="admin-alerts-footer">{alerts.length > 0 && <button className="btn btn-secondary" type="button" disabled={pendingAlertIds.size > 0 || markingAllAlerts} aria-busy={markingAllAlerts} title="Marks every unread notification for your account, not only the recent alerts shown here." onClick={() => void markAlertsRead()}>{markingAllAlerts ? "Marking all unread…" : "Mark all unread as read"}</button>}<Link className="btn" href="/admin/notifications" onClick={() => setAlertsOpen(false)}>Open inbox</Link></div>
    </section></div>}
    {paletteOpen && <div className="admin-command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPaletteOpen(false); }}><section ref={paletteDialogRef} className="admin-command-palette" role="dialog" aria-modal="true" aria-labelledby="admin-command-title"><h2 id="admin-command-title" className="sr-only">Command search</h2><label><span aria-hidden="true"><Search className="w-4 h-4 text-slate-400" /></span><input ref={searchRef} maxLength={160} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && commands[0]) { event.preventDefault(); setPaletteOpen(false); router.push(commands[0].href); } }} placeholder="Search orders or go to a module…" /></label><div className="admin-command-results">{commands.map((command) => <Link href={command.href} key={command.id} onClick={() => setPaletteOpen(false)}><span><strong>{command.label}</strong><small>{command.detail}</small></span><kbd>↵</kbd></Link>)}{orderSearchStatus === "loading" && canReadOrders && <p role="status">Searching orders…</p>}{orderSearchStatus === "error" && canReadOrders && <p role="status">Order search unavailable. <button type="button" onClick={() => setOrderSearchRevision((revision) => revision + 1)}>Retry</button></p>}{commands.length === 0 && orderSearchStatus === "ready" && <p>No matching commands.</p>}</div><footer><span>Type to search · Enter opens first result</span><span><kbd>Esc</kbd> close</span></footer></section></div>}
    {helpOpen && <div className="admin-command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setHelpOpen(false); }}><section ref={helpDialogRef} className="admin-shortcut-help" role="dialog" aria-modal="true" aria-labelledby="shortcut-help-title"><div className="section-inline-heading"><div><p className="eyebrow">Operations</p><h2 id="shortcut-help-title">Keyboard shortcuts</h2></div><button type="button" onClick={() => setHelpOpen(false)} aria-label="Close shortcuts"><X aria-hidden="true" /></button></div><dl><div><dt><kbd>⌘/Ctrl K</kbd></dt><dd>Search orders and modules</dd></div><div><dt><kbd>J / K</kbd></dt><dd>Move through the order queue</dd></div><div><dt><kbd>Enter</kbd></dt><dd>View the focused order</dd></div><div><dt><kbd>E</kbd></dt><dd>Prepare the next order action</dd></div><div><dt><kbd>Esc</kbd></dt><dd>Close the active panel</dd></div><div><dt><kbd>?</kbd></dt><dd>Show this shortcut list</dd></div></dl></section></div>}
  </header>;
}

function isTyping(target: EventTarget | null) { return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable); }

function AdminUserMenu({ displayName, email, role }: { displayName: string; email: string | null; role: Role }) {
  return (
    <details className="admin-user-menu">
      <summary>
        <span className="admin-avatar" aria-hidden="true">{displayName.slice(0, 1).toUpperCase()}</span>
        <span className="admin-user-copy"><strong>{displayName}</strong><small>{email ?? role}</small></span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
      </summary>
      <div className="admin-user-dropdown">
        <Link href="/admin/profile" className="flex items-center gap-2">
          <User className="w-3.5 h-3.5 text-slate-500" />
          <span>My profile</span>
        </Link>
        <Link href="/admin/change-password" className="flex items-center gap-2">
          <KeyRound className="w-3.5 h-3.5 text-slate-500" />
          <span>Change password</span>
        </Link>
        <Link href="/fi" className="flex items-center gap-2">
          <Store className="w-3.5 h-3.5 text-slate-500" />
          <span>View storefront</span>
        </Link>
        <div className="admin-user-divider" />
        <SignOutButton />
      </div>
    </details>
  );
}
