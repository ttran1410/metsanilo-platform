import type { Locale } from "./format";

type StoredItem = {
  /** For a cookie without the `__Secure-` that browsers get over https. */
  key: string;
  kind: "cookie" | "localStorage" | "sessionStorage";
  who: "customer" | "staff";
  purpose: Record<Locale, string>;
  time: Record<Locale, string>;
};

/** Set when staff press "Try in the shop". */
export const TRY_LOOK_COOKIE = "metsanilo-try-look";

/** Set when a customer writes to staff in the chat (#1205). It holds the random key of their conversation. */
export const CHAT_COOKIE = "metsanilo-chat";

const untilCleared = { fi: "Kunnes selaimen tiedot tyhjennetään", en: "Until the browser's data is cleared" };
const draftsKey = "metsanilo-admin-inbox-drafts";

/**
 * Everything the shop stores in a browser (#1251). The Cookies page and Settings show this list, and
 * `tests/browser-storage.test.ts` fails when the code stores anything else. For customers
 * there is one cookie, and only for those who write to staff in the chat (#1205).
 */
export const BROWSER_STORAGE = [
  { key: CHAT_COOKIE, kind: "cookie", who: "customer", purpose: { fi: "Näyttää sinulle viestisi ja vastauksemme, kun olet kirjoittanut henkilökunnalle. Jos liityt odotuslistalle samalla laitteella ja samalla puhelinnumerolla, avain yhdistää paikkasi keskusteluun. Jos varaat marjoja keskustelussa samalla puhelinnumerolla, avain yhdistää varauksen viesteihisi.", en: "Shows you your messages and our answers after you have written to our staff. If you join the waiting list on the same device with the same phone number, the key links your place to the conversation. If you reserve berries in the chat with the same phone number, the key links the reservation to your messages." }, time: { fi: "30 päivää viimeisestä viestistäsi tai kunnes lopetat keskustelun", en: "30 days after your last message, or until you end the chat" } },
  { key: "better-auth.session_token", kind: "cookie", who: "staff", purpose: { fi: "Muistaa kirjautumisen", en: "Remembers the sign-in" }, time: { fi: "Kunnes kirjaudutaan ulos tai selain suljetaan. Kirjautuminen on voimassa enintään 8 tuntia.", en: "Until sign-out or until the browser closes. The sign-in works for at most 8 hours." } },
  { key: "better-auth.dont_remember", kind: "cookie", who: "staff", purpose: { fi: "Kertoo, että kirjautumista ei muisteta selaimen sulkemisen jälkeen", en: "Says that the sign-in is not remembered after the browser closes" }, time: { fi: "Kunnes selain suljetaan", en: "Until the browser closes" } },
  { key: TRY_LOOK_COOKIE, kind: "cookie", who: "staff", purpose: { fi: "Näyttää kaupan ulkoasussa, jota henkilökunta kokeilee ennen julkaisua", en: "Shows the shop in the look that staff try before publishing it" }, time: { fi: "Kunnes kokeilu lopetetaan tai selain suljetaan", en: "Until the try-out is stopped or the browser closes" } },
  { key: "metsanilo_auth_sync", kind: "localStorage", who: "staff", purpose: { fi: "Kertoo muille välilehdille, kun kirjautuminen jatkuu tai päättyy", en: "Tells other tabs when the sign-in continues or ends" }, time: untilCleared },
  { key: "metsanilo-admin-rail", kind: "localStorage", who: "staff", purpose: { fi: "Muistaa, onko valikko kapea vai leveä", en: "Remembers whether the menu is narrow or wide" }, time: untilCleared },
  { key: "metsanilo-admin-menu-opened", kind: "localStorage", who: "staff", purpose: { fi: "Muistaa, mitkä valikon ryhmät ovat auki", en: "Remembers which menu groups are open" }, time: untilCleared },
  { key: "metsanilo-admin-closed-notes", kind: "localStorage", who: "staff", purpose: { fi: "Muistaa, mitkä ilmoitukset on suljettu", en: "Remembers which notes were closed" }, time: untilCleared },
  { key: draftsKey, kind: "sessionStorage", who: "staff", purpose: { fi: "Säilyttää keskeneräiset vastaukset ja muistiinpanot tässä välilehdessä", en: "Keeps unfinished replies and notes in this tab" }, time: { fi: "Kunnes teksti lähetetään, tallennetaan tai poistetaan, kirjautuminen päättyy tai välilehti suljetaan", en: "Until the text is sent, saved or deleted, the sign-in ends or the tab closes" } },
] as const satisfies readonly StoredItem[];

type LocalStorageKey = Extract<(typeof BROWSER_STORAGE)[number], { kind: "localStorage" }>["key"];

/** The only way to browser storage, so everything stored is on the list. Both throw when the browser stores nothing. */
export const readStored = (key: LocalStorageKey) => window.localStorage.getItem(key);
export const writeStored = (key: LocalStorageKey, value: string) => window.localStorage.setItem(key, value);

/**
 * Replies that staff have not sent (#1203), in this tab only and for one person. They hold the text and the conversation's
 * ID, never a name or number. Without storage the text stays in the writing box.
 */
const DRAFTS_KEPT = 20;
export function clearInboxDrafts() {
  try { window.sessionStorage.removeItem(draftsKey); } catch { /* Nothing was stored. */ }
}

/** What staff write in a conversation. The customer receives only a reply. */
export type WritingKind = "REPLY" | "NOTE" | "CALL";
/** The conversation, the text, and the kind when it is not a reply. */
type SavedDraft = [string, string] | [string, string, "NOTE" | "CALL"];
/** Anything else is dropped: a note must never come back as a reply. */
const isDraft = (draft: unknown): draft is SavedDraft => Array.isArray(draft) && typeof draft[0] === "string" && typeof draft[1] === "string" && (draft.length === 2 || (draft.length === 3 && (draft[2] === "NOTE" || draft[2] === "CALL")));

function readInboxDrafts(userId: string): SavedDraft[] {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(draftsKey) ?? "null") as { userId?: unknown; drafts?: unknown } | null;
    if (saved && saved.userId === userId && Array.isArray(saved.drafts)) return saved.drafts.filter(isDraft);
    // Somebody else's, or not readable.
    if (saved) clearInboxDrafts();
  } catch { clearInboxDrafts(); }
  return [];
}
export function readInboxDraft(userId: string, conversationId: string): { text: string; kind: WritingKind } {
  const [, text = "", kind = "REPLY"] = readInboxDrafts(userId).find(([id]) => id === conversationId) ?? [];
  return { text, kind };
}

/** An empty text removes the draft. */
export function saveInboxDraft(userId: string, conversationId: string, text: string, kind: WritingKind = "REPLY") {
  const drafts = readInboxDrafts(userId).filter(([id]) => id !== conversationId);
  if (text.trim()) drafts.push(kind === "REPLY" ? [conversationId, text] : [conversationId, text, kind]);
  if (!drafts.length) { clearInboxDrafts(); return; }
  try { window.sessionStorage.setItem(draftsKey, JSON.stringify({ userId, drafts: drafts.slice(-DRAFTS_KEPT) })); } catch { /* It stays in the writing box. */ }
}
