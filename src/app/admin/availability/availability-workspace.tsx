"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { parseAvailabilityUrlState, serializeAvailabilityUrlState } from "./url-state";
import { useRouter } from "next/navigation";
import { CalendarRange, ChevronLeft, ChevronRight, Eye, Info, LoaderCircle, LockKeyhole, Minus, Pencil, Plus, UnlockKeyhole } from "lucide-react";
import { calculateCapacityAdjustment } from "@/domain/capacity";
import { getStartOfMonth, getStartOfWeek } from "@/domain/availability-calendar";
import type { AvailabilityWorkspace } from "@/domain/availability";
import { AdminNotice, AdminPageHeader, AdminStatusBadge } from "../presentation";
import { AdminPagination } from "../ui/admin-pagination";
import { AdminRowActionMenu, IconEye, IconLock, IconPencil } from "../ui/admin-row-action-menu";
import { BatchPlannerPanel } from "./planning/batch-planner-panel";
import { type DateOrdersEntry } from "./dialogs/date-inspector-drawer";
import { AvailabilityWorkflowDialogs } from "./dialogs/availability-workflow-dialogs";
import { useCutoffActionController } from "./actions/use-cutoff-action-controller";
import { useFreezeActionController } from "./actions/use-freeze-action-controller";
import { useSaveAvailabilityActionController } from "./actions/use-save-availability-action-controller";
import { CapacityEditorDialog } from "./dialogs/capacity-editor-dialog";
import { clampTablePage, createAvailabilityFilterHandlers, daysForView, invalidateAvailabilityQueries, useAvailabilityQueryController } from "./query/use-availability-query-controller";
import { NOT_SOLD_FROM_NOTICE, canSell, daySaleBlock, dayActionRow, filterInspectorOrdersForProduct, resolveInspectedAvailabilityRow, type AvailabilityInspectorSelection } from "./inspector-selection";
import { readAdminResponse } from "@/app/admin/shared/admin-response";
import { canOpenAdminHref, type AdminModuleAccess } from "../shared/admin-links";
import { bilingualName, formatRange, litres, seasonOptionLabel } from "../seasons/season-model";
import { formatStorefrontDate } from "@/lib/format";

type Workspace = AvailabilityWorkspace;
type AvailabilityRow = Workspace["rows"][number];
type QueueItem = Workspace["queues"]["picking"][number];
type OrdersByDate = Record<string, DateOrdersEntry>;
type ViewMode = "WEEK" | "MONTH" | "TABLE";

  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function formatDay(date: string) {
  return { weekday: dayNames[new Date(`${date}T12:00:00Z`).getUTCDay()], short: formatStorefrontDate(date, "en", { day: "numeric", month: "short" }) };
}

function fillTone(utilization: number, soldOut: boolean) {
  if (soldOut || utilization >= 100) return "danger";
  if (utilization >= 75) return "warning";
  return "success";
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function addMonths(dateStr: string, months: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(1);
  return d.toISOString().slice(0, 10);
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function AvailabilityWorkspace({
  initialWorkspace,
  loadInitialFromApi = false,
  canManage,
  canSoldOut,
  canCutoffOverride,
  moduleAccess,
}: {
  initialWorkspace: Workspace;
  loadInitialFromApi?: boolean;
  canManage: boolean;
  canSoldOut: boolean;
  canCutoffOverride: boolean;
  moduleAccess: AdminModuleAccess;
}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const initialUrlState = parseAvailabilityUrlState(searchParams);
  const [viewMode, setViewMode] = useState<ViewMode>(initialUrlState.viewMode);
  const [productFilter, setProductFilter] = useState(initialUrlState.productFilter);
  const [sharedSeasonFilterState, setSharedSeasonFilter] = useState(initialUrlState.sharedSeasonFilter);
  const [seasonFilterState, setSeasonFilter] = useState(initialUrlState.seasonFilter);
  // After the cutover the season filter is shop-wide: one shared season, resolved to each product's own window (#482).
  // Only the filter of the current mode applies, so a hidden one left in the URL never filters silently.
  const sharedSeasonsEnforced = initialWorkspace.sharedSeasonsEnforced;
  const seasonFilter = sharedSeasonsEnforced ? "ALL" : seasonFilterState;
  const sharedSeasonFilter = sharedSeasonsEnforced ? sharedSeasonFilterState : "ALL";

  // The server anchors and snaps every view's start date (see page.tsx).
  // Adopt its answer instead of recomputing from the browser clock.
  const [currentStartDate, setCurrentStartDate] = useState(() => initialWorkspace.startDate ?? getStartOfWeek(todayStr()));
  const [inspectorSelection, setInspectorSelection] = useState<AvailabilityInspectorSelection | null>(null);
  const inspectingDate = inspectorSelection?.businessDate ?? null;
  const [freezingRow, setFreezingRow] = useState<AvailabilityRow | null>(null);

  const [editing, setEditing] = useState<AvailabilityRow | null>(null);
  // `plan=1` opens the planner, so the menu can link to it.
  const [batchPanelOpen, setBatchPanelOpen] = useState(canManage && searchParams.get("plan") === "1");


  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const { workspace, workspaceLoading, fetchWorkspaceForDates, refreshWorkspaceForDates } = useAvailabilityQueryController({ initialWorkspace, loadInitialFromApi, viewMode, currentStartDate, productFilter, seasonFilter, sharedSeasonFilter, onError: setError });
  const [adjustingAvailabilityId, setAdjustingAvailabilityId] = useState<string | null>(null);
  function handleActionError(message: string, stale = false) {
    setError(message);
    if (!stale) return;
    // The dialogs hold the outdated row; close them so staff review the refreshed day.
    setFreezingRow(null);
    setEditing(null);
    invalidateAvailabilityQueries();
    void refreshWorkspaceForDates(currentStartDate);
  }
  const updateCutoff = useCutoffActionController({ onError: handleActionError, onSuccess: (value) => { setMessage(value === "OPEN" ? "Same-day cutoff override enabled for this date." : "Same-day cutoff override cleared."); void refreshWorkspaceForDates(currentStartDate); } });
  const updateFreeze = useFreezeActionController({ onError: handleActionError, onSuccess: (locked, reason) => { setFreezingRow(null); setMessage(freezingRow && !canSell(freezingRow, workspace.sharedSeasonsEnforced) ? `Unused row on ${formatStorefrontDate(freezingRow.availability.businessDate, "en")} ${locked ? "frozen" : "reopened"}. Sales on this date did not change.` : locked ? `${freezingRow ? formatStorefrontDate(freezingRow.availability.businessDate, "en") : "Date"} frozen (${reason}).` : "Date reopened."); void refreshWorkspaceForDates(currentStartDate); } });
  const saveAvailabilityAction = useSaveAvailabilityActionController({ onError: handleActionError, onSuccess: () => { setEditing(null); setMessage("Availability saved."); void refreshWorkspaceForDates(currentStartDate); } });

  useEffect(() => {
    const next = serializeAvailabilityUrlState(searchParams, { viewMode, productFilter, seasonFilter, sharedSeasonFilter, startDate: currentStartDate });
    if (batchPanelOpen) next.set("plan", "1"); else next.delete("plan");
    const applicationParams = new URLSearchParams(searchParams.toString());
    applicationParams.delete("_rsc");
    if (next.toString() !== applicationParams.toString()) router.replace(`?${next.toString()}`, { scroll: false });
  }, [batchPanelOpen, currentStartDate, productFilter, router, searchParams, seasonFilter, sharedSeasonFilter, viewMode]);

  const today = workspace.today;
  const selectedProduct = workspace.products.find((product) => product.id === productFilter);
  const selectedSeasons = selectedProduct?.seasons ?? [];
  /** The product's harvest in the season filter: a shared season after the cutover, the product's own harvest before it. */
  function harvestOf(productId: string) {
    const harvests = workspace.products.find((product) => product.id === productId)?.seasons ?? [];
    if (sharedSeasonsEnforced) return sharedSeasonFilter === "ALL" ? undefined : harvests.find((harvest) => harvest.sharedSeasonId === sharedSeasonFilter);
    return seasonFilter === "ALL" ? undefined : harvests.find((harvest) => harvest.id === seasonFilter);
  }

  /** A harvest goes by the name of its season, as on the product page; one without a season has only its own. */
  function seasonNames(harvest: { nameFi: string; nameEn: string; sharedSeasonId: string | null }) {
    const { nameFi, nameEn } = workspace.sharedSeasons.find((season) => season.id === harvest.sharedSeasonId) ?? harvest;
    return { nameFi, nameEn };
  }

  // Before the cutover the filter holds a harvest, so the link goes to the season that harvest is in.
  const chosenSeasonId = sharedSeasonsEnforced ? sharedSeasonFilter : harvestOf(productFilter)?.sharedSeasonId;
  const chosenSeason = workspace.sharedSeasons.find((season) => season.id === chosenSeasonId);
  const seasonHref = chosenSeason && canOpenAdminHref("/admin/seasons", moduleAccess) ? `/admin/seasons/${chosenSeason.id}` : undefined;

  function handleNavigate(direction: -1 | 1) {
    const nextStart = viewMode === "WEEK"
      ? addDays(currentStartDate, direction * 7)
      : viewMode === "MONTH"
        ? addMonths(currentStartDate, direction)
        : addDays(currentStartDate, direction * 30);
    setCurrentStartDate(nextStart);
    void fetchWorkspaceForDates(nextStart, daysForView(viewMode, nextStart));
  }

  function handleViewModeChange(mode: ViewMode) {
    setViewMode(mode);
    const nextStart = mode === "WEEK"
      ? getStartOfWeek(currentStartDate)
      : mode === "MONTH"
        ? getStartOfMonth(currentStartDate)
        : currentStartDate;
    if (nextStart !== currentStartDate) setCurrentStartDate(nextStart);
    void fetchWorkspaceForDates(nextStart, daysForView(mode, nextStart));
  }

  // Pagination state for Dense Table view
  const [tablePage, setTablePage] = useState(1);
  const [tableLimit, setTableLimit] = useState(20);

  const { handleProductFilterChange, handleSeasonFilterChange, handleSharedSeasonFilterChange } = createAvailabilityFilterHandlers({
    currentStartDate,
    productFilter,
    seasonFilter,
    setTablePage,
    setProductFilter,
    setSeasonFilter,
    setSharedSeasonFilter,
    fetchWorkspaceForDates,
  });

  const rows = useMemo(() => {
    return workspace.rows.filter((row) => {
      if (productFilter !== "ALL" && row.product.id !== productFilter) return false;
      if (seasonFilter !== "ALL" && row.availability.seasonId !== seasonFilter) return false;
      return true;
    });
  }, [workspace.rows, productFilter, seasonFilter]);

  const effectiveTablePage = clampTablePage(tablePage, rows.length, tableLimit);

  const paginatedRows = useMemo(() => {
    return rows.slice((effectiveTablePage - 1) * tableLimit, effectiveTablePage * tableLimit);
  }, [rows, effectiveTablePage, tableLimit]);

  // Daily cards calculation
  const dateCards = useMemo(() => {
    return workspace.dates.map((date) => {
      const dayRows = rows.filter((row) => row.availability.businessDate === date);
      const isPast = date < today;
      const actionRows = dayRows.filter((row) => row.mask === null);
      const inUse = (row: AvailabilityRow) => row.mask === null || !actionRows.some((other) => other.product.id === row.product.id);
      const statusRows = dayRows.filter(inUse);
      // As in the capacity report (#755): a row customers cannot buy from adds only what its orders hold. A past day keeps what was planned (#854).
      const sells = (row: AvailabilityRow) => isPast ? inUse(row) : canSell(row, workspace.sharedSeasonsEnforced);
      const closed = (row: AvailabilityRow) => row.soldOut || !sells(row);
      const capacity = dayRows.reduce((sum, row) => sum + (sells(row) ? row.availability.capacityMl : row.availability.reservedMl), 0);
      const reserved = dayRows.reduce((sum, row) => sum + row.availability.reservedMl, 0);
      const utilization = capacity ? Math.round((reserved / capacity) * 100) : 0;
      const soldOut = dayRows.length > 0 && statusRows.every(closed);
      const mixedAvailability = statusRows.some(closed) && !soldOut;
      const freezeReason = statusRows.find((r) => r.availability.manualSoldOutReason)?.availability.manualSoldOutReason;
      const isUnplanned = dayRows.length === 0;

      // Check product harvest window if filtered: after the cutover, its own unarchived windows (in the selected season).
      const selectedProduct = workspace.products.find((p) => p.id === productFilter);
      const isOffSeason = !selectedProduct
        ? false
        : workspace.sharedSeasonsEnforced
          ? !selectedProduct.seasons.some((season) => !season.archivedAt
            && (sharedSeasonFilter === "ALL" || season.sharedSeasonId === sharedSeasonFilter)
            && season.startDate <= date && date <= season.endDate)
          : (selectedProduct.availableFrom && date < selectedProduct.availableFrom) ||
            (selectedProduct.availableThrough && date > selectedProduct.availableThrough);

      return { date, dayRows, capacity, reserved, utilization, soldOut, mixedAvailability, freezeReason, isPast, isUnplanned, isOffSeason };
    });
  }, [workspace.dates, rows, today, productFilter, workspace.products, workspace.sharedSeasonsEnforced, sharedSeasonFilter]);

  // Overall Capacity Summary
  const windowCapacityTotalMl = useMemo(() => dateCards.reduce((sum, d) => sum + d.capacity, 0), [dateCards]);
  const windowReservedTotalMl = useMemo(() => dateCards.reduce((sum, d) => sum + d.reserved, 0), [dateCards]);
  const windowUtilization = windowCapacityTotalMl > 0 ? Math.round((windowReservedTotalMl / windowCapacityTotalMl) * 100) : 0;

  function rowOrigin(row: AvailabilityRow) {
    if (row.availability.seasonId === null) return "Old row without a harvest";
    const harvest = workspace.products.find((product) => product.id === row.product.id)?.seasons.find((season) => season.id === row.availability.seasonId);
    return harvest ? bilingualName(seasonNames(harvest)) : "Harvest";
  }

  function openCapacityEditor(row: AvailabilityRow) {
    setError("");
    setMessage("");
    setEditing(row);
  }

  function openInspector(businessDate: string, availabilityId?: string) {
    setInspectorSelection({ businessDate, availabilityId });
  }

  async function adjustCapacity(row: AvailabilityRow, deltaMl: number) {
    if (adjustingAvailabilityId) return;
    let nextCapacityMl: number;
    try { nextCapacityMl = calculateCapacityAdjustment(row.availability.capacityMl, row.availability.reservedMl, deltaMl); }
    catch { return setError(`Cannot reduce below the ${litres(row.availability.reservedMl)} already reserved.`); }
    setMessage("");
    setError("");
    setAdjustingAvailabilityId(row.availability.id);
    try {
      const response = await fetch(`/api/admin/availability/${row.availability.id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ operation: "CAPACITY", expectedVersion: row.availability.version, capacityMl: nextCapacityMl, source: "QUICK_ADJUST" }),
      });
      const body = await readAdminResponse(response);
      if (!response.ok) {
        if (response.status === 409) {
          invalidateAvailabilityQueries();
          await refreshWorkspaceForDates(currentStartDate);
        }
        setError(body.message ?? "Could not adjust capacity.");
        return;
      }
      invalidateAvailabilityQueries();
      await refreshWorkspaceForDates(currentStartDate);
      setMessage(`${deltaMl > 0 ? "Added" : "Removed"} 5 L for ${bilingualName(row.product)} on ${formatStorefrontDate(row.availability.businessDate, "en")}.`);
    } catch {
      setError("Could not adjust capacity. Check your connection and try again.");
    } finally {
      setAdjustingAvailabilityId(null);
    }
  }

  function requestCapacityAdjustment(row: AvailabilityRow, deltaMl: number) {
    void adjustCapacity(row, deltaMl);
  }

  // Emergency Freeze Lock
  async function handleConfirmFreeze(reason: string) {
    if (!freezingRow) return;
    setError("");
    setMessage("");
    if (freezingRow.soldOut && freezingRow.availability.capacityMl <= freezingRow.availability.reservedMl) {
      setFreezingRow(null);
      return setError("Increase capacity before reopening this date. Remaining capacity must fit at least one active package.");
    }

    await updateFreeze({ id: freezingRow.availability.id, version: freezingRow.availability.version, capacityMl: freezingRow.availability.capacityMl, reservedMl: freezingRow.availability.reservedMl, soldOut: freezingRow.soldOut, businessDate: freezingRow.availability.businessDate }, reason);
  }

  async function handleCutoffOverride(row: AvailabilityRow, value: "OPEN" | "CLOSED" | null) {
    await updateCutoff({ id: row.availability.id, version: row.availability.version }, value);
  }

  async function saveAvailability(row: AvailabilityRow, capacityMl: number) {
    setError("");
    setMessage("");
    if (!Number.isFinite(capacityMl) || capacityMl < row.availability.reservedMl) {
      return setError(`Capacity cannot be lower than the ${litres(row.availability.reservedMl)} already reserved.`);
    }

    await saveAvailabilityAction({ id: row.availability.id, version: row.availability.version, capacityMl });
  }

  const inspectedDayRow = resolveInspectedAvailabilityRow(rows, inspectorSelection);
  // With one product in view the inspector shows the row its buttons change.
  const selectedInspectionRow = inspectorSelection?.availabilityId || productFilter !== "ALL" ? inspectedDayRow : null;
  const inspectedDayRows = rows.filter((row) => row.availability.businessDate === inspectingDate && row.product.id === inspectedDayRow?.product.id);
  const otherReservedMl = selectedInspectionRow ? inspectedDayRows.reduce((sum, row) => sum + (row === selectedInspectionRow ? 0 : row.availability.reservedMl), 0) : 0;
  const inspectedDateCard = dateCards.find((day) => day.date === inspectingDate);
  // Opened from a day, a row customers cannot buy from shows the card's figures; its buttons still change the stored row (#882).
  const showsCardFigures = !inspectorSelection?.availabilityId && inspectedDateCard?.isPast === false && selectedInspectionRow !== null && !canSell(selectedInspectionRow, workspace.sharedSeasonsEnforced);
  const figuresRow = showsCardFigures ? null : selectedInspectionRow;
  const hasSpecificAvailabilityContext = productFilter !== "ALL" || Boolean(inspectorSelection?.availabilityId);
  const dateOrdersData = inspectingDate && workspace.ordersByDate
    ? (workspace.ordersByDate as OrdersByDate)[inspectingDate]
    : undefined;
  const inspectedOrdersData = inspectorSelection?.availabilityId
    ? selectedInspectionRow
      ? filterInspectorOrdersForProduct(dateOrdersData, selectedInspectionRow.product.id)
      : undefined
    : dateOrdersData;
  const inspectedProductName = inspectorSelection?.availabilityId
    ? inspectedDayRow ? bilingualName(inspectedDayRow.product) : "Selected product"
    : productFilter === "ALL" ? "All products" : selectedProduct ? bilingualName(selectedProduct) : "Selected product";
  const batchCapacityDefaults = useMemo(() => {
    if (productFilter === "ALL") return {};
    const capacities = rows
      .filter((row) => row.product.id === productFilter && row.availability.capacityMl > 0)
      .map((row) => row.availability.capacityMl / 1000);
    if (!capacities.length || capacities.some((capacity) => capacity !== capacities[0])) return {};
    return { [productFilter]: capacities[0] };
  }, [productFilter, rows]);

  return (
    <main className="shell py-8 availability-workspace availability-planner flex flex-col gap-4" aria-busy={workspaceLoading}>
      <AdminPageHeader
        eyebrow="Operations"
        title="Harvest availability"
        description="See what can still be promised, then safely adjust one product and business date at a time."
        actions={(seasonHref || canManage) && <>
          {seasonHref && <Link className="btn btn-secondary" href={seasonHref}>Open season</Link>}
          {canManage && (
            <button className="btn" type="button" aria-expanded={batchPanelOpen} aria-controls={batchPanelOpen ? "capacity-planner" : undefined} onClick={() => setBatchPanelOpen((prev) => !prev)}>
              <CalendarRange aria-hidden="true" />Plan capacity
            </button>
          )}
        </>}
      />

      <div className="min-h-[3.25rem]">
        {adjustingAvailabilityId && !workspaceLoading ? (
          <AdminNotice tone="neutral" live>
            <span className="inline-flex items-center gap-2">
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              Updating capacity…
            </span>
          </AdminNotice>
        ) : error ? (
          <AdminNotice tone="error" live>{error}</AdminNotice>
        ) : message ? (
          <AdminNotice tone="success" live>{message}</AdminNotice>
        ) : null}
      </div>

      {/* EXPANDABLE IN-PAGE BATCH PLANNER PANEL */}
      {/* The planner copies the products when it opens, so it waits for the first load. */}
      {batchPanelOpen && canManage && workspace.dates.length > 0 && (
        <BatchPlannerPanel
          id="capacity-planner"
          today={workspace.today}
          harvestOf={harvestOf}
          initialStartDate={workspace.startDate < workspace.today ? workspace.today : workspace.startDate}
          initialEndDate={workspace.endDate < workspace.today ? workspace.today : workspace.endDate}
          products={workspace.products}
          capacityDefaults={batchCapacityDefaults}
          initialProductId={productFilter !== "ALL" ? productFilter : undefined}
          seasonId={!sharedSeasonsEnforced && productFilter !== "ALL" && seasonFilter !== "ALL" ? seasonFilter : undefined}
          seasonProductId={!sharedSeasonsEnforced && productFilter !== "ALL" && seasonFilter !== "ALL" ? productFilter : undefined}
          sharedSeasonId={sharedSeasonsEnforced && sharedSeasonFilter !== "ALL" ? sharedSeasonFilter : undefined}
          onClose={() => setBatchPanelOpen(false)}
          onApplied={({ dates, products }) => {
            setBatchPanelOpen(false);
            setMessage(`Batch capacity planning applied to ${dates} date(s) for ${products} product(s).`);
            invalidateAvailabilityQueries();
            void refreshWorkspaceForDates(currentStartDate);
          }}
          onRefreshAvailability={() => {
            invalidateAvailabilityQueries();
            void refreshWorkspaceForDates(currentStartDate);
          }}
        />
      )}

      {/* TOP CONTROLS & MULTI-VIEW SELECTOR BAR */}
      <section className="card availability-toolbar">
        <div className="availability-toolbar-primary">
          {/* View Mode Tabs */}
          <div className="availability-view-tabs" role="tablist" aria-label="Availability view">
            {[
              { key: "WEEK", label: "Week" },
              { key: "MONTH", label: "Month" },
              { key: "TABLE", label: "Table" },
            ].map((mode) => (
              <button
                key={mode.key}
                type="button"
                role="tab"
                aria-selected={viewMode === mode.key}
                className={viewMode === mode.key ? "is-active" : ""}
                onClick={() => handleViewModeChange(mode.key as ViewMode)}
              >
                {mode.label}
              </button>
            ))}
          </div>

          <label className="availability-filter-field"><span className="availability-product-label">Product {canManage && <span className="availability-product-hint" data-tooltip="Quick adjustments apply to one product. Select a product to add or remove 5 L." aria-label="Quick adjustments apply to one product. Select a product to add or remove 5 litres." role="img" tabIndex={0}><Info aria-hidden="true" /></span>}<LoaderCircle className={`availability-loading-icon ${workspaceLoading ? "is-visible" : ""}`} aria-label={workspaceLoading ? "Refreshing availability" : undefined} /></span><select value={productFilter} onChange={(event) => handleProductFilterChange(event.target.value)}><option value="ALL">All products</option>{workspace.products.map((product) => <option value={product.id} key={product.id}>{bilingualName(product)}</option>)}</select></label>

          {sharedSeasonsEnforced && workspace.sharedSeasons.length > 0 && (
            <label className="availability-filter-field">
              <span>Season</span>
              <select value={sharedSeasonFilter} onChange={(event) => handleSharedSeasonFilterChange(event.target.value)}>
                <option value="ALL">All seasons</option>
                {workspace.sharedSeasons.map((season) => (
                  <option key={season.id} value={season.id}>{seasonOptionLabel(season)}{season.archivedAt ? " (archived)" : ""}</option>
                ))}
              </select>
            </label>
          )}

          {!sharedSeasonsEnforced && productFilter !== "ALL" && selectedSeasons.length > 0 && (
            <label className="availability-filter-field">
              <span>Season</span>
              <select
                value={seasonFilter}
                onChange={(event) => handleSeasonFilterChange(event.target.value)}
              >
                <option value="ALL">All seasons</option>
                {selectedSeasons.map((season) => (
                  <option key={season.id} value={season.id}>{seasonOptionLabel({ ...season, ...seasonNames(season) })}</option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* Dynamic Navigation & Summary Line */}
        <div className="availability-window-bar">
          <div className="availability-window-navigation">
            <button type="button" className="btn btn-secondary" onClick={() => handleNavigate(-1)} aria-label={viewMode === "WEEK" ? "Previous week" : viewMode === "MONTH" ? "Previous month" : "Previous range"}>
              <ChevronLeft aria-hidden="true" /> <span>Previous</span>
            </button>
            <strong>
              {formatRange(workspace)}
            </strong>
            <button type="button" className="btn btn-secondary" onClick={() => handleNavigate(1)} aria-label={viewMode === "WEEK" ? "Next week" : viewMode === "MONTH" ? "Next month" : "Next range"}>
              <span>Next</span> <ChevronRight aria-hidden="true" />
            </button>
          </div>

          <div className="availability-window-summary" aria-label="Planning window totals">
            <span><small>Capacity</small><strong>{litres(windowCapacityTotalMl)}</strong></span>
            <span><small>Reserved</small><strong>{litres(windowReservedTotalMl)} · {windowUtilization}%</strong></span>
            <span><small>Remaining</small><strong>{litres(Math.max(0, windowCapacityTotalMl - windowReservedTotalMl))}</strong></span>
          </div>
        </div>
      </section>

      {workspaceLoading ? (
        <section className="card py-12 text-center" role="status" aria-live="polite">
          <LoaderCircle className="mx-auto mb-3 h-6 w-6 animate-spin" aria-hidden="true" />
          <p className="font-semibold">{adjustingAvailabilityId ? "Updating availability…" : "Loading availability…"}</p>
        </section>
      ) : (
        <>
      {/* VIEW MODE 1: CALENDAR WEEK TIMELINE VIEW (MON-SUN) */}
      {viewMode === "WEEK" && (
        <section className="availability-day-grid">
          {dateCards.map((day) => {
            const tone = fillTone(day.utilization, day.soldOut);
            const remainingLitres = Math.max(0, day.capacity - day.reserved);
            const actionRow = dayActionRow(day.dayRows);
            const saleBlock = daySaleBlock(day.dayRows, workspace.sharedSeasonsEnforced);
            const dayOrders = workspace.ordersByDate
              ? (workspace.ordersByDate as OrdersByDate)[day.date]
              : undefined;

            return (
              <article
                key={day.date}
                className={`card availability-day-card ${
                  day.isPast
                    ? "bg-slate-100/60 border-slate-200 opacity-75"
                    : day.isOffSeason
                    ? "bg-slate-50 border-dashed border-slate-300 text-slate-400"
                    : day.isUnplanned
                    ? "bg-surface border-dashed border-slate-300"
                    : day.soldOut
                    ? "bg-slate-100/80 border-slate-300"
                    : tone === "danger"
                    ? "bg-rose-50/50 border-rose-300"
                    : tone === "warning"
                    ? "bg-amber-50/50 border-amber-300"
                    : "bg-surface border-line"
                }`}
              >
                <div>
                  {/* Card Date Header */}
                  <div className="flex flex-wrap items-start justify-between gap-1 border-b border-line/60 pb-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider muted block">
                        {formatDay(day.date).weekday}
                      </span>
                      <h3 className="whitespace-nowrap text-base font-bold text-ink">{formatDay(day.date).short}</h3>
                    </div>

                    <AdminStatusBadge
                      status={
                        day.isPast
                          ? "EXPIRED"
                          : day.isOffSeason
                          ? "EXPIRED"
                          : day.isUnplanned
                          ? "NEW"
                          : day.soldOut
                          ? "CANCELLED"
                          : day.mixedAvailability
                          ? "CAPACITY_NEAR_LIMIT"
                          : day.utilization >= 75
                          ? "CAPACITY_NEAR_LIMIT"
                          : "CONFIRMED"
                      }
                      label={
                        day.isPast
                          ? "Past"
                          : day.isOffSeason
                          ? "Off-Season"
                          : day.isUnplanned
                          ? "Unplanned"
                          : day.soldOut
                          ? "Sold Out"
                          : day.mixedAvailability
                          ? "Mixed availability"
                          : day.utilization >= 75
                          ? `${day.utilization}% Near`
                          : `${day.utilization}%`
                      }
                    />
                  </div>

                  <div className="availability-day-facts">
                    <div><span>Remaining</span><strong>{litres(remainingLitres)}</strong></div>
                    <div><span>Capacity</span><strong>{litres(day.capacity)}</strong></div>
                    <div><span>Reserved</span><strong>{litres(day.reserved)} · {day.utilization}%</strong></div>
                  </div>

                  {/* Visual Utilization Bar */}
                  <div className="w-full h-2.5 rounded-full bg-line/60 overflow-hidden p-0.5 mb-2">
                    <div
                      className={`h-full rounded-full transition-all ${
                        day.isPast || day.isOffSeason || day.soldOut
                          ? "bg-slate-400"
                          : day.utilization >= 90
                          ? "bg-rose-600"
                          : day.utilization >= 75
                          ? "bg-amber-500"
                          : "bg-emerald-600"
                      }`}
                      style={{ width: `${Math.min(100, day.utilization)}%` }}
                    />
                  </div>

                  {/* Order Breakdown Chips */}
                  {dayOrders && dayOrders.pickupCount + dayOrders.deliveryCount > 0 ? (
                    <div className="flex flex-col gap-1 text-[11px] bg-surface-muted/50 p-2 rounded-lg border border-line">
                      <span className="font-bold text-ink">{dayOrders.pickupCount + dayOrders.deliveryCount} order(s)</span>
                      <span className="muted">{dayOrders.pickupCount} pickup · {dayOrders.deliveryCount} delivery</span>
                    </div>
                  ) : day.isUnplanned ? (
                    <span className="text-[11px] text-slate-500 italic block">No capacity set for this date</span>
                  ) : (
                    <span className="text-[11px] muted italic block">No orders yet</span>
                  )}

                  {day.freezeReason && (
                    <span className="text-[10px] text-amber-900 bg-amber-100 p-1.5 rounded font-medium block mt-1">
                      Lock reason: {day.freezeReason}
                    </span>
                  )}
                </div>

                {/* Card Action Controls */}
                <div className="availability-day-actions">
                  {day.dayRows[0] && !day.isPast ? (
                    <>
                      <button type="button" className="btn btn-secondary" onClick={() => openInspector(day.date)}><Eye aria-hidden="true" />Inspect</button>
                      {productFilter !== "ALL" && saleBlock && <p className="text-[11px] muted">{saleBlock}</p>}
                      {productFilter !== "ALL" && canManage && actionRow && (
                        <>
                          <div className="availability-quick-adjust" aria-label="Quickly adjust capacity by 5 litres">
                            <button type="button" className="btn btn-secondary availability-quick-adjust-button" aria-label="Remove 5 litres" disabled={adjustingAvailabilityId !== null || actionRow.availability.capacityMl - 5000 < actionRow.availability.reservedMl} onClick={() => requestCapacityAdjustment(actionRow, -5000)}><Minus aria-hidden="true" />5 L</button>
                            <button type="button" className="btn btn-secondary availability-quick-adjust-button" aria-label="Add 5 litres" disabled={adjustingAvailabilityId !== null} onClick={() => requestCapacityAdjustment(actionRow, 5000)}><Plus aria-hidden="true" />5 L</button>
                          </div>
                          <button type="button" className="btn btn-secondary" onClick={() => openCapacityEditor(actionRow)}><Pencil aria-hidden="true" />Edit capacity</button>
                        </>
                      )}
                      {productFilter !== "ALL" && canSoldOut && actionRow && (
                        <button
                          type="button"
                          className={`btn ${actionRow.soldOut ? "btn-secondary" : "btn-danger"}`}
                          onClick={() => setFreezingRow(actionRow)}
                        >
                          {actionRow.soldOut ? <UnlockKeyhole aria-hidden="true" /> : <LockKeyhole aria-hidden="true" />}{actionRow.soldOut ? "Reopen" : "Freeze"}
                        </button>
                      )}
                    </>
                  ) : day.isUnplanned && canManage && !day.isPast ? (
                    <button
                      type="button"
                      className="btn text-[11px] font-bold py-1 px-2.5 w-full shadow-2xs"
                      onClick={() => setBatchPanelOpen(true)}
                    >
                      Set capacity
                    </button>
                  ) : (
                    <span className="text-[10px] muted italic">Read-only history</span>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* VIEW MODE 2: MONTH CALENDAR HEATMAP */}
      {viewMode === "MONTH" && (
        <section className="card p-4 md:p-5 flex flex-col gap-4 border border-line">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <div>
              <span className="eyebrow">MONTHLY SEASON OVERVIEW</span>
              <h3 className="text-base font-bold text-ink">Calendar Month Capacity Heatmap</h3>
            </div>

            <div className="flex items-center gap-4 text-xs font-semibold">
              <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-emerald-500" /> 0–75% Healthy</span>
              <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-amber-500" /> 76–95% Near</span>
              <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-rose-600" /> 96–100% Full</span>
              <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-slate-400" /> Locked</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7 gap-2.5">
            {dateCards.map((day) => {
              const remainingLitres = Math.max(0, day.capacity - day.reserved);
              const tone = fillTone(day.utilization, day.soldOut);

              return (
                <button
                  type="button"
                  key={day.date}
                  className={`availability-month-day ${
                    day.isPast
                      ? "bg-slate-200 text-slate-700 border-slate-300 opacity-75"
                      : day.isUnplanned
                      ? "bg-white text-slate-600 border-dashed border-slate-300"
                      : day.soldOut
                      ? "bg-slate-200 text-slate-800 border-slate-300"
                      : tone === "danger"
                      ? "bg-rose-600 text-on-primary border-rose-700 shadow-xs"
                      : tone === "warning"
                      ? "bg-amber-500 text-on-primary border-amber-600 shadow-xs"
                      : "bg-emerald-600 text-on-primary border-emerald-700 shadow-xs"
                  }`}
                  onClick={() => openInspector(day.date)}
                >
                  <span className="text-[10px] font-bold uppercase tracking-wider opacity-90 block">
                    {formatDay(day.date).weekday} {formatDay(day.date).short}
                  </span>

                  <span className="text-lg font-bold ops-tabular block">{litres(remainingLitres)}</span>
                  <span className="text-[10px] font-semibold opacity-90 block">
                    {day.isPast ? "Past Date" : day.isUnplanned ? "Unplanned" : day.soldOut ? "Locked" : `${day.utilization}% Reserved`}
                  </span>
                  <span className="text-[10px] font-medium opacity-80 block">
                    {litres(day.capacity)} capacity · {litres(day.reserved)} reserved
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* VIEW MODE 3: DENSE TABLE VIEW (STANDARDIZED WITH ADMINROWACTIONMENU) */}
      {viewMode === "TABLE" && (
        <section className="card p-4 overflow-x-auto border border-line">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-muted border-b border-line text-muted uppercase font-bold text-[11px]">
              <tr>
                <th className="p-3">Business Date</th>
                <th className="p-3">Product</th>
                <th className="p-3 text-right">Capacity (L)</th>
                <th className="p-3 text-right">Reserved (L)</th>
                <th className="p-3 text-right">Remaining (L)</th>
                <th className="p-3 text-center">Fill Rate</th>
                <th className="p-3 text-center">Status</th>
                {(canManage || canSoldOut || canCutoffOverride) && <th className="p-3 text-right">Actions</th>}
              </tr>
            </thead>

            <tbody className="divide-y divide-line">
              {paginatedRows.map((row) => {
                const remainingLitres = Math.max(0, row.availability.capacityMl - row.availability.reservedMl);

                return (
                  <tr key={row.availability.id} className="hover:bg-surface-muted/50 transition-colors">
                    <td data-label="Business date" className="p-3 font-bold text-ink ops-tabular">
                      {formatStorefrontDate(row.availability.businessDate, "en")} ({formatDay(row.availability.businessDate).weekday})
                    </td>
                    <td data-label="Product" className="p-3 font-semibold text-ink">
                      <span>{bilingualName(row.product)}<small className="block font-normal muted">{rowOrigin(row)}{row.mask && " · not used for sales"}</small></span>
                    </td>
                    <td data-label="Capacity" className="p-3 text-right font-bold text-ink ops-tabular">
                      {litres(row.availability.capacityMl)}
                    </td>
                    <td data-label="Reserved" className="p-3 text-right font-semibold text-primary ops-tabular">
                      {litres(row.availability.reservedMl)}
                    </td>
                    <td data-label="Remaining" className="p-3 text-right font-bold text-emerald-700 ops-tabular">
                      {litres(remainingLitres)}
                    </td>
                    <td data-label="Fill rate" className="p-3 text-center font-bold ops-tabular">{row.utilization}%</td>
                    <td data-label="Status" className="p-3 text-center">
                      <AdminStatusBadge
                        status={row.soldOut ? "CANCELLED" : row.utilization >= 75 ? "CAPACITY_NEAR_LIMIT" : "CONFIRMED"}
                        label={row.soldOut ? "Sold out" : row.utilization >= 75 ? "Near limit" : "Open"}
                      />
                    </td>
                    {(canManage || canSoldOut || canCutoffOverride) && (
                      <td data-label="Actions" className="p-3 text-right">
                        <AdminRowActionMenu
                          items={[
                            ...(canManage
                              ? [
                                  {
                                    id: "add-five-litres",
                                    label: "Add 5 L",
                                    icon: <Plus aria-hidden="true" />,
                                    disabled: adjustingAvailabilityId !== null,
                                    onClick: () => requestCapacityAdjustment(row, 5000),
                                  },
                                  {
                                    id: "remove-five-litres",
                                    label: "Remove 5 L",
                                    icon: <Minus aria-hidden="true" />,
                                    disabled: adjustingAvailabilityId !== null || row.availability.capacityMl - 5000 < row.availability.reservedMl,
                                    onClick: () => requestCapacityAdjustment(row, -5000),
                                  },
                                  {
                                    id: "edit-capacity",
                                    label: "Edit Capacity",
                                    icon: <IconPencil />,
                                    onClick: () => openCapacityEditor(row),
                                  },
                                ]
                              : []),
                            {
                              id: "inspect-date",
                              label: "Inspect Date & Orders",
                              icon: <IconEye />,
                              onClick: () => openInspector(row.availability.businessDate, row.availability.id),
                            },
                            ...(canSoldOut
                              ? [
                                  {
                                    id: "toggle-lock",
                                    label: row.soldOut ? "Reopen Date" : "Emergency Freeze",
                                    icon: <IconLock />,
                                    danger: !row.soldOut,
                                    onClick: () => setFreezingRow(row),
                                  },
                                ]
                              : []),
                          ]}
                        />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>

          <AdminPagination
            page={effectiveTablePage}
            limit={tableLimit}
            total={rows.length}
            onPageChange={setTablePage}
            onLimitChange={setTableLimit}
            itemLabel="availability dates"
          />
        </section>
      )}

      {/* FULFILLMENT QUEUES SUMMARY */}
      <section className="availability-queues mt-2">
        <div className="admin-section-heading">
          <div>
            <p className="admin-section-kicker">FULFILMENT QUEUES</p>
            <h2>Active Order Pipeline ({formatRange(workspace)})</h2>
          </div>
        </div>
        <div className="availability-queue-grid">
          {([
            ["picking", "Picking Queue", workspace.queues.picking],
            ["pickup", "Pickup Ready Queue", workspace.queues.pickup],
            ["delivery", "Delivery Dispatch Queue", workspace.queues.delivery],
          ] as Array<[string, string, QueueItem[]]>).map(([key, title, queue]) => (
            <article className="card availability-queue-card p-4 border border-line" key={key}>
              <div className="flex items-center justify-between gap-2 border-b border-line pb-2 mb-2">
                <h3 className="font-bold text-ink text-sm">{title}</h3>
                <span className="font-bold text-primary text-base ops-tabular">{queue.length}</span>
              </div>
              {!workspace.canReadOrders ? (
                <p className="text-xs muted py-2">Order details need the View orders permission.</p>
              ) : queue.length ? (
                <ul className="divide-y divide-line text-xs">
                  {queue.slice(0, 4).map((item) => (
                    <li key={item.id ?? item.publicReference} className="py-2 flex items-center justify-between">
                      <a className="font-bold text-primary hover:underline" href={`/admin/orders/${item.id}`}>
                        {item.publicReference}
                      </a>
                      <span className="muted">
                        {item.customerName} · {item.quantity}×
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs muted py-2">No orders in this queue.</p>
              )}
              {workspace.canReadOrders && <a className="btn btn-secondary text-xs mt-2 text-center font-bold" href={`/admin/orders?view=${key}`}>
                Open queue ↗
              </a>}
            </article>
          ))}
        </div>
      </section>

        </>
      )}

      {/* DATE INSPECTOR DRAWER */}
      <AvailabilityWorkflowDialogs
        inspectingDate={inspectingDate}
        freezingRow={freezingRow}
        freezingRowSells={freezingRow !== null && canSell(freezingRow, workspace.sharedSeasonsEnforced)}
        capacityMl={figuresRow?.availability.capacityMl ?? inspectedDateCard?.capacity ?? 0}
        reservedMl={figuresRow?.availability.reservedMl ?? inspectedDateCard?.reserved ?? 0}
        soldOut={figuresRow?.soldOut ?? inspectedDateCard?.soldOut ?? false}
        storedRow={showsCardFigures ? selectedInspectionRow : null}
        soldOutReason={selectedInspectionRow ? selectedInspectionRow.availability.manualSoldOutReason : inspectedDateCard?.freezeReason}
        productName={inspectedProductName}
        ordersData={inspectedOrdersData}
        canManage={canManage}
        notice={selectedInspectionRow && !canSell(selectedInspectionRow, workspace.sharedSeasonsEnforced) ? NOT_SOLD_FROM_NOTICE
          : otherReservedMl > 0 ? `Orders on this date's other rows hold ${litres(otherReservedMl)} more. They are not part of these figures.`
            : productFilter !== "ALL" && inspectedDateCard ? daySaleBlock(inspectedDateCard.dayRows, workspace.sharedSeasonsEnforced) : null}
        canSoldOut={canSoldOut && hasSpecificAvailabilityContext && inspectedDayRow !== null}
        onCloseInspector={() => setInspectorSelection(null)}
        onEditCapacity={hasSpecificAvailabilityContext && inspectedDayRow ? () => openCapacityEditor(inspectedDayRow) : undefined}
        onFreeze={() => { if (inspectedDayRow) setFreezingRow(inspectedDayRow); }}
        cutoffOverride={inspectedDayRow?.availability.cutoffOverride}
        onCutoffOverride={canCutoffOverride && hasSpecificAvailabilityContext && inspectedDayRow ? (value) => void handleCutoffOverride(inspectedDayRow, value) : undefined}
        onQuickAdjust={canManage && hasSpecificAvailabilityContext && inspectedDayRow ? (delta) => requestCapacityAdjustment(inspectedDayRow, delta) : undefined}
        quickAdjustDisabled={adjustingAvailabilityId !== null}
        onCloseFreeze={() => setFreezingRow(null)}
        onConfirmFreeze={(reason) => void handleConfirmFreeze(reason)}
      />
      {/*
        The capacity editor remains local because it owns the draft and form ref.
        The inspector and freeze workflows are isolated above so their state and
        transitions can evolve independently from the calendar renderer.
      */}
      {/* EDIT AVAILABILITY MODAL */}
      <CapacityEditorDialog key={editing?.availability.id ?? "closed"} editing={editing} sells={editing !== null && canSell(editing, workspace.sharedSeasonsEnforced)} error={error} onClose={() => setEditing(null)} onSave={saveAvailability} />
    </main>
  );
}
