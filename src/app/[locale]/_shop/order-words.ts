import type { OrderLinkPage } from "@/domain/order-links";
import { formatStorefrontDate, type Locale } from "@/lib/format";
import { capital, longDay, reservationWords } from "./reservation-words";

type OpenOrder = Extract<OrderLinkPage, { state: "OPEN" }>;
/** `byEmail`: the shop has an email but no phone number. */
type Heading = { title: string; text?: string; byEmail?: string };

/** The words of the page of an order (#1218). Every look says the same. */
const words = {
  fi: {
    pageTitle: "Varauksesi",
    received: (name: string) => ({ title: `Hei ${name}, saimme varauksesi`, text: "Vahvistamme sen pian. Soitamme tai lähetämme viestin." }),
    confirmed: { title: "Varauksesi on vahvistettu" }, ready: { title: "Marjasi ovat valmiina" }, packed: { title: "Marjasi on pakattu" }, onTheWay: { title: "Marjasi ovat matkalla" },
    cancelled: { title: "Varauksesi on peruttu" }, notCollected: { title: "Varausta ei noudettu", text: "Soita tai lähetä viesti, jos haluat vielä marjoja.", byEmail: "Lähetä sähköpostia, jos haluat vielä marjoja." },
    howWasIt: (name: string) => ({ title: `Kiitos, ${name}!`, text: "Kerro, millainen kokemus oli. Arvostelusi auttaa muita." }),
    thanks: (name: string) => ({ title: `Kiitos, ${name}!`, text: "Toivottavasti marjat maistuvat." }),
    reviewed: { title: "Kiitos arvostelusta!", text: "Luemme jokaisen arvostelun ennen julkaisua." },
    ended: { title: "Linkki on vanhentunut", text: reservationWords.fi.weHelp, byEmail: reservationWords.fi.weHelpByEmail },
    notWorking: { title: "Linkki ei toimi", text: "Tarkista viesti tai soita meille.", byEmail: "Tarkista viesti tai lähetä meille sähköpostia." },
    order: "Varauksesi", berries: "Marjat", day: "Päivä", collected: "Noudettu", delivered: "Toimitettu", verified: "Vahvistettu ostaja",
  },
  en: {
    pageTitle: "Your reservation",
    received: (name: string) => ({ title: `Hello ${name}, we have your reservation`, text: "We will confirm it soon. We will call or send a message." }),
    confirmed: { title: "Your reservation is confirmed" }, ready: { title: "Your berries are ready" }, packed: { title: "Your berries are packed" }, onTheWay: { title: "Your berries are on the way" },
    cancelled: { title: "Your reservation is cancelled" }, notCollected: { title: "The reservation was not collected", text: "Call or send a message if you still want berries.", byEmail: "Send an email if you still want berries." },
    howWasIt: (name: string) => ({ title: `Thank you, ${name}!`, text: "Tell us how it went. Your review helps others." }),
    thanks: (name: string) => ({ title: `Thank you, ${name}!`, text: "We hope you enjoy the berries." }),
    reviewed: { title: "Thank you for the review!", text: "We read every review before it is published." },
    ended: { title: "This link has ended", text: reservationWords.en.weHelp, byEmail: reservationWords.en.weHelpByEmail },
    notWorking: { title: "This link does not work", text: "Check the message or call us.", byEmail: "Check the message or send us an email." },
    order: "Your reservation", berries: "Berries", day: "Day", collected: "Collected", delivered: "Delivered", verified: "Verified buyer",
  },
} satisfies Record<Locale, Record<string, Heading | string | ((name: string) => Heading)>>;
export const orderWords = words;

/** What matters most now. The form decides first: after the handover an order can still have none (#1217). */
export function orderHeading(order: OrderLinkPage, locale: Locale): Heading {
  const t = words[locale];
  if (order.state !== "OPEN") return order.state === "ENDED" ? t.ended : t.notWorking;
  if (order.review === "FORM") return t.howWasIt(order.firstName);
  if (order.review === "SENT") return t.reviewed;
  switch (order.stage) {
    case "RECEIVED": return t.received(order.firstName);
    case "CONFIRMED": return t.confirmed;
    case "READY": return order.fulfillmentMethod === "DELIVERY" ? t.packed : t.ready;
    case "ON_THE_WAY": return t.onTheWay;
    case "CANCELLED": return t.cancelled;
    case "NOT_PICKED_UP": return t.notCollected;
    case "HANDED_OVER": return t.thanks(order.firstName);
  }
}

/** "Noudettu 12.8.", with the year when it is another one. Before the handover the planned day: "Torstaina 12.8.". */
export function orderDay({ handedOverOn, fulfillmentDate, fulfillmentMethod }: OpenOrder, locale: Locale, today: string) {
  if (!handedOverOn) return capital(longDay(fulfillmentDate, locale));
  const day = formatStorefrontDate(handedOverOn, locale, { day: "numeric", month: locale === "fi" ? "numeric" : "long", ...handedOverOn.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" } });
  return `${fulfillmentMethod === "DELIVERY" ? words[locale].delivered : words[locale].collected} ${day}`;
}
