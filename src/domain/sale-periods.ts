import { addCalendarDays } from "@/lib/calendar-date";
import type { HarvestSale } from "./harvest-sale-state";

/** The rules of selling again (#1248) that the admin pages and the server share. No database here. */

export type SalePeriod = { startDate: string; endDate: string };

/** Fewer days than this without litres do not end a selling period, so a berry sold Mon–Fri stays in one. */
const PERIOD_GAP_DAYS = 7;

/** The runs of these days with litres. Days that are closed or full still belong to their run. */
export function salePeriods(dates: string[]): SalePeriod[] {
  const periods: SalePeriod[] = [];
  for (const date of [...new Set(dates)].sort()) {
    const last = periods.at(-1);
    if (last && date < addCalendarDays(last.endDate, PERIOD_GAP_DAYS + 1)) last.endDate = date;
    else periods.push({ startDate: date, endDate: date });
  }
  return periods;
}

/** It has ended, or no day from today on is open with litres left: the same test as the sale state's. */
export const soldOut = ({ state, missing }: HarvestSale) => state === "ENDED" || missing.includes("NO_CAPACITY") || missing.includes("NO_OPEN_DAY");

