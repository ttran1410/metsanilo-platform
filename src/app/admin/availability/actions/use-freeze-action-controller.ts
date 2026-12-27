"use client";

import { reportActionError, updateAvailability, type AvailabilityActionErrorHandler } from "./availability-admin-actions";

export function useFreezeActionController({ onError, onSuccess }: { onError: AvailabilityActionErrorHandler; onSuccess: (locked: boolean, reason: string) => void }) {
  return async function updateFreeze(row: { id: string; version: number; capacityMl: number; reservedMl: number; soldOut: boolean; businessDate: string }, reason: string) {
    const locking = !row.soldOut;
    if (!locking && row.capacityMl <= row.reservedMl) return onError("Increase capacity before reopening this date. Remaining capacity must fit at least one active package.");
    try {
      await updateAvailability({ operation: "SOLD_OUT", id: row.id, expectedVersion: row.version, manualSoldOut: locking, soldOutReason: locking ? reason : undefined });
      onSuccess(locking, reason);
    } catch (error) { reportActionError(error, onError); }
  };
}
