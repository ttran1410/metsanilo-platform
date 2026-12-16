"use client";

import { updateAvailability } from "./availability-admin-actions";

export function useSaveAvailabilityActionController({ onError, onSuccess }: { onError: (message: string) => void; onSuccess: () => void }) {
  return async function save(input: { id: string; version: number; capacityMl: number }) {
    try {
      await updateAvailability({ operation: "CAPACITY", id: input.id, expectedVersion: input.version, capacityMl: input.capacityMl });
      onSuccess();
    } catch (error) { onError(error instanceof Error ? error.message : "An unexpected network error occurred."); }
  };
}
