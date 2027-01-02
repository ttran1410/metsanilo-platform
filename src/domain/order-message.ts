import type { orders } from "@/db/schema";
import { formatShortEuros as euros, formatLitres, formatStorefrontDate, type Locale } from "@/lib/format";
import { formatPhone } from "./phone-number";

/** What staff write to the customer about. */
export type MessageMoment = "NEW" | "CONFIRMED" | "READY" | "OUT_FOR_DELIVERY" | "CANCELLED" | "NO_SHOW" | "REVIEW";
export type MessageOrder = Pick<typeof orders.$inferSelect, "publicReference" | "locale" | "customerName" | "productNameFi" | "productNameEn" | "volumeMl" | "fulfillmentDate" | "fulfillmentMethod" | "pickupName" | "pickupTime" | "itemSubtotalCents" | "finalTotalCents">;

/** One sentence of parts, with one full stop, also after "12.8.". */
const sentence = (start: string, ...parts: Array<string | null | undefined>) => `${start} ${parts.filter(Boolean).join(", ")}`.trim().replace(/\.?$/, ".");
/** Where the private link goes in a message. Staff see this and not the long address, and may move it (#1190, #1219). */
export const LINK_PLACE = "[linkki]";
export const firstName = (name: string) => name.trim().split(/\s+/)[0];

/** The words that messages about an order share. `late`: the planned day is over, so a message leaves it out, with its time. */
function orderWords(order: MessageOrder, today: string) {
  const { locale, fulfillmentDate: day } = order;
  const fi = locale === "fi";
  const pickup = order.fulfillmentMethod === "PICKUP";
  return {
    fi, pickup, late: day < today,
    berries: `${fi ? order.productNameFi : order.productNameEn} ${formatLitres(order.volumeMl, locale)} l`,
    date: formatStorefrontDate(day, locale, fi ? { day: "numeric", month: "numeric" } : { day: "numeric", month: "long" }),
    weekday: formatStorefrontDate(day, locale, { weekday: "long" }),
    by: pickup && order.pickupTime ? fi ? ` klo ${order.pickupTime.replace(":", ".")} mennessä` : ` by ${order.pickupTime}` : "",
  };
}

/** What was agreed: the berries, the day, the pickup place and the price, never the customer's address. */
function agreedLines(start: string, order: MessageOrder, today: string) {
  const { fi, pickup, late, berries, date, weekday, by } = orderWords(order, today);
  const { locale } = order;
  return [
    sentence(start, berries, late ? null : pickup ? `${weekday} ${date}${by}` : fi ? `kotiinkuljetus ${weekday}na ${date}` : `delivery on ${weekday} ${date}`, pickup ? order.pickupName : null),
    order.finalTotalCents === null
      ? fi ? `Marjojen hinta ${euros(order.itemSubtotalCents, locale)}. Ilmoitamme kuljetusmaksun erikseen.` : `The berries cost ${euros(order.itemSubtotalCents, locale)}. We will tell you the delivery fee separately.`
      : `${fi ? "Hinta" : "Price"} ${euros(order.finalTotalCents, locale)}${pickup ? "" : fi ? ", sisältää kuljetuksen" : ", delivery included"}.`,
  ];
}
const confirmedStart = (fi: boolean) => fi ? "Varauksesi on vahvistettu:" : "Your reservation is confirmed:";
/** A text message with a no-break space is sent as a longer kind of message. */
const plainSpaces = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");

/**
 * The message staff can send, in the order's language (#925). The berry stands in its basic form, because the code
 * cannot bend Finnish words. `today` is the shop's day. `withLink` names the order's page (#1219); asking for a review always does.
 */
export function orderMessage(order: MessageOrder, moment: MessageMoment, today: string, { withLink = false } = {}) {
  const { fi, pickup, late, berries, date, weekday, by } = orderWords(order, today);
  /** "torstaina 12.8.": every Finnish weekday takes the same ending. */
  const onDay = order.fulfillmentDate === today ? fi ? "tänään" : "today" : fi ? `${weekday}na ${date}` : `on ${weekday} ${date}`;

  const lines: string[] = [];
  if (moment === "NEW") {
    lines.push(sentence(fi ? "Saimme varauksesi:" : "We received your reservation:", berries, late ? null : `${weekday} ${date}`), fi ? "Vahvistamme sen pian." : "We will confirm it soon.");
  } else if (moment === "CANCELLED") {
    lines.push(fi ? `Varauksesi ${order.publicReference} on peruttu.` : `Your reservation ${order.publicReference} is cancelled.`);
  } else if (moment === "NO_SHOW") {
    if (fi) lines.push(pickup ? `Varaustasi ${order.publicReference} ei noudettu.` : `Emme saaneet toimitettua varaustasi ${order.publicReference}.`, "Soita tai vastaa tähän viestiin, jos haluat vielä marjoja.");
    else lines.push(pickup ? `Your reservation ${order.publicReference} was not collected.` : `We could not deliver your reservation ${order.publicReference}.`, "Call us or answer this message if you still want berries.");
  } else if (moment === "REVIEW") {
    // Neutral words, no reward and no offer (owner, 31 December 2026).
    lines.push(sentence(fi ? "Kiitos tilauksesta:" : "Thank you for your order:", berries), fi ? `Millainen kokemus oli? Voit kirjoittaa arvostelun täällä: ${LINK_PLACE}\nVoit myös vain vastata tähän viestiin.` : `How was it? You can write a review here: ${LINK_PLACE}\nYou can also just answer this message.`);
  } else if (moment === "CONFIRMED") {
    lines.push(...agreedLines(confirmedStart(fi), order, today));
  } else if (moment === "OUT_FOR_DELIVERY") {
    lines.push(sentence(fi ? "Marjasi ovat matkalla:" : "Your berries are on the way:", berries));
  } else if (pickup) {
    lines.push(sentence(fi ? "Marjasi ovat valmiina:" : "Your berries are ready:", berries));
    if (!late) lines.push(sentence(fi ? "Voit noutaa ne" : "You can pick them up", `${onDay}${by}`, order.pickupName));
    else if (order.pickupName) lines.push(sentence(fi ? "Noutopaikka:" : "Pickup point:", order.pickupName));
  } else {
    lines.push(sentence(fi ? "Marjasi on pakattu:" : "Your berries are packed:", berries));
    if (!late) lines.push(sentence(fi ? "Tuomme ne" : "We will bring them", onDay));
  }
  if (withLink && moment !== "REVIEW") lines.push(`${fi ? "Tiedot löydät täältä:" : "You can find the details here:"} ${LINK_PLACE}`);
  return plainSpaces(`${fi ? "Hei" : "Hello"} ${firstName(order.customerName)}! ${lines.join(" ")}\n${fi ? "Terveisin" : "Best regards,"} Metsänilo`);
}

/**
 * The reply that waits in a conversation after staff made an order from it (#1204). The only chat text with facts of an
 * order (owner, 31 December 2026), because staff agreed them with this visitor just now. `name` is the first name the
 * visitor typed or that somebody checked, else empty: never another saved name.
 */
export function newOrderReply(order: MessageOrder, { name, confirmed, today }: { name: string; confirmed: boolean; today: string }) {
  const fi = order.locale === "fi";
  const start = confirmed ? confirmedStart(fi) : fi ? "Varauksesi on kirjattu:" : "We have written down your reservation:";
  return plainSpaces([`${fi ? "Hei" : "Hello"}${name && ` ${name}`}!`, ...agreedLines(start, order, today), !confirmed && (fi ? "Vahvistamme sen vielä erikseen." : "We will confirm it separately.")].filter(Boolean).join(" "));
}

/** The ready texts of the inbox (#1204), in the order staff see them. They hold nothing about an order (only `newOrderReply` does): anybody can type any number in the chat. */
export const READY_TEXTS = [{ key: "WE_CALL", title: "Thanks, we call today" }, { key: "PICKUP", title: "Pickup place and time" }, { key: "CANCELLED", title: "Cancelled" }] as const;
/** What a text could not fill in. Staff write it before the reply can be sent. */
const NO_PLACE: Record<Locale, string> = { fi: "[paikka]", en: "[place]" };
/** The first blank in a reply. Only our own words: a person's own brackets stop nothing. */
export const blankIn = (text: string) => Object.values(NO_PLACE).filter((blank) => text.includes(blank)).sort((one, other) => text.indexOf(one) - text.indexOf(other))[0];

/** One ready text. Without "Terveisin Metsänilo", because the chat shows who writes. `pickup` is `pickupDetails`. */
export function readyText(key: (typeof READY_TEXTS)[number]["key"], { language, name, pickup }: { language: Locale; name: string; pickup: { name: string; address: string; time: string } }) {
  const fi = language === "fi";
  const lines = key === "WE_CALL" ? [fi ? "Kiitos viestistä. Soitamme sinulle vielä tänään." : "Thank you for the message. We will call you today."]
    : key === "CANCELLED" ? [fi ? "Varauksesi on nyt peruttu. Tervetuloa uudelleen!" : "Your reservation is now cancelled. Welcome back another time!"]
      : [
        sentence(fi ? "Noutopaikka:" : "Pickup place:", ...(pickup.name.trim() ? [pickup.name.trim(), pickup.address.trim()] : [NO_PLACE[language]])),
        pickup.time && (fi ? `Nouto klo ${pickup.time.replace(":", ".")} mennessä.` : `Pick up by ${pickup.time}.`),
        fi ? "Kerro myyjälle varausnumerosi." : "Tell the seller your reservation number.",
      ];
  return `${fi ? "Hei" : "Hello"}${name && ` ${name}`}! ${lines.filter(Boolean).join(" ")}`;
}

/** For a customer who answered in a message: may the shop publish it, and how many stars. Staff do not guess either (#1219). */
export const publishQuestion = (locale: Locale, name: string) => locale === "fi"
  ? `Kiitos palautteesta! Saammeko julkaista sen sivullamme nimellä ${name}? Montako tähteä antaisit, 1–5?`
  : `Thank you for your feedback! May we publish it on our website with the name ${name}? How many stars would you give, 1–5?`;

export type MessagePlace = { language: Locale; name: string; productName: Record<Locale, string>; wantedMl: number; fulfillmentDate: string | null; /** For any new day: the day found (#1209). */ suggestedDate?: string | null; /** The day takes orders now. */ dayOpen: boolean; freeMl: number };

/**
 * The message to somebody on the waiting list (#1197), in their language: the day they wanted, or the one found for any new
 * day, has litres, or, with `days`,
 * which other days have enough now. Nothing is held for them, so it asks for an answer soon. The Finnish names the
 * berries after a colon, because the code cannot bend Finnish words (#1376).
 */
export function waitingMessage(place: MessagePlace, { days, phone }: { days?: string[]; /** The shop's own, under the greeting; none when empty. */ phone?: string } = {}) {
  const locale = place.language;
  const fi = locale === "fi";
  const berries = `${place.productName[locale]} ${formatLitres(place.wantedMl, locale)} l`;
  /** "perjantaina 6.8." or "on Friday 6 August": every Finnish weekday takes the same ending. */
  const onDay = (day: string) => {
    const date = formatStorefrontDate(day, locale, fi ? { day: "numeric", month: "numeric" } : { day: "numeric", month: "long" });
    const weekday = formatStorefrontDate(day, locale, { weekday: "long" });
    return fi ? `${weekday}na ${date}` : `on ${weekday} ${date}`;
  };
  const free = place.fulfillmentDate ?? place.suggestedDate;
  const lines: string[] = [];
  if (days) {
    const named = days.map(onDay);
    const list = named.length > 1 ? `${named.slice(0, -1).join(", ")} ${fi ? "ja" : "and"} ${named.at(-1)}` : named[0] ?? "";
    // Only true when the day takes orders and has too few litres: not when it has room, is closed, or the berry is not sold.
    if (place.fulfillmentDate && place.dayOpen && place.freeMl < place.wantedMl) lines.push(fi ? `Toivomasi päivä ${formatStorefrontDate(place.fulfillmentDate, locale, { day: "numeric", month: "numeric" })} on yhä täynnä.` : `The day you wanted, ${formatStorefrontDate(place.fulfillmentDate, locale, { weekday: "long", day: "numeric", month: "long" })}, is still full.`);
    lines.push(fi ? sentence("Nyt on vapaana:", berries, list) : sentence(`We have ${berries} free`, list));
    lines.push(named.length > 1
      ? fi ? "Sopisiko jokin näistä päivistä? Kerro päivä, niin teemme varauksen." : "Would one of these days suit you? Tell us the day, and we will make the reservation."
      : fi ? "Sopisiko se? Vastaa kyllä, niin teemme varauksen." : "Would that suit you? Answer yes, and we will make the reservation.");
  } else if (free) {
    lines.push(fi ? sentence("Nyt on vapaana:", berries, onDay(free)) : sentence(`We now have ${berries} free`, onDay(free)));
    lines.push(fi ? "Haluatko ne vielä? Vastaathan pian, koska marjoja voi varata myös verkkokaupasta." : "Do you still want them? Please answer soon, because the berries can also be reserved online.");
  }
  const signed = [`${fi ? "Terveisin" : "Best regards,"} Metsänilo`, phone && formatPhone(phone)].filter(Boolean).join("\n");
  return plainSpaces(`${fi ? "Hei" : "Hello"} ${firstName(place.name)}! ${lines.join(" ")}\n${signed}`);
}
