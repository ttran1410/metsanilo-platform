import { subtractCalendarDays } from "@/lib/format";
import { shopToday } from "../shared/shop-location";
import type { AdminListAddress } from "../shared/use-admin-list";

const views = ["all", "vip", "regulars", "duplicates", "ending", "consent"] as const;
export type CustomerView = (typeof views)[number];
export type CustomerFilter = "last" | "productId";
type CustomersAddress = AdminListAddress<CustomerView, CustomerFilter>;

export const LAST_ORDER_OPTIONS = [
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 12 months" },
  { value: "older", label: "Over a year ago" },
];

export const CUSTOMERS_ADDRESS = { views, filters: { last: LAST_ORDER_OPTIONS.map(({ value }) => value) as readonly string[], productId: /^[\w-]{1,80}$/ } };
/** For people who may not keep data longer: a link to that view shows all customers. */
export const CUSTOMERS_ADDRESS_WITHOUT_ENDING = { ...CUSTOMERS_ADDRESS, views: views.filter((view) => view !== "ending") };

/** The server sorts each field in one direction. */
const SORTS: Record<string, string> = { name: "name_asc", "-spent": "spend_desc", "-volume": "litres_desc" };

/** A click on a heading sorts by it, and a second click goes back to the latest changes first. */
export function nextCustomerSort(asked: string, current: string) {
  const field = asked.replace(/^-/, "");
  if (field === current.replace(/^-/, "")) return "";
  return field in SORTS ? field : `-${field}`;
}

export function customersRequestPath({ view, q, filters, sort, page, pageSize }: CustomersAddress, today = shopToday()) {
  const yearAgo = subtractCalendarDays(today, 365);
  const values: Record<string, string> = {
    q: q.trim(),
    view: view === "all" ? "" : view,
    productId: filters.productId,
    lastOrderFrom: filters.last && filters.last !== "older" ? subtractCalendarDays(today, Number(filters.last)) : "",
    lastOrderTo: filters.last === "older" ? subtractCalendarDays(yearAgo, 1) : "",
    // An order chosen in another view, by a column that is not shown here, must not hide who is first.
    sort: view === "ending" && sort !== "name" ? "" : SORTS[sort] ?? "",
    page: page > 1 ? String(page) : "",
    limit: String(pageSize),
  };
  return `/api/admin/customers?${new URLSearchParams(Object.entries(values).filter(([, value]) => value))}`;
}

/** Where an address of the list before #951 leads now, or null when it needs no change. */
export function movedCustomersUrl(params: Record<string, string | string[] | undefined>) {
  if (typeof params.customer === "string" && params.customer) return `/admin/customers/${encodeURIComponent(params.customer)}`;
  if (typeof params.filter !== "string") return null;
  const view = params.filter === "conflicts" ? "duplicates" : views.find((known) => known === params.filter);
  const next = new URLSearchParams({ ...(view && view !== "all" && { view }), ...(typeof params.q === "string" && params.q && { q: params.q }) });
  return `/admin/customers${next.size ? `?${next}` : ""}`;
}
