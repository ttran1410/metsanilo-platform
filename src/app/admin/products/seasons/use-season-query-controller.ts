"use client";

import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { AdminProductSeason as SeasonItem } from "../types/season";
import { loadSeasonList, loadSeasonSummary, type SeasonSummary } from "./season-query";

export function useSeasonQueryController({
  productId,
  selectedSeasonId,
  setSeasons,
  setSummary,
  setSummaryLoading,
}: {
  productId?: string;
  selectedSeasonId: string | null;
  setSeasons: Dispatch<SetStateAction<SeasonItem[]>>;
  setSummary: Dispatch<SetStateAction<SeasonSummary | null>>;
  setSummaryLoading: (loading: boolean) => void;
}) {
  const [seasonsLoading, setSeasonsLoading] = useState(false);
  const [seasonsError, setSeasonsError] = useState<string | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [seasonsVersion, setSeasonsVersion] = useState(0);
  const [summaryVersion, setSummaryVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      if (!productId) {
        setSeasonsLoading(false);
        setSeasonsError(null);
        return;
      }
      setSeasonsLoading(true);
      setSeasonsError(null);
      void loadSeasonList({
        productId,
        signal: controller.signal,
        isCurrentRequest: () => !controller.signal.aborted,
        onSuccess: setSeasons,
        onError: setSeasonsError,
      }).finally(() => {
        if (!controller.signal.aborted) setSeasonsLoading(false);
      });
    });
    return () => controller.abort();
  }, [productId, seasonsVersion, setSeasons]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      if (!productId || !selectedSeasonId) {
        setSummaryError(null);
        setSummaryLoading(false);
        return;
      }
      setSummaryLoading(true);
      setSummaryError(null);
      void loadSeasonSummary({
        productId,
        seasonId: selectedSeasonId,
        signal: controller.signal,
        isCurrentRequest: () => !controller.signal.aborted,
        onSuccess: setSummary,
        onError: setSummaryError,
      }).finally(() => {
        if (!controller.signal.aborted) setSummaryLoading(false);
      });
    });
    return () => controller.abort();
  }, [productId, selectedSeasonId, setSummary, setSummaryLoading, summaryVersion]);

  const retrySeasons = useCallback(() => setSeasonsVersion((version) => version + 1), []);
  const retrySummary = useCallback(() => setSummaryVersion((version) => version + 1), []);

  return { seasonsLoading, seasonsError, summaryError, retrySeasons, retrySummary };
}
