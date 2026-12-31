import type { Locale } from "./format";

type StoredItem = {
  /** For a cookie without the `__Secure-` that browsers get over https. */
  key: string;
  kind: "cookie" | "localStorage";
  who: "customer" | "staff";
  purpose: Record<Locale, string>;
  time: Record<Locale, string>;
};

/** Set when staff press "Try in the shop". */
export const TRY_LOOK_COOKIE = "metsanilo-try-look";

const untilCleared = { fi: "Kunnes selaimen tiedot tyhjennetään", en: "Until the browser's data is cleared" };

/**
 * Everything the shop stores in a browser (#1251). The Cookies page and Settings show this list, and
 * `tests/browser-storage.test.ts` fails when the code stores anything else. Nothing is stored for customers.
 */
export const BROWSER_STORAGE = [
  { key: "better-auth.session_token", kind: "cookie", who: "staff", purpose: { fi: "Muistaa kirjautumisen", en: "Remembers the sign-in" }, time: { fi: "Kunnes kirjaudutaan ulos tai selain suljetaan. Kirjautuminen on voimassa enintään 8 tuntia.", en: "Until sign-out or until the browser closes. The sign-in works for at most 8 hours." } },
  { key: "better-auth.dont_remember", kind: "cookie", who: "staff", purpose: { fi: "Kertoo, että kirjautumista ei muisteta selaimen sulkemisen jälkeen", en: "Says that the sign-in is not remembered after the browser closes" }, time: { fi: "Kunnes selain suljetaan", en: "Until the browser closes" } },
  { key: TRY_LOOK_COOKIE, kind: "cookie", who: "staff", purpose: { fi: "Näyttää kaupan ulkoasussa, jota henkilökunta kokeilee ennen julkaisua", en: "Shows the shop in the look that staff try before publishing it" }, time: { fi: "Kunnes kokeilu lopetetaan tai selain suljetaan", en: "Until the try-out is stopped or the browser closes" } },
  { key: "metsanilo_auth_sync", kind: "localStorage", who: "staff", purpose: { fi: "Kertoo muille välilehdille, kun kirjautuminen jatkuu tai päättyy", en: "Tells other tabs when the sign-in continues or ends" }, time: untilCleared },
  { key: "metsanilo-admin-rail", kind: "localStorage", who: "staff", purpose: { fi: "Muistaa, onko valikko kapea vai leveä", en: "Remembers whether the menu is narrow or wide" }, time: untilCleared },
  { key: "metsanilo-admin-menu-opened", kind: "localStorage", who: "staff", purpose: { fi: "Muistaa, mitkä valikon ryhmät ovat auki", en: "Remembers which menu groups are open" }, time: untilCleared },
  { key: "metsanilo-admin-closed-notes", kind: "localStorage", who: "staff", purpose: { fi: "Muistaa, mitkä ilmoitukset on suljettu", en: "Remembers which notes were closed" }, time: untilCleared },
] as const satisfies readonly StoredItem[];

type LocalStorageKey = Extract<(typeof BROWSER_STORAGE)[number], { kind: "localStorage" }>["key"];

/** The only way to browser storage, so everything stored is on the list. Both throw when the browser stores nothing. */
export const readStored = (key: LocalStorageKey) => window.localStorage.getItem(key);
export const writeStored = (key: LocalStorageKey, value: string) => window.localStorage.setItem(key, value);
