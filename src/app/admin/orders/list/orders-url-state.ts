import { parseAdminListAddress, type AdminListAddress } from "../../shared/use-admin-list";
import { subtractCalendarDays, todayInTimezone } from "@/lib/format";

/** The first six are the tabs. The others open from a link or from the filters. */
const views = ["TODAY", "NEEDS_CONFIRMATION", "IN_PROGRESS", "READY", "DELIVERY_TODAY", "UNPAID", "ALL", "TRIAGE", "IDENTITY_REVIEW", "PICKUP_TODAY", "ARCHIVED"] as const;
export type OrdersView = (typeof views)[number];
export const ORDER_TABS = views.slice(0, 6) as readonly OrdersView[];
export type WorkspaceMode = "TABLE" | "KANBAN" | "TERMINAL" | "DELIVERIES";
export type DatePreset = "TODAY" | "TOMORROW" | "YESTERDAY" | "THIS_WEEK" | "LAST_WEEK" | "LAST_7_DAYS" | "ALL" | "CUSTOM";

const id = /^[\w-]{1,80}$/;
const day = /^\d{4}-\d{2}-\d{2}$/;
export type OrdersFilter = "preset" | "from" | "to" | "productId" | "method" | "status" | "source" | "sharedSeasonId" | "entry" | "archive";
type OrdersAddress = AdminListAddress<OrdersView, OrdersFilter>;

/** What the address of the Orders list may say. The menu, dashboard, reports and saved links write these names, so they stay. */
export const ORDERS_ADDRESS = {
  views,
  filters: {
    preset: ["TODAY", "TOMORROW", "YESTERDAY", "THIS_WEEK", "LAST_WEEK", "LAST_7_DAYS", "ALL", "CUSTOM"],
    from: day, to: day, productId: id, method: ["PICKUP", "DELIVERY"], status: /^[A-Z_]{1,40}$/, source: id, sharedSeasonId: id,
    entry: ["LIVE_ONLY", "HISTORICAL_ONLY"], archive: ["ARCHIVED_ONLY", "ALL"],
  } satisfies Record<OrdersFilter, readonly string[] | RegExp>,
};

/** What each view asks the server for. Its own status or handover cannot be changed by a filter. */
const VIEW: Partial<Record<OrdersView, { today?: boolean; status?: string; method?: string; flag?: "unpaid" | "triage" | "identityReview" }>> = {
  TODAY: { today: true },
  NEEDS_CONFIRMATION: { status: "NEW" },
  IN_PROGRESS: { today: true, status: "IN_PROGRESS" },
  READY: { today: true, status: "READY_STAGE" },
  DELIVERY_TODAY: { today: true, method: "DELIVERY" },
  UNPAID: { flag: "unpaid" },
  TRIAGE: { flag: "triage" },
  IDENTITY_REVIEW: { flag: "identityReview" },
};
export const viewRules = (view: OrdersView) => VIEW[view] ?? {};
export const defaultPreset = (view: OrdersView): DatePreset => viewRules(view).today ? "TODAY" : "ALL";

export const SHOP_TIMEZONE = "Europe/Helsinki";
export const shopToday = () => todayInTimezone(SHOP_TIMEZONE);

export function presetDates(preset: DatePreset, today = shopToday()): { from: string; to: string } {
  const back = (days: number) => subtractCalendarDays(today, days);
  const one = (date: string) => ({ from: date, to: date });
  // Monday is 0.
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  if (preset === "TODAY") return one(today);
  if (preset === "TOMORROW") return one(back(-1));
  if (preset === "YESTERDAY") return one(back(1));
  if (preset === "LAST_7_DAYS") return { from: back(6), to: today };
  if (preset === "THIS_WEEK") return { from: back(weekday), to: back(weekday - 6) };
  if (preset === "LAST_WEEK") return { from: back(weekday + 7), to: back(weekday + 1) };
  return { from: "", to: "" };
}

const SORTS = ["fulfillment", "ref", "customer", "source", "payment", "status", "stage"];

/** The address with older views turned into a view and its filters, the days it covers, and the sort in use. */
export function resolveOrders(address: OrdersAddress, canReadPayments: boolean) {
  let { view } = address;
  const filters = { ...address.filters };
  if (view === "UNPAID" && !canReadPayments) view = "TODAY";
  if (view === "PICKUP_TODAY") { view = "TODAY"; filters.method = "PICKUP"; }
  if (view === "ARCHIVED") { view = "ALL"; filters.archive ||= "ARCHIVED_ONLY"; }
  // Links with dates but no preset name exact days.
  const preset = (filters.preset || (filters.from || filters.to ? "CUSTOM" : defaultPreset(view))) as DatePreset;
  const days = preset === "CUSTOM" ? { from: filters.from, to: filters.to } : presetDates(preset);
  const oneDay = days.from !== "" && days.from === days.to ? days.from : "";
  // Of the orders to confirm, the day that comes first is the urgent one.
  const field = address.sort.replace(/^-/, "");
  const sort = SORTS.includes(field) && (field !== "payment" || canReadPayments) ? address.sort : oneDay ? "stage" : view === "NEEDS_CONFIRMATION" ? "fulfillment" : "-fulfillment";
  return { ...address, view, filters, preset, days, oneDay, sort };
}
export type ResolvedOrders = ReturnType<typeof resolveOrders>;

/** What a click on In progress, Ready or Delivery opens: the day somebody chose, or today (#1019). The list of all orders is any day; To confirm and Unpaid only start there. */
export function dayOfTabs({ view, preset, filters: { preset: chosen, from, to }, days }: Pick<ResolvedOrders, "view" | "preset" | "filters" | "days">) {
  if (!chosen && !from && !to && view !== "ALL") return { filters: { preset: "", from: "", to: "" }, days: presetDates("TODAY") };
  return { filters: { preset: preset === "TODAY" ? "" : preset, from, to }, days };
}

/** Search, filters and sort without the page; the CSV export uses the same query. */
export function ordersQuery({ view, q, filters, days, sort }: Pick<ResolvedOrders, "view" | "q" | "filters" | "days" | "sort">) {
  const { flag, status, method } = viewRules(view);
  const values: Record<string, string> = {
    q: q.trim(),
    sort: sort.replace(/^-/, ""),
    direction: sort.startsWith("-") ? "desc" : "asc",
    ...(flag && { [flag]: "true" }),
    status: status ?? filters.status,
    fulfillmentMethod: method ?? filters.method,
    source: filters.source,
    productId: filters.productId,
    sharedSeasonId: filters.sharedSeasonId,
    historicalEntry: filters.entry && String(filters.entry === "HISTORICAL_ONLY"),
    archived: filters.archive === "ALL" ? "" : String(filters.archive === "ARCHIVED_ONLY"),
    ...days,
  };
  return new URLSearchParams(Object.entries(values).filter(([, value]) => value)).toString();
}

export function parseWorkspaceMode(params: URLSearchParams): WorkspaceMode {
  const mode = params.get("mode");
  return mode === "KANBAN" || mode === "TERMINAL" || mode === "DELIVERIES" ? mode : "TABLE";
}

export function ordersTitle(params: URLSearchParams, canReadPayments: boolean) {
  const mode = parseWorkspaceMode(params);
  if (mode !== "TABLE") return mode === "KANBAN" ? "Packing" : mode === "TERMINAL" ? "Pickup desk" : "Deliveries today";
  const { view } = resolveOrders(parseAdminListAddress(params, ORDERS_ADDRESS), canReadPayments);
  return view === "NEEDS_CONFIRMATION" ? "To confirm" : view === "UNPAID" ? "Unpaid orders" : view === "TRIAGE" ? "Orders needing attention" : "Orders";
}
