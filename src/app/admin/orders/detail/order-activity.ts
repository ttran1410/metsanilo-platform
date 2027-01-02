import type { WaitingAnswer } from "@/domain/order-customer-identity-review";
import { ORDER_STATUSES, WHY_CANCEL, type OrderStatus } from "@/domain/order-transitions";
import { CHANNELS } from "../../customers/[id]/customer-activity";
import { orderDay, orderLitres, orderMoney, orderStatusLabel } from "../list/order-presentation";
import { methodName } from "./payment-method-names";

/** One audit entry of an order in words: what happened, and each old and new value. */
export type OrderActivity = { title: string; lines: string[] };
export type OrderActivityEntry = { action: string; actor: string; detailsJson: string };

/** What a move to each status says, also about the end of an order. */
export const ORDER_MOVED: Record<OrderStatus, string> = {
  NEW: "Set back to new", CONFIRMED: "Confirmed the order", PICKING: "Started picking", READY: "Marked ready", OUT_FOR_DELIVERY: "Sent out for delivery",
  PICKED_UP: "Handed over", DELIVERED: "Delivered", CUSTOMER_DECLINED: "Customer declined the order", CANCELLED: "Cancelled by the shop", CANCELLED_BY_CUSTOMER: "Cancelled by the customer",
  REJECTED: "Rejected at handover", NO_SHOW: "Customer did not come", REFUNDED: "Refunded",
};
export const DELIVERY_PROBLEMS = {
  CUSTOMER_UNAVAILABLE: "Customer not available", ADDRESS_ISSUE: "Problem with the address", DELIVERY_DELAYED: "Delivery is late", DELIVERY_FAILED: "Delivery failed", RESCHEDULED: "Moved to another day",
} as const;

/** Who a website order is for (#1177). Entries from before it have a reason instead. */
const ANSWERS = {
  CUSTOMER: "The saved customer", SHARED: "Somebody else, who shares the contact details of the saved customer", NEW_OWNER: "A new customer, who took over the contact details", NEW_CUSTOMER: "A new customer",
} satisfies Record<WaitingAnswer["answer"], string>;

type Values = Record<string, unknown>;
const record = (value: unknown): Values => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Values : {};
const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
const isStatus = (value: unknown): value is OrderStatus => (ORDER_STATUSES as readonly unknown[]).includes(value);
const cents = (value: unknown) => typeof value === "number" ? orderMoney(value) : value === null ? "not set" : undefined;
const litres = (value: unknown) => typeof value === "number" ? orderLitres(value) : undefined;
const plain = (value: unknown) => typeof value === "string" || typeof value === "number" ? String(value) : undefined;
const day = (value: unknown) => text(value) ? orderDay(String(value), { names: false }) : undefined;

/** Empty when nothing changed, or when the entry does not say: older entries, and amounts without payment access. */
function changed(label: string, before: string | undefined, after: string | undefined) {
  return before === undefined || after === undefined || before === after ? [] : [`${label}: from ${before} to ${after}`];
}
const reasonLine = (details: Values) => text(details.reason) ? [`Reason: ${text(details.reason)}`] : [];

const contactLine = (details: Values) => text(details.contactChannel) ? [`How the customer was contacted: ${CHANNELS[String(details.contactChannel)] ?? String(details.contactChannel)}`] : [];

export function describeActivity({ action, actor, detailsJson }: OrderActivityEntry, customerNames: Record<string, string> = {}): OrderActivity {
  let details: Values = {};
  try { details = record(JSON.parse(detailsJson)); } catch { /* The title still says what happened. */ }
  switch (action) {
    case "order.created": return { title: actor === "public" ? "Ordered in the web shop" : "Added the order", lines: [...(details.isTest === true ? ["Marked as a test order"] : []), ...(details.wantsOffers === true ? ["Ticked the box for offers"] : []), ...changed("Price of the berries", cents(details.catalogItemSubtotalCents), cents(details.itemSubtotalCents)), ...(text(details.adjustmentReason) ? [`Reason: ${text(details.adjustmentReason)}`] : [])] };
    case "order.historical_created": return { title: "Added as a past order", lines: reasonLine(details) };
    case "order.status_changed": {
      const { from, to } = details;
      if (!isStatus(to)) return { title: "Changed the status", lines: reasonLine(details) };
      return { title: `${ORDER_MOVED[to]}${details.handedOverUnpaid === true ? " without payment" : ""}`, lines: [...(isStatus(from) ? changed("Status", orderStatusLabel(from), orderStatusLabel(to)) : []), ...contactLine(details), ...reasonLine(details)] };
    }
    case "order.updated": {
      const before = record(details.before); const after = record(details.after);
      const method = (value: unknown) => value === "PICKUP" ? "pickup" : value === "DELIVERY" ? "delivery" : undefined;
      const language = (value: unknown) => value === "fi" ? "Finnish" : value === "en" ? "English" : undefined;
      const lines = [
        ...changed("Berries", plain(before.productNameEn), plain(after.productNameEn)),
        ...changed("Package", plain(before.packageLabelEn), plain(after.packageLabelEn)),
        ...changed("Quantity", plain(before.quantity), plain(after.quantity)),
        ...changed("Volume", litres(before.volumeMl), litres(after.volumeMl)),
        ...changed("Day", day(before.fulfillmentDate), day(after.fulfillmentDate)),
        ...changed("Handover", method(before.fulfillmentMethod), method(after.fulfillmentMethod)),
        ...changed("Language", language(before.locale), language(after.locale)),
        ...changed("Price of the berries", cents(before.itemSubtotalCents), cents(after.itemSubtotalCents)),
        ...changed("Delivery fee", cents(before.deliveryFeeCents), cents(after.deliveryFeeCents)),
      ];
      // Entries from before #946 have no names.
      if (before.productNameEn === undefined && before.productId !== after.productId) lines.unshift("The berries changed");
      else if (before.packageLabelEn === undefined && before.packageId !== after.packageId) lines.unshift("The package changed");
      return { title: "Changed the order", lines: [...(lines.length ? lines : ["Customer, address or source"]), ...(text(details.adjustmentReason) ? [`Reason: ${text(details.adjustmentReason)}`] : [])] };
    }
    case "order.pricing_updated": return { title: "Changed the price", lines: [
      ...changed("Price of the berries", cents(details.fromItemSubtotalCents), cents(details.toItemSubtotalCents)),
      ...changed("Delivery fee", cents(details.fromDeliveryFeeCents), cents(details.toDeliveryFeeCents)),
      ...reasonLine(details),
    ] };
    case "order.delivery_fee_set": return { title: "Set the delivery fee", lines: changed("Delivery fee", cents(details.fromCents), cents(details.toCents)) };
    case "order.payment_recorded": return { title: typeof details.amountCents === "number" ? `Took ${orderMoney(details.amountCents)}${text(details.method) ? `, ${methodName(String(details.method))}` : ""}` : "Took a payment", lines: [] };
    case "order.refund_recorded": return { title: typeof details.amountCents === "number" ? `Returned ${orderMoney(details.amountCents)}` : "Returned money", lines: [...reasonLine(details), ...(details.outsideWindow === true ? ["After the refund window had closed"] : [])] };
    case "order.note_added": return { title: "Added a note", lines: [] };
    case "order.link_created": return { title: actor === "public" ? "Got the private link with the reservation" : "Made the customer's private link", lines: [] };
    case "order.link_turned_off": return { title: "Turned off the customer's private link", lines: [] };
    case "order.review_asked": return { title: "Asked the customer for a review", lines: [] };
    case "order.cancel_asked": return { title: `Asked to cancel: ${WHY_CANCEL[details.fulfillmentMethod === "DELIVERY" ? "DELIVERY" : "PICKUP"]}`, lines: [] };
    case "order.cancel_request_kept": return { title: "Kept the order", lines: contactLine(details) };
    case "order.pickup_confirmed": return { title: "Confirmed the pickup", lines: [] };
    case "order.archived": return { title: "Archived the order", lines: [] };
    case "order.unarchived": return { title: "Took the order out of the archive", lines: [] };
    case "order.customer_identity_resolved": return ANSWERS[details.answer as keyof typeof ANSWERS] ? { title: "Answered who is ordering", lines: [ANSWERS[details.answer as keyof typeof ANSWERS]] } : { title: "Chose who the customer is", lines: reasonLine(details) };
    case "order.customer_changed": {
      const [from, to] = [customerNames[String(details.previousCustomerId)], customerNames[String(details.customerId)]];
      return { title: "Changed the customer", lines: to ? [from ? `From ${from} to ${to}` : `To ${to}`] : [] };
    }
    case "order.season_link_changed": return { title: "Changed the season in reports", lines: reasonLine(details) };
    case "capacity.released": return { title: `${litres(details.volumeMl) ?? "The litres"} went back on sale`, lines: [] };
  }
  if (action.startsWith("order.delivery_exception.")) {
    const problem = DELIVERY_PROBLEMS[details.type as keyof typeof DELIVERY_PROBLEMS] ?? "Problem with the delivery";
    return { title: problem, lines: [...(text(details.nextAction) ? [`Next: ${text(details.nextAction)}`] : []), ...(day(details.rescheduledDate) ? [`New day: ${day(details.rescheduledDate)}`] : []), ...(text(details.note) ? [String(details.note)] : [])] };
  }
  const words = action.replace(/^order\./, "").replace(/[._]/g, " ");
  return { title: words[0].toUpperCase() + words.slice(1), lines: reasonLine(details) };
}

/** Who did it. An entry without a name is from the customer, from automation, or from somebody whose account is gone or has another email. */
export function activityActor({ actor, actorName }: { actor: string; actorName?: string | null }) {
  return actorName ?? ({ public: "Customer", system: "Automatic", manager: "Staff" }[actor] ?? actor);
}
