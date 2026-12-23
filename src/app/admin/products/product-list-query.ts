import type { ProductRow } from "./products-workspace";
import {
  fetchAdminQuery,
  loadAdminQuery,
  type AdminQueryResult,
} from "../shared/admin-query-result";

export type ProductStatusCounts = {
  total: number;
  inSeason: number;
  paused: number;
  upcoming: number;
  noHarvest: number;
  archived: number;
};

export type ProductListData = {
  products: ProductRow[];
  total: number;
  statusCounts: ProductStatusCounts | null;
};

export type ProductListQueryResult = AdminQueryResult<ProductListData>;

export function isProductStatusCounts(value: unknown): value is ProductStatusCounts {
  if (!value || typeof value !== "object") return false;
  const counts = value as Record<string, unknown>;
  return ["total", "inSeason", "paused", "upcoming", "noHarvest", "archived"].every(
    (key) => Number.isInteger(counts[key]) && Number(counts[key]) >= 0,
  );
}

export function readProductListData(data: unknown): ProductListData | null {
  if (Array.isArray(data)) {
    return { products: data as ProductRow[], total: data.length, statusCounts: null };
  }
  if (!data || typeof data !== "object") return null;

  const record = data as Record<string, unknown>;
  const products = Array.isArray(record.items)
    ? (record.items as ProductRow[])
    : Array.isArray(record.products)
      ? (record.products as ProductRow[])
      : null;
  if (!products) return null;

  return {
    products,
    total: Number.isInteger(record.total) ? Number(record.total) : products.length,
    statusCounts: isProductStatusCounts(record.statusCounts) ? record.statusCounts : null,
  };
}

export function fetchProductList(path: string, signal?: AbortSignal) {
  return fetchAdminQuery({
    path,
    scope: "products-list",
    fallbackMessage: "Could not load products",
    signal,
    readData: readProductListData,
  });
}

export function loadProductList({
  path,
  signal,
  isCurrentRequest,
  onSuccess,
  onError,
}: {
  path: string;
  signal?: AbortSignal;
  isCurrentRequest: () => boolean;
  onSuccess: (data: ProductListData) => void;
  onError: (message: string) => void;
}) {
  return loadAdminQuery({
    path,
    scope: "products-list",
    fallbackMessage: "Could not load products",
    signal,
    readData: readProductListData,
    isCurrentRequest,
    onSuccess,
    onError,
  });
}
