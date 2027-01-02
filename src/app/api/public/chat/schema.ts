import { z } from "zod";
import { ANSWER_TOPICS, MATCH_KEYS } from "@/domain/chat";
import { MAX_DRAFT_ML } from "@/domain/chat/order";
import { CUSTOM_KEY } from "@/domain/chat/staff-topics";
import { ORDER_TRAIL_TOPIC, VISITOR_MESSAGE_MAX_LENGTH } from "@/domain/inbox/inbox-values";
import { VISITOR_KEY } from "@/domain/inbox/visitor";
import { IDEMPOTENCY_KEY_MAX_LENGTH, orderInputSchema, PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH } from "@/domain/order-input";

/** A question in the body is at most this long; the whole body at most `MAX_BODY_BYTES`. */
export const MAX_QUESTION_LENGTH = 500;
export const MAX_BODY_BYTES = 4_096;
/** One visitor: 30 questions a minute (#1199). */
export const QUESTION_LIMIT = { kind: "chat_question", max: 30, windowMinutes: 1 };
export const FEEDBACK_LIMIT = { kind: "chat_feedback", max: 30, windowMinutes: 1 };

const locale = z.enum(["fi", "en"]);

/** A topic of the code, or an own answer of the shop (#1206). The domain checks that the shop has it. */
const topicOf = (keys: readonly string[]) => z.enum(keys as [string, ...string[]]).or(z.string().regex(CUSTOM_KEY));

/** Staff trying a look (#1200). Only a session with `theme.manage` may send it. */
const preview = z.literal(true).optional();

/** An open order (#1210). It is strict, so a name, a phone number or an address is refused here. */
const draft = z.object({
  productId: z.string().min(1).max(100).optional(),
  volumeMl: z.number().int().min(1).max(MAX_DRAFT_ML).optional(),
  date: z.iso.date().optional(),
  method: z.enum(["PICKUP", "DELIVERY"]).optional(),
  missedDate: z.iso.date().optional(),
}).strict();

export const questionInput = z.union([
  z.object({ locale, question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH), draft: draft.optional(), preview }).strict(),
  z.object({ locale, topic: topicOf(MATCH_KEYS), productId: z.string().min(1).max(100).optional(), draft: draft.optional(), preview }).strict(),
  z.object({ locale, draft, preview }).strict(),
]);

/** One visitor: 3 orders an hour in the chat (#1210). The reservation page has no such limit. */
export const ORDER_LIMIT = { kind: "chat_order", max: 3, windowMinutes: 60 };
const { shape } = orderInputSchema;
/** What the chat asks, by the rules of the reservation page. Strict: `entryPoint`, an email or a permission for offers is refused. */
export const chatOrderInput = z.object({
  locale: shape.locale, productId: shape.productId, packageId: shape.packageId, quantity: shape.quantity, fulfillmentDate: shape.fulfillmentDate, fulfillmentMethod: shape.fulfillmentMethod,
  customerName: shape.customerName, mobile: shape.mobile.unwrap().min(1), streetAddress: shape.streetAddress, postalCode: shape.postalCode, city: shape.city, idempotencyKey: shape.idempotencyKey.trim(),
  // Never left out: no chat was open before the server compared them (#1365).
  shownSubtotalCents: shape.shownSubtotalCents.unwrap(), shownVolumeMl: shape.shownVolumeMl.unwrap(),
}).strict();

export const feedbackInput = z.object({ locale, topic: topicOf(ANSWER_TOPICS), helped: z.boolean() }).strict();

/** One visitor's messages to staff (#1205). The first one can come with ten questions to the bot. */
export const CONVERSATION_LIMIT = { kind: "chat_conversation", max: 3, windowMinutes: 60 };
export const MESSAGE_LIMIT = { kind: "chat_message", max: 20, windowMinutes: 10 };
export const MAX_CONVERSATION_BYTES = 16_384;

const message = z.string().trim().min(1).max(VISITOR_MESSAGE_MAX_LENGTH);
const idempotencyKey = z.string().trim().min(PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH).max(IDEMPOTENCY_KEY_MAX_LENGTH);

/**
 * `trail`: what the customer asked the bot and the topic it reached. The bot's answers are never taken from the browser.
 * `locale`: the language of the page the customer writes on (#1376). A page that was open before it was sent has none.
 */
export const firstMessageInput = z.object({
  visitorKey: z.string().regex(VISITOR_KEY, "INVALID"),
  idempotencyKey, message,
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(1).max(40),
  trail: z.array(z.object({ question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH), topic: topicOf([...new Set([...ANSWER_TOPICS, ...MATCH_KEYS, ORDER_TRAIL_TOPIC])]).nullable() }).strict()).max(10),
  locale: locale.optional(),
}).strict();
export const nextMessageInput = z.object({ idempotencyKey, message, locale: locale.optional() }).strict();
export const seenInput = z.object({ messageId: z.string().min(1).max(100) }).strict();
