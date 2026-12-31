import { formatLitres, type Locale } from "@/lib/format";
import { capital, dayAlone, longDay } from "./reservation-words";

/**
 * The words of a reservation in the chat (#1210), the same in every new look. The owner approved them on 31 December
 * 2026. The form, the refusals, the payment text and the confirmation use `reservation-words.ts`, as the page does.
 */
const words = {
  fi: {
    whichBerry: "Mitä marjaa haluat?", twoBerries: "Teemme yhden varauksen kerrallaan. Kumpi ensin?",
    howMuch: "Kuinka paljon? Voit myös kirjoittaa määrän, esim. 40 litraa.",
    sizes: (list: string) => `Myymme näitä kokoja: ${list} litraa.`, several: (litres: string) => `${litres} litran ämpäreitä voit ottaa monta.`,
    tooMuch: "Yhdelläkään päivällä ei ole näin paljon. Valitse pienempi määrä tai kirjoita henkilökunnalle.", tooMuchCall: "Yhdelläkään päivällä ei ole näin paljon. Valitse pienempi määrä tai soita meille.",
    whichDay: "Mille päivälle?", method: "Noudatko marjat vai tuommeko ne?", collect: "Noudan itse", bring: "Tuokaa kotiin",
    summary: "Onko kaikki oikein?", berries: "Marjat", day: "Päivä", how: "Tapa", who: "Nimi ja numero", address: "Osoite", price: "Hinta",
    change: "Muuta", stop: "Lopeta varaaminen", pressButton: "Paina ”Lähetä varauspyyntö”, kun kaikki on oikein.",
    goOn: "Jatketaan varausta.", stopped: "Selvä, lopetin varaamisen. Mitään ei tallennettu.", another: "Varaa toinen marja", page: "Avaa varaussivu",
    off: "Keskustelussa ei voi juuri nyt varata. Voit varata varaussivulla.",
    limit: "Varausta ei lähetetty. Yhteydestäsi tuli lyhyessä ajassa liian monta varausta. Soita meille tai varaa varaussivulla.",
    preview: "Tämä on esikatselu. Varausta ei lähetetä.",
  },
  en: {
    whichBerry: "Which berry would you like?", twoBerries: "We make one reservation at a time. Which one first?",
    howMuch: "How much? You can also write the amount, such as 40 litres.",
    sizes: (list: string) => `We sell these sizes: ${list} litres.`, several: (litres: string) => `You can take many ${litres}-litre buckets.`,
    tooMuch: "No day has this much left. Choose a smaller amount or write to our staff.", tooMuchCall: "No day has this much left. Choose a smaller amount or call us.",
    whichDay: "For which day?", method: "Do you collect the berries, or do we bring them?", collect: "I collect them", bring: "Bring them home",
    summary: "Is everything right?", berries: "Berries", day: "Day", how: "How", who: "Name and number", address: "Address", price: "Price",
    change: "Change", stop: "Stop reserving", pressButton: "Press “Send reservation request” when everything is right.",
    goOn: "Let us continue the reservation.", stopped: "All right, I stopped. Nothing was saved.", another: "Reserve another berry", page: "Open the reservation page",
    off: "You can't reserve in the chat right now. You can use the reservation page.",
    limit: "Your reservation was not sent. Too many came from your connection in a short time. Call us or use the reservation page.",
    preview: "This is a preview. No reservation is sent.",
  },
};

export type ChatOrderWords = (typeof words)["fi"];
export const chatOrderWords: Record<Locale, ChatOrderWords> = words;

/** "We sell these sizes: 2, 5 and 10 litres. You can take many 10-litre buckets." */
export function sizesText({ volumesMl, severalMl }: { volumesMl: number[]; severalMl?: number }, locale: Locale) {
  const list = new Intl.ListFormat(locale === "fi" ? "fi" : "en-GB").format(volumesMl.map((volume) => formatLitres(volume, locale)));
  return `${words[locale].sizes(list)}${severalMl ? ` ${words[locale].several(formatLitres(severalMl, locale))}` : ""}`;
}

/** Why the day does not fit. `again`: the customer asked for the same full day once more. */
export function dayText({ date, remainingMl, reason, again }: { date: string; remainingMl: number; reason: "full" | "few" | "closed"; again: boolean }, locale: Locale) {
  const fi = locale === "fi", day = capital(longDay(date, locale));
  if (reason === "few") return fi ? `${day} on vain ${formatLitres(remainingMl, locale)} litraa.` : `${day} has only ${formatLitres(remainingMl, locale)} litres.`;
  if (reason === "full" && again) return fi ? `${dayAlone(date, locale)} on edelleen täynnä.` : `${day} is still full.`;
  return fi ? `${day} ei ole vapaata.` : `${day} is not free.`;
}

/**
 * The message to staff, which the customer reads before sending it. Only names with a safe ending are bent
 * ("mustikkaa", "bilberries"); of any other the name stands first: "Kantarelli, 10 litraa".
 */
export function askStaffText({ name, volumeMl, date, full }: { name: string; volumeMl?: number; date?: string; full?: boolean }, locale: Locale) {
  const fi = locale === "fi", litres = volumeMl === undefined ? "" : `${formatLitres(volumeMl, locale)} ${fi ? "litraa" : "litres"}`;
  const bent = fi ? /[aä]$/.test(name) && `${name.toLowerCase()}${name.at(-1)}` : /berry$/i.test(name) && name.toLowerCase().replace(/y$/, "ies");
  const wanted = bent ? (fi ? `Haluaisin ${litres && `${litres} `}${bent}` : `I would like ${litres && `${litres} of `}${bent}`) : [name, litres].filter(Boolean).join(", ");
  const day = date ? `, ${longDay(date, locale)}` : "";
  // A Finnish date ends in a full stop already.
  return `${wanted}${day}${fi && day ? "" : "."}${full ? (fi ? " Päivä on täynnä." : " The day is full.") : ""} ${fi ? "Löytyisikö silti jotain?" : "Could you still help?"}`;
}
