"use client";

import { useState } from "react";
import { addCalendarDays } from "@/lib/calendar-date";
import { dayAndMonth } from "../availability/day-model";
import { LitresFields, litresPlan, NO_LITRES, wrongLitres, type LitresValues } from "./harvest-litres";
import { DaysField, FormDialog, useDialogForm } from "./season-dialogs";
import { harvestDates, harvestLimits, loadedOf, names, NO_DAYS, type DateRange, type HeldDays, type Loaded, type SeasonAssignment } from "./season-model";

export type SellAgainPayload = Loaded & { capacityMl: number; dates: string[] };

const DAY_NAMES = ["startDate", "endDate"] as const;

/**
 * What saving does to the harvest, said before it is saved: its days, the closed days before the new ones, and days staff
 * closed. The new days are those that get litres, as the server saves them: a weekday choice can leave out the chosen ends.
 */
function result(harvest: Omit<SeasonAssignment, "product">, values: DateRange, planned: string[]) {
  if (!values.endDate) return null;
  const first = planned[0] ?? values.startDate;
  const last = planned.at(-1) ?? values.endDate;
  const endDate = last > harvest.endDate ? last : harvest.endDate;
  // From the day after the last one with litres. That period can still run when the new days start, and then no day is closed (#1288).
  const before = harvest.salePeriods.findLast((period) => period.startDate < first);
  const gapStart = before ? addCalendarDays(before.endDate, 1) : harvest.startDate;
  const gap = first > gapStart ? { startDate: gapStart, endDate: addCalendarDays(first, -1) } : null;
  const closed = harvest.closedDays.filter((day) => planned.includes(day));
  return <>
    It stays one harvest, now <strong>{harvestDates({ startDate: harvest.startDate, endDate })}</strong>.
    {gap && ` ${harvestDates(gap)} ${gap.startDate === gap.endDate ? "stays" : "stay"} closed, because there are no litres.`}
    {closed.length > 0 && ` ${names(closed.map(dayAndMonth))} ${closed.length === 1 ? "stays" : "stay"} closed, because staff closed ${closed.length === 1 ? "it" : "them"} in Availability.`}
  </>;
}

/**
 * Sells a harvest that sold and ran out again (#1248): only the new days and their litres. It stays one harvest, which
 * gets longer when the new days end later. `others` are the days the berry's other harvests hold.
 */
export function SellAgainDialog({ berry, harvest, season, others, today, onSave, onClose, onLoadLatest }: {
  berry: string; harvest: Omit<SeasonAssignment, "product">; season: DateRange & { nameEn: string }; others: HeldDays[]; today: string;
  onSave: (payload: SellAgainPayload) => Promise<void>; onClose: () => void; onLoadLatest: () => Promise<void>;
}) {
  const [values, setValues] = useState<DateRange & LitresValues>({ ...NO_DAYS, ...NO_LITRES });
  const limits = { ...harvestLimits({ season, berry, others }), past: today, joins: harvest };
  const plan = litresPlan(values, today);
  const form = useDialogForm(() => ({
    ...(!values.startDate ? { startDate: "Choose the new days first." } : !values.endDate ? { endDate: "Choose the last day." } : {}),
    ...(values.litres.trim() ? wrongLitres(values, today) : { litres: "Write how many litres you can sell each day." }),
  }), () => onSave({ capacityMl: plan!.capacityMl, dates: plan!.dates, ...loadedOf(harvest) }));
  const change = (next: Partial<typeof values>, fields: readonly string[] = Object.keys(next)) => { setValues((current) => ({ ...current, ...next })); form.typed(...fields); };
  const said = result(harvest, values, plan?.dates ?? []);
  return <FormDialog title={`Sell ${berry.toLowerCase()} again`} description={`Sold ${harvestDates(harvest)}. Those days and their orders stay as they are.`} form={form} submitLabel="Sell on these days" onClose={onClose} onLoadLatest={onLoadLatest}>
    <DaysField label="New days to sell on" values={values} limits={limits} firstFocus errors={form.errors} onChange={(days) => change(days, DAY_NAMES)} />
    <LitresFields values={values} plan={plan} error={form.errors.litres} optional={false} onChange={change} />
    {said && <p className="ui-season-result" role="status">{said}</p>}
  </FormDialog>;
}
