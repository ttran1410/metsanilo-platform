import { DomainError } from "./errors";

/** Deleting an order for good needs its number, typed again, and a reason for the audit log (#1120). */
export type OrderDeletion = { publicReference: string; reason: string };
export const DELETION_REASON_LENGTH = { min: 2, max: 500 } as const;

/** A real order that somebody ever paid stays in the sales, also after all its money was returned (ADR-0016). The server looks at the payments themselves. */
export const staysInSales = (order: { isTest: boolean; status: string; paidCents?: number; refundedCents?: number }) =>
  !order.isTest && (order.status === "REFUNDED" || (order.paidCents ?? 0) > 0 || (order.refundedCents ?? 0) > 0);
export const STAYS_IN_SALES = "It was paid, so it stays in the sales, also when the money was returned.";

export function isOrderNumber(typed: string, publicReference: string) {
  return typed.trim().toUpperCase() === publicReference.toUpperCase();
}

/** The reason as the audit log keeps it. */
export function requireDeletionReason(reason: string) {
  const text = reason.trim();
  if (text.length < DELETION_REASON_LENGTH.min || text.length > DELETION_REASON_LENGTH.max) throw new DomainError("VALIDATION_ERROR", `Give a reason of ${DELETION_REASON_LENGTH.min} to ${DELETION_REASON_LENGTH.max} characters for deleting the order.`, 422, { reason: "Write a short reason." });
  return text;
}
