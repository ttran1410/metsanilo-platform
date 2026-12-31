import { addCalendarDays, calendarMonthWeeks } from "@/lib/calendar-date";
import type { ShopDay } from "@/domain/storefront-offer";

export { shopDays, type ShopDay } from "@/domain/storefront-offer";

/** Up to this many days are buttons, more are a calendar (rules.md, "Choosing a day"). */
export const DAY_BUTTONS_LIMIT = 7;

const monthOf = (date: string) => date.slice(0, 7);
const nextMonth = (month: string) => monthOf(addCalendarDays(`${month}-28`, 4));
const previousMonth = (month: string) => monthOf(addCalendarDays(`${month}-01`, -1));

/**
 * One month of the calendar. It opens on the month of the chosen day, or of the first free one, and the arrows stop at
 * the first and the last month with days. A cell is a day on sale, only a date, or null outside the month.
 */
export function calendarMonth(days: ShopDay[], chosen: string, shown?: string) {
  const first = monthOf(days[0].date);
  const last = monthOf(days[days.length - 1].date);
  const wanted = shown ?? monthOf(chosen || (days.find((day) => !day.reason) ?? days[0]).date);
  const month = wanted < first ? first : wanted > last ? last : wanted;
  return {
    month,
    severalMonths: first !== last,
    previous: month > first ? previousMonth(month) : undefined,
    next: month < last ? nextMonth(month) : undefined,
    cells: calendarMonthWeeks(month).flat().map((date): ShopDay | null => date ? days.find((day) => day.date === date) ?? { date, remainingMl: 0, reason: "closed" } : null),
  };
}
