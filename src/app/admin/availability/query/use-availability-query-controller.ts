"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AvailabilityWorkspace as AvailabilityData } from "@/domain/availability";
import { getDaysInMonth } from "@/domain/availability-calendar";

type ViewMode = "WEEK" | "MONTH" | "TABLE";
type AvailabilityQuery = AvailabilityData;

export type AvailabilityQueryResult =
  | { ok: true; data: AvailabilityQuery; correlationId?: string }
  | { ok: false; status: number; message: string; code?: string; correlationId?: string };

const queryCache = new Map<string, Promise<AvailabilityQueryResult>>();

export function invalidateAvailabilityQueries() {
  queryCache.clear();
}

export function formatAvailabilityQueryError(result: {
  message?: string;
  correlationId?: string;
  status?: number;
}) {
  const baseMessage = result.message?.trim() || (result.status
    ? `Could not refresh availability data (HTTP ${result.status}).`
    : "Could not refresh availability data.");
  return result.correlationId
    ? `${baseMessage} (Reference: ${result.correlationId})`
    : baseMessage;
}

export function fetchAvailabilityQuery(path: string, forceFresh = false): Promise<AvailabilityQueryResult> {
  if (forceFresh) queryCache.delete(path);
  const cached = queryCache.get(path);
  if (cached) return cached;
  const promise = fetch(path)
    .then(async (response): Promise<AvailabilityQueryResult> => {
      const body = await response.json().catch(() => null) as {
        data?: AvailabilityQuery;
        code?: string;
        message?: string;
        correlationId?: string;
      } | null;
      const correlationId = body?.correlationId ?? response.headers.get("x-correlation-id") ?? undefined;
      if (!response.ok || !body?.data) {
        return {
          ok: false,
          status: response.status,
          code: body?.code,
          message: body?.message ?? (response.ok
            ? "Could not refresh availability data."
            : `Could not refresh availability data (HTTP ${response.status}).`),
          correlationId,
        };
      }
      return {
        ok: true,
        data: body.data,
        correlationId,
      };
    });
  queryCache.set(path, promise);
  void promise.then(
    () => {
      if (queryCache.get(path) === promise) queryCache.delete(path);
    },
    () => {
      if (queryCache.get(path) === promise) queryCache.delete(path);
    },
  );
  return promise;
}

export function resolveNextAvailabilityFilter(
  current: { productId: string; seasonId: string },
  change: { type: "PRODUCT"; productId: string } | { type: "SEASON"; seasonId: string },
): { productId: string; seasonId: string } {
  if (change.type === "PRODUCT") {
    return { productId: change.productId, seasonId: "ALL" };
  }
  return { productId: current.productId, seasonId: change.seasonId };
}

export function createAvailabilityFilterHandlers({
  currentStartDate,
  productFilter,
  seasonFilter,
  setTablePage,
  setProductFilter,
  setSeasonFilter,
  setSharedSeasonFilter,
  fetchWorkspaceForDates,
}: {
  currentStartDate: string;
  productFilter: string;
  seasonFilter: string;
  setTablePage: (page: number) => void;
  setProductFilter: (productId: string) => void;
  setSeasonFilter: (seasonId: string) => void;
  setSharedSeasonFilter: (sharedSeasonId: string) => void;
  fetchWorkspaceForDates: (
    start: string,
    days?: number,
    requestedProductId?: string,
    requestedSeasonId?: string,
    options?: { sharedSeasonId?: string },
  ) => Promise<void> | void;
}) {
  return {
    handleProductFilterChange(productId: string) {
      const nextFilter = resolveNextAvailabilityFilter(
        { productId: productFilter, seasonId: seasonFilter },
        { type: "PRODUCT", productId },
      );
      setTablePage(1);
      setProductFilter(nextFilter.productId);
      setSeasonFilter(nextFilter.seasonId);
      void fetchWorkspaceForDates(currentStartDate, undefined, nextFilter.productId, nextFilter.seasonId);
    },
    handleSeasonFilterChange(seasonId: string) {
      const nextFilter = resolveNextAvailabilityFilter(
        { productId: productFilter, seasonId: seasonFilter },
        { type: "SEASON", seasonId },
      );
      setTablePage(1);
      setSeasonFilter(nextFilter.seasonId);
      void fetchWorkspaceForDates(currentStartDate, undefined, nextFilter.productId, nextFilter.seasonId);
    },
    /** A shared season spans every product, so it survives product changes (#482). */
    handleSharedSeasonFilterChange(sharedSeasonId: string) {
      setTablePage(1);
      setSharedSeasonFilter(sharedSeasonId);
      void fetchWorkspaceForDates(currentStartDate, undefined, productFilter, seasonFilter, { sharedSeasonId });
    },
  };
}

export async function loadAvailabilityWorkspace({
  start,
  days,
  productId,
  seasonId,
  sharedSeasonId = "ALL",
  forceFresh = false,
  showLoading = true,
  isCurrentRequest,
  onLoadingChange,
  onSuccess,
  onError,
}: {
  start: string;
  days: number;
  productId: string;
  seasonId: string;
  sharedSeasonId?: string;
  forceFresh?: boolean;
  showLoading?: boolean;
  isCurrentRequest: () => boolean;
  onLoadingChange: (loading: boolean) => void;
  onSuccess: (workspace: AvailabilityQuery) => void;
  onError: (message: string) => void;
}) {
  onLoadingChange(showLoading);
  try {
    const query = new URLSearchParams({
      startDate: start,
      days: days.toString(),
      productId,
      ...(seasonId !== "ALL" ? { seasonId } : {}),
      ...(sharedSeasonId !== "ALL" ? { sharedSeasonId } : {}),
    });
    const result = await fetchAvailabilityQuery(`/api/admin/availability?${query}`, forceFresh);
    if (!isCurrentRequest()) return;
    if (result.ok) {
      onSuccess(result.data);
      return;
    }
    onError(formatAvailabilityQueryError(result));
  } catch {
    if (isCurrentRequest()) onError("Could not refresh availability data.");
  } finally {
    if (isCurrentRequest()) onLoadingChange(false);
  }
}

export function daysForView(viewMode: ViewMode, startDate: string) {
  if (viewMode === "WEEK") return 7;
  if (viewMode === "TABLE") return 30;
  return getDaysInMonth(startDate);
}

export function clampTablePage(page: number, totalRows: number, limit: number): number {
  const safeLimit = Math.max(1, limit);
  const totalPages = Math.max(1, Math.ceil(totalRows / safeLimit));
  return Math.min(Math.max(1, page), totalPages);
}

export function useAvailabilityQueryController({
  initialWorkspace,
  loadInitialFromApi,
  viewMode,
  currentStartDate,
  productFilter,
  seasonFilter,
  sharedSeasonFilter = "ALL",
  onError,
}: {
  initialWorkspace: AvailabilityQuery;
  loadInitialFromApi: boolean;
  viewMode: ViewMode;
  currentStartDate: string;
  productFilter: string;
  seasonFilter: string;
  sharedSeasonFilter?: string;
  onError: (message: string) => void;
}) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const requestIdRef = useRef(0);
  const initialLoadStartedRef = useRef(false);

  const fetchWorkspaceForDates = useCallback(async (start: string, days = daysForView(viewMode, start), requestedProductId = productFilter, requestedSeasonId = seasonFilter, options: { forceFresh?: boolean; showLoading?: boolean; sharedSeasonId?: string } = {}) => {
    const requestId = ++requestIdRef.current;
    await loadAvailabilityWorkspace({
      start,
      days,
      productId: requestedProductId,
      seasonId: requestedSeasonId,
      sharedSeasonId: options.sharedSeasonId ?? sharedSeasonFilter,
      forceFresh: options.forceFresh,
      showLoading: options.showLoading,
      isCurrentRequest: () => requestId === requestIdRef.current,
      onLoadingChange: setWorkspaceLoading,
      onSuccess: setWorkspace,
      onError,
    });
  }, [onError, productFilter, seasonFilter, sharedSeasonFilter, viewMode]);

  const refreshWorkspaceForDates = useCallback((
    start: string,
    days = daysForView(viewMode, start),
    requestedProductId = productFilter,
    requestedSeasonId = seasonFilter,
  ) => fetchWorkspaceForDates(start, days, requestedProductId, requestedSeasonId, { forceFresh: true, showLoading: false }), [
    fetchWorkspaceForDates,
    productFilter,
    seasonFilter,
    viewMode,
  ]);

  useEffect(() => {
    if (!loadInitialFromApi || initialLoadStartedRef.current) return;
    initialLoadStartedRef.current = true;
    queueMicrotask(() => void fetchWorkspaceForDates(currentStartDate));
  }, [currentStartDate, fetchWorkspaceForDates, loadInitialFromApi]);

  return { workspace, workspaceLoading, fetchWorkspaceForDates, refreshWorkspaceForDates };
}
