import { Ban, CircleCheck, CircleMinus, Clock, MessageSquare, PhoneMissed } from "lucide-react";
import type { WAITING_LIST_STAFF_SOURCES } from "@/domain/waiting-list-values";
import { orderDay, orderLitres, orderMoment, type ProductLabel } from "../orders/list/order-presentation";
import { AdminBadge, AdminProductName } from "../ui/admin-controls";
import { sentence } from "../customers/customer-presentation";
import { shopToday } from "../shared/shop-location";
import type { AskedVia, Place } from "./waiting-list-requests";

/** How the waiting list and its preview say where somebody is (#1197). */

export type WaitingPermissions = { canWrite: boolean; canCreateOrders: boolean; canReadOrders: boolean; canReadCustomers: boolean; /** `inbox.reply`, to say whether a conversation is the same person's. */ canReply: boolean };

export const VIA: Record<AskedVia, string> = { TEXT: "Text message", WHATSAPP: "WhatsApp", PHONE: "Phone" };
export const SOURCE: Record<Place["source"], string> = { WEBSITE: "Website", PHONE: "Phone", SMS: "Text message", WHATSAPP: "WhatsApp", FACEBOOK: "Facebook", OTHER: "Other" };
export const STAFF_SOURCES: Array<{ value: (typeof WAITING_LIST_STAFF_SOURCES)[number]; label: string }> = (["PHONE", "SMS", "WHATSAPP", "FACEBOOK", "OTHER"] as const).map((value) => ({ value, label: SOURCE[value] }));
export const firstName = (name: string) => name.trim().split(/\s+/)[0];

/** "Fri 6 Aug": the day wanted, or the one found for "any new day" (#1209). */
export const placeDay = ({ fulfillmentDate, suggestedDate }: Pick<Place, "fulfillmentDate" | "suggestedDate">) => { const day = fulfillmentDate ?? suggestedDate; return day ? sentence(orderDay(day)) : "Any new day"; };
/** What somebody waits for, in a sentence: a day found for them can change. */
export const wantedDay = ({ fulfillmentDate }: Pick<Place, "fulfillmentDate">) => fulfillmentDate ? sentence(orderDay(fulfillmentDate)) : "any new day";
export const ordinal = (place: number) => `${place}${place % 10 === 1 && place % 100 !== 11 ? "st" : place % 10 === 2 && place % 100 !== 12 ? "nd" : place % 10 === 3 && place % 100 !== 13 ? "rd" : "th"}`;
export const dayPassed = (place: Place) => !place.archivedAt && !place.orderId;
/** Archived by staff, without an order, for a day that has not passed: what the server puts back. */
export const canPutBack = (place: Place) => place.view === "archive" && !!place.archivedAt && !place.orderId && (!place.fulfillmentDate || place.fulfillmentDate >= shopToday());

export function PlaceBerries({ place, products }: { place: Place; products: ProductLabel[] }) {
  return <AdminProductName color={products.find(({ id }) => id === place.productId)?.color ?? null} amount={orderLitres(place.wantedMl)}>{place.productName.en}</AdminProductName>;
}

export function PlaceBadge({ place }: { place: Place }) {
  if (place.view === "to_contact") return <AdminBadge tone="needs" icon={<MessageSquare aria-hidden="true" />}>Write now</AdminBadge>;
  if (place.view === "contacted") return place.noAnswerAt
    ? <AdminBadge tone="needs" icon={<PhoneMissed aria-hidden="true" />}>No answer</AdminBadge>
    : <AdminBadge tone="new" icon={<Clock aria-hidden="true" />}>Asked {orderMoment(place.askedAt!)}</AdminBadge>;
  if (place.view === "waiting") return place.dayClosedBecause
    ? <AdminBadge tone="blocked" icon={<Ban aria-hidden="true" />}>Cannot be asked now</AdminBadge>
    : <AdminBadge icon={<Clock aria-hidden="true" />}>Waiting</AdminBadge>;
  if (place.orderId) return <AdminBadge tone="good" icon={<CircleCheck aria-hidden="true" />}>Reserved</AdminBadge>;
  return dayPassed(place) ? <AdminBadge icon={<Clock aria-hidden="true" />}>Day passed</AdminBadge> : <AdminBadge icon={<CircleMinus aria-hidden="true" />}>No order</AdminBadge>;
}

/** What the state means and what to do: one note for each state. */
export function placeNote(place: Place): { kind: "needs" | "information" | "blocked"; title?: string; text: string } {
  const name = firstName(place.name);
  const day = placeDay(place);
  const litres = orderLitres(place.wantedMl);
  const deletes = place.deletesOn ? ` This record is deleted on ${orderDay(place.deletesOn, { names: false })}.` : "";
  switch (place.view) {
    case "to_contact":
      return { kind: "needs", title: `${place.productName.en} is free on ${day}.`, text: place.askedOtherDay ? `You offered ${name} another day before. Now the day they wanted has litres, so ask about it. Others can also reserve it in the shop.` : `Ask if ${name} still wants it. Others can also reserve it in the shop.` };
    case "contacted": {
      if (place.noAnswerAt) return { kind: "needs", title: "No answer.", text: `${name} now comes after the others in line. You can still make the order, or put ${name} back to waiting.` };
      const how = VIA[place.askedVia as AskedVia]?.toLowerCase() ?? "message";
      const title = `${place.askedOtherDay ? "Asked about another day" : "Asked"} at ${orderMoment(place.askedAt!)}, by ${how}.`;
      if (place.noAnswerDue) return { kind: "needs", title, text: "Two hours have passed. Press “No answer”, then write to the next in line." };
      return { kind: "information", title, text: `${place.askedVia === "PHONE" ? "" : "The answer comes to the phone you wrote from. "}${name} keeps the place in line for ${wantedDay(place)}.` };
    }
    case "waiting": {
      if (place.dayClosedBecause === "SOLD_OUT_BY_HAND") return { kind: "blocked", title: "The day is marked sold out.", text: `Nobody in line can be asked before it is opened in Availability. You can offer ${name} another day.` };
      if (place.dayClosedBecause === "NOT_SOLD") return { kind: "blocked", title: "This berry or size is not sold now.", text: `Nobody in line can be asked for it. You can ${place.fulfillmentDate ? `offer ${name} another day or ` : ""}archive the place.` };
      if (place.dayClosedBecause === "CLOSED") return { kind: "blocked", title: "The day does not take orders.", text: `Nobody in line can be asked before it is opened in Availability. You can offer ${name} another day.` };
      if (!place.fulfillmentDate) return { kind: "information", text: `Nothing to do yet. ${name} waits for any new day, and moves to “To contact” when a day has ${litres} free.` };
      return { kind: "information", text: `Nothing to do yet. ${name} moves to “To contact” when ${litres} are free. You can also offer another day now.` };
    }
    case "archive":
      if (place.orderId) return { kind: "information", title: "Reserved.", text: `The order is made and stays.${deletes}` };
      if (dayPassed(place)) return { kind: "information", title: "The day has passed.", text: `${place.askedAt || place.noAnswerAt ? `${name} was contacted, but no order was made.` : `Nobody contacted ${name}.`}${deletes}` };
      return { kind: "information", title: "Archived without an order.", text: deletes.trim() };
  }
}
