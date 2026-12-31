import { and, eq, inArray, type SQLWrapper } from "drizzle-orm";
import type { Database } from "@/db/client";
import { waitingListEntries } from "@/db/schema";

/**
 * What knows both the inbox and the waiting list (#1201). `src/domain/waiting-list.ts` never imports the inbox, so the list
 * works alone; the link to a conversation itself comes with #1207.
 */

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** A list of IDs or a query that selects them. */
type Ids = SQLWrapper | string[];

/** Before conversations are deleted: their places in line stay, without the link. */
export async function forgetConversationLinks(tx: Transaction, shopId: string, conversationIds: Ids) {
  await tx.update(waitingListEntries).set({ conversationId: null }).where(and(eq(waitingListEntries.shopId, shopId), inArray(waitingListEntries.conversationId, conversationIds)));
}

/** Before messages are deleted: a place that was asked in one of them keeps that it was asked, without the message. */
export async function forgetAskedMessages(tx: Transaction, shopId: string, messageIds: Ids) {
  await tx.update(waitingListEntries).set({ askedMessageId: null }).where(and(eq(waitingListEntries.shopId, shopId), inArray(waitingListEntries.askedMessageId, messageIds)));
}
