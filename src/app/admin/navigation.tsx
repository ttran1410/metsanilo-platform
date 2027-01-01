"use client";

import type { Role } from "@/domain/access";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, Bell, ChevronLeft, Plus, Search } from "lucide-react";
import { AdminMenu, formatAlertCount, onVisit, type MenuCounts } from "./menu";
import { AdminButton, AdminButtonLink } from "./ui/admin-controls";
import { checkAdminConnection } from "./ui/admin-connection-bar";
import { AdminDialog } from "./ui/primitives";
import type { AdminNavigationItem } from "./shared/admin-links";
import { SearchEverything } from "./search-everything";

const SHORTCUTS = [["⌘/Ctrl K", "Search everything"], ["Enter", "Open the focused row"], ["Esc", "Close the active panel"], ["?", "Show this list"]];
/** The way back in the header. With `phoneOnly` a computer leaves it out, because its menu leads there. */
export type AdminBack = { href: string; label: string; phoneOnly?: boolean };

export function AdminNavigation({ role, displayName, items, title, back }: { role: Role; displayName: string; items: AdminNavigationItem[]; title?: ReactNode; back?: AdminBack }) {
  const pathname = usePathname();
  const [searchOpen, setSearchOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [triageCount, setTriageCount] = useState(0);
  const [summaryStatus, setSummaryStatus] = useState<"loading" | "ready" | "error">("loading");
  const [unreadCount, setUnreadCount] = useState(0);
  const [menuCounts, setMenuCounts] = useState<MenuCounts>({});
  const summaryRequestRef = useRef<AbortController | null>(null);
  const canReadNotifications = items.some((item) => item.id === "notifications" && item.enabled);
  const canReadOrders = items.some((item) => item.id === "orders" && item.enabled);
  // The dashboard lists these orders itself.
  const showTriage = canReadOrders && !items.some((item) => item.id === "dashboard" && item.enabled);
  const canReadReviews = items.some((item) => item.id === "reviews" && item.enabled);
  const canReadInbox = items.some((item) => item.id === "inbox" && item.enabled);
  const canReadWaitingList = items.some((item) => item.id === "waiting-list" && item.enabled);
  // Possible duplicates and Data ends soon.
  const countsCustomers = items.some((item) => item.id === "customers" && item.enabled && Boolean(item.shortcuts?.length));
  const countsProducts = items.some((item) => item.id === "products" && item.enabled);
  const countsPickers = items.some((item) => item.id === "pickers" && item.enabled && item.shortcuts?.some(({ id }) => id === "to-decide" || id === "to-pay"));
  const canCreateOrders = items.some((item) => item.id === "manual-orders" && item.enabled);

  const refreshBadges = useCallback(async () => {
    if (!canReadInbox && !canReadWaitingList && !canReadOrders && !canReadNotifications && !canReadReviews && !countsCustomers && !countsProducts && !countsPickers) {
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
  }, [canReadInbox, canReadWaitingList, canReadOrders, canReadNotifications, canReadReviews, countsCustomers, countsProducts, countsPickers]);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setSearchOpen(true); }
      if (event.key === "?" && !isTyping(event.target)) { event.preventDefault(); setHelpOpen(true); }
      if (event.key === "Escape") setSearchOpen(false);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  useEffect(() => {
    // The page of notifications knows the number already; anything else leaves it to the server.
    const syncNotifications = (event: Event) => { const unread = (event as CustomEvent<unknown>).detail; if (typeof unread === "number") setUnreadCount(unread); else void refreshBadges(); };
    const initial = window.setTimeout(() => void refreshBadges(), 0);
    window.addEventListener("metsanilo:orders-refreshed", refreshBadges);
    window.addEventListener("metsanilo:notifications-updated", syncNotifications);
    window.addEventListener("metsanilo:reviews-updated", refreshBadges);
    window.addEventListener("metsanilo:customers-updated", refreshBadges);
    window.addEventListener("metsanilo:pickers-updated", refreshBadges);
    window.addEventListener("metsanilo:waiting-list-updated", refreshBadges);
    window.addEventListener("metsanilo:products-updated", refreshBadges);
    window.addEventListener("metsanilo:inbox-updated", refreshBadges);
    const interval = window.setInterval(() => { if (!document.hidden) void refreshBadges(); }, 30_000);
    return () => {
      summaryRequestRef.current?.abort();
      summaryRequestRef.current = null;
      window.clearTimeout(initial);
      window.clearInterval(interval);
      window.removeEventListener("metsanilo:inbox-updated", refreshBadges);
      window.removeEventListener("metsanilo:orders-refreshed", refreshBadges);
      window.removeEventListener("metsanilo:notifications-updated", syncNotifications);
      window.removeEventListener("metsanilo:reviews-updated", refreshBadges);
      window.removeEventListener("metsanilo:customers-updated", refreshBadges);
      window.removeEventListener("metsanilo:pickers-updated", refreshBadges);
      window.removeEventListener("metsanilo:waiting-list-updated", refreshBadges);
      window.removeEventListener("metsanilo:products-updated", refreshBadges);
    };
  }, [pathname, refreshBadges]);

  const triageLabel = summaryStatus === "loading" ? "Orders needing attention: loading count" : summaryStatus === "error" ? "Orders needing attention: count unavailable" : `${triageCount} orders needing attention`;

  return <>
    <AdminMenu items={items} counts={menuCounts} role={role} displayName={displayName} onOpenShortcutHelp={() => setHelpOpen(true)} />
    <header className="ui-shell-header">
    <div className="ui-header-row">
      <Link className="admin-brand" href="/admin" onClick={onVisit()} aria-label="Metsänilo operations home"><span className="admin-brand-mark" aria-hidden="true"><i /><i /><i /></span><strong>Metsänilo</strong></Link>
      <span id="ui-header-back" className="ui-header-back-step" />
      {back && <AdminButtonLink kind="quiet" className={`ui-button-icon ui-header-back${back.phoneOnly ? " ui-header-back-phone" : ""}`} href={back.href} aria-label={back.label} title={back.label} icon={<ChevronLeft aria-hidden="true" />} />}
      {title && <h1 className="ui-header-title">{title}</h1>}
      {/* Shown only while the phone menu covers the page. */}
      <h1 className="ui-header-menu-title">Menu</h1>
      <AdminButton className="ui-header-search" icon={<Search aria-hidden="true" />} onClick={() => setSearchOpen(true)}><span>Search</span><kbd aria-hidden="true">⌘K</kbd></AdminButton>
      {showTriage && <Link className={`ui-button ui-button-second ui-button-medium ui-button-icon ui-header-count ui-header-triage${summaryStatus === "ready" && triageCount > 0 ? " is-attention" : ""}`} href="/admin/orders?view=TRIAGE" onClick={onVisit()} aria-label={triageLabel} title={triageLabel}>
        <AlertCircle aria-hidden="true" />
        <span className="sr-only" role="status" aria-atomic="true">{triageLabel}</span>
        {(summaryStatus !== "ready" || triageCount > 0) && <span className="admin-header-badge" aria-hidden="true">{summaryStatus === "loading" ? "…" : summaryStatus === "error" ? "!" : formatAlertCount(triageCount)}</span>}
      </Link>}
      {canReadNotifications && <Link className="ui-button ui-button-quiet ui-button-medium ui-button-icon ui-header-count ui-header-bell" href="/admin/notifications" onClick={onVisit()} aria-label={`${unreadCount} unread notifications`} title="Notifications"><Bell aria-hidden="true" />{unreadCount > 0 && <span className="ui-header-dot" aria-hidden="true" />}</Link>}
      {canCreateOrders && <AdminButtonLink className="ui-header-new" kind="main" href="/admin/manual-orders" onClick={onVisit()} icon={<Plus aria-hidden="true" />}><span>New<span> order</span></span></AdminButtonLink>}
      <div id="ui-header-actions" className="ui-header-actions" />
    </div>
    </header>
    {searchOpen && <SearchEverything items={items} onClose={() => setSearchOpen(false)} />}
    {helpOpen && <AdminDialog title="Keyboard shortcuts" onClose={() => setHelpOpen(false)} onSubmit={() => setHelpOpen(false)}><dl className="ui-shortcuts">{SHORTCUTS.map(([keys, what]) => <div key={keys}><dt><kbd>{keys}</kbd></dt><dd>{what}</dd></div>)}</dl></AdminDialog>}
  </>;
}

function isTyping(target: EventTarget | null) { return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable); }
