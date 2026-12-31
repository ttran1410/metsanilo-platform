import { addCalendarDays } from "@/lib/calendar-date";
import { formatDateRange } from "@/lib/format";
import { dayAndMonth, shortRange } from "../availability/day-model";

/** Which days a first and a last day can be, and why not (#1246). Dates are the shop's calendar days, so no clock or time zone is read here. */

export type DateRange = { startDate: string; endDate: string };

export type CalendarLimits = {
  /** Every day outside it is refused. */
  season?: DateRange & { name: string };
  /** Days another harvest holds. `by` says whose they are: "Lingonberry is in Summer 2027". */
  taken?: Array<DateRange & { by: string }>;
  /** The first and the last day with an order. They and the days between them stay in what is chosen. */
  kept?: { first: string; last: string; of: "harvest" | "season" } | null;
  /** Today, when days before it can no longer get litres (#1248). */
  past?: string;
  /** The harvest that new days to sell on join: they keep its first day and cannot jump over another harvest from its last (#1248). */
  joins?: DateRange;
};

export type DayProblem = { kind: "outside" | "taken" | "kept" | "beyond" | "past"; text: string };

/** 1 Jun – 30 Sep 2027, or both years when they differ. */
export const rangeWithYear = (range: DateRange) => range.startDate.slice(0, 4) === range.endDate.slice(0, 4) ? `${shortRange(range.startDate, range.endDate)} ${range.endDate.slice(0, 4)}` : formatDateRange(range, "en");

/** 20 October, with the year where another date beside it is in a different one. */
const dayBeside = (date: string, beside: string) => date.slice(0, 4) === beside.slice(0, 4) ? dayAndMonth(date) : `${dayAndMonth(date)} ${date.slice(0, 4)}`;

export const overlaps = (one: DateRange, other: DateRange) => one.startDate <= other.endDate && other.startDate <= one.endDate;

/** The first day that can be chosen: the season's first, or today when that is later. */
export const firstOpenDay = ({ season, past }: CalendarLimits) => past && (!season || past > season.startDate) ? past : season?.startDate;

/** Why `day` cannot be chosen now, or null. `value` without a last day still waits for one. */
export function dayProblem(day: string, value: DateRange, { season, taken = [], kept, past, joins }: CalendarLimits): DayProblem | null {
  if (season && day < season.startDate) return { kind: "outside", text: `${dayBeside(day, season.startDate)} is before the season. ${season.name} starts on ${dayBeside(season.startDate, day)}.` };
  if (season && day > season.endDate) return { kind: "outside", text: `${dayBeside(day, season.endDate)} is after the season. ${season.name} ends on ${dayBeside(season.endDate, day)}.` };
  if (past && day < past) return { kind: "past", text: `${dayAndMonth(day)} has passed.` };
  if (joins && day < joins.startDate) return { kind: "outside", text: `${dayAndMonth(day)} is before the harvest, which keeps its first day, ${dayAndMonth(joins.startDate)}.` };
  const holder = taken.find((range) => range.startDate <= day && day <= range.endDate);
  if (holder) return { kind: "taken", text: `${dayAndMonth(day)} is taken. ${holder.by} on ${shortRange(holder.startDate, holder.endDate)}.` };
  if (kept && kept.first < day && day < kept.last) return { kind: "kept", text: `${dayAndMonth(day)} has orders before and after it, so it stays in the ${kept.of}.` };
  // The chosen days reach from here to the orders, or from the first day to here.
  const reach = kept ? { startDate: day < kept.first ? day : kept.first, endDate: day > kept.last ? day : kept.last }
    : joins ? (day > joins.endDate ? { startDate: joins.endDate, endDate: day } : null)
    : value.startDate && !value.endDate && day > value.startDate ? { startDate: value.startDate, endDate: day } : null;
  const jumped = reach && taken.find((range) => overlaps(range, reach));
  return jumped ? { kind: "beyond", text: `A harvest cannot jump over ${shortRange(jumped.startDate, jumped.endDate)}. ${jumped.by} then.` } : null;
}

/** What is chosen after pressing a day that can be chosen. An empty last day still has to be pressed. */
export function pressDay(day: string, value: DateRange, { kept }: CalendarLimits): DateRange {
  // The only day with orders is the first day, and pressed again the last day too.
  if (kept) return day < kept.first || (day === kept.first && (day < kept.last || day !== value.startDate)) ? { ...value, startDate: day } : { ...value, endDate: day };
  return value.startDate && !value.endDate && day >= value.startDate ? { ...value, endDate: day } : { startDate: day, endDate: "" };
}

/** The parts of the season that no other harvest holds. */
function freeParts({ season, taken = [] }: CalendarLimits): DateRange[] {
  if (!season) return [];
  const parts: DateRange[] = [];
  let next = season.startDate;
  for (const range of [...taken].filter((one) => overlaps(one, season)).sort((one, other) => one.startDate.localeCompare(other.startDate))) {
    if (next < range.startDate) parts.push({ startDate: next, endDate: addCalendarDays(range.startDate, -1) });
    if (next <= range.endDate) next = addCalendarDays(range.endDate, 1);
  }
  return next <= season.endDate ? [...parts, { startDate: next, endDate: season.endDate }] : parts;
}

/** The longest range, and the first of equals. */
function longest(ranges: DateRange[]): DateRange | null {
  const days = ({ startDate, endDate }: DateRange) => Date.parse(endDate) - Date.parse(startDate);
  return ranges.reduce<DateRange | null>((best, range) => !best || days(range) > days(best) ? range : best, null);
}

/** The whole season, or its longest free part. With orders, the part they are in. Null when no day is free, or for new days to sell on. */
export function wholeSeason(limits: CalendarLimits): DateRange | null {
  const { kept, joins } = limits;
  if (joins) return null;
  const parts = freeParts(limits);
  return kept ? parts.find((part) => part.startDate <= kept.first && kept.last <= part.endDate) ?? null : longest(parts);
}

/** Why no day of the season can be chosen, or null. */
export function noFreeDay(limits: CalendarLimits): string | null {
  const { season, taken = [] } = limits;
  if (!season || freeParts(limits).length > 0) return null;
  return `${taken.filter((range) => overlaps(range, season)).map((range) => `${range.by} on ${shortRange(range.startDate, range.endDate)}`).join(", and ")}, so no day is free.`;
}

/** `value` cut to the days that can be chosen, or the whole free part when none of its days can. Null when no day is free. */
export function fitDays(value: DateRange, limits: CalendarLimits): DateRange | null {
  const { season, kept } = limits;
  if (!season) return value;
  const free = wholeSeason(limits);
  if (!value.startDate) return free;
  const parts = kept && free ? [free] : freeParts(limits);
  if (!value.endDate) return parts.some((part) => part.startDate <= value.startDate && value.startDate <= part.endDate) ? value : free;
  const cut = longest(parts.filter((part) => overlaps(part, value)).map((part) => ({
    startDate: part.startDate > value.startDate ? part.startDate : value.startDate,
    endDate: part.endDate < value.endDate ? part.endDate : value.endDate,
  })));
  if (!kept || !free) return cut ?? free;
  const days = cut ?? { startDate: kept.first, endDate: kept.last };
  return { startDate: days.startDate < kept.first ? days.startDate : kept.first, endDate: days.endDate > kept.last ? days.endDate : kept.last };
}

/** What to do next, while no refused day was pressed. */
export function calendarHint(value: DateRange, limits: CalendarLimits) {
  const { season, kept } = limits;
  const full = noFreeDay(limits);
  const first = firstOpenDay(limits);
  if (full) return full;
  if (kept) return kept.first === kept.last ? `${dayAndMonth(kept.first)} has orders and always stays. Choose a day before or after it.` : `Days with orders (${shortRange(kept.first, kept.last)}) always stay. Choose a day before or after them.`;
  if (value.startDate && !value.endDate) return "Now choose the last day. Press the same day again for one day.";
  if (season && first !== season.startDate) return `You can choose days from today, ${dayBeside(first!, season.endDate)}, to ${dayBeside(season.endDate, first!)}.`;
  return season ? `You can choose days from ${dayBeside(season.startDate, season.endDate)} to ${dayBeside(season.endDate, season.startDate)}.` : "Choose the first day, then the last day.";
}
