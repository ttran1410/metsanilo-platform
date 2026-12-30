import type { customers } from "@/db/schema";
import { addCalendarMonths, dateKeyInTimezone } from "@/lib/format";
import { isClosedOrderStatus } from "./order-transitions";

/** How long customer data stays (ADR-0018). Settings shows these numbers, so they must be the ones the code uses. */
export const PROFILE_KEPT_MONTHS = 24;
export const CONTACT_CONFIRMATION_MONTHS = 12;

export type CustomerDataEnd = {
  /** The last day the data is kept, by the shop's date. */
  on: string;
  because: "ORDER" | "ADDED" | "CONTACT" | "HOLD";
  /** The day `on` is counted from. A hold has none. */
  from: string | null;
};
type KeptCustomer = Pick<typeof customers.$inferSelect, "createdAt" | "contactConfirmedAt" | "contactConfirmationExpiresAt" | "retentionHoldUntil">;

/**
 * Until when a customer's personal data is kept, and why: the latest day counts (#1224). Null while an order is open.
 * An order counts by its planned day, however it ended, so nothing that is done to it later moves the end.
 */
export function customerDataEnd(customer: KeptCustomer, orders: Array<{ status: string; fulfillmentDate: string }>, timezone: string): CustomerDataEnd | null {
  if (orders.some(({ status }) => !isClosedOrderStatus(status))) return null;
  const lastOrder = orders.map(({ fulfillmentDate }) => fulfillmentDate).sort().at(-1);
  const from = lastOrder ?? dateKeyInTimezone(timezone, customer.createdAt);
  const ends: CustomerDataEnd[] = [{ on: addCalendarMonths(from, PROFILE_KEPT_MONTHS), because: lastOrder ? "ORDER" : "ADDED", from }];
  const { contactConfirmedAt, contactConfirmationExpiresAt, retentionHoldUntil } = customer;
  if (contactConfirmationExpiresAt) ends.push({ on: dateKeyInTimezone(timezone, contactConfirmationExpiresAt), because: "CONTACT", from: contactConfirmedAt && dateKeyInTimezone(timezone, contactConfirmedAt) });
  // Staff chose a day. The time saved with it does not count (#1157).
  if (retentionHoldUntil) ends.push({ on: retentionHoldUntil.slice(0, 10), because: "HOLD", from: null });
  return ends.reduce((latest, end) => end.on > latest.on ? end : latest);
}
