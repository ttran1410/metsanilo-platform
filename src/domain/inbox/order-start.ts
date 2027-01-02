import type { Database } from "@/db/client";
import type { AdminActionContext } from "../admin-action-context";
import { nameFits } from "../customer-search";
import { firstName } from "../order-message";
import { getConversation } from "./views";

/**
 * What a new order starts with when staff make it from a conversation (#1204): the saved customer when somebody checked who
 * is writing, or their name fits; else what the visitor typed, so the form asks who orders (#1176). `greeting` is for the
 * waiting reply, and holds a saved name only after somebody checked it. A `place` in line says who orders (#1207): it can be
 * for somebody else, so the saved customer is filled in only when the place's number and name are theirs too.
 */
export async function orderStart(database: Database, context: AdminActionContext, conversationId: string, canReadCustomers: boolean, place?: { name: string; phone: string } | null) {
  const { id, name: title, contact, customer, customerLink, reply, language } = await getConversation(database, context, conversationId, { canReadCustomers, canReadOrders: false, canReply: true, canManage: false });
  const known = customer && (customerLink.checked || customerLink.nameFits) ? customer : null;
  return {
    id, title,
    /** The order and its waiting reply are in the language they write in (#1376). */
    language, customerId: known && (!place || (known.phone === place.phone && nameFits(place.name, known.name))) ? known.id : null,
    // Somebody who shares the customer's number orders in their own name.
    name: (customerLink.nameFits === false ? contact.name : known?.name ?? contact.name) ?? "",
    phone: known?.phone ?? contact.phone ?? "",
    greeting: firstName((customerLink.checked ? title : contact.name) ?? ""),
    /** Without it nobody can answer there now, so no reply waits. */
    canAnswer: reply.allowed,
  };
}
export type OrderStart = Awaited<ReturnType<typeof orderStart>>;
