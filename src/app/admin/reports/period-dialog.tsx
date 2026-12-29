"use client";

import { useState } from "react";
import { DayInput } from "../shared/day-input";
import { AdminButton, AdminField, AdminSegmented, AdminSelect } from "../ui/admin-controls";
import { AdminDialog } from "../ui/primitives";
import { groupingOf, lastDays, periodName, type ReportOptions } from "./report-model";
import type { ReportsUrlState } from "./url-state";

type Draft = Omit<ReportsUrlState, "report">;
const PRESETS = [7, 30];

export const HANDOVERS = [{ value: "PICKUP", label: "Pickup" }, { value: "DELIVERY", label: "Delivery" }];
/** Keeps a choice from the address that the options do not have, so the filter does not look unused. */
export const withChosen = (options: Array<{ value: string; label: string }>, value: string, label: string) => !value || options.some((option) => option.value === value) ? options : [{ value, label }, ...options];

/** The period of the report. A phone has the other filters here too, because its page has one button for all. */
export function PeriodDialog({ state, options, bars, filters, onApply, onClose }: { state: ReportsUrlState; options: ReportOptions; /** The report draws a bar for each day, week or month. */ bars: boolean; filters?: { orders: boolean }; onApply: (patch: Partial<ReportsUrlState>) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft>(state);
  const [period, setPeriod] = useState(() => {
    if (state.sharedSeasonId) return state.sharedSeasonId;
    const preset = PRESETS.find((days) => { const { from, to } = lastDays(days); return from === state.from && to === state.to; });
    return preset ? String(preset) : "dates";
  });
  const [error, setError] = useState("");
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  function choosePeriod(value: string) {
    setPeriod(value);
    setError("");
    const preset = PRESETS.find((days) => String(days) === value);
    // Another period starts with the bars that suit its length.
    set({ groupBy: "", ...(preset ? { sharedSeasonId: "", ...lastDays(preset) } : { sharedSeasonId: value === "dates" ? "" : value }) });
  }
  function chooseDay(patch: { from?: string; to?: string }) {
    setError("");
    set({ groupBy: "", ...patch });
  }
  function submit() {
    if (!draft.sharedSeasonId && (!draft.from || !draft.to)) return setError("Choose the first and the last day.");
    if (!draft.sharedSeasonId && draft.from > draft.to) return setError("The last day must be the first day or later.");
    onApply(draft);
  }

  const seasonGone = draft.sharedSeasonId && !options.seasons.some(({ id }) => id === draft.sharedSeasonId);
  return (
    <AdminDialog title={filters ? "Filter" : "Period"} onClose={onClose} onSubmit={submit} actions={<AdminButton kind="main" type="submit">Show report</AdminButton>}>
      <AdminField label="Period">{(control) => <AdminSelect {...control} value={period} onChange={(event) => choosePeriod(event.target.value)}>
        {PRESETS.map((days) => <option key={days} value={days}>Last {days} days</option>)}
        <option value="dates">Between two days</option>
        {seasonGone && <option value={draft.sharedSeasonId}>Chosen season</option>}
        {options.seasons.length > 0 && <optgroup label="Seasons">{options.seasons.map(({ id, nameEn, startDate, endDate }) => <option key={id} value={id}>{nameEn}, {periodName(startDate, endDate)}</option>)}</optgroup>}
      </AdminSelect>}</AdminField>
      {period === "dates" && <div className="ui-report-days">
        <AdminField label="First day">{(control) => <DayInput {...control} aria-invalid={error ? true : undefined} value={draft.from} onDay={(from) => chooseDay({ from })} />}</AdminField>
        <AdminField label="Last day" error={error}>{(control) => <DayInput {...control} value={draft.to} onDay={(to) => chooseDay({ to })} />}</AdminField>
      </div>}
      {bars && <div className="ui-field"><span className="ui-field-label">One bar for each</span><AdminSegmented label="One bar for each" value={groupingOf(draft)} options={[{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }]} onChange={(groupBy) => set({ groupBy })} /></div>}
      {filters && <>
        <AdminField label="Berry">{(control) => <AdminSelect {...control} value={draft.productId} onChange={(event) => set({ productId: event.target.value })}><option value="">All berries</option>{withChosen(options.products.map(({ id, nameEn }) => ({ value: id, label: nameEn })), draft.productId, "Chosen berry").map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</AdminSelect>}</AdminField>
        {filters.orders && <>
          <AdminField label="Handover">{(control) => <AdminSelect {...control} value={draft.method} onChange={(event) => set({ method: event.target.value })}><option value="">Pickup and delivery</option>{HANDOVERS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</AdminSelect>}</AdminField>
          <AdminField label="Came through">{(control) => <AdminSelect {...control} value={draft.source} onChange={(event) => set({ source: event.target.value })}><option value="">All sources</option>{withChosen(options.sources.map(({ key, label }) => ({ value: key, label })), draft.source, draft.source).map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</AdminSelect>}</AdminField>
        </>}
      </>}
    </AdminDialog>
  );
}
