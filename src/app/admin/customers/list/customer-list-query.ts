import type { CustomerRow } from "../types/customer-row";
import {
  fetchAdminQuery,
  formatAdminQueryError,
  loadAdminQuery,
  type AdminQueryFailure,
  type AdminQueryResult,
} from "../../shared/admin-query-result";

export type CustomerListSummary = {
  totalCustomers: number;
  vipCount: number;
  totalLitres: number;
  consentCount: number;
};

export type CustomerListData = {
  items: CustomerRow[];
  summary?: CustomerListSummary;
};

export type CustomerListQueryResult = AdminQueryResult<CustomerListData>;

const CUSTOMER_LIST_SCOPE = "customers-list";
const CUSTOMER_LIST_FALLBACK_MESSAGE = "Could not load customers";
const FORWARDED_LIST_PARAMS = ["q", "filter", "sort", "page", "limit"] as const;

export function customerListPath(searchParams: { get(key: string): string | null }) {
  const params = new URLSearchParams();
  for (const key of FORWARDED_LIST_PARAMS) {
    const value = searchParams.get(key);
    if (value) params.set(key, value);
  }
  return `/api/admin/customers?${params.toString()}`;
}

export function isCustomerListSummary(value: unknown): value is CustomerListSummary {
  if (!value || typeof value !== "object") return false;
  const summary = value as Record<string, unknown>;
  return ["totalCustomers", "vipCount", "totalLitres", "consentCount"].every(
    (key) => typeof summary[key] === "number" && Number.isFinite(summary[key]),
  );
}

export function readCustomerListData(data: unknown): CustomerListData | null {
  if (Array.isArray(data)) return { items: data as CustomerRow[] };
  if (!data || typeof data !== "object") return null;

  const record = data as Record<string, unknown>;
  if (!Array.isArray(record.items)) return null;

  return {
    items: record.items as CustomerRow[],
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
