import type { OrderLinkPage } from "@/domain/order-links";
import { formatStorefrontDate, type Locale } from "@/lib/format";
import { dayAlone, longDay, reservationWords, shortDay } from "./reservation-words";

export type OpenOrder = Extract<OrderLinkPage, { state: "OPEN" }>;
type Stage = OpenOrder["stage"];
/** `byEmail`: the shop has an email but no phone number. */
type Heading = { title: string; text?: string; byEmail?: string };

/** The words of the page of an order (#1218). Every look says the same. */
const words = {
  fi: {
    pageTitle: "Varauksesi",
    received: (name: string) => ({ title: `Hei ${name}, saimme varauksesi`, text: "Vahvistamme sen pian. Soitamme tai lähetämme viestin." }),
    confirmed: { title: "Varauksesi on vahvistettu" }, ready: { title: "Marjasi ovat valmiina" }, packed: { title: "Marjasi on pakattu" }, onTheWay: { title: "Marjasi ovat matkalla" },
    cancelled: { title: "Varauksesi on peruttu", text: "Voit varata uudelleen milloin vain." }, notCollected: { title: "Varausta ei noudettu", text: "Soita tai lähetä viesti, jos haluat vielä marjoja.", byEmail: "Lähetä sähköpostia, jos haluat vielä marjoja." },
    howWasIt: (name: string) => ({ title: `Kiitos, ${name}!`, text: "Kerro, millainen kokemus oli. Arvostelusi auttaa muita." }),
    thanks: (name: string) => ({ title: `Kiitos, ${name}!`, text: "Toivottavasti marjat maistuvat." }),
    reviewed: { title: "Kiitos arvostelusta!", text: "Luemme jokaisen arvostelun ennen julkaisua." },
    ended: { title: "Linkki on vanhentunut", text: reservationWords.fi.weHelp, byEmail: reservationWords.fi.weHelpByEmail },
    notWorking: { title: "Linkki ei toimi", text: "Tarkista viesti tai soita meille.", byEmail: "Tarkista viesti tai lähetä meille sähköpostia." },
    order: "Varauksesi", berries: "Marjat", day: "Päivä", collected: "Noudettu", delivered: "Toimitettu", verified: "Vahvistettu ostaja",
    today: "tänään", onDay: (day: string) => day, by: (time: string) => `klo ${time.replace(":", ".")} mennessä`, at: (day: string, time: string) => `${day} klo ${time.replace(":", ".")}`,
    seeYou: (when: string) => `Nähdään ${when}`, youCollect: (when: string) => `Voit noutaa ne ${when}`, weBring: (when: string) => `Tuomme marjat ${when}`, weBringThem: (when: string) => `Tuomme ne ${when}`,
    steps: "Varauksen vaiheet", done: "Valmis", step: { RECEIVED: "Varaus saatu", CONFIRMED: "Vahvistettu", READY: "Valmis noudettavaksi", ON_THE_WAY: "Matkalla" },
    place: "Paikka", map: "Avaa kartta", newTab: "avautuu uuteen välilehteen", home: "Kotiinkuljetus", yourAddress: "Antamaasi osoitteeseen",
    price: "Hinta", feeIncluded: (fee: string) => `Sisältää kuljetuksen ${fee}`, freeDelivery: "Sisältää kuljetuksen", feeLater: "Kuljetuksen hinta sovitaan erikseen", paid: "Maksettu", left: (sum: string) => `Maksamatta ${sum}`,
    tellUs: { PICKUP: "Jos et pääse tulemaan, kerro meille mahdollisimman pian.", DELIVERY: "Jos et voi ottaa toimitusta vastaan, kerro meille mahdollisimman pian." }, reserveAgain: "Varaa marjoja",
    askToCancel: { PICKUP: "En pääse tulemaan", DELIVERY: "En voi ottaa toimitusta vastaan" },
    reach: { phone: "soita tai lähetä viesti", email: "lähetä sähköpostia" }, changeDay: (reach: string) => `Jos haluat vaihtaa päivää, ${reach}.`,
    cancelQuestion: "Haluatko perua varauksen?", cancelText: { PICKUP: "Kerromme henkilökunnalle, ettet pääse tulemaan.", DELIVERY: "Kerromme henkilökunnalle, ettet voi ottaa toimitusta vastaan." }, untilCancelled: "Varaus on voimassa, kunnes vahvistamme perumisen.",
    cancelYes: "Kyllä, pyydä perumista", cancelNo: "En, pidän varauksen", cancelSending: "Lähetetään…", cancelNotSent: "Pyyntöä ei lähetetty. Yritä uudelleen.",
    cancelAsked: "Pyysit varauksen perumista", cancelAskedText: { PICKUP: "Kerroit, ettet pääse tulemaan.", DELIVERY: "Kerroit, ettet voi ottaa toimitusta vastaan." },
    afterAll: { PICKUP: (reach: string) => `Jos pääsetkin tulemaan, ${reach}.`, DELIVERY: (reach: string) => `Jos voitkin ottaa sen vastaan, ${reach}.` },
    ownPage: "Varauksesi oma sivu", ownPageText: "Näet sivulta, milloin varaus on vahvistettu, ja päivän, paikan ja hinnan. Ota linkki talteen, niin löydät sivun myöhemmin.", openPage: "Avaa varauksen sivu", sendLink: "Lähetä linkki itselleni",
    linkCopied: "Linkki on kopioitu. Liitä se viestiin tai muistiinpanoihin.", linkNotCopied: "Linkkiä ei voitu kopioida. Avaa sivu ja tallenna sen osoite.",
  },
  en: {
    pageTitle: "Your reservation",
    received: (name: string) => ({ title: `Hello ${name}, we have your reservation`, text: "We will confirm it soon. We will call or send a message." }),
    confirmed: { title: "Your reservation is confirmed" }, ready: { title: "Your berries are ready" }, packed: { title: "Your berries are packed" }, onTheWay: { title: "Your berries are on the way" },
    cancelled: { title: "Your reservation is cancelled", text: "You can reserve again at any time." }, notCollected: { title: "The reservation was not collected", text: "Call or send a message if you still want berries.", byEmail: "Send an email if you still want berries." },
    howWasIt: (name: string) => ({ title: `Thank you, ${name}!`, text: "Tell us how it went. Your review helps others." }),
    thanks: (name: string) => ({ title: `Thank you, ${name}!`, text: "We hope you enjoy the berries." }),
    reviewed: { title: "Thank you for the review!", text: "We read every review before it is published." },
    ended: { title: "This link has ended", text: reservationWords.en.weHelp, byEmail: reservationWords.en.weHelpByEmail },
    notWorking: { title: "This link does not work", text: "Check the message or call us.", byEmail: "Check the message or send us an email." },
    order: "Your reservation", berries: "Berries", day: "Day", collected: "Collected", delivered: "Delivered", verified: "Verified buyer",
    today: "today", onDay: (day: string) => `on ${day}`, by: (time: string) => `by ${time}`, at: (day: string, time: string) => `${day}, ${time}`,
    seeYou: (when: string) => `See you ${when}`, youCollect: (when: string) => `You can pick them up ${when}`, weBring: (when: string) => `We bring the berries ${when}`, weBringThem: (when: string) => `We bring them ${when}`,
    steps: "Steps of the reservation", done: "Done", step: { RECEIVED: "Reservation received", CONFIRMED: "Confirmed", READY: "Ready for pickup", ON_THE_WAY: "On the way" },
    place: "Place", map: "Open the map", newTab: "opens in a new tab", home: "Home delivery", yourAddress: "To the address you gave",
    price: "Price", feeIncluded: (fee: string) => `Includes delivery ${fee}`, freeDelivery: "Includes delivery", feeLater: "Delivery price is agreed separately", paid: "Paid", left: (sum: string) => `Still to pay ${sum}`,
    tellUs: { PICKUP: "If you can’t come, please tell us as soon as possible.", DELIVERY: "If you can’t take the delivery, please tell us as soon as possible." }, reserveAgain: "Reserve berries",
    askToCancel: { PICKUP: "I can’t come", DELIVERY: "I can’t take the delivery" },
    reach: { phone: "call or send a message", email: "send an email" }, changeDay: (reach: string) => `To change the day, ${reach}.`,
    cancelQuestion: "Do you want to cancel the reservation?", cancelText: { PICKUP: "We will tell our staff that you can’t come.", DELIVERY: "We will tell our staff that you can’t take the delivery." }, untilCancelled: "The reservation stays until we confirm the cancellation.",
    cancelYes: "Yes, ask to cancel", cancelNo: "No, keep it", cancelSending: "Sending…", cancelNotSent: "The request was not sent. Try again.",
    cancelAsked: "You asked to cancel", cancelAskedText: { PICKUP: "You told us that you can’t come.", DELIVERY: "You told us that you can’t take the delivery." },
    afterAll: { PICKUP: (reach: string) => `If you can come after all, ${reach}.`, DELIVERY: (reach: string) => `If you can take it after all, ${reach}.` },
    ownPage: "Your reservation page", ownPageText: "See when your reservation is confirmed, and its day, place and price. Keep the link so you can find the page later.", openPage: "Open my reservation page", sendLink: "Send the link to myself",
    linkCopied: "The link is copied. Paste it in a message or your notes.", linkNotCopied: "The link could not be copied. Open the page and save its address.",
  },
};
export const orderWords = words;

/** "torstaina 12.8." or "tänään". Nothing after the planned day. */
function plannedDay({ fulfillmentDate: day }: OpenOrder, locale: Locale, today: string) {
  if (day < today) return null;
  return day === today ? words[locale].today : words[locale].onDay(longDay(day, locale));
}

/** What matters most now. The form decides first: after the handover an order can still have none (#1217). `canReserve`: the web shop is not paused, and the season is not over. */
export function orderHeading(order: OrderLinkPage, locale: Locale, today: string, { canReserve, seasonOver }: { canReserve: boolean; seasonOver: boolean }): Heading {
  const t = words[locale];
  if (order.state !== "OPEN") return order.state === "ENDED" ? t.ended : t.notWorking;
  if (order.review === "FORM") return t.howWasIt(order.firstName);
  if (order.review === "SENT") return t.reviewed;
  const day = plannedDay(order, locale, today);
  const delivery = order.fulfillmentMethod === "DELIVERY";
  const weBringThem = day ? sentence(t.weBringThem(day)) : undefined;
  switch (order.stage) {
    case "RECEIVED": return t.received(order.firstName);
    case "CONFIRMED": return { ...t.confirmed, text: day ? sentence((delivery ? t.weBring : t.seeYou)(day)) : undefined };
    case "READY": return delivery ? { ...t.packed, text: weBringThem } : { ...t.ready, text: day ? sentence(t.youCollect([day, latest(order, locale)].filter(Boolean).join(" "))) : undefined };
    case "ON_THE_WAY": return { ...t.onTheWay, text: weBringThem };
    case "CANCELLED": return canReserve ? t.cancelled : { title: t.cancelled.title };
    case "NOT_PICKED_UP": return seasonOver ? { title: t.notCollected.title } : t.notCollected;
    case "HANDED_OVER": return t.thanks(order.firstName);
  }
}

/** With one full stop, also after "12.8.". */
const sentence = (text: string) => text.replace(/\.?$/, ".");

/** "klo 20.00 mennessä": the shop has only the latest time (owner, 31 December 2026). Every pickup time that customers read is said this way (#1421). */
export const byTime = (time: string | null | undefined, locale: Locale) => time ? words[locale].by(time) : null;
export const latest = ({ coming }: OpenOrder, locale: Locale) => byTime(coming?.pickup?.time, locale);

export function stepName(stage: Stage, { fulfillmentMethod }: OpenOrder, locale: Locale) {
  const t = words[locale];
  if (stage === "HANDED_OVER") return fulfillmentMethod === "DELIVERY" ? t.delivered : t.collected;
  return t.step[stage as keyof typeof t.step];
}
/** "ma 9.8. klo 14.12" */
export const stepTime = ({ day, time }: { day: string; time: string }, locale: Locale) => words[locale].at(shortDay(day, locale), time);

/** "Noudettu 12.8.", with the year when it is another one. Before the handover the planned day: "Torstai 12.8.". */
export function orderDay({ handedOverOn, fulfillmentDate, fulfillmentMethod }: OpenOrder, locale: Locale, today: string) {
  if (!handedOverOn) return dayAlone(fulfillmentDate, locale);
  const day = formatStorefrontDate(handedOverOn, locale, { day: "numeric", month: locale === "fi" ? "numeric" : "long", ...handedOverOn.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" } });
  return `${fulfillmentMethod === "DELIVERY" ? words[locale].delivered : words[locale].collected} ${day}`;
}
