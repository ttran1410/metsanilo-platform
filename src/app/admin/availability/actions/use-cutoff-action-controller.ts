"use client";

import { updateAvailability } from "./availability-admin-actions";

export function useCutoffActionController({ onError, onSuccess }: { onError: (message: string) => void; onSuccess: (value: "OPEN" | "CLOSED" | null) => void }) {
  return async function updateCutoff(row: { id: string; version: number }, value: "OPEN" | "CLOSED" | null) {
    try {
      await updateAvailability({ operation: "CUTOFF", id: row.id, expectedVersion: row.version, cutoffOverride: value });
      onSuccess(value);
    } catch (error) { onError(error instanceof Error ? error.message : "An unexpected network error occurred."); }
  };
}
