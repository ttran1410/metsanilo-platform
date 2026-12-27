"use client";

import { reportActionError, updateAvailability, type AvailabilityActionErrorHandler } from "./availability-admin-actions";

export function useCutoffActionController({ onError, onSuccess }: { onError: AvailabilityActionErrorHandler; onSuccess: (value: "OPEN" | "CLOSED" | null) => void }) {
  return async function updateCutoff(row: { id: string; version: number }, value: "OPEN" | "CLOSED" | null) {
    try {
      await updateAvailability({ operation: "CUTOFF", id: row.id, expectedVersion: row.version, cutoffOverride: value });
      onSuccess(value);
    } catch (error) { reportActionError(error, onError); }
  };
}
