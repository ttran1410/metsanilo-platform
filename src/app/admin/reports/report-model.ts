import type { getReport, getReportView, listReportProductOptions, listReportSourceOptions } from "@/domain/reports";
import type { getVisitsReport } from "@/domain/visits-report";
import { addCalendarDays } from "@/lib/calendar-date";
import { subtractCalendarDays } from "@/lib/format";
import { shopToday } from "../shared/shop-location";
import type { SeasonOption } from "../seasons/season-model";
import type { ReportGrouping, ReportsUrlState } from "./url-state";

type Report = Awaited<ReturnType<typeof getReport>>;
type Sales = NonNullable<Extract<Awaited<ReturnType<typeof getReportView>>, { sales?: unknown }>["sales"]>;
type Visits = Awaited<ReturnType<typeof getVisitsReport>>;
/** The server sends only the report asked for, with its own comparison. */
export type ReportData = Pick<Report, "meta"> & Partial<Omit<Report, "meta" | "sales">> & {
  sales?: Sales;
  visits?: Visits["visits"];
  comparison?: { from: string; to: string; fulfilledSalesCents?: number; fulfilledLitresMl?: number; fulfilledOrders?: number; capacityUtilizationPercent?: number } & Partial<NonNullable<Visits["comparison"]>>;
};
export type ReportOptions = {
  products: Awaited<ReturnType<typeof listReportProductOptions>>;
  sources: Awaited<ReturnType<typeof listReportSourceOptions>>;
  seasons: SeasonOption[];
};
export type TimelineEntry = Pick<Sales["timeline"][number], "date" | "litres" | "byProduct">;

export function lastDays(days: number, today = shopToday()) {
  return { from: subtractCalendarDays(today, days - 1), to: today };
}

/** "22 – 28 Dec", with the year when it is not this year's. */
export function periodName(from: string, to: string, month: "short" | "long" = "short", today = shopToday()) {
  const year = [from, to].every((date) => date.slice(0, 4) === today.slice(0, 4)) ? undefined : "numeric";
  const at = (date: string) => new Date(`${date}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month, year, timeZone: "UTC" }).formatRange(at(from), at(to)).replace(/\s*–\s*/, " – ");
}

/** One bar for each day up to a month, then for each week, and for each month from half a year. */
export function groupingOf({ groupBy, sharedSeasonId, from, to }: Pick<ReportsUrlState, "groupBy" | "sharedSeasonId" | "from" | "to">): ReportGrouping {
  if (groupBy) return groupBy;
  if (sharedSeasonId) return "week";
  return to <= addCalendarDays(from, 30) ? "day" : to <= addCalendarDays(from, 182) ? "week" : "month";
}

const MOST_BARS = 400;
/** The server leaves out days, weeks and months with nothing. A season that is still running ends today. */
export function fillTimeline<Entry extends { date: string }>(timeline: Entry[], nothing: Omit<Entry, "date">, { from, to, season }: Pick<ReportData["meta"], "from" | "to" | "season">, groupBy: ReportGrouping, today = shopToday()): Entry[] {
  const end = season && to > today ? today : to;
  const weekday = (new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7;
  const next = (key: string) => groupBy === "month" ? addCalendarDays(`${key}-01`, 31).slice(0, 7) : addCalendarDays(key, groupBy === "week" ? 7 : 1);
  const all = new Map<string, Entry>();
  for (let key = groupBy === "month" ? from.slice(0, 7) : groupBy === "week" ? subtractCalendarDays(from, weekday) : from; key <= end; key = next(key)) {
    if (all.size === MOST_BARS) return timeline;
    all.set(key, { ...nothing, date: key } as Entry);
  }
  // An order can count towards a season from a day outside it.
  for (const entry of timeline) all.set(entry.date, entry);
  return [...all.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** The season that runs today, else the one that started last. */
export function latestSeason(seasons: SeasonOption[], today = shopToday()) {
  const started = seasons.filter(({ startDate }) => startDate <= today).sort((a, b) => b.startDate.localeCompare(a.startDate));
  return started.find(({ endDate }) => endDate >= today) ?? started[0];
}

/**
 * Orders link for a fulfilled-order metric: the applied season or dates and report filters plus the metric's basis,
 * picked-up, delivered and refunded orders, including archived ones as the report does.
 */
export function reportOrdersHref(reportQuery: string) {
  const applied = new URLSearchParams(reportQuery);
  const seasonId = applied.get("sharedSeasonId");
  const period: Record<string, string> = seasonId ? { sharedSeasonId: seasonId } : { preset: "CUSTOM", from: applied.get("from") ?? "", to: applied.get("to") ?? "" };
  const params = new URLSearchParams({ view: "ALL", ...period, status: "FULFILLED", archive: "ALL" });
  for (const key of ["productId", "method", "source"]) {
    const value = applied.get(key);
    if (value) params.set(key, value);
  }
  return `/admin/orders?${params}`;
}
