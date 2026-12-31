import { formatEuros, formatStorefrontDate, instantInTimezone, intlLocale, type Locale } from "@/lib/format";
import { pickerPriceProblems } from "./picker-price-values";

/** The words of a picking trip that the admin's screens share with the server (#1189). Nothing here reads the database. */

export const TRIP_STATUSES = ["PLANNED", "CANCELLED"] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];
export const TRIP_ANSWERS = ["COMING", "NOT_COMING", "ASKED_AGAIN"] as const;
export type TripAnswer = (typeof TRIP_ANSWERS)[number];
/** Both hold a place: somebody who is asked again keeps theirs while they decide. */
export const HOLDS_A_PLACE: readonly TripAnswer[] = ["COMING", "ASKED_AGAIN"];
export const MAX_TRIP_PLACES = 99;
export const MEETING_PLACE_MAX = 200;

export type TripDetails = { businessDate: string; startTime: string; endTime: string; meetingPlace: string; places: number };
export type TripPrices = { cleanCents: number; needsCleaningCents: number | null };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What is wrong with the day, time, place and places, by field. `today` is the shop's day. */
export function tripDetailProblems({ businessDate, startTime, endTime, meetingPlace, places }: TripDetails, today: string): Partial<Record<keyof TripDetails, string>> {
  const place = meetingPlace.trim();
  return {
    ...(!DAY.test(businessDate) ? { businessDate: "Choose a day." } : businessDate < today ? { businessDate: "Choose today or a later day." } : {}),
    ...(!TIME.test(startTime) ? { startTime: "Write a time, such as 09:00." } : {}),
    ...(!TIME.test(endTime) ? { endTime: "Write a time, such as 13:00." } : TIME.test(startTime) && endTime <= startTime ? { endTime: "End after the start." } : {}),
    ...(place.length < 2 ? { meetingPlace: "Write the meeting place." } : place.length > MEETING_PLACE_MAX ? { meetingPlace: `Use at most ${MEETING_PLACE_MAX} letters.` } : {}),
    ...(!Number.isInteger(places) || places < 1 || places > MAX_TRIP_PLACES ? { places: `Use 1 to ${MAX_TRIP_PLACES}.` } : {}),
  };
}

/** The usual price rules, and Clean is needed: a trip without a price cannot be answered. */
export function tripPriceProblems(prices: { cleanCents: number | null; needsCleaningCents: number | null }): Partial<Record<keyof TripPrices, string>> {
  return prices.cleanCents === null ? { cleanCents: "Write the price for Clean." } : pickerPriceProblems(prices);
}

/** Lower for a picker: either level is cheaper, or Needs cleaning is no longer bought. Then people who said yes are asked again. */
export function lowersPrice(before: TripPrices, after: TripPrices) {
  return after.cleanCents < before.cleanCents
    || (before.needsCleaningCents !== null && (after.needsCleaningCents === null || after.needsCleaningCents < before.needsCleaningCents));
}

/** Whether the trip has started by the shop's clock: then the picker's own page takes no more answers (#1190). */
export function tripHasStarted({ businessDate, startTime }: Pick<TripDetails, "businessDate" | "startTime">, timezone: string, now = new Date()) {
  return instantInTimezone(businessDate, startTime, timezone) <= now;
}

/** 9.00–13.00, as the admin writes times. */
export function tripTime({ startTime, endTime }: Pick<TripDetails, "startTime" | "endTime">) {
  const time = (value: string) => value.replace(/^0(\d)/, "$1").replace(":", ".");
  return `${time(startTime)}–${time(endTime)}`;
}

const GROUP_WORDS = {
  fi: {
    trip: "Poimintaretki", meet: "Tapaamispaikka", pay: "Maksamme litralta", clean: "puhdistetut", needs: "puhdistamattomat",
    onlyClean: (price: string) => `Ostamme tätä marjaa vain puhdistettuna: ${price} litralta.`,
    free: (count: number) => count === 1 ? "1 paikka vapaana." : `${count} paikkaa vapaana.`, full: "Retki on täynnä.", ask: "Kerro, tuletko mukaan.",
  },
  en: {
    trip: "Picking trip", meet: "Meeting place", pay: "We pay per litre", clean: "clean", needs: "needs cleaning",
    onlyClean: (price: string) => `We buy this berry only clean: ${price} per litre.`,
    free: (count: number) => count === 1 ? "1 place free." : `${count} places free.`, full: "The trip is full.", ask: "Tell us if you are coming.",
  },
} as const;

/** One language of the text for the group chat. It has no names and no links, so it is safe to share. */
export function groupText(trip: TripDetails & TripPrices & { berry: string; taken: number }, locale: Locale) {
  const words = GROUP_WORDS[locale];
  const day = formatStorefrontDate(trip.businessDate, locale, locale === "fi" ? { weekday: "short", day: "numeric", month: "numeric" } : { weekday: "short", day: "numeric", month: "short" });
  const when = locale === "fi" ? `${day} klo ${tripTime(trip)}` : `${day}, ${tripTime(trip)}`;
  const euros = (cents: number) => formatEuros(cents, locale);
  const price = trip.needsCleaningCents === null ? words.onlyClean(euros(trip.cleanCents)) : `${words.pay}: ${words.clean} ${euros(trip.cleanCents)}, ${words.needs} ${euros(trip.needsCleaningCents)}.`;
  const free = Math.max(0, trip.places - trip.taken);
  return [
    `${words.trip}: ${trip.berry.toLocaleLowerCase(intlLocale(locale))}, ${when}.`,
    `${words.meet}: ${trip.meetingPlace}.`,
    price,
    ...(free === 0 ? [words.full] : [words.free(free), words.ask]),
  ].join(" ");
}
