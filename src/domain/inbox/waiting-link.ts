import { and, asc, desc, eq, inArray, isNull, notExists, or, sql, type SQLWrapper } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, channelContacts, conversations, waitingListEntries, waitingListRefusedLinks } from "@/db/schema";
import { env } from "@/lib/env";
import { assertAdminActionContext, type AdminActionContext } from "../admin-action-context";
import { DomainError } from "../errors";
import { normalizeMobile } from "../order-input";
import { shopCountry } from "../shop-location";
import { addToWaitingList, audit, currentPlace, isOpen, joinWaitingList, notNow, placeChanged, placeLinked, readPlaces, shopClock, type WaitingPlace } from "../waiting-list";
import type { WaitingLinkAction } from "../waiting-list-values";
import { loadConversation, sendReply, type Reply } from "./conversations";
import { assertStaffChat, findOpen } from "./visitor";

/**
 * What knows both the inbox and the waiting list (#1201, #1207). `src/domain/waiting-list.ts` never imports the inbox, so
 * the list works alone. A place has one link, and only that link says that it is the same person: the same phone number only
 * suggests, because anybody can type any number. Audit entries hold IDs only.
 */

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** A list of IDs or a query that selects them. */
type Ids = SQLWrapper | string[];

/**
 * The conversation in the customer's browser, when the number is the same too (accepted by the owner on 31 December 2026).
 * On a shared computer another person can join with their own number. It is looked up before anybody knows whether the
 * place is new, and a lookup that fails links nothing and never stops the request. Only the type is logged: the text can hold data.
 */
async function chatOf(database: Database, cookieKey: string | null, phone: string) {
  try {
    const chat = await findOpen(database, cookieKey);
    return chat && !chat.blockedAt && chat.phone !== null && chat.phone === normalizeMobile(phone, await shopCountry(database, env().SHOP_ID)) ? chat.id : null;
  } catch (error) {
    if (!(error instanceof DomainError)) console.error("Waiting list link failed", { errorType: error instanceof Error ? error.name : typeof error });
    return null;
  }
}

/** A customer joins from the shop. A new place gets the link to their own chat; the answer never says so. */
export async function joinFromShop(database: Database, wish: Parameters<typeof joinWaitingList>[1], cookieKey: string | null) {
  return joinWaitingList(database, wish, await chatOf(database, cookieKey, wish.phone));
}

const blocked = () => new DomainError("CONTACT_BLOCKED", "This visitor is blocked", 409);

/** "Add to waiting list" in a conversation: linked at once, also when staff write another number. */
export async function addFromConversation(database: Database, context: AdminActionContext, wish: Parameters<typeof addToWaitingList>[2], conversationId: string) {
  assertAdminActionContext(context);
  if ((await loadConversation(database, context.shop.id, conversationId)).contact.blockedAt) throw blocked();
  return addToWaitingList(database, context, wish, conversationId);
}

export type WaitingLinkChange = { action: WaitingLinkAction; expectedVersion: number; /** For LINK and REFUSE_LINK. */ conversationId?: string };

/**
 * Staff say whether a place and a conversation are the same person. `REFUSE_LINK` and `UNLINK` remember the pair, so nobody
 * is asked again. `UNDO_LINK` takes back the person's own last answer, while nobody changed the place since.
 */
export async function changeWaitingLink(database: Database, context: AdminActionContext, id: string, { action, expectedVersion, conversationId }: WaitingLinkChange) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const me = context.actor.id;
  await database.transaction(async (tx) => {
    const place = await currentPlace(tx, shopId, id, expectedVersion);
    const now = new Date().toISOString();
    const pairWith = (conversation: string) => and(eq(waitingListRefusedLinks.shopId, shopId), eq(waitingListRefusedLinks.entryId, id), eq(waitingListRefusedLinks.conversationId, conversation));
    const link = async (to: string | null) => {
      const [updated] = await tx.update(waitingListEntries).set({ conversationId: to, version: place.version + 1, updatedAt: now })
        .where(and(eq(waitingListEntries.id, id), eq(waitingListEntries.shopId, shopId), eq(waitingListEntries.version, place.version))).returning({ version: waitingListEntries.version });
      if (!updated) throw placeChanged();
      return updated.version;
    };
    const refuse = (conversation: string) => tx.insert(waitingListRefusedLinks).values({ shopId, entryId: id, conversationId: conversation, refusedBy: me, createdAt: now }).onConflictDoNothing();

    if (action === "UNLINK") {
      if (!place.conversationId) return;
      await refuse(place.conversationId);
      await audit(tx, shopId, me, "unlinked", id, { conversationId: place.conversationId, version: await link(null) }, now);
      return;
    }

    if (action === "UNDO_LINK") {
      const [last] = await tx.select({ actor: auditEntries.actor, action: auditEntries.action, detailsJson: auditEntries.detailsJson }).from(auditEntries)
        .where(and(eq(auditEntries.shopId, shopId), eq(auditEntries.entityType, "waiting_list_entry"), eq(auditEntries.entityId, id), inArray(auditEntries.action, ["waiting_list.unlinked", "waiting_list.link_refused"])))
        .orderBy(desc(auditEntries.createdAt), desc(sql`rowid`)).limit(1);
      const details = JSON.parse(last?.detailsJson ?? "{}") as { conversationId?: string; version?: number };
      // The pair is gone when its conversation is, and after an earlier undo.
      const undone = last?.actor === me && details.conversationId && details.version === place.version && !place.conversationId
        && (await tx.delete(waitingListRefusedLinks).where(pairWith(details.conversationId))).rowsAffected > 0;
      if (!undone) throw new DomainError("NOTHING_TO_UNDO", "There is nothing to undo here", 409);
      if (last.action === "waiting_list.unlinked") await link(details.conversationId!);
      await audit(tx, shopId, me, last.action === "waiting_list.unlinked" ? "linked" : "refusal_undone", id, { conversationId: details.conversationId }, now);
      return;
    }

    if (!conversationId) throw new DomainError("VALIDATION_ERROR", "Say which conversation", 422, { conversationId: "REQUIRED" });
    const { contact } = await loadConversation(tx, shopId, conversationId);
    if (action === "LINK" && place.conversationId === conversationId) return;
    if (place.conversationId) throw placeLinked();
    if (!isOpen(place, (await shopClock(tx, shopId)).today)) throw notNow("This place is in the Archive. Put it back first.");
    if (contact.blockedAt) throw blocked();
    if (contact.phone === null || contact.phone !== place.phone) throw new DomainError("VALIDATION_ERROR", "The phone numbers are not the same", 422, { conversationId: "OTHER_NUMBER" });
    if (action === "LINK") {
      await tx.delete(waitingListRefusedLinks).where(pairWith(conversationId));
      await link(conversationId);
      await audit(tx, shopId, me, "linked", id, { conversationId }, now);
    } else if ((await refuse(conversationId)).rowsAffected) {
      await audit(tx, shopId, me, "link_refused", id, { conversationId, version: place.version }, now);
    }
  });
}

/**
 * Asks somebody in line in their own chat (#1207). The message and "asked" are saved together or not at all, so the place must
 * be open, as the person saw it, and linked to this very conversation. Nobody is asked where they could not answer.
 */
export async function askInChat(database: Database, context: AdminActionContext, conversationId: string, reply: Reply, place: { id: string; expectedVersion: number; /** Another day than the one they wanted. */ otherDay?: boolean }) {
  return sendReply(database, context, conversationId, reply, async (tx, { messageId, now }) => {
    const shopId = context.shop.id;
    const before = await currentPlace(tx, shopId, place.id, place.expectedVersion);
    if (before.conversationId !== conversationId) throw placeChanged();
    if (!isOpen(before, (await shopClock(tx, shopId)).today)) throw notNow("This place is in the Archive. Put it back first.");
    await assertStaffChat(tx);
    const askedOtherDay = place.otherDay === true && before.fulfillmentDate !== null;
    await tx.update(waitingListEntries).set({ askedAt: now, askedVia: "CHAT", askedOtherDay, askedMessageId: messageId, noAnswerAt: null, version: before.version + 1, updatedAt: now })
      .where(and(eq(waitingListEntries.id, before.id), eq(waitingListEntries.shopId, shopId)));
    await audit(tx, shopId, context.actor.id, "asked", before.id, { via: "CHAT", otherDay: askedOtherDay, messageId }, now);
  });
}

/** One grey line between the messages, read from the place and never saved. */
export type WaitingLine = {
  id: string; at: string; kind: "JOINED" | "ADDED" | "ASKED" | "NO_ANSWER" | "ORDERED" | "LEFT";
  /** What they wait for, when they joined. */
  wish?: { productName: string; wantedMl: number; fulfillmentDate: string | null };
  /** How staff asked. */
  via?: WaitingPlace["askedVia"];
};

function linesOf(place: WaitingPlace, addedByStaff: boolean): WaitingLine[] {
  const line = (at: string | null, kind: WaitingLine["kind"], more: Pick<WaitingLine, "wish" | "via"> = {}) => at ? [{ id: `${place.id}-${kind}`, at, kind, ...more }] : [];
  return [
    ...line(place.createdAt, addedByStaff ? "ADDED" : "JOINED", { wish: { productName: place.productName.en, wantedMl: place.wantedMl, fulfillmentDate: place.fulfillmentDate } }),
    ...line(place.askedAt, "ASKED", { via: place.askedVia }),
    ...line(place.noAnswerAt, "NO_ANSWER"),
    ...line(place.archivedAt, place.orderId ? "ORDERED" : "LEFT"),
  ];
}

/**
 * The waiting list beside one conversation: the open places linked to it, one place with the same number that nobody has
 * answered for, and the grey lines. `suggest` only for a reader of customers. The line is worked out only when there is a place.
 */
export async function waitingBeside(database: Database, context: AdminActionContext, conversation: { id: string; phone: string | null; blocked: boolean }, suggest: boolean) {
  const shopId = context.shop.id;
  const { id, phone, blocked } = conversation;
  const refused = database.select({ id: waitingListRefusedLinks.entryId }).from(waitingListRefusedLinks).where(and(eq(waitingListRefusedLinks.entryId, waitingListEntries.id), eq(waitingListRefusedLinks.conversationId, id)));
  const rows = await database.select({ id: waitingListEntries.id, linked: waitingListEntries.conversationId, createdBy: waitingListEntries.createdBy }).from(waitingListEntries)
    .where(and(eq(waitingListEntries.shopId, shopId), or(eq(waitingListEntries.conversationId, id),
      suggest && phone && !blocked ? and(isNull(waitingListEntries.conversationId), isNull(waitingListEntries.archivedAt), eq(waitingListEntries.phone, phone), notExists(refused)) : undefined)))
    .orderBy(asc(waitingListEntries.createdAt), asc(waitingListEntries.id));
  const places = new Map(rows.length ? (await readPlaces(database, context, rows.map((row) => row.id))).map((place) => [place.id, place]) : []);
  const shown = rows.flatMap((row) => { const place = places.get(row.id); return place ? [{ ...row, place }] : []; });
  const open = shown.filter(({ place }) => place.view !== "archive");
  return {
    places: open.filter(({ linked }) => linked).map(({ place }) => place),
    suggested: open.find(({ linked }) => !linked)?.place ?? null,
    lines: shown.filter(({ linked }) => linked).flatMap(({ place, createdBy }) => linesOf(place, createdBy !== null)).sort((a, b) => a.at.localeCompare(b.at)),
  };
}

/** For the waiting list: the conversation each place is linked to, the message it was asked in, and the pairs that staff refused. */
export async function linksOfPlaces(database: Database, shopId: string, ids: string[]) {
  if (!ids.length) return { linked: new Map<string, string | null>(), askedIn: new Map<string, string | null>(), refused: new Set<string>() };
  const [rows, pairs] = await Promise.all([
    database.select({ id: waitingListEntries.id, conversationId: waitingListEntries.conversationId, askedMessageId: waitingListEntries.askedMessageId }).from(waitingListEntries).where(and(eq(waitingListEntries.shopId, shopId), inArray(waitingListEntries.id, ids))),
    database.select({ entryId: waitingListRefusedLinks.entryId, conversationId: waitingListRefusedLinks.conversationId }).from(waitingListRefusedLinks).where(and(eq(waitingListRefusedLinks.shopId, shopId), inArray(waitingListRefusedLinks.entryId, ids))),
  ]);
  return { linked: new Map(rows.map((row) => [row.id, row.conversationId])), askedIn: new Map(rows.map((row) => [row.id, row.askedMessageId])), refused: new Set(pairs.map(({ entryId, conversationId }) => pairKey(entryId, conversationId))) };
}
export const pairKey = (entryId: string, conversationId: string) => `${entryId}|${conversationId}`;

/** For erasing a customer: the places linked to their conversations, also one with another number (#1207). */
export async function placesLinkedTo(reader: Pick<Database, "select">, shopId: string, contactIds: string[]) {
  if (!contactIds.length) return [];
  return (await reader.select({ id: waitingListEntries.id }).from(waitingListEntries).innerJoin(conversations, eq(conversations.id, waitingListEntries.conversationId)).innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
    .where(and(eq(waitingListEntries.shopId, shopId), eq(channelContacts.shopId, shopId), inArray(channelContacts.id, contactIds)))).map(({ id }) => id);
}

/** Before conversations are deleted: their places in line stay, without the link. */
export async function forgetConversationLinks(tx: Transaction, shopId: string, conversationIds: Ids) {
  await tx.update(waitingListEntries).set({ conversationId: null }).where(and(eq(waitingListEntries.shopId, shopId), inArray(waitingListEntries.conversationId, conversationIds)));
}

/** Before messages are deleted: a place that was asked in one of them keeps that it was asked, without the message. */
export async function forgetAskedMessages(tx: Transaction, shopId: string, messageIds: Ids) {
  await tx.update(waitingListEntries).set({ askedMessageId: null }).where(and(eq(waitingListEntries.shopId, shopId), inArray(waitingListEntries.askedMessageId, messageIds)));
}
