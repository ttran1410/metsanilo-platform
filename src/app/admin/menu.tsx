"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  BarChart3, CalendarDays, CalendarRange, ChevronDown, ChevronRight, ChevronUp, Circle, Ellipsis, Inbox, Keyboard, KeyRound, LayoutDashboard, LifeBuoy, ListOrdered, Menu, MessageSquareQuote,
  Package, PackageOpen, PanelLeftClose, PanelLeftOpen, ScrollText, Settings, ShoppingBag, Store, Trees, User, UserCog, Users, type LucideIcon,
} from "lucide-react";
import type { Role } from "@/domain/access";
import { readStored, writeStored } from "@/lib/browser-storage";
import { SignOutButton } from "./sign-out-button";
import { adminNavigationHref, type AdminNavigationItem, type AdminShortcut } from "./shared/admin-links";
import { subscribeToVisits, visitFromMenu } from "./shared/menu-visit";
import { AdminIconButton, initials } from "./ui/admin-controls";
import "./ui/admin-menu.css";

/** Which rules it follows: docs/design/admin-redesign/rules.md#left-menu. */

const ICONS: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard, orders: ShoppingBag, inbox: Inbox, "waiting-list": ListOrdered, availability: CalendarDays, customers: Users, pickers: Trees, products: Package, seasons: CalendarRange,
  reviews: MessageSquareQuote, storefront: Store, reports: BarChart3, users: UserCog, audit: ScrollText, settings: Settings,
};
const ROLE_NAMES: Record<Role, string> = { ADMIN: "Admin", MANAGER: "Manager", STAFF: "Staff", CONTENT_CREATOR: "Content creator" };
/** Long enough to cross the gap to the panel, and to pass a module without opening it. */
const PEEK_MS = 150;

export type MenuCounts = { inboxCount?: number; unknownQuestionCount?: number; ordersTodayCount?: number; toConfirmCount?: number; unpaidCount?: number; pendingReviewCount?: number; duplicateCustomerCount?: number; endingCustomerCount?: number; productsNeedingWorkCount?: number; pickersToDecideCount?: number; purchasesToPayCount?: number; waitingListToContactCount?: number };
type Waiting = { count: number; words: string };
function waitingFor(id: string, counts: MenuCounts): Waiting | null {
  const [count, words] = id === "orders" ? [counts.ordersTodayCount, "not finished today"]
    : id === "to-confirm" ? [counts.toConfirmCount, "waiting"]
    : id === "unpaid" ? [counts.unpaidCount, "waiting"]
    : id === "duplicates" ? [counts.duplicateCustomerCount, "to check"]
    : id === "data-ends" ? [counts.endingCustomerCount, "to decide"]
    : id === "to-decide" ? [counts.pickersToDecideCount, "waiting"]
    : id === "to-pay" ? [counts.purchasesToPayCount, "to pay"]
    : id === "waiting-list" ? [counts.waitingListToContactCount, "to contact"]
    : id === "inbox" || id === "needs-reply" ? [counts.inboxCount, "waiting for a reply"]
    : id === "bot-answers" ? [counts.unknownQuestionCount, "not understood"]
    : id === "needs-work" ? [counts.productsNeedingWorkCount, "to finish"]
    : id === "reviews" ? [counts.pendingReviewCount, "waiting for approval"]
    : [];
  return count && words ? { count, words } : null;
}
export function formatAlertCount(count: number) {
  return count > 99 ? "99+" : String(count);
}

// Kept in this browser. The copy in memory keeps the menu working when the browser stores nothing.
const RAIL_KEY = "metsanilo-admin-rail";
const OPENED_KEY = "metsanilo-admin-menu-opened";
type SettingKey = typeof RAIL_KEY | typeof OPENED_KEY;
const memory = new Map<SettingKey, string>();
const settingListeners = new Set<() => void>();
function readSetting(key: SettingKey) {
  try { return memory.get(key) ?? readStored(key) ?? ""; } catch { return ""; }
}
function saveSetting(key: SettingKey, value: string) {
  memory.set(key, value);
  try { writeStored(key, value); } catch { /* Kept until the page is loaded again. */ }
  settingListeners.forEach((listener) => listener());
}
const PHONE = "(max-width: 639px)";
const TABLET = "(max-width: 1023px)";
function subscribeToLayout(listener: () => void) {
  settingListeners.add(listener);
  const queries = [PHONE, TABLET].map((query) => window.matchMedia(query));
  queries.forEach((query) => query.addEventListener("change", listener));
  return () => { settingListeners.delete(listener); queries.forEach((query) => query.removeEventListener("change", listener)); };
}
type Layout = "open" | "collapsed" | "phone";
/** A tablet starts collapsed until somebody chooses. */
function readLayout(): Layout {
  if (window.matchMedia(PHONE).matches) return "phone";
  const saved = readSetting(RAIL_KEY);
  return saved === "collapsed" || (!saved && window.matchMedia(TABLET).matches) ? "collapsed" : "open";
}

function isAt(href: string, pathname: string, params: URLSearchParams) {
  const target = new URL(href, "http://admin");
  // The deliveries have no place of their own in the menu: they open from the pickup desk.
  const here = (key: string) => key === "mode" && params.get(key) === "DELIVERIES" ? "TERMINAL" : params.get(key);
  // The inbox opens with "Needs reply" and leaves that out of its address. Its other views are no shortcut.
  if (target.pathname === "/admin/inbox" && (params.get("view") ?? "needs_reply") !== "needs_reply") return false;
  return target.pathname === pathname && [...target.searchParams].every(([key, value]) => here(key) === value);
}
function isInside(item: AdminNavigationItem, pathname: string) {
  if (item.id === "dashboard") return pathname === "/admin";
  if (item.id === "orders" && pathname.startsWith("/admin/manual-orders")) return true;
  const roots = [adminNavigationHref(item), ...(item.shortcuts ?? []).map(({ href }) => href.split("?")[0])];
  return roots.some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

/** Says that the click opens a page, unless it opens another tab. */
export function onVisit(then?: () => void) {
  return (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    visitFromMenu();
    then?.();
  };
}

function Count({ waiting }: { waiting: Waiting | null }) {
  return waiting && <span className="ui-menu-count"><span aria-hidden="true">{formatAlertCount(waiting.count)}</span><span className="sr-only">, {waiting.count} {waiting.words}</span></span>;
}

function Shortcuts({ id, shortcuts, activeId, counts, onOpen }: { id?: string; shortcuts: AdminShortcut[]; activeId?: string; counts: MenuCounts; onOpen?: () => void }) {
  return <ul id={id} className="ui-menu-shortcuts">{shortcuts.map((shortcut) => (
    <li key={shortcut.id}><Link href={shortcut.href} aria-current={shortcut.id === activeId ? "page" : undefined} onClick={onVisit(onOpen)}><span>{shortcut.label}</span><Count waiting={waitingFor(shortcut.id, counts)} /></Link></li>
  ))}</ul>;
}

/** The shortcuts beside the menu, in the top layer, so nothing in the menu moves and no page covers them. */
function PeekPanel({ rowRef, title, onClose, children, ...hover }: { rowRef: RefObject<HTMLDivElement | null>; title?: string; onClose: () => void; children?: ReactNode; onPointerEnter: (event: PointerEvent) => void; onPointerLeave: (event: PointerEvent) => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const panel = panelRef.current; const row = rowRef.current;
    if (!panel || !row) return;
    const close = () => closeRef.current();
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    const scroller = row.closest("nav");
    panel.showPopover();
    const target = row.getBoundingClientRect();
    panel.style.left = `${target.right + 4}px`;
    panel.style.top = `${Math.max(8, Math.min(target.top, window.innerHeight - panel.offsetHeight - 8))}px`;
    document.addEventListener("keydown", closeOnEscape);
    scroller?.addEventListener("scroll", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      scroller?.removeEventListener("scroll", close);
      window.removeEventListener("resize", close);
    };
  }, [rowRef]);
  return <div ref={panelRef} className="ui-menu-panel ui-menu-peek" popover="manual" {...hover}>{title && <strong>{title}</strong>}{children}</div>;
}

function MenuModule({ item, layout, keptOpen, counts }: { item: AdminNavigationItem; layout: Layout; keptOpen: boolean; counts: MenuCounts }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const shortcutsId = useId();
  const rowRef = useRef<HTMLDivElement>(null);
  const linkRef = useRef<HTMLAnchorElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [peeking, setPeeking] = useState(false);
  const [closedHere, setClosedHere] = useState(false);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const href = adminNavigationHref(item);
  const shortcuts = item.shortcuts ?? [];
  const inside = isInside(item, pathname);
  const activeId = shortcuts.find((shortcut) => isAt(shortcut.href, pathname, params))?.id;
  const collapsed = layout === "collapsed";
  // The shortcut you are on carries the mark, unless the collapsed menu hides it.
  const current = !inside ? undefined : !activeId ? "page" : collapsed ? "true" : undefined;
  const expanded = !collapsed && shortcuts.length > 0 && (keptOpen || (inside && !closedHere));
  const canPeek = collapsed || (layout === "open" && shortcuts.length > 0 && !expanded);
  // Its open shortcut "Needs reply" has the same number.
  const waiting = item.id === "inbox" && expanded ? null : waitingFor(item.id, counts);
  const Icon = ICONS[item.id] ?? Circle;

  function peekLater(next: boolean) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPeeking(next), PEEK_MS);
  }
  function stopPeeking() {
    window.clearTimeout(timer.current);
    setPeeking(false);
  }
  const hover = {
    onPointerEnter: (event: PointerEvent) => { if (event.pointerType === "mouse") peekLater(true); },
    onPointerLeave: (event: PointerEvent) => { if (event.pointerType === "mouse") peekLater(false); },
  };
  function toggle() {
    stopPeeking();
    const opened = new Set(readSetting(OPENED_KEY).split(",").filter(Boolean));
    if (expanded) { opened.delete(item.id); setClosedHere(true); }
    else if (inside) setClosedHere(false);
    else opened.add(item.id);
    saveSetting(OPENED_KEY, [...opened].join(","));
  }
  /** The name opens the page with its shortcuts under it. On that page already, it does what the arrow does. */
  function openModule(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (layout === "open" && shortcuts.length > 0 && pathname === href && params.size === 0) {
      event.preventDefault();
      toggle();
      return;
    }
    stopPeeking();
    setClosedHere(false);
    visitFromMenu();
  }

  return (
    <li
      className="ui-menu-module"
      data-module={item.id}
      onBlur={(event) => { if (collapsed && !event.currentTarget.contains(event.relatedTarget)) stopPeeking(); }}
    >
      <div ref={rowRef} className="ui-menu-row" data-inside={inside || undefined} data-current={current && true} {...hover}>
        <Link ref={linkRef} href={href} aria-current={current} onClick={openModule} onFocus={(event) => { if (collapsed && event.target.matches(":focus-visible")) setPeeking(true); }}>
          <Icon aria-hidden="true" /><span className="ui-menu-label">{item.label}</span><Count waiting={waiting} />
          {layout === "phone" && shortcuts.length === 0 && <ChevronRight className="ui-menu-go" aria-hidden="true" />}
        </Link>
        {!collapsed && shortcuts.length > 0 && <button type="button" className="ui-menu-arrow" aria-label={`Shortcuts in ${item.label}`} aria-expanded={expanded} aria-controls={expanded ? shortcutsId : undefined} onClick={toggle}>
          {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
        </button>}
      </div>
      {expanded && <Shortcuts id={shortcutsId} shortcuts={shortcuts} activeId={activeId} counts={counts} />}
      {peeking && canPeek && <PeekPanel
        rowRef={rowRef}
        title={collapsed ? item.label : undefined}
        onClose={() => {
          // Focus inside the closing panel would be lost.
          if (document.activeElement?.closest(".ui-menu-peek")) linkRef.current?.focus();
          stopPeeking();
        }}
        {...hover}
      >{shortcuts.length > 0 && <Shortcuts shortcuts={shortcuts} activeId={activeId} counts={counts} onOpen={stopPeeking} />}</PeekPanel>}
    </li>
  );
}

export function AdminMenu({ items, counts, role, displayName, onOpenShortcutHelp }: { items: AdminNavigationItem[]; counts: MenuCounts; role: Role; displayName: string; onOpenShortcutHelp: () => void }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const layout = useSyncExternalStore(subscribeToLayout, readLayout, () => "open" as const);
  const opened = useSyncExternalStore(subscribeToLayout, () => readSetting(OPENED_KEY), () => "").split(",");
  const [phoneMenuOpen, setPhoneMenuOpen] = useState(false);
  const menuTabRef = useRef<HTMLButtonElement>(null);
  const modules = items.filter((item) => item.enabled && item.group && (!item.phoneOnly || layout === "phone"));
  const collapsed = layout === "collapsed";

  // A link can lead to the page you are on, and then nothing else closes the menu.
  useEffect(() => subscribeToVisits(() => setPhoneMenuOpen(false)), []);
  useEffect(() => {
    if (!phoneMenuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      // Escape closes search, notifications or the account menu first.
      if (event.key !== "Escape" || document.querySelector("[aria-modal=true], .ui-account-panel:popover-open")) return;
      setPhoneMenuOpen(false);
      menuTabRef.current?.focus();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [phoneMenuOpen]);

  const orders = modules.find(({ id }) => id === "orders");
  const shortcutTab = (id: string, label: string, Icon: LucideIcon) => (orders?.shortcuts ?? []).filter((shortcut) => shortcut.id === id).map(({ href }) => ({ id, label, Icon, href, current: isAt(href, pathname, params), waiting: null }));
  const packing = shortcutTab("packing", "Packing", PackageOpen);
  const pickup = shortcutTab("pickup", "Pickup", Store);
  const tabs = [
    ...(modules.some(({ id }) => id === "dashboard") ? [{ id: "today", label: "Today", Icon: LayoutDashboard, href: "/admin", current: pathname === "/admin", waiting: null }] : []),
    ...(orders ? [{ id: "orders", label: "Orders", Icon: ShoppingBag, href: "/admin/orders", current: isInside(orders, pathname) && !pathname.startsWith("/admin/waiting-list") && ![...packing, ...pickup].some(({ current }) => current), waiting: waitingFor("orders", counts) }] : []),
    ...packing, ...pickup,
  ];

  return <>
    <nav className="ui-tabs" aria-label="Main">
      {tabs.map(({ id, label, Icon, href, current, waiting }) => (
        <Link key={id} href={href} aria-current={current && !phoneMenuOpen ? "page" : undefined} onClick={onVisit()}><Icon aria-hidden="true" /><span>{label}</span><Count waiting={waiting} /></Link>
      ))}
      <button ref={menuTabRef} type="button" aria-expanded={phoneMenuOpen} aria-controls="admin-navigation" data-current={(phoneMenuOpen || !tabs.some(({ current }) => current)) || undefined} onClick={() => setPhoneMenuOpen((open) => !open)}><Menu aria-hidden="true" /><span>Menu</span><Count waiting={modules.some(({ id }) => id === "inbox") ? waitingFor("inbox", counts) : null} /></button>
    </nav>
    <aside id="admin-navigation" className="ui-menu" data-collapsed={collapsed || undefined} data-phone-open={phoneMenuOpen || undefined}>
      <div className="ui-menu-top">
        <Link className="admin-brand" href="/admin" aria-label="Metsänilo operations home"><span className="admin-brand-mark" aria-hidden="true"><i /><i /><i /></span><strong>Metsänilo</strong></Link>
        <AdminIconButton label={collapsed ? "Open the menu" : "Collapse the menu"} kind="quiet" size="small" icon={collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />} onClick={() => saveSetting(RAIL_KEY, collapsed ? "expanded" : "collapsed")} />
      </div>
      <nav aria-label="Modules" className="ui-menu-modules">
        {Array.from(new Set(modules.map((item) => item.group))).map((group) => (
          <section key={group} aria-label={group}>
            <h2 aria-hidden="true">{group}</h2>
            <ul>{modules.filter((item) => item.group === group).map((item) => <MenuModule key={item.id} item={item} layout={layout} keptOpen={opened.includes(item.id)} counts={counts} />)}</ul>
          </section>
        ))}
      </nav>
      <AccountMenu displayName={displayName} role={role} phone={layout === "phone"} onOpenShortcutHelp={onOpenShortcutHelp} />
    </aside>
  </>;
}

/**
 * The browser opens it, closes it with Escape or a click beside it, and gives the focus back.
 * On a phone the profile and signing out are one tap away, and the menu holds the rest.
 */
function AccountMenu({ displayName, role, phone, onOpenShortcutHelp }: { displayName: string; role: Role; phone: boolean; onOpenShortcutHelp: () => void }) {
  const pathname = usePathname();
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closePanel = () => panelRef.current?.hidePopover();
  const person = <>
    <span className="ui-account-initials" aria-hidden="true">{initials(displayName)}</span>
    <span className="ui-account-name"><strong>{displayName}</strong><small>{phone ? "My profile" : ROLE_NAMES[role]}</small></span>
  </>;
  return <div className="ui-account">
    {phone ? <>
      <Link href="/admin/profile" className="ui-account-button" aria-current={pathname === "/admin/profile" ? "page" : undefined} onClick={onVisit()}>{person}</Link>
      <AdminIconButton label="More about your account" kind="quiet" icon={<Ellipsis aria-hidden="true" />} popoverTarget={id} />
      <SignOutButton button="second" />
    </> : <button type="button" className="ui-account-button" popoverTarget={id} aria-label={`Account of ${displayName}`}>{person}<Ellipsis aria-hidden="true" /></button>}
    <div ref={panelRef} id={id} popover="auto" className="ui-menu-panel ui-account-panel">
      {!phone && <Link href="/admin/profile" onClick={(event) => onVisit(closePanel)(event)}><User aria-hidden="true" />My profile</Link>}
      <Link href="/admin/change-password" onClick={(event) => onVisit(closePanel)(event)}><KeyRound aria-hidden="true" />Change password</Link>
      <hr />
      <Link href="/fi"><Store aria-hidden="true" />View storefront</Link>
      <button type="button" onClick={() => { closePanel(); onOpenShortcutHelp(); }}><Keyboard aria-hidden="true" />Keyboard shortcuts</button>
      <a href="mailto:tranthanhtuan1410@gmail.com"><LifeBuoy aria-hidden="true" />Contact support</a>
      {!phone && <><hr /><SignOutButton /></>}
    </div>
  </div>;
}
