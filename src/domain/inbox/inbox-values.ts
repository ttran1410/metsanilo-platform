/** The words of the inbox (#1201), without the server code, so screens can import them. */
export const INBOX_VIEWS = ["needs_reply", "mine", "answered", "later", "closed", "all"] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

/** The longest message, in characters. */
export const MESSAGE_MAX_LENGTH = 4000;
/** A website answer that nobody has seen in this time shows under Needs reply again. */
export const ANSWER_NOT_SEEN_MINUTES = 10;
/** An answered conversation where nothing has happened this long is closed (#1515). */
export const QUIET_CHAT_CLOSES_DAYS = 30;
/** The key in a visitor's cookie works this long after their last message (#1205). */
export const VISITOR_KEY_DAYS = 30;
/** The longest message a customer can write on the website, in characters. */
export const VISITOR_MESSAGE_MAX_LENGTH = 1000;
/** Each message and note is kept this long from the day it came, unless the customer has a hold (ADR-0025). */
export const MESSAGES_KEPT_MONTHS = 24;
/** The bell alert when a customer starts a conversation, or writes again after it was closed (#1203). It holds no name, number or text. */
export const NEW_CONVERSATION = "NEW_CONVERSATION";

/** In what the customer asked the bot: words that started or continued an order (#1210). No answer has this topic. */
export const ORDER_TRAIL_TOPIC = "order";
