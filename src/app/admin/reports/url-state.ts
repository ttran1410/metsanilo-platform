import { isSupportedCalendarDate } from "@/lib/calendar-date";
import { ADMIN_PAGE_SIZES } from "../shared/use-admin-list";

export const REPORT_KEYS = ["sales", "capacity", "payments", "customers", "visits"] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];
const GROUPINGS = ["day", "week", "month"] as const;
export type ReportGrouping = (typeof GROUPINGS)[number];

/** The URL owns the report and its filters, so a reload or bookmark shows the same figures and export. */
export type ReportsUrlState = {
  report: ReportKey | null;
  /** A season replaces the dates; `from` and `to` are then the defaults and are not in the URL. */
  sharedSeasonId: string;
  from: string;
  to: string;
  /** Empty: the length of the period decides. */
  groupBy: ReportGrouping | "";
  productId: string;
  method: string;
  source: string;
  /** Of the report's long table. */
  page: number;
  pageSize: number;
};

export function parseReportsUrlState(params: URLSearchParams, defaultDates: { from: string; to: string }): ReportsUrlState {
  const sharedSeasonId = params.get("sharedSeasonId") ?? "";
  const day = (name: "from" | "to") => {
    const value = params.get(name) ?? "";
    return !sharedSeasonId && isSupportedCalendarDate(value) ? value : defaultDates[name];
  };
  const page = Number(params.get("page"));
  return {
    report: REPORT_KEYS.find((key) => key === params.get("report")) ?? null,
    sharedSeasonId,
    from: day("from"),
    to: day("to"),
    groupBy: GROUPINGS.find((key) => key === params.get("groupBy")) ?? "",
    productId: params.get("productId") ?? "",
    method: params.get("method") ?? "",
    source: params.get("source") ?? "",
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    pageSize: ADMIN_PAGE_SIZES.find((size) => String(size) === params.get("pageSize")) ?? ADMIN_PAGE_SIZES[0],
  };
}

/** Dates are always written in full, so a bookmark keeps its period on later days. */
export function serializeReportsUrlState(state: ReportsUrlState) {
  const params = new URLSearchParams(state.sharedSeasonId ? { sharedSeasonId: state.sharedSeasonId } : { from: state.from, to: state.to });
  if (state.report) params.set("report", state.report);
  for (const key of ["groupBy", "productId", "method", "source"] as const) if (state[key]) params.set(key, state[key]);
  if (state.page > 1) params.set("page", String(state.page));
  if (state.pageSize !== ADMIN_PAGE_SIZES[0]) params.set("pageSize", String(state.pageSize));
  return params;
}
