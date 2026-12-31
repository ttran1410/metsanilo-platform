/** The words of the inbox (#1201), without the server code, so screens can import them. */
export const INBOX_VIEWS = ["needs_reply", "mine", "answered", "later", "closed", "all"] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

/** The longest message, in characters. */
export const MESSAGE_MAX_LENGTH = 4000;
/** A website answer that nobody has seen in this time shows under Needs reply again. */
export const ANSWER_NOT_SEEN_MINUTES = 10;
/** Each message and note is kept this long from the day it came, unless the customer has a hold (ADR-0025). */
export const MESSAGES_KEPT_MONTHS = 24;
