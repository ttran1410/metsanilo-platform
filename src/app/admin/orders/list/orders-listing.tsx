"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Download, Filter } from "lucide-react";
import { AdminSearchField } from "../../ui/admin-search-field";
import { getOrderTriageReasons } from "@/domain/order-triage";
import { sortAdminOrders } from "@/domain/admin-order-sort";
import { matchesAdminOrderStatusFilter, UNASSIGNED_SEASON } from "@/domain/admin-order-status-filter";
import { getLegalOrderTransitions, isOrderOwed, type OrderStatus } from "@/domain/order-transitions";
import { formatStorefrontDate } from "@/lib/format";
import { AdminNotice, AdminPageHeader } from "../../presentation";
import { OrderInspector } from "../detail/order-inspector";
import { PickupTerminal } from "./pickup-terminal";
import { PackingKanban } from "./packing-kanban";
import { BatchPackingSlip } from "./batch-packing-slip";
import { OrderRecordRow } from "./order-record-row";
import { parseOrdersUrlState, serializeOrdersUrlState, type ArchiveScope, type DatePreset, type EntryTypeFilter, type OrdersView, type WorkspaceMode } from "./orders-url-state";
import { FALLBACK_ORDER_SOURCES, getAdminOrderSources } from "../../shared/reference-data-cache";
import { getAdminQuery } from "../../shared/query-cache";
import { seasonOptionLabel, type SeasonOption } from "../../seasons/season-model";
import { OrdersWorkspaceToolbar } from "./orders-workspace-toolbar";
import type { OrdersSortField } from "./orders-record-list-contract";
import { OrdersRecordList } from "./orders-record-list";
import type { AdminOrder } from "../types/admin-order";
import { useOrderBulkTransitionController } from "../actions/use-order-bulk-transition-controller";
import { batchActionLabel, useOrderBulkActionController, type BatchAction, type BatchOutcome, type BulkActionNotice } from "../actions/use-order-bulk-action-controller";
import { readAdminResponse } from "@/app/admin/shared/admin-response";


export type { AdminOrder } from "../types/admin-order";

type PendingAction = { target: OrderStatus; orders: AdminOrder[] };
export type { OrdersView } from "./orders-url-state";

const QUICK_VIEWS: Array<{ key: OrdersView; label: string }> = [
  { key: "TODAY", label: "Today" },
  { key: "IDENTITY_REVIEW", label: "Identity review" },
  { key: "TRIAGE", label: "Needs attention" },
  { key: "NEEDS_CONFIRMATION", label: "New orders" },
  { key: "PICKUP_TODAY", label: "Pickup today" },
  { key: "DELIVERY_TODAY", label: "Delivery today" },
  { key: "UNPAID", label: "Unpaid" },
  { key: "ALL", label: "All orders" },
  { key: "ARCHIVED", label: "Archived" },
];
const QUICK_VIEWS_WITHOUT_PAYMENTS = QUICK_VIEWS.filter(({ key }) => key !== "UNPAID");

const statusLabel = (value: string) =>
  value === "OUT_FOR_DELIVERY" ? "Out for delivery" : value.replaceAll("_", " ");

function batchOutcomeLabel(action: BatchAction, status: BatchOutcome["status"]) {
  if (status === "succeeded") return batchActionLabel(action);
  if (status === "already_done") return "Already done";
  if (status === "not_processed") return "Not processed";
  return status === "skipped" ? "Skipped" : "Failed";
}

const todayStr = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Helsinki" }).format(new Date());

function addDaysStr(dateStr: string, days: number) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function getPresetDates(preset: DatePreset): { from: string; to: string } {
  const day = todayStr();
  if (preset === "TODAY") return { from: day, to: day };
  if (preset === "TOMORROW") {
    const next = addDaysStr(day, 1);
    return { from: next, to: next };
  }
  if (preset === "YESTERDAY") {
    const prev = addDaysStr(day, -1);
    return { from: prev, to: prev };
  }
  if (preset === "LAST_7_DAYS") return { from: addDaysStr(day, -6), to: day };
  if (preset === "THIS_WEEK") {
    const d = new Date(`${day}T00:00:00Z`);
    const dayOfWeek = d.getUTCDay() || 7;
    const monday = addDaysStr(day, 1 - dayOfWeek);
    const sunday = addDaysStr(day, 7 - dayOfWeek);
    return { from: monday, to: sunday };
  }
  if (preset === "LAST_WEEK") {
    const d = new Date(`${day}T00:00:00Z`);
    const dayOfWeek = d.getUTCDay() || 7;
    const monday = addDaysStr(day, -6 - dayOfWeek);
    const sunday = addDaysStr(day, -dayOfWeek);
    return { from: monday, to: sunday };
  }
  return { from: "", to: "" };
}

function getInitialPresetDatesForView(targetView: OrdersView): { from: string; to: string; datePreset: DatePreset } {
  const today = todayStr();
  if (targetView === "TODAY" || targetView === "PICKUP_TODAY" || targetView === "DELIVERY_TODAY") {
    return { from: today, to: today, datePreset: "TODAY" };
  }
  return { from: "", to: "", datePreset: "ALL" };
}

export function OrdersListing({
  initialOrders,
  initialLoadedAt,
  initialView = "TODAY",
  initialStatus = "ALL",
  createdOrder,
  canExport,
  canCreate,
  canTransition,
  canRecordPayment = false,
  canReadPayments = true,
  canUpdate = false,
  canDelete = false,
  canArchive = false,
  canReadCustomers = false,
  loadInitialFromApi = false,
}: {
  initialOrders?: AdminOrder[];
  initialLoadedAt?: string;
  initialView?: OrdersView;
  initialStatus?: string;
  /** The order `?created=` names, when it is one of this shop's. */
  createdOrder?: { id: string; publicReference: string; fulfillmentDate: string };
  canExport: boolean;
  canCreate: boolean;
  canTransition: boolean;
  canRecordPayment?: boolean;
  /** Payment status, the Unpaid view and payment sorting need payment access (#455). */
  canReadPayments?: boolean;
  canUpdate?: boolean;
  canDelete?: boolean;
  canArchive?: boolean;
  canReadCustomers?: boolean;
  loadInitialFromApi?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialDefaults = getInitialPresetDatesForView(initialView ?? "TODAY");
  const parsedUrlState = parseOrdersUrlState(searchParams, { view: initialView ?? "TODAY", status: initialStatus, from: initialDefaults.from, to: initialDefaults.to, preset: initialDefaults.datePreset });
  const resolvedView = !canReadPayments && parsedUrlState.view === "UNPAID" ? "TODAY" : parsedUrlState.view;
  const quickViews = canReadPayments ? QUICK_VIEWS : QUICK_VIEWS_WITHOUT_PAYMENTS;

  const [rows, setRows] = useState<AdminOrder[]>(initialOrders ?? []);
  const [loading, setLoading] = useState(loadInitialFromApi);
  const [view, setView] = useState<OrdersView>(resolvedView);
  const [archiveScope, setArchiveScope] = useState<ArchiveScope>(parsedUrlState.archive ?? (resolvedView === "ARCHIVED" ? "ARCHIVED_ONLY" : "ACTIVE_ONLY"));
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(parsedUrlState.mode);
  const [showPackingSlip, setShowPackingSlip] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  const [datePreset, setDatePreset] = useState<DatePreset>(parsedUrlState.preset);
  const [search, setSearch] = useState(parsedUrlState.query);
  const [from, setFrom] = useState(parsedUrlState.from);
  const [to, setTo] = useState(parsedUrlState.to);
  const [method, setMethod] = useState(parsedUrlState.method);
  const [status, setStatus] = useState(parsedUrlState.status);
  const [source, setSource] = useState(parsedUrlState.source);
  const [productId, setProductId] = useState(parsedUrlState.productId);
  const [sharedSeasonId, setSharedSeasonId] = useState(parsedUrlState.sharedSeasonId);
  const [seasonOptions, setSeasonOptions] = useState<SeasonOption[] | "failed" | null>(null);
  const [entryType, setEntryType] = useState<EntryTypeFilter>(parsedUrlState.entry);
  const [sources, setSources] = useState(FALLBACK_ORDER_SOURCES);

  const [sortField, setSortField] = useState<OrdersSortField>("fulfillment");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");

  function handleHeaderSort(field: OrdersSortField) {
    setPage(1);
    if (sortField === field) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDirection(field === "ref" || field === "customer" ? "asc" : "desc");
    }
  }

  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | BulkActionNotice>("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ deletable: AdminOrder[]; skippedPaid: AdminOrder[] } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [transitioning, setTransitioning] = useState(false);
  const [reason, setReason] = useState("");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [lastUpdated, setLastUpdated] = useState<string | null>(initialLoadedAt ?? null);
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const ordersRequestRef = useRef<AbortController | null>(null);
  const hasLoadedOrdersRef = useRef(!loadInitialFromApi || Boolean(initialOrders?.length));
  const ordersFilterKey = `${search}|${from}|${to}|${method}|${status}|${source}|${productId}|${sharedSeasonId}|${entryType}|${view}|${archiveScope}|${sortField}|${sortDirection}`;
  const lastOrdersFilterKeyRef = useRef(ordersFilterKey);
  const lastUrlSearchRef = useRef(parsedUrlState.query);
  const [serverTotal, setServerTotal] = useState<number | null>(null);
  const [serverQuickViewCounts, setServerQuickViewCounts] = useState<Record<string, number> | null>(null);
  const [countsStatus, setCountsStatus] = useState<"loading" | "ready" | "error">(loadInitialFromApi ? "loading" : "ready");

  // Keep the controlled search input aligned when Next restores this workspace
  // from browser history or a shared URL without remounting the component.
  useEffect(() => {
    // URL restoration is an external navigation synchronization.
    if (parsedUrlState.query === lastUrlSearchRef.current) return;
    lastUrlSearchRef.current = parsedUrlState.query;
    setSearch(parsedUrlState.query);
  }, [parsedUrlState.query]);

  useEffect(() => {
    function resetSortOnHistoryNavigation() {
      setSortField("fulfillment");
      setSortDirection("desc");
      setPage(1);
    }
    window.addEventListener("popstate", resetSortOnHistoryNavigation);
    return () => window.removeEventListener("popstate", resetSortOnHistoryNavigation);
  }, []);

  // The address decides, because Back can restore this page with the order it was first opened with (#824).
  const [showCreated, setShowCreated] = useState(createdOrder !== undefined && searchParams.get("created") === createdOrder.id);
  // Any later message replaces the confirmation for good, so dismissing that message does not bring it back.
  if (showCreated && notice) setShowCreated(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = serializeOrdersUrlState(searchParams, { view, mode: workspaceMode, query: search, from, to, preset: datePreset, method, status, source, entry: entryType, productId, sharedSeasonId, archive: archiveScope });
      // Read once, when the list opens.
      next.delete("created");
      const applicationParams = new URLSearchParams(searchParams.toString());
      applicationParams.delete("_rsc");
      if (next.toString() !== applicationParams.toString()) window.history.replaceState(window.history.state, "", `${window.location.pathname}?${next.toString()}`);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [archiveScope, datePreset, entryType, from, method, productId, router, search, searchParams, sharedSeasonId, source, status, to, view, workspaceMode]);

  function getNextQuickAction(order: AdminOrder): { target: OrderStatus; label: string } | null {
    const preferred: Partial<Record<OrderStatus, OrderStatus>> = {
      NEW: "CONFIRMED", CONFIRMED: "PICKING", PICKING: "READY",
      READY: order.fulfillmentMethod === "PICKUP" ? "PICKED_UP" : "OUT_FOR_DELIVERY",
      OUT_FOR_DELIVERY: "DELIVERED",
    };
    const target = preferred[order.status as OrderStatus];
    if (!target || (target === "CONFIRMED" && order.pendingIdentityReview)) return null;
    const transition = getLegalOrderTransitions(order).find((item) => item.status === target && item.available);
    return transition ? { target: transition.status, label: transition.label } : null;
  }

  useEffect(() => {
    // Reset pagination after a filter changes; this state sync is intentional.
    setPage(1);
  }, [search, from, to, method, status, source, productId, sharedSeasonId, entryType, view, archiveScope]);

  /** Search, filters and sort of the list without its page; the CSV export uses the same query. */
  const listQuery = useMemo(() => {
    const params = new URLSearchParams({ q: search.trim(), sort: sortField, direction: sortDirection });
    if (view === "IDENTITY_REVIEW") params.set("identityReview", "true");
    if (view === "TRIAGE") params.set("triage", "true");
    if (view === "UNPAID") params.set("unpaid", "true");
    if (status !== "ALL") params.set("status", status);
    if (method !== "ALL") params.set("fulfillmentMethod", method);
    if (source !== "ALL") params.set("source", source);
    if (productId) params.set("productId", productId);
    if (sharedSeasonId) params.set("sharedSeasonId", sharedSeasonId);
    if (entryType !== "ALL") params.set("historicalEntry", entryType === "HISTORICAL_ONLY" ? "true" : "false");
    if (archiveScope !== "ALL") params.set("archived", archiveScope === "ARCHIVED_ONLY" ? "true" : "false");
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return params.toString();
  }, [archiveScope, entryType, from, method, productId, search, sharedSeasonId, sortDirection, sortField, source, status, to, view]);

  const refreshOrders = useCallback(async (announce = false) => {
    ordersRequestRef.current?.abort();
    const controller = new AbortController();
    setError("");
    ordersRequestRef.current = controller;
    if (!hasLoadedOrdersRef.current) setLoading(true);
    try {
      const params = new URLSearchParams(listQuery);
      params.set("page", String(page));
      params.set("pageSize", String(limit));
      const response = await fetch(`/api/admin/orders?${params.toString()}`, { cache: "no-store", signal: controller.signal, headers: { "x-admin-request-scope": "orders-list" } });
      const body = await readAdminResponse(response);
      if (!response.ok) throw new Error(body.message ?? "Order refresh failed");
      setRows(Array.isArray(body.data) ? body.data : body.data.items ?? []);
      hasLoadedOrdersRef.current = true;
      setServerTotal(Array.isArray(body.data) ? null : body.data.total ?? 0);
      setLastUpdated(new Date().toISOString());
      if (announce) {
        window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
        setNotice("Order queue synced.");
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) setError(err instanceof Error ? err.message : "Sync failed.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [limit, listQuery, page, setError, setNotice]);

  useEffect(() => () => ordersRequestRef.current?.abort(), []);

  useEffect(() => {
    if (!loadInitialFromApi) return;
    let controller: AbortController | undefined;
    async function refreshCounts() {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      setCountsStatus("loading");
      try {
        const response = await fetch("/api/admin/orders/counts", { cache: "no-store", signal: request.signal, headers: { "x-admin-request-scope": "orders-counts" } });
        if (!response.ok) throw new Error("Queue counts unavailable");
        const { data } = await readAdminResponse(response);
        if (quickViews.some(({ key }) => !Number.isInteger(data?.[key]) || data[key] < 0)) throw new Error("Invalid queue counts");
        if (request.signal.aborted) return;
        setServerQuickViewCounts(data);
        setCountsStatus("ready");
      } catch { if (!request.signal.aborted) setCountsStatus("error"); }
    }
    const initial = window.setTimeout(() => void refreshCounts(), 0);
    const syncOrders = () => void refreshCounts();
    window.addEventListener("metsanilo:orders-refreshed", syncOrders);
    return () => {
      controller?.abort();
      window.clearTimeout(initial);
      window.removeEventListener("metsanilo:orders-refreshed", syncOrders);
    };
  }, [loadInitialFromApi, quickViews]);

  useEffect(() => {
    if (!loadInitialFromApi) return;
    if (page !== 1 && lastOrdersFilterKeyRef.current !== ordersFilterKey) {
      lastOrdersFilterKeyRef.current = ordersFilterKey;
      return;
    }
    lastOrdersFilterKeyRef.current = ordersFilterKey;
    const timer = window.setTimeout(() => void refreshOrders(), search.trim() ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [loadInitialFromApi, ordersFilterKey, page, refreshOrders, search]);

  const selectQuickView = useCallback((targetView: OrdersView, customStatus?: string) => {
    setView(targetView);
    const today = todayStr();

    if (targetView === "ARCHIVED") {
      setArchiveScope("ARCHIVED_ONLY");
    } else {
      setArchiveScope("ACTIVE_ONLY");
    }

    if (targetView === "TODAY") {
      setDatePreset("TODAY");
      setFrom(today);
      setTo(today);
      setStatus(customStatus ?? "ALL");
      setMethod("ALL");
      setSource("ALL");
      setProductId("");
      setSharedSeasonId("");
    } else if (targetView === "PICKUP_TODAY") {
      setDatePreset("TODAY");
      setFrom(today);
      setTo(today);
      setStatus(customStatus ?? "ALL");
      setMethod("PICKUP");
      setSource("ALL");
      setProductId("");
      setSharedSeasonId("");
    } else if (targetView === "DELIVERY_TODAY") {
      setDatePreset("TODAY");
      setFrom(today);
      setTo(today);
      setStatus(customStatus ?? "ALL");
      setMethod("DELIVERY");
      setSource("ALL");
      setProductId("");
      setSharedSeasonId("");
    } else if (targetView === "NEEDS_CONFIRMATION") {
      setDatePreset("ALL");
      setFrom("");
      setTo("");
      setStatus(customStatus ?? "NEW");
      setMethod("ALL");
      setSource("ALL");
      setProductId("");
      setSharedSeasonId("");
    } else if (targetView === "IDENTITY_REVIEW" || targetView === "TRIAGE" || targetView === "UNPAID" || targetView === "ALL" || targetView === "ARCHIVED") {
      setDatePreset("ALL");
      setFrom("");
      setTo("");
      setStatus(customStatus ?? "ALL");
      setMethod("ALL");
      setSource("ALL");
      setProductId("");
      setSharedSeasonId("");
    }
  }, []);

  useEffect(() => {
    async function loadSources() {
      try {
        const sources = await getAdminOrderSources();
        if (sources) setSources(sources.filter((source) => source.key !== "HISTORICAL"));
      } catch {
        /* Ignore */
      }
    }
    void loadSources();
  }, []);

  useEffect(() => {
    if (!showAdvancedFilters) return;
    let current = true;
    void getAdminQuery<{ seasons: SeasonOption[] }>("/api/admin/orders/filters", "admin-order-filters", "Unable to load seasons")
      .then((result) => { if (current) setSeasonOptions(result.ok ? result.data.seasons : "failed"); });
    return () => { current = false; };
  }, [showAdvancedFilters]);
  const seasonChoices = Array.isArray(seasonOptions) ? seasonOptions : [];

  function handleArchiveScopeChange(newScope: ArchiveScope) {
    setArchiveScope(newScope);
    if (newScope === "ARCHIVED_ONLY") {
      setView("ARCHIVED");
    } else if (newScope === "ACTIVE_ONLY") {
      if (view === "ARCHIVED") setView("ALL");
    } else if (newScope === "ALL") {
      if (view === "ARCHIVED") setView("ALL");
    }
  }

  // Filter change handlers automatically switch active tab to "ALL" (Custom Filtered View)
  function handleDatePresetChange(preset: DatePreset) {
    setDatePreset(preset);
    if (preset === "CUSTOM") {
      setShowAdvancedFilters(true);
      setView("ALL");
      return;
    }
    const { from: f, to: t } = getPresetDates(preset);
    setFrom(f);
    setTo(t);
    setView("ALL");
  }

  function handleStatusChange(nextStatus: string) {
    setStatus(nextStatus);
    setView("ALL");
  }

  function handleMethodChange(nextMethod: string) {
    setMethod(nextMethod);
    setView("ALL");
  }

  function handleSourceChange(nextSource: string) {
    setSource(nextSource);
    setView("ALL");
  }

  function handleEntryTypeChange(nextEntryType: EntryTypeFilter) {
    setEntryType(nextEntryType);
    setView("ALL");
  }

  function handleFromChange(nextFrom: string) {
    setFrom(nextFrom);
    setDatePreset("CUSTOM");
    setView("ALL");
  }

  function handleToChange(nextTo: string) {
    setTo(nextTo);
    setDatePreset("CUSTOM");
    setView("ALL");
  }

  function handleClearFilters() {
    setSearch("");
    setEntryType("ALL");
    setArchiveScope("ACTIVE_ONLY");
    selectQuickView("ALL");
  }

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (datePreset !== "ALL") count++;
    if (status !== "ALL") count++;
    if (method !== "ALL") count++;
    if (source !== "ALL") count++;
    if (productId) count++;
    if (sharedSeasonId) count++;
    if (entryType !== "ALL") count++;
    if (archiveScope !== "ACTIVE_ONLY") count++;
    if (search.trim()) count++;
    return count;
  }, [datePreset, status, method, source, productId, sharedSeasonId, entryType, archiveScope, search]);

  const computedQuickViewCounts = useMemo(() => {
    const day = todayStr();
    const activeRows = rows.filter((o) => !o.archived);
    return {
      TODAY: activeRows.filter((o) => o.fulfillmentDate === day).length,
      IDENTITY_REVIEW: activeRows.filter((order) => getOrderTriageReasons(order).some((reason) => reason.code === "IDENTITY_REVIEW")).length,
      TRIAGE: activeRows.filter((o) => getOrderTriageReasons(o).length > 0).length,
      NEEDS_CONFIRMATION: activeRows.filter((o) => o.status === "NEW").length,
      PICKUP_TODAY: activeRows.filter((o) => o.fulfillmentDate === day && o.fulfillmentMethod === "PICKUP").length,
      DELIVERY_TODAY: activeRows.filter((o) => o.fulfillmentDate === day && o.fulfillmentMethod === "DELIVERY").length,
      UNPAID: activeRows.filter(isOrderOwed).length,
      ALL: activeRows.length,
      ARCHIVED: rows.filter((o) => Boolean(o.archived)).length,
    };
  }, [rows]);
  const quickViewCounts = loadInitialFromApi ? countsStatus === "ready" ? serverQuickViewCounts : null : computedQuickViewCounts;
  const unknownCountLabel = countsStatus === "error" ? "count unavailable" : "count loading";

  const matchesQuickView = useCallback((order: AdminOrder, selectedView: OrdersView, scope: ArchiveScope) => {
    const day = todayStr();

    if (scope === "ARCHIVED_ONLY" || selectedView === "ARCHIVED") {
      if (!order.archived) return false;
    } else if (scope === "ACTIVE_ONLY") {
      if (order.archived) return false;
    }

    return (
      selectedView === "ALL" ||
      selectedView === "ARCHIVED" ||
      (selectedView === "IDENTITY_REVIEW" && getOrderTriageReasons(order).some((reason) => reason.code === "IDENTITY_REVIEW")) ||
      (selectedView === "TRIAGE" && getOrderTriageReasons(order).length > 0) ||
      (selectedView === "TODAY" && order.fulfillmentDate === day) ||
      (selectedView === "NEEDS_CONFIRMATION" && order.status === "NEW") ||
      (selectedView === "PICKUP_TODAY" && order.fulfillmentDate === day && order.fulfillmentMethod === "PICKUP") ||
      (selectedView === "DELIVERY_TODAY" && order.fulfillmentDate === day && order.fulfillmentMethod === "DELIVERY") ||
      (selectedView === "UNPAID" && isOrderOwed(order))
    );
  }, []);

  const filtered = useMemo(() => {
    return rows.filter((order) => {
      const queryStr = search.trim().toLowerCase();
      const text = `${order.publicReference} ${order.customerName} ${order.mobile} ${order.email ?? ""}`.toLowerCase();
      const matchesSearch = !queryStr || text.includes(queryStr);
      const matchesDate =
        (!from || order.fulfillmentDate >= from) && (!to || order.fulfillmentDate <= to);
      const matchesMethod = method === "ALL" || order.fulfillmentMethod === method;
      const matchesStatus = status === "ALL" || matchesAdminOrderStatusFilter(order.status, status);
      const matchesSource =
        source === "ALL"
          ? true
          : source === "FACEBOOK_MESSAGE" || source === "FACEBOOK"
          ? order.orderSource === "FACEBOOK_MESSAGE" || order.orderSource === "FACEBOOK"
          : source === "MANUAL" || source === "PHONE"
          ? order.orderSource === "MANUAL" || order.orderSource === "PHONE"
          : order.orderSource === source;

      const matchesEntryType =
        entryType === "ALL"
          ? true
          : entryType === "HISTORICAL_ONLY"
          ? Boolean(order.historicalEntry)
          : !order.historicalEntry;

      return (
        matchesSearch &&
        matchesDate &&
        matchesMethod &&
        matchesStatus &&
        matchesSource &&
        matchesEntryType &&
        matchesQuickView(order, view, archiveScope)
      );
    });
  }, [rows, search, from, to, method, status, source, entryType, view, archiveScope, matchesQuickView]);

  const sortedRows = useMemo(() => {
    if (serverTotal !== null) return filtered;
    return sortAdminOrders(filtered, { field: sortField, direction: sortDirection }, view === "TRIAGE");
  }, [filtered, serverTotal, sortField, sortDirection, view]);

  const visibleRows = useMemo(() => {
    const start = (page - 1) * limit;
    return serverTotal !== null ? sortedRows : sortedRows.slice(start, start + limit);
  }, [serverTotal, sortedRows, page, limit]);

  const selectedOrders = useMemo(() => {
    return rows.filter((order) => selected.includes(order.id));
  }, [rows, selected]);
  const orderReferences = useMemo(() => {
    const references = new Map(rows.map((order) => [order.id, order.publicReference]));
    for (const order of pendingDelete?.deletable ?? []) references.set(order.id, order.publicReference);
    for (const order of pendingDelete?.skippedPaid ?? []) references.set(order.id, order.publicReference);
    return references;
  }, [pendingDelete, rows]);
  const commonBatchTransitions = useMemo(() => {
    const operationalStatuses: OrderStatus[] = ["CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY", "PICKED_UP", "DELIVERED"];
    if (!selectedOrders.length) return [];
    return operationalStatuses.filter((target) => selectedOrders.every((order) =>
      getLegalOrderTransitions(order).some((transition) => transition.status === target && transition.available)
    ));
  }, [selectedOrders]);
  const inspectingOrder = rows.find((order) => order.id === inspectingId) ?? null;

  const allSelected = visibleRows.length > 0 && visibleRows.every((order) => selected.includes(order.id));

  function closeTransitionDialog() {
    setPending(null);
    setReason("");
  }

  const confirmTransition = useOrderBulkTransitionController({ pending, reason, onSelectedChange: setSelected, onPendingClear: closeTransitionDialog, onTransitioningChange: setTransitioning, onBatchResult: setNotice, refresh: refreshOrders });

  const { confirmDelete: handleConfirmDeleteBatch, archive: handleBatchArchive } = useOrderBulkActionController({ selected, pendingDelete, onSelectedChange: setSelected, onDeletePendingClear: () => setPendingDelete(null), onDeletingChange: setDeleting, onArchivingChange: setArchiving, onBatchResult: (result) => setNotice(result), onError: setError, refresh: refreshOrders });

  return (
    <section className="admin-orders-workspace shell pb-10 flex flex-col gap-3">
      {/* HEADER & SUB-VIEW WORKSPACE MODE SWITCHER */}
      <div className="admin-orders-header flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <AdminPageHeader
          eyebrow="Operations"
          title="Orders and fulfillment"
          description={lastUpdated ? `Last synced ${new Date(lastUpdated).toLocaleTimeString("fi-FI", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Helsinki" })}` : undefined}
        />

        <OrdersWorkspaceToolbar mode={workspaceMode} canCreate={canCreate} onModeChange={setWorkspaceMode} onOpenPackingSlip={() => setShowPackingSlip(true)} />
      </div>

      {showCreated && createdOrder && <AdminNotice tone="success" live>Order <Link className="font-semibold underline" href={`/admin/orders/${createdOrder.id}`}>{createdOrder.publicReference}</Link> for {formatStorefrontDate(createdOrder.fulfillmentDate, "en")} was created.</AdminNotice>}
      {typeof notice === "string" ? notice && <AdminNotice tone="success" live>{notice}</AdminNotice> : (
        <AdminNotice tone={notice.tone} live>
          <div className="flex items-start justify-between gap-4">
            <p className="m-0 font-semibold">{notice.summary}</p>
            <button type="button" className="btn btn-secondary text-xs" onClick={() => setNotice("")}>Dismiss</button>
          </div>
          {notice.outcomes.length > 0 && (
            <details className="mt-2 border-t border-current/20 pt-2">
              <summary className="w-fit cursor-pointer rounded-sm text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">View details ({notice.outcomes.length})</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                {notice.outcomes.map((outcome, index) => (
                  <li key={`${outcome.id}-${index}`}>
                    <span className="font-semibold">{outcome.reference ?? orderReferences.get(outcome.id) ?? "Order not in current results"}</span>
                    {` — ${batchOutcomeLabel(notice.action, outcome.status)}${outcome.reason ? `: ${outcome.reason}` : ""}`}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </AdminNotice>
      )}
      {error && <AdminNotice tone="error" live><span>{error}</span> <button type="button" className="btn btn-secondary text-xs ml-2" onClick={() => void refreshOrders(true)} disabled={loading}>Retry</button></AdminNotice>}
      <div className="min-h-6" aria-live="polite">{loading && <AdminNotice tone="neutral" live>Loading orders…</AdminNotice>}</div>

      {/* RENDER SELECTED WORKSPACE SUB-VIEW */}
      {workspaceMode === "KANBAN" && (
        <PackingKanban orders={rows.filter((o) => !o.archived)} canTransition={canTransition} onRefresh={() => void refreshOrders()} />
      )}

      {workspaceMode === "TERMINAL" && (
        <PickupTerminal orders={rows.filter((o) => !o.archived)} canTransition={canTransition} canRecordPayment={canRecordPayment} canReadPayments={canReadPayments} onRefresh={() => void refreshOrders()} />
      )}

      {workspaceMode === "TABLE" && (
        <div className="flex flex-col gap-3">
          {/* QUICK VIEW CHIPS WITH PROMINENT ACTIVE HIGHLIGHT & NO BORDER OVERLAP */}
          <label className="orders-mobile-quick-view"><span>Queue view</span><select value={view} onChange={(event) => selectQuickView(event.target.value as OrdersView)}>{quickViews.map((item) => <option key={item.key} value={item.key}>{item.label} ({quickViewCounts?.[item.key] ?? unknownCountLabel})</option>)}</select></label>
          <div className="orders-quick-views">
            {quickViews.map((chip) => {
              const isSelected = view === chip.key;
              const count = quickViewCounts?.[chip.key];

              return (
                <button
                  key={chip.key}
                  type="button"
                  aria-label={count === undefined ? `${chip.label}: ${unknownCountLabel}` : undefined}
                  className={`px-3.5 py-1.5 rounded-xl font-bold whitespace-nowrap transition-all flex items-center gap-1.5 border-2 ${
                    isSelected
                      ? "bg-primary text-on-primary border-primary font-extrabold shadow-md"
                      : "bg-surface-muted text-ink/70 hover:bg-surface-muted/80 hover:text-ink border-transparent"
                  }`}
                  onClick={() => selectQuickView(chip.key)}
                >
                  <span>{chip.label}</span>
                  <span
                    className={`text-[11px] px-1.5 py-0.2 rounded-full font-mono font-bold ${
                      isSelected
                        ? "bg-surface text-primary"
                        : chip.key === "TRIAGE" && count !== undefined && count > 0
                        ? "bg-amber-100 text-amber-900 border border-amber-300"
                        : "bg-surface/60 text-ink/80 border border-line"
                    }`}
                  >
                    {count ?? (countsStatus === "error" ? "!" : "…")}
                  </span>
                </button>
              );
            })}
          </div>
          {view === "TRIAGE" && <p className="muted text-xs">Urgency first — the selected column breaks ties.</p>}
          {loadInitialFromApi && countsStatus === "error" && <p className="muted" role="status">Queue counts unavailable. <button className="btn btn-secondary" type="button" onClick={() => window.dispatchEvent(new Event("metsanilo:orders-refreshed"))}>Retry counts</button></p>}

          {/* PRIMARY FILTER BAR WITH DATE PRESETS & ADVANCED FILTERS TOGGLE */}
          <div className="card orders-filter-bar">
            <AdminSearchField wrapperClassName="orders-search"
              placeholder="Search reference, customer name, or phone…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="flex-1 min-w-[220px] text-xs py-1.5 px-3 rounded-lg border border-line bg-surface"
            />

            {/* DATE PRESETS DROPDOWN */}
            <label className="text-xs font-bold text-ink flex items-center gap-1.5 bg-surface-muted px-2.5 py-1.5 rounded-lg border border-line">
              <span>Date</span>
              <select
                value={datePreset}
                onChange={(e) => handleDatePresetChange(e.target.value as DatePreset)}
                className="bg-surface border border-line rounded px-2 py-0.5 text-xs font-bold"
              >
                <option value="TODAY">Today</option>
                <option value="TOMORROW">Tomorrow</option>
                <option value="YESTERDAY">Yesterday</option>
                <option value="THIS_WEEK">This Week</option>
                <option value="LAST_WEEK">Last Week</option>
                <option value="LAST_7_DAYS">Last 7 Days</option>
                <option value="ALL">All Time</option>
                <option value="CUSTOM">Custom Range…</option>
              </select>
            </label>

            {/* ADVANCED FILTERS TOGGLE BUTTON */}
            <button
              type="button"
              className={`btn text-xs py-1.5 px-3 flex items-center gap-1.5 font-bold ${
                showAdvancedFilters || activeFilterCount > 0
                  ? "btn-primary shadow-xs"
                  : "btn-secondary"
              }`}
              onClick={() => setShowAdvancedFilters((open) => !open)}
            >
              <Filter aria-hidden="true" />Filters
              {activeFilterCount > 0 && (
                <span className="text-[10px] bg-surface text-primary px-1.5 py-0.2 rounded-full font-mono">
                  {activeFilterCount}
                </span>
              )}
            </button>

            {canExport && (
              <a className="btn btn-secondary text-xs py-1.5 px-3" href={`/api/admin/orders/export?${listQuery}`} title="Exports every order that matches the current search and filters" download>
                <Download aria-hidden="true" />Export CSV
              </a>
            )}
          </div>

          {/* EXPANDABLE ADVANCED FILTERS PANEL */}
          {showAdvancedFilters && (
            <div className="card p-4 bg-surface-muted/60 border border-line rounded-2xl flex flex-col gap-3">
              <div className="flex items-center justify-between border-b border-line pb-2">
                <span className="eyebrow text-primary">CUSTOM ADVANCED FILTERS</span>
                <button
                  type="button"
                  className="text-xs font-bold text-primary hover:underline"
                  onClick={handleClearFilters}
                >
                  ↺ Reset All Filters
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                {/* Date Range Inputs: Hidden when ALL, Read-Only when Fixed Preset, Editable when CUSTOM */}
                {datePreset === "ALL" ? (
                  <div className="col-span-1 sm:col-span-2 p-2.5 rounded-xl bg-surface-muted border border-line flex items-center justify-between text-xs text-ink/70">
                    <span className="font-semibold flex items-center gap-1.5">
                      <span>📅</span> Date Range: <strong className="text-ink">All Time</strong> (No date boundaries)
                    </span>
                    <button
                      type="button"
                      className="text-primary font-bold hover:underline cursor-pointer"
                      onClick={() => handleDatePresetChange("CUSTOM")}
                    >
                      Set Custom Range…
                    </button>
                  </div>
                ) : (
                  <>
                    <label className="field">
                      <span className="flex items-center justify-between">
                        <span>From Date</span>
                        {datePreset !== "CUSTOM" && (
                          <span className="text-[10px] font-semibold text-ink/50">(Read-Only)</span>
                        )}
                      </span>
                      <input
                        type="date"
                        value={from}
                        readOnly={datePreset !== "CUSTOM"}
                        onChange={(e) => handleFromChange(e.target.value)}
                        onClick={(e) => {
                          if (datePreset === "CUSTOM") e.currentTarget.showPicker?.();
                        }}
                        className={datePreset !== "CUSTOM" ? "bg-surface-muted cursor-not-allowed opacity-80" : ""}
                      />
                    </label>

                    <label className="field">
                      <span className="flex items-center justify-between">
                        <span>To Date</span>
                        {datePreset !== "CUSTOM" && (
                          <span className="text-[10px] font-semibold text-ink/50">(Read-Only)</span>
                        )}
                      </span>
                      <input
                        type="date"
                        value={to}
                        readOnly={datePreset !== "CUSTOM"}
                        onChange={(e) => handleToChange(e.target.value)}
                        onClick={(e) => {
                          if (datePreset === "CUSTOM") e.currentTarget.showPicker?.();
                        }}
                        className={datePreset !== "CUSTOM" ? "bg-surface-muted cursor-not-allowed opacity-80" : ""}
                      />
                    </label>
                  </>
                )}

                {/* Status Dropdown */}
                <label className="field">
                  <span>Status Filter</span>
                  <select value={status} onChange={(e) => handleStatusChange(e.target.value)}>
                    <option value="ALL">All Statuses</option>
                    <option value="NEW">NEW</option>
                    <option value="CONFIRMED">CONFIRMED</option>
                    <option value="PICKING">PICKING</option>
                    <option value="READY">READY</option>
                    <option value="OUT_FOR_DELIVERY">OUT_FOR_DELIVERY</option>
                    <option value="READY_STAGE">READY &amp; OUT_FOR_DELIVERY</option>
                    <option value="PICKED_UP">PICKED_UP</option>
                    <option value="DELIVERED">DELIVERED</option>
                    <option value="FULFILLED">FULFILLED (Picked up, delivered &amp; refunded)</option>
                    <option value="CANCELLED">CANCELLED</option>
                    <option value="NO_SHOW">NO_SHOW</option>
                    <option value="REJECTED">REJECTED</option>
                  </select>
                </label>

                {/* Fulfillment Method Dropdown */}
                <label className="field">
                  <span>Method Filter</span>
                  <select value={method} onChange={(e) => handleMethodChange(e.target.value)}>
                    <option value="ALL">All Methods</option>
                    <option value="PICKUP">Pickup</option>
                    <option value="DELIVERY">Delivery</option>
                  </select>
                </label>

                {/* Order Source Dropdown */}
                <label className="field">
                  <span>Order Source Filter</span>
                  <select value={source} onChange={(e) => handleSourceChange(e.target.value)}>
                    <option value="ALL">All Channels</option>
                    {sources.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.labelEn}
                      </option>
                    ))}
                  </select>
                </label>

                {/* Product filter: set by report drill-downs; Orders has no product list of its own. */}
                {productId && (
                  <label className="field">
                    <span>Product Filter</span>
                    <select value={productId} onChange={(e) => setProductId(e.target.value)}>
                      <option value="">All Products</option>
                      <option value={productId}>{rows.find((order) => order.productId === productId)?.productNameEn ?? "Selected product"}</option>
                    </select>
                  </label>
                )}

                {/* Season filter: narrows the current view, by the season each order counts towards in reports. */}
                <label className="field">
                  <span>Season Filter</span>
                  <select value={sharedSeasonId} onChange={(e) => setSharedSeasonId(e.target.value)}>
                    <option value="">All Seasons</option>
                    <option value={UNASSIGNED_SEASON}>Unassigned (no season)</option>
                    {seasonChoices.map((season) => <option key={season.id} value={season.id}>{seasonOptionLabel(season)}</option>)}
                    {sharedSeasonId && sharedSeasonId !== UNASSIGNED_SEASON && !seasonChoices.some((season) => season.id === sharedSeasonId) && <option value={sharedSeasonId}>Selected season</option>}
                  </select>
                  {seasonOptions === "failed" && <small role="status">Seasons could not be loaded. Close and reopen the filters to try again.</small>}
                </label>

                {/* Entry Type Dropdown */}
                <label className="field">
                  <span>Entry Type Filter</span>
                  <select value={entryType} onChange={(e) => handleEntryTypeChange(e.target.value as EntryTypeFilter)}>
                    <option value="ALL">All Entries (Live &amp; Historical)</option>
                    <option value="LIVE_ONLY">Live orders only</option>
                    <option value="HISTORICAL_ONLY">Historical entries only</option>
                  </select>
                </label>

                {/* Archive Scope Filter Dropdown */}
                <label className="field">
                  <span>Archive Scope Filter</span>
                  <select
                    value={archiveScope}
                    onChange={(e) => handleArchiveScopeChange(e.target.value as ArchiveScope)}
                  >
                    <option value="ACTIVE_ONLY">Active orders only</option>
                    <option value="ARCHIVED_ONLY">Archived orders only</option>
                    <option value="ALL">All orders including archived</option>
                  </select>
                </label>
              </div>
            </div>
          )}

          {/* TABLE DATA DISPLAY */}
          <OrdersRecordList allSelected={allSelected} onToggleAll={(checked) => setSelected(checked ? visibleRows.map((r) => r.id) : [])} sortField={sortField} sortDirection={sortDirection} onSort={handleHeaderSort} canReadPayments={canReadPayments} page={page} limit={limit} total={serverTotal ?? sortedRows.length} onPageChange={setPage} onLimitChange={setLimit}>
                {visibleRows.map((order) => {
                  return <OrderRecordRow key={order.id} order={order} selected={selected.includes(order.id)} canUpdate={canUpdate} canTransition={canTransition} canDelete={canDelete} canReadCustomers={canReadCustomers} nextAction={getNextQuickAction(order)} onToggleSelected={(checked) => setSelected((cur) => checked ? [...cur, order.id] : cur.filter((id) => id !== order.id))} onCopy={(value) => { void navigator.clipboard.writeText(value); setNotice(`Copied ${value} to clipboard.`); }} onInspect={() => setInspectingId(order.id)} onEdit={() => router.push(`/admin/orders/${order.id}/edit`)} onQuickTransition={(target) => setPending({ target, orders: [order] })} onDelete={() => { setSelected([order.id]); const isPaidOrder = (order.paidCents ?? 0) - (order.refundedCents ?? 0) > 0; setPendingDelete({ deletable: isPaidOrder ? [] : [order], skippedPaid: isPaidOrder ? [order] : [] }); }} />;
                })}

                {visibleRows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="p-8 text-center text-xs muted italic">
                      {view === "ARCHIVED" || archiveScope === "ARCHIVED_ONLY"
                        ? "No archived orders found."
                        : "No orders found matching your search or filters."}
                    </td>
                  </tr>
                )}
          </OrdersRecordList>
        </div>
      )}

      {inspectingOrder && <OrderInspector
        order={inspectingOrder}
        canTransition={canTransition}
        canUpdate={canUpdate}
        onClose={() => setInspectingId(null)}
        onPrevious={visibleRows.findIndex((order) => order.id === inspectingOrder.id) > 0 ? () => {
          const index = visibleRows.findIndex((order) => order.id === inspectingOrder.id);
          setInspectingId(visibleRows[index - 1]?.id ?? inspectingOrder.id);
        } : undefined}
        onNext={visibleRows.findIndex((order) => order.id === inspectingOrder.id) < visibleRows.length - 1 ? () => {
          const index = visibleRows.findIndex((order) => order.id === inspectingOrder.id);
          setInspectingId(visibleRows[index + 1]?.id ?? inspectingOrder.id);
        } : undefined}
        onOrderUpdated={(updated) => {
          setRows((current) => current.map((order) => order.id === updated.id ? { ...order, ...updated } : order));
          void refreshOrders();
        }}
      />}

      {/* STICKY FLOATING BULK SELECTION TOOLBAR */}
      {selected.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-forest text-on-primary p-3.5 px-5 rounded-2xl shadow-2xl border border-emerald-700/50 flex flex-wrap items-center gap-3 text-xs animate-in slide-in-from-bottom-5">
          <div className="flex items-center gap-2 font-bold pr-2 border-r border-emerald-700/60">
            <span className="w-6 h-6 rounded-full bg-emerald-700 text-white flex items-center justify-center font-mono text-xs">
              {selected.length}
            </span>
            <span>order(s) selected</span>
          </div>

          {canTransition && view !== "ARCHIVED" && commonBatchTransitions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {commonBatchTransitions.map((target) => (
                <button
                  key={target}
                  type="button"
                  className="btn btn-secondary text-xs py-1.5 px-3 font-bold bg-emerald-800 text-white border-emerald-600 hover:bg-emerald-700"
                  onClick={() => setPending({ target, orders: selectedOrders })}
                >
                  {statusLabel(target)} ({selected.length})
                </button>
              ))}
            </div>
          )}

          {/* BATCH ARCHIVE / UNARCHIVE BUTTON */}
          {!canArchive ? null : view === "ARCHIVED" || archiveScope === "ARCHIVED_ONLY" ? (
            <button
              type="button"
              className="btn btn-secondary text-xs py-1.5 px-3 font-bold bg-purple-900 text-purple-100 border-purple-700 hover:bg-purple-800"
              onClick={() => void handleBatchArchive("unarchive")}
              disabled={archiving}
            >
              {archiving ? "Restoring…" : `↺ Un-archive (${selected.length})`}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary text-xs py-1.5 px-3 font-bold bg-purple-900 text-purple-100 border-purple-700 hover:bg-purple-800"
              onClick={() => void handleBatchArchive("archive")}
              disabled={archiving}
            >
              {archiving ? "Archiving…" : `Archive (${selected.length})`}
            </button>
          )}

          {canExport && (
            <button
              type="button"
              className="btn btn-secondary text-xs py-1.5 px-3 font-semibold bg-emerald-900/60 text-emerald-100 border-emerald-700 hover:bg-emerald-800"
              onClick={() => {
                const ids = selected.join(",");
                window.open(`/api/admin/orders/export?ids=${encodeURIComponent(ids)}`, "_blank");
              }}
            >
              Export selected CSV
            </button>
          )}

          <button
            type="button"
            className="text-emerald-300 hover:text-white font-bold ml-2 text-xs"
            onClick={() => setSelected([])}
          >
            Clear selection
          </button>
        </div>
      )}

      {/* DELETE ORDER SAFE-GUARD MODAL */}
      {pendingDelete && (
        <div className="admin-dialog-backdrop">
          <div className="admin-dialog card max-w-lg w-full p-5 flex flex-col gap-4">
            <div className="flex items-center gap-2 text-danger border-b border-line pb-2">
              <span className="text-xl">⚠️</span>
              <h3 className="text-lg font-bold text-ink">Permanently Delete Orders</h3>
            </div>

            {pendingDelete.skippedPaid.length > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 flex flex-col gap-1 font-medium">
                <strong className="font-bold flex items-center gap-1 text-amber-950">
                  🔒 {pendingDelete.skippedPaid.length} Paid Order(s) Protected from Deletion
                </strong>
                <span>
                  Paid orders cannot be deleted to preserve financial audit compliance ({pendingDelete.skippedPaid.map((o) => o.publicReference).join(", ")}). Refund the payments first; an open order must be cancelled before it can be refunded.
                </span>
              </div>
            )}

            {pendingDelete.deletable.length > 0 ? (
              <div className="flex flex-col gap-2">
                <p className="text-xs text-ink leading-relaxed">
                  Are you sure you want to <strong>permanently delete</strong> the following <strong>{pendingDelete.deletable.length} unpaid order(s)</strong>? This action cannot be undone, will release reserved harvest capacity, and recalculate customer statistics.
                </p>

                <div className="max-h-40 overflow-y-auto bg-surface-muted p-2.5 rounded-xl border border-line flex flex-col gap-1 text-xs font-mono">
                  {pendingDelete.deletable.map((o) => (
                    <div key={o.id} className="flex items-center justify-between text-ink">
                      <span>{o.publicReference} · {o.customerName}</span>
                      <span className="text-muted">{(o.volumeMl / 1000).toFixed(1)} L</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-ink/70 italic">
                No unpaid orders selected for deletion. All selected orders are paid and protected.
              </p>
            )}

            <div className="profile-actions justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                className="btn btn-secondary text-xs"
                onClick={() => setPendingDelete(null)}
                disabled={deleting}
              >
                Cancel
              </button>

              {pendingDelete.deletable.length > 0 && (
                <button
                  type="button"
                  className="btn text-xs font-bold bg-danger text-white py-1.5 px-4 shadow-md"
                  onClick={() => void handleConfirmDeleteBatch()}
                  disabled={deleting}
                >
                  {deleting ? "Deleting…" : `🗑️ Yes, Delete ${pendingDelete.deletable.length} Order(s)`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PRINTABLE BATCH PACKING SLIP MODAL */}
      {showPackingSlip && (
        <BatchPackingSlip
          orders={rows.filter((o) => !o.archived)}
          date={from || todayStr()}
          onClose={() => setShowPackingSlip(false)}
        />
      )}

      {/* TRANSITION CONFIRMATION MODAL */}
      {pending && (
        <div className="admin-dialog-backdrop">
          <div className="admin-dialog card max-w-md w-full p-5 flex flex-col gap-3">
            <h3 className="text-lg font-bold text-ink">Confirm Status Transition</h3>
            <p className="text-xs muted">
              Move {pending.orders.length} order(s) to <strong>{statusLabel(pending.target)}</strong>?
            </p>

            <label className="field">
              <span>Optional Audit Reason</span>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Packed in warehouse #2"
              />
            </label>

            <div className="profile-actions justify-end gap-2 mt-2">
              <button className="btn btn-secondary text-xs" type="button" onClick={closeTransitionDialog} disabled={transitioning}>
                Cancel
              </button>
              <button className="btn text-xs font-bold" type="button" onClick={() => void confirmTransition()} disabled={transitioning}>
                {transitioning ? "Moving…" : "Confirm Transition"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
