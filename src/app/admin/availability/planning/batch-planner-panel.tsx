"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { CalendarCheck, Check, X } from "lucide-react";
import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";
import type { EffectiveAssignmentStatus, PlanDateBlock } from "@/domain/availability-resolver";
import { formatStorefrontDate } from "@/lib/format";
import { bilingualName, formatRange, litres } from "../../seasons/season-model";
import { buildBatchPlanDates, groupBlockedDates, remainingHarvest } from "./batch-plan-dates";
import { getAvailabilityPlanBatchLimitError, getScopedAvailabilityPlanSeasonId, loadAvailabilityPlanPreviews, submitAvailabilityPlanBatch } from "./batch-plan-request";

type PlanPreview = {
  productId: string;
  productName: string;
  productNameEn: string;
  assignments?: Array<{ id: string; nameFi: string; nameEn: string; startDate: string; endDate: string; effectiveStatus: EffectiveAssignmentStatus; seasonNameFi: string | null; seasonNameEn: string | null }>;
  entries: Array<{ date: string; operation: "CREATE" | "OVERWRITE"; availabilityId: string | null; currentCapacityMl: number | null; reservedMl: number; legacyReservation?: { capacityMl: number; reservedMl: number; remainingMl: number } | null; nextCapacityMl: number; version: number | null; assignmentId?: string | null; assignmentVersion?: number | null; seasonVersion?: number | null; block?: PlanDateBlock | null; canApply: boolean }>;
  summary: { creates: number; overwrites: number; blocked: number };
};

const blockLabels: Record<PlanDateBlock, string> = {
  NO_ASSIGNMENT: "No harvest window",
  AMBIGUOUS_ASSIGNMENT: "Overlapping harvest windows",
  MISSING_PARENT: "Window has no season",
  ARCHIVED: "Archived",
  COMPLETED: "Completed",
  OUTSIDE_WINDOW: "Outside harvest window",
};

const statusLabels: Record<EffectiveAssignmentStatus, string> = { ACTIVE: "Active", UPCOMING: "Upcoming", PAUSED: "Paused", COMPLETED: "Completed", ARCHIVED: "Archived", NO_SEASON: "No season" };

/** The plan offers litres already promised to orders outside the harvest. Staff may still apply it if there are more berries. */
function oversellsLegacyDay(entry: PlanPreview["entries"][number]) {
  return Boolean(entry.legacyReservation && entry.nextCapacityMl > entry.legacyReservation.remainingMl);
}

function formatShortDate(date: string) {
  return formatStorefrontDate(date, "en", { weekday: "short", day: "numeric", month: "short" });
}

const planProduct = (item: PlanPreview) => bilingualName({ nameFi: item.productName, nameEn: item.productNameEn });

/** Blocks that go away when the plan stays inside the harvest dates. */
const OUTSIDE_HARVEST: readonly PlanDateBlock[] = ["NO_ASSIGNMENT", "OUTSIDE_WINDOW"];

export function BatchPlannerPanel({
  id,
  initialStartDate,
  initialEndDate,
  products,
  capacityDefaults,
  initialProductId,
  seasonId,
  seasonProductId,
  sharedSeasonId,
  harvestOf,
  today,
  onClose,
  onApplied,
  onRefreshAvailability,
}: {
  id?: string;
  /** The dates on screen, used unless one product's harvest is known. */
  initialStartDate: string;
  initialEndDate: string;
  products: Array<{ id: string; nameFi: string; nameEn: string }>;
  capacityDefaults?: Record<string, number>;
  initialProductId?: string;
  seasonId?: string;
  seasonProductId?: string;
  /** After the shared-seasons cutover: the server resolves it to each product's own window (#482). */
  sharedSeasonId?: string;
  /** A product's harvest in the season chosen on the page (#822); undefined when no season is chosen or it has none there. */
  harvestOf: (productId: string) => { startDate: string; endDate: string } | undefined;
  /** In the shop's timezone. */
  today: string;
  onClose: () => void;
  onApplied: (summary: { dates: number; products: number }) => void;
  onRefreshAvailability: () => void;
}) {
  function suggestedDates(productId: string | undefined) {
    const harvest = productId ? harvestOf(productId) : undefined;
    return (harvest && remainingHarvest(harvest, today)) || { startDate: initialStartDate, endDate: initialEndDate };
  }
  const [startDate, setStartDate] = useState(() => suggestedDates(initialProductId).startDate);
  const [endDate, setEndDate] = useState(() => suggestedDates(initialProductId).endDate);
  const [selectedProductId, setSelectedProductId] = useState<string>(initialProductId ?? "ALL");
  const [capacityLitres, setCapacityLitres] = useState<number>(
    initialProductId && capacityDefaults?.[initialProductId] !== undefined ? capacityDefaults[initialProductId] : 50,
  );
  const [preset, setPreset] = useState<"ALL" | "WEEKDAYS" | "WEEKENDS">("ALL");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [preview, setPreview] = useState<PlanPreview[] | null>(null);
  const previewRequestIdRef = useRef(0);

  function invalidatePreview() {
    previewRequestIdRef.current += 1;
    setPreview(null);
    setError("");
    setSuccessMsg("");
  }

  function setDates(range: { startDate: string; endDate: string }) {
    setStartDate(range.startDate);
    setEndDate(range.endDate);
    invalidatePreview();
  }

  const harvest = selectedProductId === "ALL" ? undefined : harvestOf(selectedProductId);
  const remaining = harvest && remainingHarvest(harvest, today);

  const { dates: targetDates, exceedsLimit: dateLimitExceeded } = useMemo(
    () => buildBatchPlanDates({ startDate, endDate, preset }),
    [startDate, endDate, preset],
  );

  const targetProducts = useMemo(
    () => selectedProductId === "ALL" ? products.map((product) => product.id) : [selectedProductId],
    [selectedProductId, products],
  );

  const batchLimitError = useMemo(
    () => dateLimitExceeded
      ? null
      : getAvailabilityPlanBatchLimitError({
          productCount: targetProducts.length,
          dateCount: targetDates.length,
        }),
    [dateLimitExceeded, targetProducts.length, targetDates.length],
  );

  const totalCalculatedLitres = useMemo(() => {
    return targetDates.length * capacityLitres * targetProducts.length;
  }, [targetDates.length, capacityLitres, targetProducts.length]);

  const seasonScope = seasonId
    ? { seasonId, productId: seasonProductId ?? initialProductId }
    : undefined;

  function planSeasonIdFor(productId: string) {
    return getScopedAvailabilityPlanSeasonId(productId, seasonScope);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (dateLimitExceeded) {
      return setError(`A plan can include at most ${AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan} dates. Shorten the selected range.`);
    }
    if (!targetDates.length) return setError("No dates selected in date range.");
    if (batchLimitError) return setError(batchLimitError);
    setLoading(true);
    setError("");
    setSuccessMsg("");

    try {
      if (!preview) {
        const previewRequestId = ++previewRequestIdRef.current;
        const previews = await loadAvailabilityPlanPreviews<PlanPreview>({
          productIds: targetProducts,
          dateCount: targetDates.length,
          isCurrent: () => previewRequestIdRef.current === previewRequestId,
          previewBody: (productId) => {
            const scopedSeasonId = planSeasonIdFor(productId);
            return {
              productId,
              startDate,
              endDate,
              frequency: preset === "ALL" ? "DAY" : "CUSTOM",
              dates: targetDates,
              capacityMl: Math.round(capacityLitres * 1000),
              ...(scopedSeasonId ? { seasonId: scopedSeasonId } : {}),
              ...(sharedSeasonId ? { sharedSeasonId } : {}),
            };
          },
        });
        if (!previews) return;
        setPreview(previews);
        if (previews.some((item) => item.entries.some((entry) => entry.block))) setError("Some dates cannot be planned. They are listed first in the review below. Change the dates or the season and preview again.");
        else if (previews.some((item) => item.summary.blocked > 0)) setError("Some dates are blocked because the planned capacity is below volume already reserved.");
        return;
      }

      const plans = targetProducts.map((prodId) => {
        const scopedSeasonId = planSeasonIdFor(prodId);
        return {
          productId: prodId,
          startDate,
          endDate,
          frequency: preset === "ALL" ? "DAY" : "CUSTOM",
          dates: targetDates,
          capacityMl: Math.round(capacityLitres * 1000),
          ...(scopedSeasonId ? { seasonId: scopedSeasonId } : {}),
          ...(sharedSeasonId ? { sharedSeasonId } : {}),
          // The reviewed window and season versions travel with each row, so a change since preview rolls back the batch.
          expectedRows: preview.find((item) => item.productId === prodId)?.entries.map(({ date, availabilityId, version, assignmentId, assignmentVersion, seasonVersion }) => ({ date, availabilityId, version, assignmentId, assignmentVersion, seasonVersion })) ?? [],
        };
      });
      const result = await submitAvailabilityPlanBatch(plans);
      if (!result.ok) {
        if (result.failure.clearPreview) setPreview(null);
        if (result.failure.refreshAvailability) onRefreshAvailability();
        setError(result.failure.message);
        return;
      }

      setSuccessMsg(`Capacity applied to ${targetDates.length} date(s) for ${targetProducts.length} product(s).`);
      onApplied({ dates: targetDates.length, products: targetProducts.length });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Batch planning error");
    } finally {
      setLoading(false);
    }
  }

  const reviewed = preview?.map((item) => ({ ...item, blockedRanges: groupBlockedDates(item.entries), rows: item.entries.filter((entry) => !entry.block).sort((a, b) => Number(a.canApply) - Number(b.canApply)) })) ?? [];
  const total = (key: keyof PlanPreview["summary"]) => reviewed.reduce((sum, item) => sum + item.summary[key], 0);
  const blockedEntries = reviewed.flatMap((item) => item.entries.filter((entry) => !entry.canApply));
  // The plan cut to the harvest, offered when that alone clears every blocked date.
  const cut = remaining && { startDate: startDate > remaining.startDate ? startDate : remaining.startDate, endDate: endDate < remaining.endDate ? endDate : remaining.endDate };
  const canCut = Boolean(cut && cut.startDate <= cut.endDate && blockedEntries.length && blockedEntries.every((entry) => entry.block && OUTSIDE_HARVEST.includes(entry.block)));
  const oversoldDates = new Set(preview?.flatMap((item) => item.entries.filter(oversellsLegacyDay).map((entry) => entry.date))).size;

  return (
    <div id={id} className="card availability-batch-planner">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-primary/20 pb-3">
        <div>
          <span className="eyebrow">Capacity planning</span>
          <h3 className="text-base font-bold text-ink">Plan multiple business dates</h3>
        </div>
        <button
          type="button"
          className="admin-icon-button"
          onClick={onClose}
          disabled={loading}
          aria-label="Close batch planner"
        >
          <X aria-hidden="true" />
        </button>
      </div>

      {error && <div className="admin-notice is-error" role="alert">{error}</div>}
      {dateLimitExceeded && <div className="admin-notice is-error" role="alert">Date range selects more than {AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan} planning dates. Shorten the range or choose fewer days.</div>}
      {batchLimitError && <div className="admin-notice is-error" role="alert">{batchLimitError}</div>}
      {successMsg && <div className="admin-notice is-success" role="status">{successMsg}</div>}

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
        {/* Quick Presets Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-ink/70">Days</span>
          {[
            { key: "WEEKDAYS", label: "Mon–Fri" },
            { key: "WEEKENDS", label: "Sat–Sun" },
            { key: "ALL", label: "All days" },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              disabled={loading}
              className={`text-xs font-bold px-3 py-1.5 rounded-xl border transition-all ${
                preset === item.key
                  ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                  : "bg-surface text-ink/80 border-line hover:border-slate-400"
              }`}
               onClick={() => { if (loading) return; setPreset(item.key as "ALL" | "WEEKDAYS" | "WEEKENDS"); invalidatePreview(); }}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Form Inputs Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
          <label className="field">
            <span className="font-semibold text-xs text-ink">Start Date</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => { if (loading) return; setStartDate(e.target.value); invalidatePreview(); }}
              disabled={loading}
              required
              className="text-xs"
            />
          </label>

          <label className="field">
            <span className="font-semibold text-xs text-ink">End Date</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => { if (loading) return; setEndDate(e.target.value); invalidatePreview(); }}
              disabled={loading}
              required
              className="text-xs"
            />
          </label>

          <label className="field">
            <span className="font-semibold text-xs text-ink">Target Product</span>
            <select
              value={selectedProductId}
              onChange={(e) => {
                if (loading) return;
                const nextProductId = e.target.value;
                const previous = suggestedDates(selectedProductId);
                setSelectedProductId(nextProductId);
                // Dates staff changed stay; untouched ones follow the product's own harvest.
                if (startDate === previous.startDate && endDate === previous.endDate) setDates(suggestedDates(nextProductId));
                setCapacityLitres(nextProductId === "ALL" ? 50 : capacityDefaults?.[nextProductId] ?? 50);
                invalidatePreview();
              }}
              disabled={loading}
              className="text-xs font-bold"
            >
              <option value="ALL">All Active Products ({products.length})</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {bilingualName(p)}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span className="font-semibold text-xs text-ink">Daily Capacity (Liters)</span>
            <input
              type="number"
              min="1"
              step="1"
              value={capacityLitres}
              onChange={(e) => { if (loading) return; setCapacityLitres(Math.max(1, Number(e.target.value))); invalidatePreview(); }}
              disabled={loading}
              required
              className="text-xs font-bold"
            />
            <span className="muted text-[11px]">
              {selectedProductId !== "ALL" && capacityDefaults?.[selectedProductId] !== undefined
                ? "Existing capacity loaded."
                : "50 L is the recommendation when no capacity exists."}
            </span>
          </label>
        </div>

        {harvest && <div className="flex flex-wrap items-center gap-3 text-sm">
          <span><strong>Harvest:</strong> {formatRange(harvest)}{!remaining && ". It has ended."}</span>
          {remaining && <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => setDates(remaining)}>Whole harvest</button>}
        </div>}

        {/* Live Preview Strip */}
        <div className="p-3 rounded-xl border border-line bg-surface flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-ink">
              Target dates ({targetDates.length})
            </span>
            <span className="font-bold text-primary">
              Planned total: {dateLimitExceeded || batchLimitError ? "—" : litres(totalCalculatedLitres * 1000)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 max-h-24 overflow-y-auto pt-1">
            {targetDates.map((date) => (
              <span
                key={date}
                className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-surface-muted text-ink border border-line"
              >
                {formatShortDate(date)}
              </span>
            ))}
            {!targetDates.length && <span className="text-xs muted italic">{dateLimitExceeded ? "Too many dates selected; shorten the planning range." : "No dates match current date range and preset."}</span>}
          </div>
        </div>

        {preview && <section className="availability-plan-preview" aria-label="Batch plan preview"><header><div><span className="eyebrow">Review before applying</span><h4>{total("creates")} new · {total("overwrites")} overwritten · {total("blocked")} blocked</h4></div><CalendarCheck aria-hidden="true" /></header>{preview.some((item) => item.assignments?.length) && <ul className="availability-plan-windows" aria-label="Harvest windows">{preview.flatMap((item) => (item.assignments ?? []).map((window) => <li key={window.id}><strong>{planProduct(item)}</strong> <span>{bilingualName({ nameFi: window.seasonNameFi ?? window.nameFi, nameEn: window.seasonNameEn ?? window.nameEn })} · {formatRange(window)} · {statusLabels[window.effectiveStatus]}</span></li>))}</ul>}{reviewed.some((item) => item.blockedRanges.length > 0) && <section className="availability-plan-blocked" aria-label="Blocked dates"><strong>These dates cannot be planned</strong><ul>{reviewed.flatMap((item) => item.blockedRanges.map((range) => <li key={`${item.productId}-${range.startDate}`}>{planProduct(item)}, {range.startDate === range.endDate ? formatStorefrontDate(range.startDate, "en") : formatRange(range)}: {blockLabels[range.block].toLowerCase()}</li>))}</ul>{canCut && cut && <button type="button" className="btn btn-secondary" disabled={loading} onClick={() => setDates(cut)}>Plan only the harvest dates</button>}</section>}{oversoldDates > 0 && <p className="availability-plan-warning" role="status">{oversoldDates === 1 ? "1 date already has" : `${oversoldDates} dates already have`} orders outside this harvest. Applying this plan can sell the same berries twice. Stay within the limit shown for each date, unless you have more berries.</p>}<div>{reviewed.flatMap((item) => item.rows.map((entry) => <article className={entry.canApply ? "" : "is-blocked"} key={`${item.productId}-${entry.date}`}><div><strong>{planProduct(item)}</strong><span>{formatStorefrontDate(entry.date, "en")} · {!entry.canApply ? "Below the litres already reserved" : entry.operation === "CREATE" ? "New date" : `Overwrite version ${entry.version}`}</span>{entry.legacyReservation && <small className={oversellsLegacyDay(entry) ? "is-warning" : undefined}>{litres(entry.legacyReservation.reservedMl)} of {litres(entry.legacyReservation.capacityMl)} already reserved outside this harvest · plan at most {litres(entry.legacyReservation.remainingMl)}</small>}</div><div><span>{entry.currentCapacityMl === null ? "No capacity" : litres(entry.currentCapacityMl)} → <strong>{litres(entry.nextCapacityMl)}</strong></span><small>{litres(entry.reservedMl)} reserved</small></div></article>))}</div></section>}

        <div className="flex items-center justify-end gap-3 pt-1">
          <button type="button" className="btn btn-secondary text-xs font-semibold" onClick={onClose} disabled={loading}>
            Cancel
          </button>
          <button type="submit" disabled={loading || dateLimitExceeded || Boolean(batchLimitError) || !targetDates.length || Boolean(preview?.some((item) => item.summary.blocked > 0))} className="btn text-xs font-bold shadow-xs">
            {loading ? "Working…" : preview ? <><Check aria-hidden="true" />Apply reviewed plan</> : <><CalendarCheck aria-hidden="true" />Preview plan</>}
          </button>
        </div>
      </form>
    </div>
  );
}
