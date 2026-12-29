"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AdminSearchField } from "../ui/admin-search-field";
import { ArrowLeft, CircleCheck, Edit3, ExternalLink, GitMerge, Info, LayoutList, Mail, MapPin, MessageSquare, PanelLeft, Phone, Pin, PlusCircle, Save, ShieldAlert, ShieldCheck, Star } from "lucide-react";
import { AdminEmptyState, AdminNotice, AdminStatusBadge, formatAdminMoney } from "../presentation";
import { AdminPagination } from "../ui/admin-pagination";
import { AdminRowActionMenu, IconCopy, IconDocument, IconEye } from "../ui/admin-row-action-menu";
import { CustomerModal } from "./detail/customer-modal";
import { MergeModal } from "./detail/merge-modal";
import { CustomerQueryToolbar } from "./list/customer-query-toolbar";
import { CustomerSavedViews } from "./list/customer-saved-views";
import { CustomerWorkspaceHeader } from "./list/customer-workspace-header";
import { CustomerRecordList } from "./list/customer-record-list";
import { CustomerInspector } from "./detail/customer-inspector";
import { useCustomerProfileQuery } from "./detail/use-customer-profile-query";
import { applyCustomersUrlState, CUSTOMER_PAGE_SIZES, DEFAULT_CUSTOMER_PAGE_SIZE, parseCustomersUrlState, type CustomerSort, type CustomersUrlState } from "./url-state";
import { useCustomerContactActionController } from "./actions/use-customer-contact-action-controller";
import { ANONYMIZED_MESSAGE, useCustomerRecordActionController } from "./actions/use-customer-record-action-controller";
import { customerListPath, readCustomerListData, type CustomerListData } from "./list/customer-list-query";
import type { CustomerRow } from "./types/customer-row";
import type { OrderItem, SeasonTimelineGroup } from "./types/customer-profile";
import { formatRange, bilingualName } from "../seasons/season-model";
import { AdminConfirmDialog } from "../ui/primitives";
import { isCustomerLinkEligible } from "@/domain/customer-link-eligibility";
import { isClosedOrderStatus } from "@/domain/order-transitions";
import { dateKeyInTimezone } from "@/lib/format";
export type { CustomerRow } from "./types/customer-row";

const SEARCH_DEBOUNCE_MS = 300;

/** Table columns that sort, and the server sort each one selects. */
const TABLE_COLUMN_SORTS: Partial<Record<string, CustomerSort>> = { name: "name_asc", volume: "litres_desc", spend: "spend_desc" };

const EMPTY_LIST: CustomerListData = { items: [], total: 0, page: 1, limit: DEFAULT_CUSTOMER_PAGE_SIZE, totalPages: 1 };

type CustomerSelectionContextValue = {
  selectedId: string; setSelectedId: (value: string) => void;
  mobileView: "list" | "detail"; setMobileView: (value: CustomerSelectionContextValue["mobileView"]) => void;
};
const CustomerSelectionContext = createContext<CustomerSelectionContextValue | null>(null);

function CustomerWorkspaceProvider({ initialSelectedId, children }: { initialSelectedId: string; children: ReactNode }) {
  const [selectedId, setSelectedId] = useState(initialSelectedId);
  const [mobileView, setMobileView] = useState<CustomerSelectionContextValue["mobileView"]>("list");
  return <CustomerSelectionContext.Provider value={{ selectedId, setSelectedId, mobileView, setMobileView }}>{children}</CustomerSelectionContext.Provider>;
}

/** Accepts the loader's page or, for stories, a bare array that stands for the whole list. */
function readWorkspaceList(initialCustomers: CustomerRow[] | CustomerListData) {
  return readCustomerListData(initialCustomers) ?? EMPTY_LIST;
}

/**
 * Writes a list query change to the URL, which owns the list query: the loader
 * refetches whatever the URL describes and this workspace renders that server
 * page as-is. Reads window.location rather than the rendered search params so
 * back-to-back writes (page size, then page) build on each other. Returns the
 * request path the list will show and whether the query changed.
 */
function updateListQuery(patch: Partial<CustomersUrlState>) {
  const current = new URLSearchParams(window.location.search);
  const next = applyCustomersUrlState(current, patch);
  // Pass null, not window.history.state: Next's patched replaceState treats
  // state carrying its own marker as an internal call and would skip updating
  // useSearchParams. It copies its internal state onto the new entry itself.
  if (next) window.history.replaceState(null, "", `${window.location.pathname}?${next.toString()}`);
  return { path: customerListPath(next ?? current), changed: next !== null };
}

export type CustomerProfileLinks = { createOrder: boolean; orders: boolean; reviews: boolean };

export function CustomersWorkspace(props: Parameters<typeof CustomerWorkspaceContent>[0]) {
  const searchParams = useSearchParams();
  const urlState = parseCustomersUrlState(searchParams);
  const firstId = readWorkspaceList(props.initialCustomers).items[0]?.id ?? "";
  return <CustomerWorkspaceProvider initialSelectedId={urlState.selectedId || firstId}><CustomerWorkspaceContent {...props} /></CustomerWorkspaceProvider>;
}

function useCustomerSelection() {
  const context = useContext(CustomerSelectionContext);
  if (!context) throw new Error("useCustomerSelection must be used inside CustomerWorkspaceProvider");
  return context;
}

function formatLitres(ml: number) {
  return `${(ml / 1000).toLocaleString("fi-FI", { maximumFractionDigits: 1 })} L`;
}

const timelineTitle = (group: SeasonTimelineGroup) => group.nameFi && group.nameEn ? bilingualName({ nameFi: group.nameFi, nameEn: group.nameEn }) : "Unassigned";

/** A season's own dates; for unassigned orders only the years they fall in, never a guessed season. */
function timelineContext(group: SeasonTimelineGroup) {
  if (group.startDate && group.endDate) return `${formatRange({ startDate: group.startDate, endDate: group.endDate })}${group.archivedAt ? " · Archived" : ""}`;
  const years = [...new Set(group.orders.map((order) => (order.fulfillmentDate || order.createdAt).slice(0, 4)))];
  return `Not linked to a season · ${years.join(", ")}`;
}

const TIMELINE_STEP = 20;

/** A season's orders, newest first; a long season opens in steps because its totals already cover every order. */
function TimelineOrders({ orders, label, canOpenOrders }: { orders: OrderItem[]; label: string; canOpenOrders: boolean }) {
  const [shown, setShown] = useState(TIMELINE_STEP);
  const hidden = orders.length - shown;
  return <div className="flex flex-col gap-2">
    {orders.slice(0, shown).map((order) => (
      <div
        key={order.id}
        className="p-3 rounded-xl border border-line bg-surface flex flex-wrap items-center justify-between gap-3 text-xs hover:border-muted transition-colors"
      >
        <div className="flex items-center gap-3">
          {canOpenOrders ? <Link
            className="font-bold text-primary hover:underline ops-tabular"
            href={`/admin/orders/${order.id}`}
          >
            {order.publicReference}
          </Link> : <strong className="font-bold text-ink ops-tabular">{order.publicReference}</strong>}
          <AdminStatusBadge status={order.status} />
          <span className="font-bold text-ink">{order.productNameFi}</span>
          <span className="muted">({order.packageLabelFi})</span>
        </div>

        <div className="flex items-center gap-4 text-xs">
          <span className="muted">{order.fulfillmentDate}</span>
          <span className="font-bold text-ink ops-tabular">
            {formatLitres(order.volumeMl)}
          </span>
          <strong className="text-primary ops-tabular font-bold">
            {formatAdminMoney(order.finalTotalCents ?? order.itemSubtotalCents ?? 0)}
          </strong>
          {canOpenOrders && <Link className="text-[11px] font-semibold text-primary hover:underline" href={`/admin/orders/${order.id}`}>
            View<ExternalLink aria-hidden="true" />
          </Link>}
        </div>
      </div>
    ))}
    {hidden > 0 && <button type="button" className="btn btn-secondary self-start" aria-label={`Show ${Math.min(hidden, TIMELINE_STEP)} more (${hidden} left): ${label}`} onClick={() => setShown((current) => current + TIMELINE_STEP)}>Show {Math.min(hidden, TIMELINE_STEP)} more ({hidden} left)</button>}
  </div>;
}

function cleanPhoneForWhatsApp(mobile?: string | null) {
  if (!mobile) return "";
  const digits = mobile.replace(/\D/g, "");
  if (digits.startsWith("358")) return digits;
  if (digits.startsWith("0")) return `358${digits.slice(1)}`;
  return digits;
}

function maskPhone(mobile?: string | null) {
  if (!mobile) return "No phone";
  const compact = mobile.replace(/\s/g, "");
  if (compact.length <= 6) return compact;
  return `${compact.slice(0, 4)} ••• ${compact.slice(-4)}`;
}

function CustomerWorkspaceContent({
  initialCustomers,
  listQueryPath,
  onReloadList,
  canEdit,
  canWriteConsent,
  canResolveIdentity,
  canAnonymize,
  canRetention,
  links = { createOrder: false, orders: false, reviews: false },
}: {
  initialCustomers: CustomerRow[] | CustomerListData;
  /** The request path `initialCustomers` answers; lets the workspace react when a changed query's page arrives. */
  listQueryPath?: string;
  /** Refetches the current page after a mutation; resolves once the loader holds the result. */
  onReloadList?: () => Promise<void>;
  canEdit: boolean; canWriteConsent?: boolean;
  canResolveIdentity: boolean;
  canAnonymize: boolean;
  canRetention: boolean;
  /** Profile links and the reviews card follow the target's permission: `orders.create`, `orders.read`, and `reviews.read` (#604 C1). */
  links?: CustomerProfileLinks;
}) {
  const searchParams = useSearchParams();
  const data = useMemo(() => readWorkspaceList(initialCustomers), [initialCustomers]);
  const { items, summary } = data;
  const { selectedId, setSelectedId, mobileView, setMobileView } = useCustomerSelection();
  const { searchQuery, filterChip, sortMode, workspaceView, page, limit } = parseCustomersUrlState(searchParams);

  // The search box is the one list control with local state: typing is
  // debounced before it reaches the URL and so the server. Our own writes are
  // remembered so they do not clobber keystrokes typed while the URL catches up.
  const [searchInput, setSearchInput] = useState(searchQuery);
  const lastUrlSearchRef = useRef(searchQuery);
  // Request path whose page, once loaded, should select its first customer.
  // Set by filter and search changes; a selection carried in the URL (deep
  // links from /admin/customers/[id]) is otherwise kept even when that customer
  // is on another page.
  const selectFirstForPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (searchQuery === lastUrlSearchRef.current) return;
    lastUrlSearchRef.current = searchQuery;
    setSearchInput(searchQuery);
  }, [searchQuery]);

  useEffect(() => {
    if (searchInput === searchQuery) return;
    const timer = window.setTimeout(() => {
      lastUrlSearchRef.current = searchInput;
      const result = updateListQuery({ searchQuery: searchInput, page: 1 });
      if (result.changed) selectFirstForPathRef.current = result.path;
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, searchQuery]);

  useEffect(() => {
    if (!listQueryPath || selectFirstForPathRef.current !== listQueryPath) return;
    selectFirstForPathRef.current = null;
    const firstId = items[0]?.id ?? "";
    // Selecting is enough: the profile query loads whichever customer is selected.
    const timer = window.setTimeout(() => setSelectedId(firstId), 0);
    return () => window.clearTimeout(timer);
  }, [items, listQueryPath, setSelectedId]);

  useEffect(() => {
    updateListQuery({ selectedId });
  }, [selectedId]);

  function changeListQuery(patch: Partial<CustomersUrlState>, options?: { selectFirst?: boolean }) {
    const result = updateListQuery(patch);
    if (!options?.selectFirst) return;
    setMobileView("list");
    if (result.changed) selectFirstForPathRef.current = result.path;
    else setSelectedId(items[0]?.id ?? "");
  }

  function clearFilter() {
    changeListQuery({ filterChip: "all", page: 1 }, { selectFirst: true });
  }

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRow | null>(null);
  const [mergingDuplicate, setMergingDuplicate] = useState<{ id: string; name: string; mobile: string | null; email?: string | null } | null>(null);
  const [showAnonymizeConfirm, setShowAnonymizeConfirm] = useState(false);
  const [confirmationChannel, setConfirmationChannel] = useState<"WHATSAPP" | "SMS" | "PHONE" | "OTHER">("PHONE");
  const [retentionBusy, setRetentionBusy] = useState(false);
  const [holdUntil, setHoldUntil] = useState("");
  const [holdReason, setHoldReason] = useState("");

  const [editingNoteText, setEditingNoteText] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  const profileQuery = useCustomerProfileQuery({ selectedId, onSelect: setSelectedId, onShowDetail: () => setMobileView("detail"), onError: setError, onProfileLoaded: (loadedProfile) => setEditingNoteText(loadedProfile.customer.notes ?? "") });
  const { profile, loadingProfile, loadProfile, reloadProfile } = profileQuery;

  // Reload the customer list & current profile. The loader owns list fetching
  // and, on failure, keeps the last loaded page and warns the operator itself.
  async function refreshList(currentIdToSelect?: string) {
    await onReloadList?.();
    // Reload whichever customer is selected now, not the one selected when
    // the action started; an explicit id (for example the merge primary)
    // selects that customer instead.
    if (currentIdToSelect) await loadProfile(currentIdToSelect);
    else await reloadProfile();
  }

  const contactActions = useCustomerContactActionController({ setError, setBusy: setRetentionBusy, setMessage, refresh: refreshList });
  const recordActions = useCustomerRecordActionController({ setError, setMessage, refresh: refreshList });

  const emptyListTitle = "No customers found";
  const emptyListDescription = "Adjust search query or filter chips.";
  const [now] = useState(() => Date.now());
  const confirmationActive = Boolean(profile?.customer.contactConfirmationExpiresAt && new Date(profile.customer.contactConfirmationExpiresAt).getTime() > now);
  const anonymized = profile !== null && !isCustomerLinkEligible(profile.customer);
  // The same two rules as the server's `anonymizeCustomer`, which has the final say (#819).
  const holdUntilActive = profile?.customer.retentionHoldUntil && new Date(profile.customer.retentionHoldUntil).getTime() > now ? profile.customer.retentionHoldUntil.slice(0, 10) : null;
  const openOrderCount = profile?.orders.filter((order) => !isClosedOrderStatus(order.status)).length ?? 0;
  const anonymizeBlockers = [
    ...(holdUntilActive ? [`There is a retention hold until ${holdUntilActive}. Release the hold first.`] : []),
    ...(openOrderCount ? [`There ${openOrderCount === 1 ? "is 1 open order" : `are ${openOrderCount} open orders`}. Complete or cancel ${openOrderCount === 1 ? "it" : "them"} first.`] : []),
  ];

  const paginationProps = {
    page,
    limit,
    total: data.total,
    pageSizeOptions: [...CUSTOMER_PAGE_SIZES],
    itemLabel: "customers",
    onPageChange: (nextPage: number) => changeListQuery({ page: nextPage }),
    onLimitChange: (nextLimit: number) => changeListQuery({ limit: nextLimit, page: 1 }),
  };

  // Save Pinned Note
  async function handleSaveNote() {
    if (!profile || savingNote) return;
    setSavingNote(true);
    setError("");
    setMessage("");
    try {
      await recordActions.saveNote(profile.customer.id, editingNoteText, profile.customer.version!);
    } finally {
      setSavingNote(false);
    }
  }

  // Anonymize Customer (GDPR Right to be Forgotten)
  async function handleAnonymize() {
    if (!profile) return;
    setShowAnonymizeConfirm(false);
    setError("");
    setMessage("");

    await recordActions.anonymize(profile.customer.id);
  }

  async function handleConfirmContact() {
    if (!profile || retentionBusy) return;
    await contactActions.confirm(profile.customer.id, confirmationChannel);
  }

  async function handleRetentionHold() {
    if (!profile || retentionBusy || !holdUntil || holdReason.trim().length < 3) return;
    await contactActions.createHold(profile.customer.id, new Date(`${holdUntil}T23:59:59Z`).toISOString(), holdReason);
    setHoldReason("");
  }

  async function clearRetentionHold() {
    if (!profile || retentionBusy) return;
    await contactActions.releaseHold(profile.customer.id);
  }

  return (
    <section className="admin-customers-workspace shell pb-10 flex flex-col gap-4">
      {message && <AdminNotice tone="success" live takeFocus={message === ANONYMIZED_MESSAGE}>{message}</AdminNotice>}
      {error && <AdminNotice tone="error" live>{error}</AdminNotice>}

      <CustomerWorkspaceHeader count={summary?.totalCustomers ?? data.total} canEdit={canEdit} onCreate={() => setShowCreateModal(true)} />

      {/* WORKSPACE TOOLBAR: SEARCH, SORT, VIEW SWITCHER & NEW CUSTOMER */}
      <CustomerQueryToolbar>
        <div className="flex flex-1 flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <AdminSearchField wrapperClassName="flex-1"
              placeholder="Search customers by name, phone, email, or notes…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full text-xs py-2 px-3 pl-9 rounded-lg border border-line bg-surface"
          />

          <select
            value={sortMode}
            onChange={(e) => changeListQuery({ sortMode: e.target.value as CustomerSort, page: 1 })}
            className="text-xs py-2 px-2.5 rounded-lg border border-line bg-surface font-medium"
          >
            <option value="recent">Most recent activity</option>
            <option value="spend_desc">Highest spend (€)</option>
            <option value="litres_desc">Highest volume (L)</option>
            <option value="name_asc">Name (A–Z)</option>
          </select>
        </div>

        <div className="flex items-center gap-2 justify-between sm:justify-end">
          <div className="customers-view-switch" role="tablist" aria-label="Customer workspace view">
            <button
              type="button"
              role="tab"
              aria-selected={workspaceView === "split"}
              className={`px-2.5 py-1 rounded-md text-xs font-bold transition-all ${
                workspaceView === "split" ? "bg-surface text-ink shadow-xs" : "text-muted hover:text-ink"
              }`}
              onClick={() => changeListQuery({ workspaceView: "split" })}
            >
              <PanelLeft aria-hidden="true" />Profiles
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={workspaceView === "table"}
              className={`px-2.5 py-1 rounded-md text-xs font-bold transition-all ${
                workspaceView === "table" ? "bg-surface text-ink shadow-xs" : "text-muted hover:text-ink"
              }`}
              onClick={() => changeListQuery({ workspaceView: "table" })}
            >
              <LayoutList aria-hidden="true" />Table
            </button>
          </div>
        </div>
      </CustomerQueryToolbar>

      {/* FILTER CHIPS BAR: counts are shop-wide, from the server summary */}
      <CustomerSavedViews>
        {([
          { key: "all", label: "All", count: summary?.totalCustomers },
          { key: "vip", label: "High value", count: summary?.vipCount },
          { key: "conflicts", label: "Identity conflicts", count: summary?.conflictCount },
          { key: "consent", label: "Marketing consent", count: summary?.consentCount },
        ] as const).map((chip) => (
          <button
            key={chip.key}
            type="button"
            role="tab"
            aria-selected={filterChip === chip.key}
            className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap transition-colors ${
              filterChip === chip.key
                ? "bg-primary text-on-primary shadow-xs"
                : "bg-surface-muted text-ink/70 hover:bg-surface-muted/80"
            }`}
            onClick={() => changeListQuery({ filterChip: chip.key, page: 1 }, { selectFirst: true })}
          >
            <span>{chip.label}</span>{chip.count !== undefined && <b>{chip.count}</b>}
          </button>
        ))}
      </CustomerSavedViews>

      {/* MOBILE STICKY NAVIGATION HEADER (Visible when inspecting a customer on mobile screens) */}
      {mobileView === "detail" && workspaceView === "split" && (
        <div className="lg:hidden sticky top-2 z-20 bg-surface border border-line p-3 flex items-center justify-between shadow-sm rounded-xl">
          <button
            type="button"
            className="btn btn-secondary text-xs py-1.5 px-3 font-bold flex items-center gap-1.5"
            onClick={() => setMobileView("list")}
          >
            <ArrowLeft aria-hidden="true" />Back to customers
          </button>
          <span className="text-xs font-bold text-ink truncate max-w-[160px]">{profile?.customer.name}</span>
        </div>
      )}

      {/* SCALABLE FULL-WIDTH DATA TABLE VIEW */}
      <CustomerRecordList>
      {workspaceView === "table" ? (
        <div className="card overflow-hidden customer-table-card">
          <div className="customer-table-wrap">
            <table className="customer-table w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-surface-muted border-b border-line text-muted font-bold uppercase text-[10px] tracking-wider">
                  {[
                    { key: "name", label: "Customer" },
                    { key: "contact", label: "Contact" },
                    { key: "volume", label: "Lifetime Volume" },
                    { key: "spend", label: "Total Spend" },
                    { key: "orders", label: "Orders" },
                    { key: "status", label: "Status / Tags" },
                  ].map((col) => {
                    // A sortable header selects the matching server sort, so the
                    // table and the toolbar sort control always agree.
                    const columnSort = TABLE_COLUMN_SORTS[col.key];
                    const isActive = columnSort !== undefined && columnSort === sortMode;
                    return (
                      <th
                        key={col.key}
                        aria-sort={isActive ? (columnSort === "name_asc" ? "ascending" : "descending") : undefined}
                        className={`p-3 ${columnSort ? "cursor-pointer select-none hover:bg-slate-200/60 transition-colors" : ""}`}
                        onClick={() => {
                          if (columnSort) changeListQuery({ sortMode: columnSort, page: 1 });
                        }}
                      >
                        <div className="inline-flex items-center gap-1">
                          <span>{col.label}</span>
                          {columnSort && (
                            <span className={`text-[10px] font-bold ${isActive ? "text-primary opacity-100" : "text-slate-400 opacity-40"}`}>
                              {isActive ? (columnSort === "name_asc" ? "▲" : "▼") : "↕"}
                            </span>
                          )}
                        </div>
                      </th>
                    );
                  })}
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {items.map((c) => (
                  <tr
                    key={c.id}
                    className={`hover:bg-primary/5 transition-colors cursor-pointer ${
                      c.id === selectedId ? "bg-primary/5 font-medium" : ""
                    }`}
                    onClick={() => {
                      void loadProfile(c.id);
                      changeListQuery({ workspaceView: "split" });
                      setMobileView("detail");
                    }}
                  >
                    <td data-label="Customer" className="p-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full bg-primary/10 border border-primary/30 flex items-center justify-center font-bold text-primary text-xs shrink-0">
                          {c.name.slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <strong className="text-ink text-xs font-bold truncate">{c.name}</strong>
                            {c.metrics?.isVip && (
                              <Star className="customer-vip-icon" aria-label="High-value customer" />
                            )}
                          </div>
                          {c.facebookProfile && <span className="text-[10px] text-muted truncate block">{c.facebookProfile}</span>}
                        </div>
                      </div>
                    </td>
                    <td data-label="Contact" className="p-3 font-mono text-[11px]">
                      <div className="flex items-center gap-1">
                        <span>{maskPhone(c.mobile)}</span>
                        {c.mobile && (
                          <button
                            type="button"
                            className="p-0.5 rounded hover:bg-slate-200/80 text-slate-400 hover:text-slate-700 transition-colors inline-flex items-center justify-center cursor-pointer"
                            onClick={(e) => {
                              e.stopPropagation();
                              void navigator.clipboard.writeText(c.mobile!);
                              setMessage(`Copied ${c.mobile} to clipboard.`);
                            }}
                            title="Copy Mobile Phone"
                          >
                            <IconCopy className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </td>
                    <td data-label="Lifetime volume" className="p-3 font-bold text-forest">
                      {formatLitres(c.metrics?.lifetimeLitres ?? 0)}
                    </td>
                    <td data-label="Lifetime value" className="p-3 font-bold text-ink">
                      {formatAdminMoney(c.metrics?.totalSpendCents ?? 0)}
                    </td>
                    <td data-label="Orders" className="p-3">
                      {c.metrics?.completedOrders ?? 0} finished
                    </td>
                    <td data-label="Attention" className="p-3">
                      <div className="flex flex-wrap gap-1">
                        {Boolean(c.metrics?.averageRating) && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-300">
                            <Star aria-hidden="true" />{c.metrics?.averageRating} ({c.metrics?.reviewCount})
                          </span>
                        )}
                        {c.matchStatus === "CONFLICT_REVIEW" && (
                          <span className="text-[10px] font-bold text-amber-900 bg-amber-100 px-1.5 py-0.5 rounded">
                            <ShieldAlert aria-hidden="true" />Conflict
                          </span>
                        )}
                        {c.marketingConsent && (
                          <span className="text-[10px] font-bold text-emerald-900 bg-emerald-100 px-1.5 py-0.5 rounded">
                            <Mail aria-hidden="true" />Consent
                          </span>
                        )}
                      </div>
                    </td>
                    <td data-label="Actions" className="p-3 text-right">
                      <AdminRowActionMenu
                        items={[
                          {
                            id: "view-profile",
                            label: "View Profile & Orders",
                            icon: <IconEye />,
                            onClick: () => {
                              void loadProfile(c.id);
                              changeListQuery({ workspaceView: "split" });
                              setMobileView("detail");
                            },
                          },
                          ...(canResolveIdentity && c.matchStatus === "CONFLICT_REVIEW"
                            ? [
                                {
                                  id: "resolve-conflict",
                                  label: "Resolve Conflict",
                                  icon: <ShieldAlert className="text-amber-600" aria-hidden="true" />,
                                  onClick: () => {
                                    void loadProfile(c.id);
                                    changeListQuery({ workspaceView: "split" });
                                    setMobileView("detail");
                                  },
                                },
                              ]
                            : []),
                          {
                            id: "view-notes",
                            label: "View Pinned Notes",
                            icon: <IconDocument />,
                            onClick: () => {
                              void loadProfile(c.id);
                              changeListQuery({ workspaceView: "split" });
                              setMobileView("detail");
                            },
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))}

                {items.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-6 text-center">
                      <AdminEmptyState title={emptyListTitle} description={emptyListDescription} />
                      {filterChip !== "all" && <button type="button" className="btn btn-secondary text-xs mt-3" onClick={clearFilter}>Clear filter</button>}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <AdminPagination {...paginationProps} />
        </div>
      ) : (
        /* MASTER-DETAIL SPLIT WORKSPACE GRID */
        <CustomerInspector>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* LEFT MASTER SIDEBAR (4 Cols) */}
          <aside className={`lg:col-span-4 card p-4 flex flex-col gap-3 max-h-[85vh] sticky top-4 ${mobileView === "detail" ? "hidden lg:flex" : "flex"}`}>
            <div className="flex items-center justify-between border-b border-line pb-2.5">
              <div>
                <span className="eyebrow">CUSTOMER LIST</span>
                <h2 className="text-base font-bold text-ink">Customers ({data.total})</h2>
              </div>
            </div>

            {/* Customer Master Items List */}
            <div className="flex flex-col gap-2 overflow-y-auto pr-1 flex-1">
              {items.map((customer) => {
                const isSelected = customer.id === selectedId;
                const litresStr = formatLitres(customer.metrics?.lifetimeLitres ?? 0);
                const spendStr = formatAdminMoney(customer.metrics?.totalSpendCents ?? 0);

                return (
                  <div
                    key={customer.id}
                    className={`flex flex-col gap-2 p-3 rounded-xl border text-left transition-all cursor-pointer min-h-fit h-auto overflow-hidden customer-card-item ${
                      isSelected
                        ? "border-primary bg-primary/5 ring-1 ring-primary shadow-sm"
                        : "border-line bg-surface hover:border-muted"
                    }`}
                    onClick={() => void loadProfile(customer.id)}
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-full bg-primary/10 border border-primary/30 shrink-0 flex items-center justify-center font-bold text-primary text-sm">
                        {customer.name.slice(0, 1).toUpperCase()}
                      </div>

                      <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1">
                          <strong className="text-sm font-bold text-ink truncate">{customer.name}</strong>
                          {customer.metrics?.isVip && (
                            <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 shrink-0">
                              <Star aria-hidden="true" />High value
                            </span>
                          )}
                        </div>

                        <span className="text-xs text-muted font-mono truncate">{maskPhone(customer.mobile)}</span>

                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-muted font-medium">
                          <span className="font-bold text-forest">{litresStr}</span>
                          <span>•</span>
                          <span className="font-bold text-ink">{spendStr}</span>
                          <span>•</span>
                          <span>{customer.metrics?.totalOrders ?? 0} orders</span>
                          {Boolean(customer.metrics?.averageRating) && (
                            <>
                              <span>•</span>
                              <span className="font-bold text-amber-700 inline-flex items-center gap-1"><Star aria-hidden="true" />{customer.metrics?.averageRating}</span>
                            </>
                          )}
                        </div>

                        {customer.matchStatus === "CONFLICT_REVIEW" && (
                          <span className="text-[10px] font-bold text-amber-900 bg-amber-100 px-1.5 py-0.5 rounded mt-1 inline-block w-fit">
                            <ShieldAlert aria-hidden="true" />Identity conflict
                          </span>
                        )}
                      </div>
                    </div>

                    {/* MOBILE QUICK ACTION SHORTCUTS (CALL & WHATSAPP) */}
                    {customer.mobile && (
                      <div className="flex items-center gap-2 pt-2 border-t border-line/40 text-xs">
                        <a
                          href={`tel:${customer.mobile}`}
                          className="btn btn-secondary text-[11px] py-1 px-2.5 flex items-center gap-1 text-emerald-800 border-emerald-300"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Phone className="w-3 h-3" /> Call
                        </a>
                        <a
                          href={`https://wa.me/${cleanPhoneForWhatsApp(customer.mobile)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn text-[11px] py-1 px-2.5 flex items-center gap-1 bg-emerald-600 text-white hover:bg-emerald-700"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <MessageSquare className="w-3 h-3" /> WhatsApp
                        </a>
                      </div>
                    )}
                  </div>
                );
              })}

              {items.length === 0 && (
                <>
                  <AdminEmptyState title={emptyListTitle} description={emptyListDescription} />
                  {filterChip !== "all" && <button type="button" className="btn btn-secondary text-xs mt-3" onClick={clearFilter}>Clear filter</button>}
                </>
              )}
            </div>

            <AdminPagination {...paginationProps} compact />
          </aside>

          {/* RIGHT DETAIL WORKSPACE PANE (8 Cols) */}
          <main className={`lg:col-span-8 flex flex-col gap-4 ${mobileView === "list" ? "hidden lg:flex" : "flex"}`}>
          {profile ? (
            <div className="flex flex-col gap-4">
              {/* PROFILE HEADER CARD & OMNICHANNEL FAST-COMMUNICATION BAR */}
              <div className="card p-4 md:p-5 flex flex-col gap-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                  <div className="flex items-start gap-4">
                    <div className="w-14 h-14 rounded-2xl bg-primary text-on-primary flex items-center justify-center text-2xl font-bold shadow-md shrink-0">
                      {profile.customer.name.slice(0, 1).toUpperCase()}
                    </div>

                    <div className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h1 className="text-2xl font-bold tracking-tight text-ink">{profile.customer.name}</h1>
                        {profile.metrics.isVip && (
                          <span className="text-xs font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                            <Star aria-hidden="true" />High-value customer
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs muted font-medium">
                        <span className="font-mono text-ink font-semibold flex items-center gap-1">
                          <Phone aria-hidden="true" />{profile.customer.mobile}
                          {profile.customer.mobile && (
                            <button
                              type="button"
                              className="p-0.5 rounded hover:bg-slate-200/80 text-slate-400 hover:text-slate-700 transition-colors inline-flex items-center justify-center cursor-pointer"
                              onClick={() => {
                                void navigator.clipboard.writeText(profile.customer.mobile!);
                                setMessage(`Copied phone ${profile.customer.mobile} to clipboard.`);
                              }}
                              title="Copy Phone Number"
                            >
                              <IconCopy className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                        {profile.customer.email && (
                          <span className="flex items-center gap-1">
                            <Mail aria-hidden="true" />{profile.customer.email}
                            <button
                              type="button"
                              className="p-0.5 rounded hover:bg-slate-200/80 text-slate-400 hover:text-slate-700 transition-colors inline-flex items-center justify-center cursor-pointer"
                              onClick={() => {
                                void navigator.clipboard.writeText(profile.customer.email!);
                                setMessage(`Copied email ${profile.customer.email} to clipboard.`);
                              }}
                              title="Copy Email"
                            >
                              <IconCopy className="w-3 h-3" />
                            </button>
                          </span>
                        )}
                        {profile.customer.facebookProfile && (
                          <a
                            href={profile.customer.facebookProfile.startsWith("http") ? profile.customer.facebookProfile : `https://facebook.com/${profile.customer.facebookProfile.replace(/^@/, "")}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-700 hover:underline font-semibold flex items-center gap-1"
                          >
                            <ExternalLink aria-hidden="true" />{profile.customer.facebookProfile}
                          </a>
                        )}
                        <span>Default address <strong>{[profile.customer.streetAddress, profile.customer.postalCode, profile.customer.city].filter(Boolean).join(", ") || "Unset"}</strong></span>
                        <span>Saved preference <strong>{profile.customer.preferredFulfillmentMethod === "DELIVERY" ? "Home delivery" : profile.customer.preferredFulfillmentMethod === "PICKUP" ? "Pickup" : "Unset"}</strong></span>
                        <span className="inline-flex items-center gap-1"><MapPin aria-hidden="true" />Most used: <strong>{profile.metrics.preferredMethod === "DELIVERY" ? "Home delivery" : "Pickup"}</strong></span>
                      </div>

                      {/* CUSTOMER PRIMARY DELIVERY ADDRESS CARD */}
                      {profile.metrics.primaryAddress && (
                        <div className="flex items-center justify-between p-2.5 bg-surface-muted/80 rounded-xl border border-line text-xs mt-2">
                          <span className="font-semibold text-ink flex items-center gap-1.5">
                            <MapPin aria-hidden="true" />Delivery address: <strong className="text-ink">{profile.metrics.primaryAddress}</strong>
                          </span>
                          <button
                            type="button"
                            className="p-1 rounded hover:bg-slate-200/80 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
                            onClick={() => {
                              void navigator.clipboard.writeText(profile.metrics.primaryAddress!);
                              setMessage("Copied delivery address to clipboard.");
                            }}
                            title="Copy Delivery Address"
                          >
                            <IconCopy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Action Edit Button */}
                  {canEdit && (
                    <button
                      type="button"
                      className="btn btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5 font-bold"
                      onClick={() => setEditingCustomer(profile.customer)}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit Profile</span>
                    </button>
                  )}
                </div>

                {/* OMNICHANNEL FAST-COMMUNICATION TOOLBAR */}
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-surface-muted rounded-xl border border-line">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted">Contact actions</span>

                  <div className="flex flex-wrap items-center gap-2">
                    {profile.customer.mobile && (
                      <>
                        <a
                          className="btn btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5 rounded-lg"
                          href={`tel:${profile.customer.mobile}`}
                          title={`Call ${profile.customer.mobile}`}
                        >
                          <Phone className="w-3.5 h-3.5" />
                          <span>Call</span>
                        </a>
                        <a
                          className="btn btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5 rounded-lg"
                          href={`sms:${profile.customer.mobile}`}
                          title={`SMS ${profile.customer.mobile}`}
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>SMS</span>
                        </a>
                        <a
                          className="btn btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5 rounded-lg"
                          href={`https://wa.me/${cleanPhoneForWhatsApp(profile.customer.mobile)}`}
                          target="_blank"
                          rel="noreferrer"
                          title="Open WhatsApp"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>WhatsApp</span>
                        </a>
                      </>
                    )}

                    {profile.customer.facebookProfile && (
                      <a
                        className="btn btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5 text-blue-700 font-semibold rounded-lg"
                        href={profile.customer.facebookProfile.startsWith("http") ? profile.customer.facebookProfile : `https://facebook.com/${profile.customer.facebookProfile.replace(/^@/, "")}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Facebook</span>
                      </a>
                    )}

                    {/* New Order shortcut */}
                    {links.createOrder && <Link className="btn text-xs py-1.5 px-3 font-semibold flex items-center gap-1.5 rounded-lg" href="/admin/manual-orders">
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>New Order</span>
                    </Link>}
                  </div>
                </div>
              </div>

              {/* KEY METRICS & RELIABILITY SCORE CARD */}
              <div className="customer-relationship-summary card">
                <div className="customer-summary-fact">
                  <span className="text-xs font-bold uppercase tracking-wider muted">Total Volume</span>
                  <div className="flex items-baseline justify-between mt-2">
                    <span className="text-2xl font-bold text-ink ops-tabular">
                      {formatLitres(profile.metrics.lifetimeLitres)}
                    </span>
                    <span className="text-xs text-muted">harvested</span>
                  </div>
                </div>

                <div className="customer-summary-fact">
                  <span className="text-xs font-bold uppercase tracking-wider text-primary">Lifetime Spend</span>
                  <div className="flex items-baseline justify-between mt-2">
                    <span className="text-2xl font-bold text-primary ops-tabular">
                      {formatAdminMoney(profile.metrics.totalSpendCents)}
                    </span>
                    <span className="text-xs text-primary/70 font-semibold">Euros</span>
                  </div>
                </div>

                <div className="customer-summary-fact">
                  <span className="text-xs font-bold uppercase tracking-wider text-amber-700">Customer Sentiment</span>
                  <div className="flex items-baseline justify-between mt-2">
                    <span className="text-2xl font-bold text-amber-800 ops-tabular flex items-center gap-1">
                      {profile.metrics.averageRating ? <><Star aria-hidden="true" />{profile.metrics.averageRating}</> : "—"}
                    </span>
                    <span className="text-xs text-amber-900 font-semibold">
                      {profile.metrics.reviewCount ? `${profile.metrics.reviewCount} review(s)` : "No reviews"}
                    </span>
                  </div>
                </div>

                <div className="customer-summary-fact">
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">Reliability Rate</span>
                  <div className="flex items-baseline justify-between mt-2">
                    <span className="text-2xl font-bold text-emerald-700 ops-tabular">
                      {profile.metrics.reliabilityRatePercent}%
                    </span>
                    <span className="text-xs text-emerald-600 font-semibold">
                      {profile.metrics.completedOrders} of {profile.metrics.completedOrders + profile.metrics.noShowCount} OK
                    </span>
                  </div>
                </div>

                <div className="customer-summary-fact">
                  <span className="text-xs font-bold uppercase tracking-wider text-purple-700">No-Show Risk</span>
                  <div className="flex items-baseline justify-between mt-2">
                    <span className={`text-2xl font-bold ops-tabular ${profile.metrics.noShowCount > 0 ? "text-danger" : "text-slate-600"}`}>
                      {profile.metrics.noShowCount}
                    </span>
                    <span className="text-xs muted font-semibold">
                      {profile.metrics.noShowCount > 0 ? "Past no-show" : "No no-shows"}
                    </span>
                  </div>
                </div>
              </div>

              {/* IDENTITY CONFLICT WARNING BANNER */}
              {profile.identityConflicts.length > 0 && (
                <div className="card p-4 bg-amber-50 border border-amber-300 rounded-xl flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <strong className="text-sm font-bold text-amber-900 flex items-center gap-1.5">
                      <ShieldAlert aria-hidden="true" />Identity conflict detected
                    </strong>
                    <p className="text-xs text-amber-800 mt-0.5">
                      Found {profile.identityConflicts.length} duplicate record(s) matching phone number {profile.customer.mobile}.
                    </p>
                  </div>

                  {canResolveIdentity && (
                    <button
                      type="button"
                      className="btn text-xs py-1.5 px-3 bg-amber-800 hover:bg-amber-900 text-on-primary font-bold shadow"
                      onClick={() => setMergingDuplicate(profile.identityConflicts[0])}
                    >
                      <GitMerge aria-hidden="true" />Review merge
                    </button>
                  )}
                </div>
              )}

              {/* PINNED STAFF NOTES CARD */}
              <div className="card p-4 md:p-5 flex flex-col gap-3 bg-amber-50/40 border border-amber-200">
                <div className="flex items-center justify-between border-b border-amber-200 pb-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                    <Pin aria-hidden="true" />Staff note and handling instructions
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      className="btn btn-secondary text-xs py-1 px-2.5"
                      onClick={() => void handleSaveNote()}
                      disabled={savingNote}
                    >
                      {savingNote ? "Saving…" : <><Save aria-hidden="true" />Save note</>}
                    </button>
                  )}
                </div>

                {canEdit ? (
                  <textarea
                    value={editingNoteText}
                    onChange={(e) => setEditingNoteText(e.target.value)}
                    readOnly={savingNote}
                    aria-busy={savingNote}
                    rows={3}
                    placeholder="Add operational notes (e.g. Prefers berries for freezing, call daughter if no answer, delivery gate code)…"
                    className="w-full text-xs p-3 rounded-xl border border-amber-300 bg-surface focus:ring-2 focus:ring-amber-400"
                  />
                ) : (
                  <p className="text-xs text-amber-950 font-medium whitespace-pre-wrap">
                    {profile.customer.notes || "No special handling instructions added yet."}
                  </p>
                )}
              </div>

              {/* REVIEWS & SENTIMENT FEEDBACK CARD */}
              {links.reviews && profile.reviews && <div className="card p-4 md:p-5 flex flex-col gap-4">
                <div className="flex items-center justify-between border-b border-line pb-3">
                  <div>
                    <span className="eyebrow">CUSTOMER SENTIMENT &amp; FEEDBACK</span>
                    <h3 className="text-base font-bold text-ink flex items-center gap-2">
                      <Star aria-hidden="true" />Customer reviews
                      <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                        {profile.reviews?.length ?? 0}
                      </span>
                    </h3>
                  </div>
                  <Link className="btn btn-secondary text-xs py-1.5 px-3 font-semibold" href="/admin/reviews">
                    Manage reviews<ExternalLink aria-hidden="true" />
                  </Link>
                </div>

                <div className="flex flex-col gap-3">
                  {profile.reviews?.map((rev) => (
                    <div key={rev.id} className="p-4 rounded-xl border border-line bg-surface flex flex-col gap-2 text-xs shadow-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/50 pb-2">
                        <div className="flex items-center gap-2">
                          <span className="text-amber-500 font-bold text-sm tracking-wider">
                            {"★".repeat(rev.rating)}{"☆".repeat(5 - rev.rating)}
                          </span>
                          <strong className="font-bold text-ink text-sm">{rev.rating}.0 / 5.0</strong>
                          {rev.verifiedBuyer && (
                            <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded border border-emerald-300">
                              <CircleCheck aria-hidden="true" />Verified buyer
                            </span>
                          )}
                          {rev.featured && (
                            <span className="text-[10px] font-bold text-purple-800 bg-purple-100 px-1.5 py-0.5 rounded border border-purple-300">
                              <Star aria-hidden="true" />Featured
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                            rev.status === "APPROVED"
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                              : rev.status === "REJECTED"
                              ? "bg-rose-50 text-rose-800 border-rose-200"
                              : "bg-amber-50 text-amber-900 border-amber-200"
                          }`}>
                            {rev.status}
                          </span>
                          <span className="muted text-[11px] font-mono">{dateKeyInTimezone("Europe/Helsinki", rev.createdAt)}</span>
                        </div>
                      </div>

                      <p className="text-ink font-medium text-xs whitespace-pre-wrap leading-relaxed">
                         &quot;{rev.displayText || rev.originalText}&quot;
                      </p>

                      {rev.orderId && links.orders && (
                        <div className="text-[11px] muted flex items-center gap-1 mt-0.5">
                          <span>Linked Order:</span>
                          <Link className="text-primary hover:underline font-bold font-mono" href={`/admin/orders/${rev.orderId}`}>
                            View order<ExternalLink aria-hidden="true" />
                          </Link>
                        </div>
                      )}

                      {rev.sellerReplyText && (
                        <div className="mt-1 p-2.5 bg-surface-muted rounded-lg border-l-4 border-primary text-xs space-y-1">
                          <strong className="text-primary font-bold block text-[11px] uppercase tracking-wider">
                            Store reply{rev.sellerRepliedAt && ` (${dateKeyInTimezone("Europe/Helsinki", rev.sellerRepliedAt)})`}
                          </strong>
                          <p className="text-ink font-medium leading-relaxed">{rev.sellerReplyText}</p>
                        </div>
                      )}
                    </div>
                  ))}

                  {(!profile.reviews || profile.reviews.length === 0) && (
                    <AdminEmptyState
                      title="No reviews submitted yet"
                      description="This customer has not submitted any public reviews or ratings."
                    />
                  )}
                </div>
              </div>}

              {/* SEASONAL BUYING TIMELINE */}
              <div className="card p-4 md:p-5 flex flex-col gap-4">
                <div className="border-b border-line pb-3">
                  <span className="eyebrow">SEASONAL BUYING TIMELINE</span>
                  <h3 className="text-base font-bold text-ink">Order history by season</h3>
                </div>

                <div className="flex flex-col gap-5">
                  {profile.timelineBySeason.map((group) => (
                    <div key={group.sharedSeasonId ?? "unassigned"} className="flex flex-col gap-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-surface-muted/60 px-3 py-1.5 rounded-lg border border-line">
                        <div className="text-xs"><h4 className="font-bold text-primary">{timelineTitle(group)}</h4><p className="muted">{timelineContext(group)}</p></div>
                        <span className="text-xs muted font-semibold">
                          {group.orderCount} {group.orderCount === 1 ? "order" : "orders"} · {formatLitres(group.fulfilledMl)} fulfilled
                        </span>
                      </div>

                      <TimelineOrders key={profile.customer.id} orders={group.orders} label={timelineTitle(group)} canOpenOrders={links.orders} />
                    </div>
                  ))}

                  {profile.orders.length === 0 && (
                    <AdminEmptyState title="No orders yet" description="This customer has not placed any pre-orders." />
                  )}
                </div>
              </div>

              {/* GDPR COMPLIANCE & SAFE ANONYMIZATION CARD */}
              <div className="card p-4 md:p-5 flex flex-col gap-5 bg-surface-muted/30">
                <div className="flex flex-col gap-2 text-xs">
                  <strong className="font-bold text-ink uppercase tracking-wider text-[11px]">
                    <ShieldCheck aria-hidden="true" />Privacy and consent
                  </strong>
                  <span className="eyebrow customer-section-label">Marketing consent <span className="customer-info-hint" data-tooltip="Marketing consent controls promotional messages. It does not affect retention or anonymization eligibility." role="img" tabIndex={0} aria-label="Marketing consent controls promotional messages. It does not affect retention or anonymization eligibility."><Info aria-hidden="true" /></span></span>
                  <div className="flex flex-wrap items-center gap-2 mt-0.5">
                    <span
                      className={`px-2 py-0.5 rounded-full font-bold text-[11px] border ${
                        profile.customer.marketingConsent
                          ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                          : "bg-surface-muted text-muted border-line"
                      }`}
                    >
                      {profile.customer.marketingConsent ? "Marketing Consented" : "Do Not Send Marketing"}
                    </span>
                    {profile.customer.marketingConsentSource && (
                      <span className="muted text-[11px]">
                        Source: {profile.customer.marketingConsentSource} ({profile.customer.marketingConsentAt?.slice(0, 10)})
                      </span>
                    )}
                  </div>
                </div>
                {canRetention && (
                  <div className="flex flex-col gap-2 text-xs">
                    <span className="eyebrow customer-section-label">Contact confirmation <span className="customer-info-hint" data-tooltip="After speaking with the customer by phone, SMS or WhatsApp, choose the channel and confirm. The confirmation is valid for 12 months." role="img" tabIndex={0} aria-label="Contact confirmation is recorded after speaking with the customer and is valid for 12 months."><Info aria-hidden="true" /></span></span>
                    {profile.customer.contactConfirmationExpiresAt && <span className="text-emerald-800">Confirmed until {profile.customer.contactConfirmationExpiresAt.slice(0, 10)}</span>}
                    {profile.customer.contactConfirmedBy && <span className="muted">By {profile.customer.contactConfirmedBy} · {profile.customer.contactConfirmationChannel ?? "unknown"} · {profile.customer.contactConfirmedAt?.slice(0, 10)}</span>}
                    <div className="flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor="contact-confirmation-channel">Confirmation channel</label>
                    <select id="contact-confirmation-channel" className="input text-xs" value={confirmationChannel} onChange={(event) => setConfirmationChannel(event.target.value as typeof confirmationChannel)} disabled={retentionBusy}>
                      <option value="PHONE">Phone</option><option value="WHATSAPP">WhatsApp</option><option value="SMS">SMS</option><option value="OTHER">Other</option>
                    </select>
                    {!confirmationActive ? <button type="button" className="btn btn-secondary text-xs" onClick={() => void handleConfirmContact()} disabled={retentionBusy}><ShieldCheck aria-hidden="true" />{retentionBusy ? "Saving…" : "Confirm contact"}</button> : <button type="button" className="btn btn-secondary text-xs" onClick={() => void contactActions.renew(profile.customer.id)} disabled={retentionBusy}>Renew confirmation</button>}
                    </div>
                  </div>
                )}
                {canRetention && (
                  <div className="flex flex-wrap items-center gap-2 text-xs w-full">
                    <span className="eyebrow w-full customer-section-label">Retention hold <span className="customer-info-hint" data-tooltip="Use only for an active legal, accounting or dispute reason. Enter an expiry date and a clear reason; this customer can't be anonymized until then." role="img" tabIndex={0} aria-label="Retention hold is for active legal, accounting or dispute reasons and requires an expiry date and reason."><Info aria-hidden="true" /></span></span>
                    {profile.customer.retentionHoldUntil ? (
                      <><span className="text-amber-800">Retention hold until {profile.customer.retentionHoldUntil.slice(0, 10)}</span><button type="button" className="btn btn-secondary text-xs" onClick={() => void clearRetentionHold()} disabled={retentionBusy}>Release hold</button></>
                    ) : (
                      <><label className="sr-only" htmlFor="retention-hold-until">Hold until</label><input id="retention-hold-until" type="date" className="input text-xs" value={holdUntil} onChange={(event) => setHoldUntil(event.target.value)} disabled={retentionBusy} /><label className="sr-only" htmlFor="retention-hold-reason">Hold reason</label><input id="retention-hold-reason" className="input text-xs min-w-[12rem]" placeholder="Legal/accounting hold reason" value={holdReason} onChange={(event) => setHoldReason(event.target.value)} disabled={retentionBusy} /><button type="button" className="btn btn-secondary text-xs" onClick={() => void handleRetentionHold()} disabled={retentionBusy || !holdUntil || holdReason.trim().length < 3}>Add retention hold</button></>
                    )}
                  </div>
                )}
                {canAnonymize && <div className="border-t border-line pt-4 flex items-center justify-between gap-3"><div><span className="eyebrow text-danger customer-section-label">Danger zone{!anonymized && <> <span className="customer-info-hint" data-tooltip="Clicking Start anonymization opens a confirmation step. Personal contact data is removed only after you confirm. Order totals and audit records are preserved." role="img" tabIndex={0} aria-label="Start anonymization opens a confirmation step. Personal contact data is removed only after confirmation; order totals and audit records are preserved."><Info aria-hidden="true" /></span></>}</span>{anonymized
                  ? <p className="text-xs" role="note">This customer is already anonymized.</p>
                  : anonymizeBlockers.length > 0
                  ? <div className="text-xs" role="note"><p>Anonymization is not available yet.</p>{anonymizeBlockers.map((reason) => <p key={reason} className="muted">{reason}</p>)}</div>
                  : <p className="muted text-xs">Anonymize personal data when retention rules allow it.</p>}</div>{!anonymized && anonymizeBlockers.length === 0 && <button type="button" className="btn btn-secondary text-xs text-danger py-1.5 px-3" onClick={() => setShowAnonymizeConfirm(true)}><ShieldAlert aria-hidden="true" />Start anonymization</button>}</div>}
              </div>
            </div>
          ) : loadingProfile ? (
            <AdminEmptyState title="Loading profile…" description="Fetching Customer 360 context." />
          ) : (
            <AdminEmptyState
              title={items.length === 0 ? emptyListTitle : "Select a customer"}
              description={items.length === 0 ? emptyListDescription : "Choose a customer from the left master list."}
            />
          )}
        </main>
      </div>
        </CustomerInspector>
      )}
      </CustomerRecordList>

      {/* CREATE / EDIT CUSTOMER MODAL */}
      {(showCreateModal || editingCustomer) && (
        <CustomerModal
          editingCustomer={editingCustomer} canWriteConsent={canWriteConsent}
          onClose={() => {
            setShowCreateModal(false);
            setEditingCustomer(null);
          }}
          onSaved={() => void refreshList()}
          onOpenExisting={(customerId) => {
            setShowCreateModal(false);
            setEditingCustomer(null);
            void loadProfile(customerId);
          }}
        />
      )}

      {/* IDENTITY MERGE MODAL */}
      {canResolveIdentity && mergingDuplicate && profile && (
        <MergeModal
          primaryCustomer={profile.customer}
          duplicateCustomer={mergingDuplicate}
          onClose={() => setMergingDuplicate(null)}
          onMerged={() => {
            setMergingDuplicate(null);
            setMessage("Profiles merged successfully.");
            void refreshList(profile.customer.id);
          }}
        />
      )}

      {/* ANONYMIZE CONFIRMATION DIALOG */}
      {profile && <AdminConfirmDialog
        open={showAnonymizeConfirm}
        title={`Anonymize ${profile.customer.name}?`}
        description="This permanently erases the customer's name, phone, email and saved address. Their reviews keep the same rating and text, but show as anonymous. Order totals and litres stay in your reports."
        confirmLabel="Anonymize customer"
        destructive
        onCancel={() => setShowAnonymizeConfirm(false)}
        onConfirm={handleAnonymize}
      >
        <AdminNotice tone="warning">Review text is not changed. Check this customer&apos;s reviews for text that names someone.</AdminNotice>
      </AdminConfirmDialog>}
    </section>
  );
}
