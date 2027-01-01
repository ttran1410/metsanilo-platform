import { and, desc, eq, ne, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, channelContacts, conversations, customers } from "@/db/schema";
import { assertAdminActionContext, type AdminActionContext } from "../admin-action-context";
import { DomainError } from "../errors";
import { applyCustomerPlan } from "../order-customer";
import { askWhoOrdered, isAnswerTo, type WaitingAnswer } from "../order-customer-identity-review";
import { audit, loadConversation } from "./conversations";

/**
 * The person behind a conversation (#1202): who is writing, and whether their messages are accepted. Both are saved on the
 * contact, so `expectedVersion` is the contact's version. Only IDs go into the audit log.
 */

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type ContactRow = typeof channelContacts.$inferSelect;
type Link = Pick<ContactRow, "customerId" | "linkStatus" | "linkedBy" | "linkedAt">;

/** The answers orders have (#1177), and two of the inbox: it is somebody else, and undo of that. */
export type WritingAnswer = WaitingAnswer | { answer: "NOT_THEM" } | { answer: "UNDO" };

const contactChanged = () => new DomainError("STALE_VERSION", "Somebody else changed this contact. Reload and try again.", 409);

/** Saves the change only if nobody else did meanwhile. */
export async function writeContact(tx: Transaction, before: ContactRow, values: Partial<ContactRow>, now: string) {
  const [updated] = await tx.update(channelContacts).set({ ...values, version: before.version + 1, updatedAt: now })
    .where(and(eq(channelContacts.id, before.id), eq(channelContacts.shopId, before.shopId), eq(channelContacts.version, before.version))).returning();
  if (!updated) throw contactChanged();
  return updated;
}

const linkOf = ({ customerId, linkStatus, linkedBy, linkedAt }: ContactRow): Link => ({ customerId, linkStatus, linkedBy, linkedAt });

/**
 * Staff say who is writing, with the question and the rules of website orders: the question is asked again here, and an
 * answer to an older question gets `CUSTOMER_QUESTION_OPEN` with the new one. `NOT_THEM` unlinks, and `UNDO` right after it
 * brings back the earlier link as it was, also when nobody had checked it.
 */
export async function answerWhoIsWriting(
  database: Database,
  context: AdminActionContext,
  conversationId: string,
  input: { expectedVersion: number; answer: WritingAnswer; /** Whether the caller holds `customers.write`; fails closed. */ canWriteCustomers?: boolean },
) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const me = context.actor.id;
  const { answer } = input;
  return database.transaction(async (tx) => {
    const { contact } = await loadConversation(tx, shopId, conversationId);
    if (contact.version !== input.expectedVersion) throw contactChanged();
    const now = new Date().toISOString();
    const saved = (row: ContactRow) => ({ contact: { id: row.id, version: row.version }, customerId: row.customerId });

    if (answer.answer === "NOT_THEM") {
      if (contact.linkStatus === "UNLINKED" && contact.linkedBy !== null && contact.linkedBy !== "system") return saved(contact);
      const updated = await writeContact(tx, contact, { customerId: null, linkStatus: "UNLINKED", linkedBy: me, linkedAt: now }, now);
      // The earlier link is kept here, so Undo needs nothing from the browser.
      await audit(tx, shopId, me, "conversation.customer_unlinked", conversationId, { contactId: contact.id, previous: linkOf(contact), contactVersion: updated.version }, now);
      return saved(updated);
    }

    if (answer.answer === "UNDO") {
      const [last] = await tx.select({ actor: auditEntries.actor, detailsJson: auditEntries.detailsJson }).from(auditEntries)
        .where(and(eq(auditEntries.shopId, shopId), eq(auditEntries.entityType, "conversation"), eq(auditEntries.entityId, conversationId), eq(auditEntries.action, "conversation.customer_unlinked")))
        .orderBy(desc(auditEntries.createdAt), desc(sql`rowid`)).limit(1);
      const details = last && JSON.parse(last.detailsJson ?? "{}") as { contactId?: string; previous?: Link; contactVersion?: number };
      // Only the person's own unlink, and only while nothing else changed the contact.
      const previous = details && last.actor === me && details.contactId === contact.id && details.contactVersion === contact.version ? details.previous : undefined;
      const stillThere = previous?.customerId ? await tx.query.customers.findFirst({ columns: { id: true }, where: and(eq(customers.shopId, shopId), eq(customers.id, previous.customerId)) }) : true;
      if (!previous || !stillThere) throw new DomainError("NOTHING_TO_UNDO", "There is nothing to undo here", 409);
      const updated = await writeContact(tx, contact, previous, now);
      await audit(tx, shopId, me, "conversation.customer_linked", conversationId, { contactId: contact.id, customerId: previous.customerId, answer: "UNDO" }, now);
      return saved(updated);
    }

    // Without a number the order rules have nothing to look up.
    if (!contact.phone || !contact.displayName) throw new DomainError("VALIDATION_ERROR", "This visitor left no number", 422, { answer: "NO_NUMBER" });
    const details = { shopId, name: contact.displayName, mobile: contact.phone, email: null, facebookProfile: null };
    const { question, holders } = await askWhoOrdered(tx, { ...details, canReadCustomers: true });
    if (!isAnswerTo(question, answer)) throw new DomainError("CUSTOMER_QUESTION_OPEN", "Answer the question about the customer first.", 409, undefined, { question });
    const isOwner = answer.answer === "NEW_OWNER" && question.kind === "OWNER";
    const customer = await applyCustomerPlan(tx, { ...details, actor: me, canWriteCustomers: input.canWriteCustomers === true }, {
      customerId: answer.answer === "CUSTOMER" || answer.answer === "SHARED" ? answer.customerId : null,
      moves: isOwner ? question.fields.map((field) => ({ field, from: holders[0] })) : [],
      sharedName: answer.answer === "SHARED" ? details.name.trim() : null,
      saves: [],
    }, { preserveExistingProfile: true, source: "WEB_CHAT" });
    const updated = await writeContact(tx, contact, { customerId: customer.id, linkStatus: "LINKED", linkedBy: me, linkedAt: now }, now);
    await audit(tx, shopId, me, "conversation.customer_linked", conversationId, {
      contactId: contact.id, customerId: customer.id, answer: answer.answer, ...(contact.customerId && contact.customerId !== customer.id && { previousCustomerId: contact.customerId }),
    }, now);
    return saved(updated);
  });
}

async function currentContact(tx: Transaction, shopId: string, id: string, expectedVersion: number) {
  const contact = await tx.query.channelContacts.findFirst({ where: and(eq(channelContacts.shopId, shopId), eq(channelContacts.id, id)) });
  if (!contact) throw new DomainError("NOT_FOUND", "Contact not found", 404);
  if (contact.version !== expectedVersion) throw contactChanged();
  const conversation = await tx.query.conversations.findFirst({ columns: { id: true }, where: and(eq(conversations.shopId, shopId), eq(conversations.contactId, id)) });
  return { contact, conversationId: conversation?.id ?? null };
}

/**
 * Messages from this visitor are no longer accepted. The conversation closes too, so nobody waits in Needs reply for an
 * answer that cannot be sent; it is found under Closed and cannot be opened again while blocked.
 */
export async function blockContact(database: Database, context: AdminActionContext, id: string, input: { expectedVersion: number }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const me = context.actor.id;
  return database.transaction(async (tx) => {
    const { contact, conversationId } = await currentContact(tx, shopId, id, input.expectedVersion);
    if (contact.blockedAt) return { id, version: contact.version };
    const now = new Date().toISOString();
    const updated = await writeContact(tx, contact, { blockedAt: now, blockedBy: me }, now);
    if (conversationId) {
      await tx.update(conversations).set({ status: "CLOSED", waitingSince: null, unansweredSince: null, snoozedUntil: null, closedAt: now, closedBy: me, version: sql`${conversations.version} + 1`, updatedAt: now })
        .where(and(eq(conversations.shopId, shopId), eq(conversations.id, conversationId), ne(conversations.status, "CLOSED")));
    }
    await audit(tx, shopId, me, "contact.blocked", conversationId ?? id, { contactId: id }, now);
    return { id, version: updated.version };
  });
}

/** Messages are accepted again. The conversation stays closed until the visitor writes. */
export async function unblockContact(database: Database, context: AdminActionContext, id: string, input: { expectedVersion: number }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  return database.transaction(async (tx) => {
    const { contact, conversationId } = await currentContact(tx, shopId, id, input.expectedVersion);
    if (!contact.blockedAt) return { id, version: contact.version };
    const now = new Date().toISOString();
    const updated = await writeContact(tx, contact, { blockedAt: null, blockedBy: null }, now);
    await audit(tx, shopId, context.actor.id, "contact.unblocked", conversationId ?? id, { contactId: id }, now);
    return { id, version: updated.version };
  });
}
