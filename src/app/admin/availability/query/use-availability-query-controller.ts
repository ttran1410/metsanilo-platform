"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AvailabilityWorkspace as AvailabilityData } from "@/domain/availability";

type ViewMode = "WEEK" | "MONTH" | "TABLE";
type AvailabilityQuery = AvailabilityData;

const queryCache = new Map<string, Promise<{ ok: boolean; data?: AvailabilityQuery }>>();

export function fetchAvailabilityQuery(path: string, forceFresh = false) {
  if (forceFresh) queryCache.delete(path);
  const cached = queryCache.get(path);
  if (cached) return cached;
  const promise = fetch(path)
    .then(async (response) => {
      const body = await response.json();
      return { ok: response.ok, data: body.data as AvailabilityQuery | undefined };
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

function daysForView(viewMode: ViewMode, startDate: string) {
  if (viewMode === "WEEK") return 7;
  if (viewMode === "TABLE") return 30;
  const date = new Date(`${startDate}T12:00:00Z`);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
}

export function useAvailabilityQueryController({
  initialWorkspace,
  loadInitialFromApi,
  viewMode,
  currentStartDate,
  productFilter,
  seasonFilter,
  onError,
}: {
  initialWorkspace: AvailabilityQuery;
  loadInitialFromApi: boolean;
  viewMode: ViewMode;
  currentStartDate: string;
  productFilter: string;
  seasonFilter: string;
  onError: (message: string) => void;
}) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const requestIdRef = useRef(0);
  const initialLoadStartedRef = useRef(false);

  const fetchWorkspaceForDates = useCallback(async (start: string, days = daysForView(viewMode, start), requestedProductId = productFilter, requestedSeasonId = seasonFilter, options: { forceFresh?: boolean; showLoading?: boolean } = {}) => {
    const requestId = ++requestIdRef.current;
    setWorkspaceLoading(options.showLoading ?? true);
    try {
      const query = new URLSearchParams({
        startDate: start,
        days: days.toString(),
        productId: requestedProductId,
        ...(requestedSeasonId !== "ALL" ? { seasonId: requestedSeasonId } : {}),
      });
      const result = await fetchAvailabilityQuery(`/api/admin/availability?${query}`, options.forceFresh);
      if (requestId !== requestIdRef.current) return;
      if (result.ok && result.data) setWorkspace(result.data);
    } catch {
      if (requestId === requestIdRef.current) onError("Could not refresh availability data.");
    } finally {
      if (requestId === requestIdRef.current) setWorkspaceLoading(false);
    }
  }, [onError, productFilter, seasonFilter, viewMode]);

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
