import { dateKeyInTimezone, instantInTimezone, subtractCalendarDays } from "@/lib/format";
import { isCapacityReleasingStatus } from "./order-transitions";

/**
 * Refund window (#654): refunds need no override until the end of day N in Helsinki time,
 * where day 0 is the Helsinki calendar day of `orders.completedAt`. Shared by `recordRefund` and the order detail.
 */
export const REFUND_WINDOW_TIMEZONE = "Europe/Helsinki";

/** The shop setting's choices; 0 is off (no limit). */
export const REFUND_WINDOW_DAYS = [0, 1, 3, 7] as const;

export function isRefundWindowDays(value: unknown): boolean {
  return (REFUND_WINDOW_DAYS as readonly unknown[]).includes(value);
}

/** The window limits only completed orders; money held on an order that ended without a handover can go back at any time (#716). */
export function refundWindowDaysFor(status: string, shopWindowDays: number): number {
  return isCapacityReleasingStatus(status) ? 0 : shopWindowDays;
}

/**
 * When the window closes (exclusive): the start of Helsinki day `completedDay + windowDays + 1`.
 * Null when the window is off or `completedAt` is missing or unreadable.
 */
export function refundWindowClosesAt(completedAt: string | null | undefined, windowDays: number): Date | null {
  if (windowDays <= 0 || !completedAt) return null;
  const completed = new Date(completedAt);
  if (Number.isNaN(completed.getTime())) return null;
  const completedDay = dateKeyInTimezone(REFUND_WINDOW_TIMEZONE, completed);
  return instantInTimezone(subtractCalendarDays(completedDay, -(windowDays + 1)), "00:00", REFUND_WINDOW_TIMEZONE);
}

/** Off means no limit. A refundable order without a readable `completedAt` counts as outside the window. */
export function isWithinRefundWindow(completedAt: string | null | undefined, windowDays: number, now: Date): boolean {
  if (windowDays <= 0) return true;
  const closesAt = refundWindowClosesAt(completedAt, windowDays);
  return closesAt !== null && now.getTime() < closesAt.getTime();
}
