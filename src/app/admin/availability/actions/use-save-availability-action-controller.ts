"use client";

import { reportActionError, updateAvailability, type AvailabilityActionErrorHandler } from "./availability-admin-actions";

export function useSaveAvailabilityActionController({ onError, onSuccess }: { onError: AvailabilityActionErrorHandler; onSuccess: () => void }) {
  return async function save(input: { id: string; version: number; capacityMl: number }) {
    try {
      await updateAvailability({ operation: "CAPACITY", id: input.id, expectedVersion: input.version, capacityMl: input.capacityMl });
      onSuccess();
    } catch (error) { reportActionError(error, onError); }
  };
}
