import { DomainError } from "./errors";

/** Deleting an order for good needs its number, typed again, and a reason for the audit log (#1120). */
export type OrderDeletion = { publicReference: string; reason: string };
export const DELETION_REASON_LENGTH = { min: 2, max: 500 } as const;

export function isOrderNumber(typed: string, publicReference: string) {
  return typed.trim().toUpperCase() === publicReference.toUpperCase();
}

/** The reason as the audit log keeps it. */
export function requireDeletionReason(reason: string) {
  const text = reason.trim();
  if (text.length < DELETION_REASON_LENGTH.min || text.length > DELETION_REASON_LENGTH.max) throw new DomainError("VALIDATION_ERROR", `Give a reason of ${DELETION_REASON_LENGTH.min} to ${DELETION_REASON_LENGTH.max} characters for deleting the order.`, 422, { reason: "Write a short reason." });
  return text;
}
