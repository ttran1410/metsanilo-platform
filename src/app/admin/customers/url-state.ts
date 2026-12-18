export type CustomerFilter = "all" | "vip" | "conflicts" | "consent";
export type CustomerSort = "recent" | "spend_desc" | "litres_desc" | "name_asc";
export type CustomerView = "split" | "table";

export const CUSTOMER_PAGE_SIZES = [20, 50, 100] as const;
export const DEFAULT_CUSTOMER_PAGE_SIZE: (typeof CUSTOMER_PAGE_SIZES)[number] = 20;

/**
 * The URL owns the customer list query. The loader fetches exactly what it
 * describes and the workspace renders that page without filtering, sorting,
 * or slicing it again.
 */
export type CustomersUrlState = {
  selectedId: string;
  searchQuery: string;
  filterChip: CustomerFilter;
  sortMode: CustomerSort;
  workspaceView: CustomerView;
  page: number;
  limit: number;
};

function parsePage(value: string | null) {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

function parseLimit(value: string | null) {
  const limit = Number(value);
  return (CUSTOMER_PAGE_SIZES as readonly number[]).includes(limit) ? limit : DEFAULT_CUSTOMER_PAGE_SIZE;
}

export function parseCustomersUrlState(params: URLSearchParams): CustomersUrlState {
  const filter = params.get("filter") as CustomerFilter | null;
  const sort = params.get("sort") as CustomerSort | null;
  const filterChip: CustomerFilter = filter === "vip" || filter === "conflicts" || filter === "consent" ? filter : "all";
  const sortMode: CustomerSort = sort === "spend_desc" || sort === "litres_desc" || sort === "name_asc" ? sort : "recent";
  return {
    selectedId: params.get("customer") ?? "",
    searchQuery: params.get("q") ?? "",
    filterChip,
    sortMode,
    workspaceView: params.get("view") === "table" ? "table" : "split",
    page: parsePage(params.get("page")),
    limit: parseLimit(params.get("limit")),
  };
}

export function serializeCustomersUrlState(current: URLSearchParams, state: CustomersUrlState) {
  const next = new URLSearchParams(current.toString());
  next.delete("_rsc");
  if (state.selectedId) next.set("customer", state.selectedId); else next.delete("customer");
  if (state.searchQuery) next.set("q", state.searchQuery); else next.delete("q");
  if (state.filterChip !== "all") next.set("filter", state.filterChip); else next.delete("filter");
  if (state.sortMode !== "recent") next.set("sort", state.sortMode); else next.delete("sort");
  if (state.workspaceView !== "split") next.set("view", state.workspaceView); else next.delete("view");
  if (state.page > 1) next.set("page", String(state.page)); else next.delete("page");
  if (state.limit !== DEFAULT_CUSTOMER_PAGE_SIZE) next.set("limit", String(state.limit)); else next.delete("limit");
  return next;
}

/**
 * Applies a partial change to the state encoded in `current`. Returns the new
 * params, or null when they would not change, so callers can skip a history
 * write. Unrelated params survive.
 */
export function applyCustomersUrlState(current: URLSearchParams, patch: Partial<CustomersUrlState>) {
  const next = serializeCustomersUrlState(current, { ...parseCustomersUrlState(current), ...patch });
  const comparable = new URLSearchParams(current.toString());
  comparable.delete("_rsc");
  return next.toString() === comparable.toString() ? null : next;
}
