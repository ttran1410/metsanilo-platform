/** The words of the waiting list (#1195), without the server code, so screens can import them. */
export const WAITING_LIST_VIEWS = ["to_contact", "contacted", "waiting", "archive"] as const;
export type WaitingListView = (typeof WAITING_LIST_VIEWS)[number];
export const WAITING_LIST_ACTIONS = ["ASKED", "NO_ANSWER", "KEEP_WAITING", "ARCHIVE", "PUT_BACK"] as const;
export type WaitingListAction = (typeof WAITING_LIST_ACTIONS)[number];
/** Whether a place and a conversation are the same person (#1207). */
export const WAITING_LINK_ACTIONS = ["LINK", "REFUSE_LINK", "UNLINK", "UNDO_LINK"] as const;
export type WaitingLinkAction = (typeof WAITING_LINK_ACTIONS)[number];
/** How staff say that they asked. `CHAT` is saved only with the message itself (#1207). */
export const WAITING_LIST_ASKED_VIA = ["TEXT", "WHATSAPP", "PHONE"] as const;
export const WAITING_LIST_STAFF_SOURCES = ["PHONE", "SMS", "WHATSAPP", "FACEBOOK", "OTHER"] as const;

/** One number may wait for this many days at once. */
export const MAX_OPEN_PLACES = 5;
/** Days a place stays in the Archive before it is deleted (ADR-0025). */
export const ARCHIVE_DAYS = 7;

/** The bell alert when somebody in line can get litres that came free (#1197). It holds no name or number. */
export const WAITING_LIST_FREE = "WAITING_LIST_FREE";
