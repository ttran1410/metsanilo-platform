import type { AdminProductSeason as SeasonItem } from "../types/season";
import {
  fetchAdminQuery,
  loadAdminQuery,
  type AdminQueryResult,
} from "../../shared/admin-query-result";

export type SeasonSummary = {
  availabilityDays: number;
  plannedVolumeMl: number;
  reservedVolumeMl: number;
  remainingVolumeMl: number;
  /** Null when the viewer may not read orders. */
  orderCount: number | null;
  orderedVolumeMl: number | null;
};

export type SeasonListQueryResult = AdminQueryResult<SeasonItem[]>;
export type SeasonSummaryQueryResult = AdminQueryResult<SeasonSummary>;

const summaryMetricKeys = [
  "availabilityDays",
  "plannedVolumeMl",
  "reservedVolumeMl",
  "remainingVolumeMl",
] as const;
const orderMetricKeys = ["orderCount", "orderedVolumeMl"] as const;

export function readSeasonListData(data: unknown): SeasonItem[] | null {
  return Array.isArray(data) ? (data as SeasonItem[]) : null;
}

export function readSeasonSummaryData(data: unknown): SeasonSummary | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (!summaryMetricKeys.every((key) => typeof record[key] === "number")) return null;
  if (!orderMetricKeys.every((key) => typeof record[key] === "number" || record[key] === null)) return null;
  return {
    availabilityDays: record.availabilityDays as number,
    plannedVolumeMl: record.plannedVolumeMl as number,
    reservedVolumeMl: record.reservedVolumeMl as number,
    remainingVolumeMl: record.remainingVolumeMl as number,
    orderCount: record.orderCount as number | null,
    orderedVolumeMl: record.orderedVolumeMl as number | null,
  };
}

export function fetchSeasonList(productId: string, signal?: AbortSignal) {
  return fetchAdminQuery({
    path: `/api/admin/products/${encodeURIComponent(productId)}/seasons`,
    scope: "product-seasons",
    fallbackMessage: "Could not load harvest seasons",
    signal,
    readData: readSeasonListData,
  });
}

export function fetchSeasonSummary(productId: string, seasonId: string, signal?: AbortSignal) {
  return fetchAdminQuery({
    path: `/api/admin/products/${encodeURIComponent(productId)}/seasons/${encodeURIComponent(seasonId)}`,
    scope: "season-summary",
    fallbackMessage: "Could not load season metrics",
    signal,
    readData: readSeasonSummaryData,
  });
}

export function loadSeasonList({
  productId,
  signal,
  isCurrentRequest,
  onSuccess,
  onError,
}: {
  productId: string;
  signal?: AbortSignal;
  isCurrentRequest: () => boolean;
  onSuccess: (seasons: SeasonItem[]) => void;
  onError: (message: string) => void;
}) {
  return loadAdminQuery({
    path: `/api/admin/products/${encodeURIComponent(productId)}/seasons`,
    scope: "product-seasons",
    fallbackMessage: "Could not load harvest seasons",
    signal,
    readData: readSeasonListData,
    isCurrentRequest,
    onSuccess,
    onError,
  });
}

export function loadSeasonSummary({
  productId,
  seasonId,
  signal,
  isCurrentRequest,
  onSuccess,
  onError,
}: {
  productId: string;
  seasonId: string;
  signal?: AbortSignal;
  isCurrentRequest: () => boolean;
  onSuccess: (summary: SeasonSummary) => void;
  onError: (message: string) => void;
}) {
  return loadAdminQuery({
    path: `/api/admin/products/${encodeURIComponent(productId)}/seasons/${encodeURIComponent(seasonId)}`,
    scope: "season-summary",
    fallbackMessage: "Could not load season metrics",
    signal,
    readData: readSeasonSummaryData,
    isCurrentRequest,
    onSuccess,
    onError,
  });
}
