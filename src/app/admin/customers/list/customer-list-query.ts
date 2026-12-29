import type { CustomerRow } from "../types/customer-row";
import { parseCustomersUrlState } from "../url-state";
import {
  fetchAdminQuery,
  formatAdminQueryError,
  loadAdminQuery,
  type AdminQueryFailure,
  type AdminQueryResult,
} from "../../shared/admin-query-result";

/** Shop-wide counts, independent of the current search, filter, and page. */
export type CustomerListSummary = {
  totalCustomers: number;
  vipCount: number;
  regularCount: number;
  duplicateCount: number;
  totalLitres: number;
  consentCount: number;
};

/** One server page of the customer list plus the metadata that describes it. */
export type CustomerListData = {
  items: CustomerRow[];
  /** Customers matching the search and filter across every page. */
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary?: CustomerListSummary;
};

export type CustomerListQueryResult = AdminQueryResult<CustomerListData>;

const CUSTOMER_LIST_SCOPE = "customers-list";
const CUSTOMER_LIST_FALLBACK_MESSAGE = "Could not load customers";

/**
 * Builds the API request for the list query the URL describes. Values are
 * normalized the same way the workspace reads them, and the page size is
 * always sent so the server and the workspace agree on page boundaries.
 */
export function customerListPath(searchParams: URLSearchParams | { toString(): string }) {
  const state = parseCustomersUrlState(new URLSearchParams(searchParams.toString()));
  const params = new URLSearchParams();
  if (state.searchQuery) params.set("q", state.searchQuery);
  if (state.filterChip !== "all") params.set("view", state.filterChip === "conflicts" ? "duplicates" : state.filterChip);
  if (state.sortMode !== "recent") params.set("sort", state.sortMode);
  if (state.page > 1) params.set("page", String(state.page));
  params.set("limit", String(state.limit));
  return `/api/admin/customers?${params.toString()}`;
}

export function isCustomerListSummary(value: unknown): value is CustomerListSummary {
  if (!value || typeof value !== "object") return false;
  const summary = value as Record<string, unknown>;
  return ["totalCustomers", "vipCount", "regularCount", "duplicateCount", "totalLitres", "consentCount"].every(
    (key) => typeof summary[key] === "number" && Number.isFinite(summary[key]),
  );
}

function readCount(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : fallback;
}

export function readCustomerListData(data: unknown): CustomerListData | null {
  const record: Record<string, unknown> | null = Array.isArray(data)
    ? { items: data }
    : data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  if (!record || !Array.isArray(record.items)) return null;

  // A bare array (legacy shape) is the whole result: one page holding every row.
  const items = record.items as CustomerRow[];
  const limit = Math.max(1, readCount(record.limit, items.length));
  const total = readCount(record.total, items.length);
  return {
    items,
    total,
    page: Math.max(1, readCount(record.page, 1)),
    limit,
    totalPages: Math.max(1, readCount(record.totalPages, Math.ceil(total / limit))),
    summary: isCustomerListSummary(record.summary) ? record.summary : undefined,
  };
}

export function formatCustomerListError(failure: AdminQueryFailure) {
  return formatAdminQueryError(failure, CUSTOMER_LIST_FALLBACK_MESSAGE);
}

export function fetchCustomerList(path: string, signal?: AbortSignal) {
  return fetchAdminQuery({
    path,
    scope: CUSTOMER_LIST_SCOPE,
    fallbackMessage: CUSTOMER_LIST_FALLBACK_MESSAGE,
    signal,
    readData: readCustomerListData,
  });
}

export function loadCustomerList({
  path,
  signal,
  isCurrentRequest,
  onSuccess,
  onError,
}: {
  path: string;
  signal?: AbortSignal;
  isCurrentRequest: () => boolean;
  onSuccess: (data: CustomerListData) => void;
  onError: (message: string) => void;
}) {
  return loadAdminQuery({
    path,
    scope: CUSTOMER_LIST_SCOPE,
    fallbackMessage: CUSTOMER_LIST_FALLBACK_MESSAGE,
    signal,
    readData: readCustomerListData,
    isCurrentRequest,
    onSuccess,
    onError,
  });
}
