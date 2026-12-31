import type { WritingAnswer } from "@/domain/inbox/contacts";
import type { ordersToLink } from "@/domain/inbox/conversation-orders";
import type { inboxUpdates, listMessages } from "@/domain/inbox/views";
import type { Watcher } from "@/domain/inbox/watch";
import { AdminRequestError, adminRequest } from "../shared/admin-response";

export type InboxAnswer = Awaited<ReturnType<typeof inboxUpdates>>;
type Shown = Extract<InboxAnswer, { changed: true }>;
export type InboxList = Shown["list"];
export type InboxRow = InboxList["items"][number];
export type OpenConversation = NonNullable<Shown["conversation"]>;
export type ConversationDetail = OpenConversation["detail"];
/** No answer written here reaches the customer any more: they ended the chat, or it is too old for them to open (#1360). */
export const closedToVisitor = (reply: ConversationDetail["reply"]) => !reply.allowed && (reply.reason === "ENDED" || reply.reason === "TOO_OLD");
export type MessagePage = Awaited<ReturnType<typeof listMessages>>;
export type Message = MessagePage["items"][number];

const base = "/api/admin/inbox";
const conversationPath = (id: string) => `${base}/conversations/${encodeURIComponent(id)}`;
/** `keepalive`: a phone that goes to another app must not lose what was pressed. */
const send = <Answer>(path: string, method: string, body?: unknown) => adminRequest<Answer>(path, { method, keepalive: true, headers: { "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });

export const updatesPath = (listQuery: string, conversationId: string, since?: string) => `${base}/updates?${listQuery}${conversationId ? `&conversationId=${encodeURIComponent(conversationId)}` : ""}${since ? `&since=${since}` : ""}`;

export type Change = { action: "assign"; userId: string | null } | { action: "snooze"; until: string } | { action: "close" } | { action: "reopen" };
export const changeConversation = (target: { id: string; version: number }, change: Change) => send<{ version: number }>(conversationPath(target.id), "PATCH", { ...change, expectedVersion: target.version });
export const markConversation = (id: string, mark: { seen: string } | { unread: true }) => send<null>(`${conversationPath(id)}/read`, "PUT", mark);
export const loadEarlier = (id: string, before: string) => adminRequest<MessagePage>(`${conversationPath(id)}/messages?before=${encodeURIComponent(before)}`, { cache: "no-store" });
export type Reply = { body: string; idempotencyKey: string; lastSeenMessageId: string; sendAnyway?: boolean };
type Written = { message: Omit<Message, "sender" | "attachments"> };
export const sendReply = (id: string, reply: Reply) => send<Written>(`${conversationPath(id)}/messages`, "POST", reply);
/** Only for staff: the customer never receives it. */
export const saveNote = (id: string, note: { kind: "NOTE" | "CALL"; body: string | null; /** Sent as a text message, which counts as a call. */ via?: "TEXT"; idempotencyKey: string }) => send<Written>(`${conversationPath(id)}/notes`, "POST", note);
/** Who is behind the typed name and number. `expectedVersion` is the contact's. */
export const answerWho = (id: string, input: { expectedVersion: number; answer: WritingAnswer }) => send<{ contact: { version: number } }>(`${conversationPath(id)}/customer`, "PUT", input);

/** Takes the contact's version, not the conversation's. */
export const blockVisitor = (contact: { id: string; version: number }, blocked: boolean) => send<{ version: number }>(`${base}/contacts/${encodeURIComponent(contact.id)}/block`, blocked ? "POST" : "DELETE", { expectedVersion: contact.version });
export const deleteConversation = (target: { id: string; version: number }, reason: string) => send<null>(conversationPath(target.id), "DELETE", { reason, expectedVersion: target.version });

/** Orders with the visitor's number. The number itself never goes into an address. */
export type OrderToLink = Awaited<ReturnType<typeof ordersToLink>>[number];
export const loadOrdersToLink = (id: string) => adminRequest<OrderToLink[]>(`${conversationPath(id)}/orders`, { cache: "no-store" });
export const linkOrder = (id: string, order: { orderId: string } | { publicReference: string }) => send<{ id: string; publicReference: string }>(`${conversationPath(id)}/orders`, "POST", order);
export const unlinkOrder = (id: string, orderId: string) => send<null>(`${conversationPath(id)}/orders`, "DELETE", { orderId });

export const watchToday = (shown: string | null) => send<Watcher>(`${base}/watch`, "PUT", { shown });
export const stopWatching = () => send<null>(`${base}/watch`, "DELETE");

export type InboxFailure = { title: string; text: string; supportId?: string };
/** Nobody knows what happened: no answer came, or not one of the shop's own. */
export const isUnknown = (error: unknown) => !(error instanceof AdminRequestError) || error.status >= 500 || !error.code;
export const codeOf = (error: unknown) => error instanceof AdminRequestError ? error.code : undefined;

/** `title` says what did not happen, such as "Not closed.". */
export function inboxFailure(error: unknown, title: string): InboxFailure {
  if (isUnknown(error)) return { title: "We could not reach the shop.", text: "It is not known if the change was saved. Look at the conversation before you try again.", supportId: error instanceof AdminRequestError ? error.correlationId : undefined };
  const { code, message } = error as AdminRequestError;
  const text = {
    STALE_VERSION: "Somebody changed this conversation meanwhile, or the customer wrote again. Nothing was changed now, so look at it again.",
    NOT_FOUND: "This conversation was deleted.",
    CONTACT_BLOCKED: "This person is blocked.",
    CHANNEL_NOT_AVAILABLE: "The customer cannot be answered here now.",
    CUSTOMER_QUESTION_OPEN: "A saved customer changed meanwhile. Nothing was saved, so answer the question as it is now.",
    NOTHING_TO_UNDO: "Something changed since, so it stays as it is now.",
    NOTHING_TO_MARK: "The customer has an answer already.",
    FORBIDDEN: "You no longer have the right to do this. Ask an admin.",
    UNAUTHORIZED: "You are signed out. Sign in again.",
  }[code!] ?? message;
  return { title, text };
}
