import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, lte, ne, not, notInArray, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Database } from "@/db/client";
import { channelAccounts, channelContacts, conversationReads, conversations, customers, messages, orders, shops, users } from "@/db/schema";
import { todayInTimezone, type Locale } from "@/lib/format";
import { paged, type AdminListQuery } from "@/lib/admin-list-query";
import { assertAdminActionContext, type AdminActionContext } from "../admin-action-context";
import { ANSWER_COLUMNS, waitsTooLong } from "../answer-hours";
import { ownAnswerNames } from "../chat/staff-answers";
import { TOPICS } from "../chat/words";
import { nameFits } from "../customer-search";
import { DomainError } from "../errors";
import { askWhoOrdered } from "../order-customer-identity-review";
import { CLOSED_ORDER_STATUSES } from "../order-transitions";
import { findDefaultLocation, pickupDetails } from "../pickup-details";
import { shopCountry } from "../shop-location";
import { matchesText } from "../text-search";
import { cameAfter, chatClosedToVisitor, closeQuiet, holdActive, isAnswer, isProduction, keptMessagesFrom, messagesAs, oldestKeptMessageTime, wakeSnoozed, type MessageMeta } from "./conversations";
import { linkedOrders, orderSummary } from "./conversation-orders";
import { ANSWER_NOT_SEEN_MINUTES, ORDER_TRAIL_TOPIC, type InboxView } from "./inbox-values";
import { staffChat } from "./visitor";
import { linksOfPlaces, pairKey, waitingBeside } from "./waiting-link";
import { todaysWatcher } from "./watch";
import { realOrder } from "../test-orders";

/**
 * What staff read in the inbox (#1202): the list, one conversation, its messages and what changed. Read models only,
 * never rows. Without `customers.read` nothing of the saved customer shows, also not through the search; without
 * `orders.read` no order. What is past its storage time is never shown, unless the customer has a hold (ADR-0025).
 */

export type ReadRights = { canReadCustomers: boolean };
export type DetailRights = ReadRights & { canReadOrders: boolean; canReply: boolean; /** Fails closed. */ canWriteCustomers?: boolean; /** Block and delete. */ canManage: boolean; /** The waiting list. Both fail closed. */ canReadWaiting?: boolean; canWriteWaiting?: boolean };
export const MESSAGES_PAGE = 50;

const notFound = () => new DomainError("NOT_FOUND", "Conversation not found", 404);

/** The visitor ended the chat on their device, in SQL (#1205). */
const chatEnded = and(eq(channelAccounts.channel, "WEB_CHAT"), isNull(channelContacts.externalId))!;
const metaOf = (metaJson: string | null) => metaJson ? JSON.parse(metaJson) as MessageMeta : {};
/** What a topic of the bot is called for staff. Without one the bot had no answer, or left it to a person. */
const topicLabel = (topic: string | null, own?: ReadonlyMap<string, string>) => topic?.startsWith("custom:") ? own?.get(topic) ?? "A deleted answer" : TOPICS.find(({ key }) => key === topic)?.question.en ?? (topic === "berry" ? "One berry" : topic === ORDER_TRAIL_TOPIC ? "Wanted to reserve" : "No answer");

/** A website answer that nobody has seen in 10 minutes shows under Needs reply, not Answered. After the visitor ended the chat it does at once. */
function answerNotSeenAt(now: Date) {
  const notSeenBefore = new Date(now.getTime() - ANSWER_NOT_SEEN_MINUTES * 60_000).toISOString();
  const lastOut = alias(messages, "last_out");
  const later = alias(messages, "later_answer");
  const unseenAnswer = sql`exists (select 1 from ${messagesAs("last_out")} where ${lastOut.conversationId} = ${conversations.id} and ${lastOut.direction} = 'OUT'
    and ${lastOut.status} not in ('READ', 'FAILED') and (${lastOut.createdAt} <= ${notSeenBefore} or ${chatEnded})
    and not exists (select 1 from ${messagesAs("later_answer")} where ${later.conversationId} = ${conversations.id} and (${later.direction} = 'OUT' or ${later.type} = 'CALL') and ${cameAfter(later, lastOut.createdAt, lastOut.id)}))`;
  return and(eq(conversations.status, "OPEN"), isNull(conversations.waitingSince), eq(channelAccounts.channel, "WEB_CHAT"), unseenAnswer)!;
}
/** Somebody waits for staff. The view and the menu count share it. */
const needsReply = (answerNotSeen: SQL) => and(eq(conversations.status, "OPEN"), or(isNotNull(conversations.waitingSince), answerNotSeen))!;

/** The conditions every read shares, worked out once for `now`. */
async function inboxClock(database: Database, context: AdminActionContext, now: Date) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const me = context.actor.id;
  await wakeSnoozed(database, shopId, now.toISOString());
  const shop = await database.query.shops.findFirst({ columns: ANSWER_COLUMNS, where: eq(shops.id, shopId) });
  if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
  const today = todayInTimezone(shop.timezone, now);
  const keptFrom = await oldestKeptMessageTime(database, shopId, today);
  const answerNotSeen = answerNotSeenAt(now);
  const views: Record<InboxView, SQL> = {
    needs_reply: needsReply(answerNotSeen),
    mine: and(eq(conversations.assignedUserId, me), ne(conversations.status, "CLOSED"))!,
    answered: and(eq(conversations.status, "OPEN"), isNull(conversations.waitingSince), not(answerNotSeen))!,
    later: eq(conversations.status, "SNOOZED"),
    closed: eq(conversations.status, "CLOSED"),
    all: isNull(channelContacts.blockedAt),
  };
  await closeQuiet(database, shopId, views.answered, now);
  /** A message that is still kept: younger than 24 months, or of a customer with a hold. Needs `customers` joined. */
  const kept = (column: SQLWrapper) => or(sql`${column} >= ${keptFrom}`, holdActive(today))!;
  const shown = and(eq(conversations.shopId, shopId), kept(conversations.lastMessageAt))!;
  return { shopId, me, today, kept, shown, views, answerNotSeen, lateSince: (since: string | null) => since !== null && waitsTooLong(since, shop, now) ? since : null };
}
type Clock = Awaited<ReturnType<typeof inboxClock>>;

/** The rows of the list, one shape for the list, the detail and the updates. */
async function readRows(database: Database, clock: Clock, rights: ReadRights, where: SQL, order: SQL[], limit: number, offset = 0) {
  const { me, answerNotSeen, lateSince } = clock;
  const answer = alias(messages, "answer");
  const mark = alias(messages, "mark");
  const lastAnswerAt = sql`(select max(${answer.createdAt}) from ${messagesAs("answer")} where ${answer.conversationId} = ${conversations.id} and ${isAnswer(answer)})`;
  const markedAt = sql`(select ${mark.createdAt} from ${conversationReads} inner join ${messagesAs("mark")} on ${mark.id} = ${conversationReads.lastReadMessageId}
    where ${conversationReads.conversationId} = ${conversations.id} and ${conversationReads.userId} = ${me})`;
  const unread = sql<number>`case when ${conversations.status} = 'CLOSED' then 0 else (select count(*) from ${messages} where ${messages.conversationId} = ${conversations.id}
    and ${messages.direction} = 'IN' and ${messages.createdAt} > coalesce(${lastAnswerAt}, '') and ${messages.createdAt} > coalesce(${markedAt}, '')) end`.mapWith(Number);
  const assignee = alias(users, "assignee");
  const writer = alias(users, "writer");
  const rows = await database.select({
    conversation: conversations, contact: channelContacts, account: channelAccounts,
    customer: { id: customers.id, name: customers.name, mobile: customers.mobile, language: customers.preferredLanguage, notes: customers.notes },
    assignee: { id: assignee.id, name: assignee.displayName },
    preview: { type: messages.type, body: messages.body, meta: messages.metaJson, direction: messages.direction, writerId: writer.id, writer: writer.displayName },
    unread, answerNotSeen: sql<number>`case when ${answerNotSeen} then 1 else 0 end`.mapWith(Number),
  }).from(conversations)
    .innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
    .innerJoin(channelAccounts, eq(channelAccounts.id, channelContacts.channelAccountId))
    .leftJoin(customers, eq(customers.id, channelContacts.customerId))
    .leftJoin(assignee, eq(assignee.id, conversations.assignedUserId))
    .leftJoin(messages, eq(messages.id, conversations.lastMessageId))
    .leftJoin(writer, eq(writer.id, messages.actor))
    .where(where).orderBy(...order, asc(conversations.id)).limit(limit).offset(offset);

  return rows.map((row) => {
    const customer = rights.canReadCustomers && row.customer?.id ? row.customer : null;
    const checked = row.contact.linkedBy !== null && row.contact.linkedBy !== "system";
    const fits = customer && row.contact.displayName ? nameFits(row.contact.displayName, customer.name) : null;
    return {
      raw: row,
      item: {
        id: row.conversation.id,
        version: row.conversation.version,
        channel: row.account.channel,
        /** The customer's name for a reader of customers, else what the visitor typed. Also what they typed while nobody checked the link and it does not fit, so nobody greets the wrong person. */
        name: !checked && fits === false ? row.contact.displayName : customer?.name ?? row.contact.displayName,
        preview: row.preview && { kind: row.preview.type, text: row.preview.body?.slice(0, 200) ?? null, ...(metaOf(row.preview.meta).via && { via: "TEXT" as const }), from: row.preview.direction === "IN" ? "CUSTOMER" as const : row.preview.direction === "OUT" ? "STAFF" as const : "NOTE" as const, sender: row.preview.writerId ? { id: row.preview.writerId, name: row.preview.writer } : null },
        status: row.conversation.status,
        waitingSince: row.conversation.waitingSince,
        /** When they started to wait, once it is too long, counted only in the hours when the shop answers (#1438). Later does not start it again. */
        lateSince: lateSince(row.conversation.unansweredSince),
        snoozedUntil: row.conversation.snoozedUntil,
        lastMessageAt: row.conversation.lastMessageAt,
        assignee: row.assignee?.id ? { id: row.assignee.id, name: row.assignee.name } : null,
        /** New to the reader: customer messages after their own mark and after the last answer. */
        unread: row.unread,
        answerNotSeen: row.answerNotSeen === 1,
        blocked: row.contact.blockedAt !== null,
        customerLink: {
          status: row.contact.linkStatus,
          /** False while only the system linked it: staff must still say who is writing (#1176). */
          checked,
          // Both would show the saved customer.
          ...(customer && {
            customerId: customer.id,
            /** Whether the name the visitor typed fits the saved customer's. Null without a typed name. */
            nameFits: fits,
          }),
        },
      },
    };
  });
}

/** The search: the typed name and number, a saved customer only for a reader of customers, and words of kept messages. */
async function searchOf(database: Database, clock: Clock, rights: ReadRights, q: string) {
  const country = await shopCountry(database, clock.shopId);
  const found = alias(messages, "found");
  const inMessages = sql`exists (select 1 from ${messagesAs("found")} where ${found.conversationId} = ${conversations.id} and ${clock.kept(found.createdAt)} and ${matchesText(q, [found.body])})`;
  return or(
    matchesText(q, [channelContacts.displayName], { column: channelContacts.phone, country }),
    rights.canReadCustomers ? matchesText(q, [customers.name], { column: customers.mobile, country }) : undefined,
    inMessages,
  )!;
}

/** The conversations staff see, with a count for each view over the whole shop, the reader's own number of new messages and who watches today. */
export async function listConversations(database: Database, context: AdminActionContext, query: AdminListQuery, view: InboxView = "needs_reply", rights: ReadRights = { canReadCustomers: false }, now = new Date()) {
  const clock = await inboxClock(database, context, now);
  const sum = (condition: SQL) => sql<number>`coalesce(sum(case when ${condition} then 1 else 0 end), 0)`.mapWith(Number);
  const from = (fields: Record<string, SQL>) => database.select(fields).from(conversations)
    .innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
    .innerJoin(channelAccounts, eq(channelAccounts.id, channelContacts.channelAccountId))
    .leftJoin(customers, eq(customers.id, channelContacts.customerId));
  const [summary] = await from({
    needs_reply: sum(clock.views.needs_reply), mine: sum(clock.views.mine), answered: sum(clock.views.answered), later: sum(clock.views.later), closed: sum(clock.views.closed), all: sum(clock.views.all),
  }).where(clock.shown) as Array<Record<InboxView, number>>;
  const where = and(clock.shown, clock.views[view], query.q ? await searchOf(database, clock, rights, query.q) : undefined)!;
  const total = query.q ? Number((await from({ total: sql`${count()}` }).where(where))[0].total) : summary[view];
  const page = Math.min(query.page, Math.max(1, Math.ceil(total / query.pageSize)));
  const effective = { ...query, page, offset: (page - 1) * query.pageSize };
  // The person who has waited longest comes first; elsewhere the newest.
  const order = view === "needs_reply" ? [asc(sql`coalesce(${conversations.waitingSince}, ${conversations.lastMessageAt})`)] : [desc(conversations.lastMessageAt)];
  const rows = await readRows(database, clock, rights, where, order, query.pageSize, effective.offset);
  // Who watches today, for everybody in the inbox; so `inboxUpdates` sees a change too.
  return { ...paged(rows.map(({ item }) => item), total, effective), summary, watcher: await todaysWatcher(database, clock.shopId, clock.today) };
}

/**
 * For the menu: people who wait for a reply, never the number of new messages. The menu asks every 30 seconds, so it is one
 * query that writes nothing: a later time that came counts already, and opening the inbox wakes it. The shop's time zone
 * comes with the rows, and they say what is still kept.
 */
export async function countNeedingReply(database: Database, context: AdminActionContext, now = new Date()) {
  assertAdminActionContext(context);
  const later = and(eq(conversations.status, "SNOOZED"), lte(conversations.snoozedUntil, now.toISOString()));
  const rows = await database.select({ timezone: shops.timezone, lastMessageAt: conversations.lastMessageAt, holdUntil: customers.retentionHoldUntil }).from(conversations)
    .innerJoin(shops, eq(shops.id, conversations.shopId))
    .innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
    .innerJoin(channelAccounts, eq(channelAccounts.id, channelContacts.channelAccountId))
    .leftJoin(customers, eq(customers.id, channelContacts.customerId))
    .where(and(eq(conversations.shopId, context.shop.id), or(later, needsReply(answerNotSeenAt(now)))));
  if (!rows.length) return 0;
  const today = todayInTimezone(rows[0].timezone, now);
  const keptFrom = keptMessagesFrom(today, rows[0].timezone);
  return rows.filter(({ lastMessageAt, holdUntil }) => lastMessageAt >= keptFrom || (holdUntil !== null && holdUntil > today)).length;
}

/** Whether the inbox has a conversation to show (#1203). */
export async function hasConversations(database: Database, shopId: string) {
  return (await database.select({ id: conversations.id }).from(conversations).where(eq(conversations.shopId, shopId)).limit(1)).length > 0;
}

/** Whether the menu shows the inbox: the chat is on, or somebody has written before it was turned off (#1206). */
export async function inboxInUse(database: Database, shopId: string) {
  const shop = await database.query.shops.findFirst({ columns: { chatEnabled: true }, where: eq(shops.id, shopId) });
  return shop?.chatEnabled === true || hasConversations(database, shopId);
}

/** One conversation for the screen: the row, the contact, whether the person may answer, the customer, the question and orders. */
export async function getConversation(database: Database, context: AdminActionContext, id: string, rights: DetailRights, now = new Date()) {
  const clock = await inboxClock(database, context, now);
  const [row] = await readRows(database, clock, rights, and(clock.shown, eq(conversations.id, id))!, [], 1);
  if (!row) throw notFound();
  const { contact, account, customer } = row.raw;
  const shopId = clock.shopId;
  const closedToVisitor = chatClosedToVisitor(row.raw, now);
  const reply = !rights.canReply ? { allowed: false as const, reason: "NO_PERMISSION" as const }
    : contact.blockedAt ? { allowed: false as const, reason: "BLOCKED" as const }
      : closedToVisitor ? { allowed: false as const, reason: closedToVisitor }
        : account.status !== "CONNECTED" || (account.provider === "FAKE" && isProduction()) ? { allowed: false as const, reason: "PAUSED" as const }
          : { allowed: true as const, until: null };
  // Who is writing: the question of the order forms (#1176), for a reader of customers, until somebody checked a link.
  // After "somebody else" it is asked again, so staff can say who it is. It reads every customer, so only when it is shown.
  // A number that was new made its customer with this very message, so there is nothing to compare.
  // Not worked out from the dates: joining two profiles moves them (#1224).
  const madeHere = rights.canReadCustomers && contact.customerId !== null && contact.linkedBy === "system"
    && await database.$count(messages, and(eq(messages.shopId, shopId), eq(messages.conversationId, id), sql`json_extract(${messages.metaJson}, '$.madeCustomer') = ${contact.customerId}`)) > 0;
  const asking = rights.canReadCustomers && !madeHere && (!row.item.customerLink.checked || !contact.customerId);
  const asked = asking && contact.phone && contact.displayName
    ? await askWhoOrdered(database, { shopId, name: contact.displayName, mobile: contact.phone, email: null, facebookProfile: null, canReadCustomers: true }) : null;
  // Found through the saved customer, so they say something about them.
  const openOrders = rights.canReadOrders && rights.canReadCustomers && customer?.id ? await database.select(orderSummary).from(orders).where(and(eq(orders.shopId, shopId), realOrder, eq(orders.customerId, customer.id), notInArray(orders.status, [...CLOSED_ORDER_STATUSES]))).orderBy(asc(orders.fulfillmentDate), asc(orders.id)) : undefined;
  const [shop, location] = await Promise.all([database.query.shops.findFirst({ where: eq(shops.id, shopId) }), findDefaultLocation(database, shopId, "PICKUP")]);
  const [written] = await database.select({ locale: sql<Locale | null>`json_extract(${messages.metaJson}, '$.locale')` }).from(messages)
    .where(and(eq(messages.shopId, shopId), eq(messages.conversationId, id), eq(messages.direction, "IN"), sql`json_extract(${messages.metaJson}, '$.locale') is not null`))
    .orderBy(desc(messages.createdAt), desc(messages.id)).limit(1);
  return {
    ...row.item,
    /** The language of the page the customer last wrote on (#1376). Null for a conversation from before it was saved. */
    language: written?.locale ?? null,
    /** For the ready texts (#1204), as Settings has it now. */
    pickup: { fi: pickupDetails(shop!, location, "fi"), en: pickupDetails(shop!, location, "en") },
    /** The visitor as they wrote: blocking takes this version. */
    contact: { id: contact.id, version: contact.version, name: contact.displayName, phone: contact.phone, blocked: contact.blockedAt !== null },
    reply,
    ...(rights.canReadCustomers && {
      customer: customer?.id ? { id: customer.id, name: customer.name, phone: customer.mobile, language: customer.language, note: customer.notes } : null,
      question: asked?.question ?? null,
      /** The first message made this customer. */
      madeHere,
      /** Sharing the number, or giving it to a new owner, changes a saved customer. */
      canChangeCustomers: rights.canWriteCustomers === true,
      suggestedCustomers: contact.linkStatus === "SUGGESTED" ? asked?.holders.length ?? 0 : 0,
    }),
    ...(openOrders && { openOrders }),
    ...(rights.canReadOrders && { linkedOrders: await linkedOrders(database, shopId, id) }),
    // The same number says that somebody is on the list, so only a reader of customers gets the suggestion (#1207).
    ...(rights.canReadWaiting && { waiting: {
      canChange: rights.canWriteWaiting === true && rights.canReply,
      ...await waitingBeside(database, context, { id, phone: contact.phone, blocked: contact.blockedAt !== null }, rights.canReadCustomers)
        .then(async (beside) => ({ ...beside, places: await withConversations(database, context, beside.places, rights, now) })),
    } }),
  };
}

/** The messages of a conversation, newest first, `MESSAGES_PAGE` at a time before the message `before`. */
export async function listMessages(database: Database, context: AdminActionContext, id: string, input: { before?: string; limit?: number } = {}, now = new Date()) {
  const clock = await inboxClock(database, context, now);
  const [visible] = await database.select({ id: conversations.id }).from(conversations)
    .innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
    .leftJoin(customers, eq(customers.id, channelContacts.customerId))
    .where(and(clock.shown, eq(conversations.id, id)));
  if (!visible) throw notFound();
  const limit = Math.min(Math.max(1, input.limit ?? MESSAGES_PAGE), MESSAGES_PAGE);
  const before = input.before ? await database.query.messages.findFirst({ where: and(eq(messages.shopId, clock.shopId), eq(messages.conversationId, id), eq(messages.id, input.before)) }) : undefined;
  if (input.before && !before) throw new DomainError("VALIDATION_ERROR", "Unknown message", 422, { before: "UNKNOWN" });
  const sender = alias(users, "sender");
  const rows = await database.select({ message: messages, sender: sender.displayName }).from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
    .leftJoin(customers, eq(customers.id, channelContacts.customerId))
    .leftJoin(sender, eq(sender.id, messages.actor))
    .where(and(eq(messages.shopId, clock.shopId), eq(messages.conversationId, id), clock.kept(messages.createdAt),
      before ? sql`(${messages.createdAt}, ${messages.id}) < (${before.createdAt}, ${before.id})` : undefined))
    .orderBy(desc(messages.createdAt), desc(messages.id)).limit(limit + 1);
  // Read only when a customer reached an answer of the shop's own (#1206).
  const own = rows.some(({ message }) => metaOf(message.metaJson).asked?.some(({ topic }) => topic?.startsWith("custom:"))) ? await ownAnswerNames(database, clock.shopId) : undefined;
  return {
    items: rows.slice(0, limit).map(({ message, sender: name }) => { const { asked, via } = metaOf(message.metaJson); return {
      id: message.id, direction: message.direction, type: message.type, body: message.body, sentAt: message.sentAt, createdAt: message.createdAt,
      sender: message.sentVia === "PHONE_APP" ? "Phone app" : message.sentVia === "META_INBOX" ? "Meta inbox" : name ?? null,
      status: message.status, errorCode: message.errorCode, attachments: [] as never[],
      /** What the customer asked the bot before this message, in their own words (#1205). */
      ...(asked && { asked: asked.map(({ question, topic }) => ({ question, topic: topicLabel(topic, own) })) }),
      ...(via && { via }),
    }; }),
    hasMore: rows.length > limit,
  };
}

export type UpdatesInput = { query: AdminListQuery; view: InboxView; conversationId?: string; since?: string };

/**
 * What the screen shows, with a short fingerprint of it. The screen sends the last fingerprint and gets nothing back
 * while nothing it shows changed, so no change can be missed: a time that passed, a contact, a name, a deleted conversation.
 */
export async function inboxUpdates(database: Database, context: AdminActionContext, input: UpdatesInput, rights: DetailRights, now = new Date()) {
  const list = await listConversations(database, context, input.query, input.view, rights, now);
  const open = input.conversationId ? await Promise.all([
    getConversation(database, context, input.conversationId, rights, now),
    listMessages(database, context, input.conversationId, {}, now),
  ]).then(([detail, page]) => ({ detail, messages: page })).catch((error: unknown) => {
    if (error instanceof DomainError && error.code === "NOT_FOUND") return null;
    throw error;
  }) : undefined;
  const shown = { list, canReply: rights.canReply, canManage: rights.canManage, ...(open !== undefined && { conversation: open }) };
  const token = createHash("sha256").update(JSON.stringify(shown)).digest("hex").slice(0, 24);
  return token === input.since ? { changed: false as const, token } : { changed: true as const, token, ...shown };
}

/** Where a conversation is, for the waiting list (#1207). */
export type ConversationState = "WAITS" | "ANSWERED" | "LATER" | "CLOSED";
export type PlaceConversation = {
  id: string; state: ConversationState;
  /** The customer wrote, and nobody has answered: staff read it before they ask something. */ waits: boolean;
  /** The newest message, so a question stops when somebody wrote after it. */ lastMessageId: string | null;
  /** Why nobody can be asked there now: messages to staff are off, the chat no longer opens for the customer, or they are blocked. */ closed: "OFF" | "NOT_OPEN" | "BLOCKED" | null;
  /** What became of the question about this place that was sent there. */ asked: "NOT_SEEN" | "SEEN" | "ANSWERED" | null;
};
/** More conversations with one page's numbers than anybody has. */
const MOST_SUGGESTED = 200;

/**
 * Adds to places in line the conversation each is linked to, or one with the same number that nobody has answered for, the
 * newest first. Only for a reader of the inbox, and the suggestion only for a reader of customers. Never a name or a word of it.
 */
export async function withConversations<Place extends { id: string; phone: string; view: string }>(database: Database, context: AdminActionContext, places: Place[], rights: ReadRights, now = new Date()) {
  const clock = await inboxClock(database, context, now);
  if (!places.length) return [];
  const { linked, askedIn, refused } = await linksOfPlaces(database, clock.shopId, places.map(({ id }) => id));
  const asks = (place: Place) => rights.canReadCustomers && place.view !== "archive" && !linked.get(place.id);
  const ids = [...new Set([...linked.values()].filter((id) => id !== null))];
  const phones = [...new Set(places.filter(asks).map(({ phone }) => phone))];
  const read = (where: SQL, limit: number) => readRows(database, clock, rights, and(clock.shown, where)!, [desc(conversations.lastMessageAt)], limit);
  const questions = [...askedIn.values()].filter((id) => id !== null);
  const [own, same, asked, chatOn] = await Promise.all([
    ids.length ? read(inArray(conversations.id, ids), ids.length) : [],
    phones.length ? read(and(inArray(channelContacts.phone, phones), isNull(channelContacts.blockedAt))!, MOST_SUGGESTED) : [],
    questions.length ? database.select({ id: messages.id, conversationId: messages.conversationId, status: messages.status, createdAt: messages.createdAt }).from(messages).where(and(eq(messages.shopId, clock.shopId), inArray(messages.id, questions))) : [],
    ids.length + phones.length ? staffChat(database) : false,
  ]);
  const closed = ({ raw }: (typeof own)[number]): PlaceConversation["closed"] => raw.contact.blockedAt ? "BLOCKED" : chatClosedToVisitor(raw, now) ? "NOT_OPEN"
    : !chatOn || raw.account.status !== "CONNECTED" || (raw.account.provider === "FAKE" && isProduction()) ? "OFF" : null;
  const askedOf = (place: Place, { raw }: (typeof own)[number]): PlaceConversation["asked"] => {
    const question = asked.find(({ id, conversationId }) => id === askedIn.get(place.id) && conversationId === raw.conversation.id);
    return !question ? null : (raw.conversation.lastInboundAt ?? "") > question.createdAt ? "ANSWERED" : question.status === "READ" ? "SEEN" : "NOT_SEEN";
  };
  const shownAs = (place: Place, row?: (typeof own)[number]): PlaceConversation | null => row ? {
    id: row.item.id,
    waits: row.item.waitingSince !== null,
    lastMessageId: row.raw.conversation.lastMessageId,
    closed: closed(row),
    asked: askedOf(place, row),
    state: row.item.status === "CLOSED" ? "CLOSED" : row.item.status === "SNOOZED" ? "LATER" : row.item.waitingSince || row.item.answerNotSeen ? "WAITS" : "ANSWERED",
  } : null;
  return places.map((place) => ({ ...place, conversation: {
    linked: shownAs(place, own.find(({ item }) => item.id === linked.get(place.id))),
    suggested: asks(place) ? shownAs(place, same.find(({ item, raw }) => raw.contact.phone === place.phone && !refused.has(pairKey(place.id, item.id)))) : null,
  } }));
}
