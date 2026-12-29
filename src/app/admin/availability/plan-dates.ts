import { AVAILABILITY_PLAN_LIMITS } from "@/domain/availability-plan-limits";
import { isSupportedCalendarDate } from "@/lib/calendar-date";
import { subtractCalendarDays } from "@/lib/format";

/** Monday first, numbered as `getUTCDay` does. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];

/** The days from `from` to `to` on the chosen weekdays; one more than a plan can have when there are too many. */
export function planDays(from: string, to: string, weekdays: number[]) {
  const days: string[] = [];
  if (!isSupportedCalendarDate(from) || !isSupportedCalendarDate(to) || !weekdays.length) return days;
  // `day >= from` ends the loop after the last date there is.
  for (let day = from; day >= from && day <= to && days.length <= AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan; day = subtractCalendarDays(day, -1)) {
    if (weekdays.includes(new Date(`${day}T12:00:00Z`).getUTCDay())) days.push(day);
  }
  return days;
}

type PlanRange = { startDate: string; endDate: string };

/** What is left of a harvest to plan, from today on; null once it has ended. */
export function remainingHarvest(harvest: PlanRange, today: string): PlanRange | null {
  const startDate = harvest.startDate < today ? today : harvest.startDate;
  return startDate <= harvest.endDate ? { startDate, endDate: harvest.endDate } : null;
}

/** Planned dates in a row that share a block, as ranges. `entries` are in date order, so days the plan skips do not split a range. */
export function groupBlockedDates<Block extends string>(entries: { date: string; block?: Block | null }[]): (PlanRange & { block: Block })[] {
  const ranges: (PlanRange & { block: Block })[] = [];
  let previous: Block | null = null;
  for (const { date, block = null } of entries) {
    if (block && block === previous) ranges[ranges.length - 1].endDate = date;
    else if (block) ranges.push({ startDate: date, endDate: date, block });
    previous = block;
  }
  return ranges;
}
