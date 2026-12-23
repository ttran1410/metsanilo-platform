"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { CalendarCheck, Check, X } from "lucide-react";
import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";
import type { EffectiveAssignmentStatus, PlanDateBlock } from "@/domain/availability-resolver";
import { buildBatchPlanDates } from "./batch-plan-dates";
import { getAvailabilityPlanBatchLimitError, getScopedAvailabilityPlanSeasonId, loadAvailabilityPlanPreviews, submitAvailabilityPlanBatch } from "./batch-plan-request";

type PlanPreview = {
  productId: string;
  productName: string;
  assignments?: Array<{ id: string; nameFi: string; startDate: string; endDate: string; effectiveStatus: EffectiveAssignmentStatus; seasonNameFi: string | null }>;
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

function formatShortDate(dateStr: string) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return `${days[d.getUTCDay()]} ${d.getUTCDate()}.${d.getUTCMonth() + 1}.`;
}

export function BatchPlannerPanel({
  initialStartDate,
  initialEndDate,
  products,
  capacityDefaults,
  initialProductId,
  seasonId,
  seasonProductId,
  sharedSeasonId,
  onClose,
  onApplied,
  onRefreshAvailability,
}: {
  initialStartDate: string;
  initialEndDate: string;
  products: Array<{ id: string; nameFi: string }>;
  capacityDefaults?: Record<string, number>;
  initialProductId?: string;
  seasonId?: string;
  seasonProductId?: string;
  /** After the shared-seasons cutover: the server resolves it to each product's own window (#482). */
  sharedSeasonId?: string;
  onClose: () => void;
  onApplied: (summary: { dates: number; products: number }) => void;
  onRefreshAvailability: () => void;
}) {
  const [startDate, setStartDate] = useState(initialStartDate);
  const [endDate, setEndDate] = useState(initialEndDate);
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
        if (previews.some((item) => item.entries.some((entry) => entry.block))) setError("Some dates cannot be planned because of their harvest window. Change the dates or the season and preview again.");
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

  const oversoldDates = new Set(preview?.flatMap((item) => item.entries.filter(oversellsLegacyDay).map((entry) => entry.date))).size;

  return (
    <div className="card availability-batch-planner">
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
                setSelectedProductId(nextProductId);
                setCapacityLitres(nextProductId === "ALL" ? 50 : capacityDefaults?.[nextProductId] ?? 50);
                invalidatePreview();
              }}
              disabled={loading}
              className="text-xs font-bold"
            >
              <option value="ALL">All Active Products ({products.length})</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nameFi}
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

        {/* Live Preview Strip */}
        <div className="p-3 rounded-xl border border-line bg-surface flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-ink">
              Target dates ({targetDates.length})
            </span>
            <span className="font-bold text-primary">
              Planned total: {dateLimitExceeded || batchLimitError ? "—" : `${totalCalculatedLitres.toLocaleString("fi-FI")} L`}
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

        {preview && <section className="availability-plan-preview" aria-label="Batch plan preview"><header><div><span className="eyebrow">Review before applying</span><h4>{preview.reduce((sum, item) => sum + item.summary.creates, 0)} new · {preview.reduce((sum, item) => sum + item.summary.overwrites, 0)} overwritten</h4></div><CalendarCheck aria-hidden="true" /></header>{preview.some((item) => item.assignments?.length) && <ul className="availability-plan-windows" aria-label="Harvest windows">{preview.flatMap((item) => (item.assignments ?? []).map((window) => <li key={window.id}><strong>{item.productName}</strong> <span>{window.seasonNameFi ?? window.nameFi} · {window.startDate} – {window.endDate} · {statusLabels[window.effectiveStatus]}</span></li>))}</ul>}{oversoldDates > 0 && <p className="availability-plan-warning" role="status">{oversoldDates === 1 ? "1 date already has" : `${oversoldDates} dates already have`} orders outside this harvest. Applying this plan can sell the same berries twice. Stay within the limit shown for each date, unless you have more berries.</p>}<div>{preview.flatMap((item) => item.entries.map((entry) => <article className={entry.canApply ? "" : "is-blocked"} key={`${item.productId}-${entry.date}`}><div><strong>{item.productName}</strong><span>{entry.date} · {entry.block ? blockLabels[entry.block] : entry.operation === "CREATE" ? "New date" : `Overwrite version ${entry.version}`}</span>{entry.legacyReservation && <small className={oversellsLegacyDay(entry) ? "is-warning" : undefined}>{entry.legacyReservation.reservedMl / 1000} L of {entry.legacyReservation.capacityMl / 1000} L already reserved outside this harvest · plan at most {entry.legacyReservation.remainingMl / 1000} L</small>}</div><div><span>{entry.currentCapacityMl === null ? "No capacity" : `${entry.currentCapacityMl / 1000} L`} → <strong>{entry.nextCapacityMl / 1000} L</strong></span><small>{entry.reservedMl / 1000} L reserved</small></div></article>))}</div></section>}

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
