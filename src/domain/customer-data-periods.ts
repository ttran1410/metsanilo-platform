import type { customers } from "@/db/schema";
import { addCalendarMonths, dateKeyInTimezone } from "@/lib/format";
import { isClosedOrderStatus } from "./order-transitions";

/** How long customer data stays (ADR-0018). Settings shows these numbers, so they must be the ones the code uses. */
export const PROFILE_KEPT_MONTHS = 24;
export const CONTACT_CONFIRMATION_MONTHS = 12;
/** How long before the end staff are asked whether to keep the customer (#1225). */
export const DATA_END_WARNING_MONTHS = 3;
/** How long the website chat keeps its daily counts, and the questions it did not understand, counted from the first time (#1199). */
export const CHAT_COUNTS_KEPT_MONTHS = 15;
export const CHAT_QUESTIONS_KEPT_DAYS = 30;

export type CustomerDataEnd = {
  /** The last day the data is kept, by the shop's date. */
  on: string;
  because: "ORDER" | "MESSAGE" | "ADDED" | "CONTACT" | "HOLD";
  /** The day `on` is counted from. A hold has none. */
  from: string | null;
};
type KeptCustomer = Pick<typeof customers.$inferSelect, "createdAt" | "contactConfirmedAt" | "contactConfirmationExpiresAt" | "retentionHoldUntil">;
/** What the customer did outside orders (#1201). */
export type CustomerActivity = {
  /** The last customer message, reply or written-down call in a conversation linked to the customer. */
  lastMessageAt: string | null;
  /** Whether one of the customer's numbers has an active place in line. */
  waiting: boolean;
};

/**
 * Until when a customer's personal data is kept, and why: the latest day counts (#1224). Null while an order is open or a
 * place in line is active. An order counts by its planned day, however it ended, so nothing that is done to it later
 * moves the end. The last message counts like an order (#1201).
 */
export function customerDataEnd(customer: KeptCustomer, orders: Array<{ status: string; fulfillmentDate: string }>, timezone: string, activity: CustomerActivity): CustomerDataEnd | null {
  if (activity.waiting || orders.some(({ status }) => !isClosedOrderStatus(status))) return null;
  const lastOrder = orders.map(({ fulfillmentDate }) => fulfillmentDate).sort().at(-1);
  const lastMessage = activity.lastMessageAt && dateKeyInTimezone(timezone, activity.lastMessageAt);
  const [from, because] = lastMessage && lastMessage > (lastOrder ?? "") ? [lastMessage, "MESSAGE" as const]
    : lastOrder ? [lastOrder, "ORDER" as const] : [dateKeyInTimezone(timezone, customer.createdAt), "ADDED" as const];
  const ends: CustomerDataEnd[] = [{ on: addCalendarMonths(from, PROFILE_KEPT_MONTHS), because, from }];
  const { contactConfirmedAt, contactConfirmationExpiresAt, retentionHoldUntil } = customer;
  if (contactConfirmationExpiresAt) ends.push({ on: dateKeyInTimezone(timezone, contactConfirmationExpiresAt), because: "CONTACT", from: contactConfirmedAt && dateKeyInTimezone(timezone, contactConfirmedAt) });
  // Staff chose a day. The time saved with it does not count (#1157).
  if (retentionHoldUntil) ends.push({ on: retentionHoldUntil.slice(0, 10), because: "HOLD", from: null });
  return ends.reduce((latest, end) => end.on > latest.on ? end : latest);
}

/** Whether staff should decide now: from the same day three months before the end, and as long as nobody decided. */
export const dataEndsSoon = ({ on }: CustomerDataEnd, today: string) => today >= addCalendarMonths(on, -DATA_END_WARNING_MONTHS);
