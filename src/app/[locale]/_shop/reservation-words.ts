import type { PaymentMethod } from "@/domain/payment-methods";
import { formatEuros, formatLitres, formatStorefrontDate, intlLocale, type Locale } from "@/lib/format";

/** The words of the reservation. Every new look says the same. */
const words = {
  fi: {
    back: "Takaisin", step: (step: number) => `Vaihe ${step}/3`, reserveTitle: "Varaa marjoja", berryTitle: "Mitä haluat varata?", dayTitle: "Mikä päivä sopii?", detailsTitle: "Kenelle varaus tulee?", sentTitle: "Varauspyyntö on lähetetty",
    changeBerry: "Vaihda marja tai koko", keepBerry: "Älä vaihda", changed: "Vaihdettu", changeDay: "Vaihda päivä", otherDay: "Eri päivänä",
    bucket: (litres: string) => `${litres}\u00a0l ämpäri`, smaller: "Pienempi koko, yksi varausta kohti:", severalNote: "yksi tai useita", oneNote: "yksi varausta kohti", bestPrice: "Paras hinta / l",
    howMany: "Kuinka monta 10 litran ämpäriä?", buckets: (count: number) => count === 1 ? "1 ämpäri" : `${count} ämpäriä`, more: "Enemmän", typeNumber: "Kirjoita määrä", less: "Vähennä", add: "Lisää",
    most: (count: number) => `Tätä marjaa riittää nyt enintään ${count} ${count === 1 ? "ämpäri" : "ämpäriä"} yhdelle päivälle.`, lowered: (count: number) => `Muutimme määräksi ${count}.`,
    onlyOne: (litres: string) => `${litres}\u00a0litran koko: yksi varausta kohti.`, severalOf10: "10 litran ämpäreitä voi varata useita.",
    days: "Vapaat päivät", left: (litres: string) => `${litres}\u00a0l jäljellä`, only: (litres: string) => `Vain ${litres}\u00a0l`, full: "Täynnä", closed: "Suljettu", noDaysNow: "Ei päiviä juuri nyt", noDays: "Vapaita päiviä ei ole juuri nyt. Soita tai laita viesti, niin autamme.",
    whyFull: "täynnä", whyFew: (litres: string) => `vain ${litres}\u00a0l jäljellä`, whyClosed: "tälle päivälle ei voi varata", whyHelp: "Yliviivattua päivää ei voi valita. Paina päivää, niin näet syyn.",
    chosen: "Valittu", chooseDayFirst: "Valitse ensin päivä", previousMonth: "Edellinen kuukausi", nextMonth: "Seuraava kuukausi",
    lost: {
      berry: { title: (day: string) => `Päivälle ${day} ei ole tarpeeksi jäljellä`, text: "Valitse toinen päivä. Kaikki muu on tallessa." },
      number: { title: (day: string) => `Päivälle ${day} ei ole tarpeeksi jäljellä`, text: "Valitse toinen päivä. Kaikki muu on tallessa." },
      full: { title: (day: string) => `Päivä ${day} ehti täyttyä`, text: "Joku muu varasi viimeiset litrat. Nimesi ja numerosi ovat tallessa. Valitse toinen päivä." },
      closed: { title: (day: string) => `Päivää ${day} ei voi enää varata`, text: "Valitse toinen päivä. Nimesi ja numerosi ovat tallessa." },
      today: { title: () => "Tämän päivän varaukset ovat sulkeutuneet", text: "Valitse toinen päivä. Nimesi ja numerosi ovat tallessa." },
      gone: { title: () => "Tätä marjaa tai kokoa ei voi enää varata", text: "Valitse toinen. Nimesi ja numerosi ovat tallessa." },
    },
    noAnswer: "Emme saaneet vastausta", noAnswerText: "Yhteys katkesi, eikä varaus ehkä tullut perille. Voit lähettää uudelleen: sama varaus ei synny kahdesti.", sendAgain: "Lähetä uudelleen",
    received: "Olemme ehkä jo saaneet varauksesi", receivedText: "Soita tai laita viesti, ennen kuin lähetät uuden pyynnön. Tarkistamme asian heti.", receivedByEmail: "Lähetä sähköpostia, ennen kuin lähetät uuden pyynnön. Tarkistamme asian heti.",
    notSentNow: "Varausta ei voitu lähettää", notSentNowText: "Kirjoittamasi tiedot ovat tallessa. Yritä hetken kuluttua uudelleen.",
    seasonOver: "Kausi on päättynyt", seasonOverText: "Kiitos kaikille asiakkaille. Uudet päivät tulevat tälle sivulle, kun seuraava sato alkaa.",
    notices: {
      "sold-out": { title: "Tätä marjaa tai kokoa ei voi nyt varata", text: "Vapaita päiviä ei ole. Valitse toinen alta." },
      "invalid-selection": { title: "Linkin tuotetta ei löytynyt", text: "Se on voinut vaihtua. Valitse ämpäri alta." },
      "invalid-package": { title: "Linkin kokoa ei löytynyt", text: "Se on voinut vaihtua. Tarkista koko alta." },
    },
    methodTitle: "Nouto vai toimitus?", pickup: "Nouto", delivery: "Kotiintoimitus", deliveryPrice: "Hinta sovitaan erikseen", pickupPoint: "Noutopaikka", deliveryHelp: "Tuomme marjat kotiin Satakunnan alueella. Sovimme toimitusmaksusta ja ajasta kanssasi ennen toimitusta.", continue: "Jatka",
    name: "Nimi", mobile: "Puhelinnumero", mobileHelp: "Vahvistamme varauksen tähän numeroon.", street: "Katuosoite", postalCode: "Postinumero", city: "Postitoimipaikka", cityHelp: "Vaihda, jos osoite on muualla.",
    email: "Sähköposti (valinnainen)", emailHelp: "Käytämme tätä, jos emme tavoita sinua puhelimella.", message: "Viesti meille (valinnainen)", messageHelpPickup: "Esimerkiksi mihin aikaan tulet.", messageHelpDelivery: "Esimerkiksi ohjeet perille.",
    offers: "Minulle saa lähettää tarjouksia tekstiviestillä tai WhatsAppilla.", total: "Yhteensä", withoutDelivery: "ilman toimitusta", send: "Lähetä varauspyyntö", sending: "Lähetetään…", payNothingNow: "Et maksa nyt mitään. Varaus on voimassa, kun olemme vahvistaneet sen.", dataUse: "Käsittelemme tietojasi varauksen ja toimituksen hoitamista varten.",
    enterName: "Kirjoita nimesi", enterMobile: "Kirjoita puhelinnumero, esim. 040\u00a0123\u00a04567", enterThis: "Täytä tämä kenttä", checkEmail: "Tarkista sähköpostiosoite",
    reference: "Varausnumero", keepNumber: "Ota numero talteen.", nextTitle: "Mitä seuraavaksi?", weContact: "Otamme sinuun yhteyttä", confirmTo: (number: string) => `Vahvistamme varauksen numeroon ${number}.`, youCollect: "Haet varauksesi", weBring: "Tuomme varauksesi", deliveryAgreed: "Sovimme ajasta ja toimitusmaksusta kanssasi ennen toimitusta.", payThen: "Maksat vasta silloin", again: "Varaa myös muuta",
    howToPay: "Maksutapa", call: "Soita", message1: "Lähetä viesti", text: "Tekstiviesti", email1: "Lähetä sähköpostia", help: "Tarvitsetko apua? Soita meille:", helpEmail: "Tarvitsetko apua? Kirjoita meille:", questions: "Kysyttävää? Soita tai laita viesti:", questionsEmail: "Kysyttävää? Lähetä sähköpostia:", byPhone: "Voit varata myös puhelimella tai viestillä", byEmail: "Voit varata myös sähköpostilla",
    pausedTitle: "Verkkovaraukset ovat tauolla", pausedText: "Emme ota juuri nyt uusia varauksia verkossa. Jo tehdyt varaukset eivät muutu.", weHelp: "Soita tai laita viesti, niin autamme.", weHelpByEmail: "Lähetä sähköpostia, niin autamme.", notSent: "Varaustasi ei lähetetty. Kirjoittamasi tiedot ovat tallessa.",
    privacy: "Tietosuojaseloste", cookies: "Evästeet",
  },
  en: {
    back: "Back", step: (step: number) => `Step ${step} of 3`, reserveTitle: "Reserve berries", berryTitle: "What would you like?", dayTitle: "Which day suits you?", detailsTitle: "Who is it for?", sentTitle: "Your request has been sent",
    changeBerry: "Change berry or size", keepBerry: "Do not change", changed: "Changed", changeDay: "Change day", otherDay: "On another day",
    bucket: (litres: string) => `${litres}\u00a0l bucket`, smaller: "Smaller size, one per reservation:", severalNote: "one or more", oneNote: "one per reservation", bestPrice: "Best value",
    howMany: "How many 10 litre buckets?", buckets: (count: number) => count === 1 ? "1 bucket" : `${count} buckets`, more: "More", typeNumber: "Type the number", less: "One fewer", add: "One more",
    most: (count: number) => `Right now there is enough of this berry for ${count} ${count === 1 ? "bucket" : "buckets"} on one day.`, lowered: (count: number) => `We changed the number to ${count}.`,
    onlyOne: (litres: string) => `${litres}\u00a0litre size: one per reservation.`, severalOf10: "You can reserve several 10 litre buckets.",
    days: "Free days", left: (litres: string) => `${litres}\u00a0l left`, only: (litres: string) => `Only ${litres}\u00a0l`, full: "Full", closed: "Closed", noDaysNow: "No days right now", noDays: "There are no free days right now. Call or send a message and we will help.",
    whyFull: "full", whyFew: (litres: string) => `only ${litres}\u00a0l left`, whyClosed: "this day cannot be reserved", whyHelp: "You cannot choose a crossed-out day. Press it to see why.",
    chosen: "Chosen", chooseDayFirst: "Choose a day first", previousMonth: "Previous month", nextMonth: "Next month",
    lost: {
      berry: { title: (day: string) => `Not enough left on ${day}`, text: "Choose another day. Everything else is kept." },
      number: { title: (day: string) => `Not enough left on ${day}`, text: "Choose another day. Everything else is kept." },
      full: { title: (day: string) => `${day} just filled up`, text: "Somebody else reserved the last litres. Your name and number are kept. Choose another day." },
      closed: { title: (day: string) => `${day} can no longer be reserved`, text: "Choose another day. Your name and number are kept." },
      today: { title: () => "Reservations for today are closed", text: "Choose another day. Your name and number are kept." },
      gone: { title: () => "This berry or size can no longer be reserved", text: "Choose another one. Your name and number are kept." },
    },
    noAnswer: "We did not get an answer", noAnswerText: "The connection was lost and the reservation may not have arrived. You can send it again: the same reservation is never made twice.", sendAgain: "Send again",
    received: "We may already have your reservation", receivedText: "Call or send a message before you send another request. We will check it at once.", receivedByEmail: "Send an email before you send another request. We will check it at once.",
    notSentNow: "The reservation could not be sent", notSentNowText: "What you typed is kept. Please try again in a moment.",
    seasonOver: "The season has ended", seasonOverText: "Thank you to all customers. New days appear on this page when the next harvest starts.",
    notices: {
      "sold-out": { title: "This berry or size cannot be reserved now", text: "It has no free days. Choose another one below." },
      "invalid-selection": { title: "We could not find the product in that link", text: "It may have changed. Choose a bucket below." },
      "invalid-package": { title: "We could not find the size in that link", text: "It may have changed. Check the size below." },
    },
    methodTitle: "Pickup or delivery?", pickup: "Pickup", delivery: "Home delivery", deliveryPrice: "Price agreed separately", pickupPoint: "Pickup point", deliveryHelp: "We bring the berries to your home in Satakunta. We agree the delivery fee and time with you before the delivery.", continue: "Continue",
    name: "Name", mobile: "Phone number", mobileHelp: "We confirm the reservation to this number.", street: "Street address", postalCode: "Postal code", city: "City", cityHelp: "Change it if the address is elsewhere.",
    email: "Email (optional)", emailHelp: "We use this if we cannot reach you by phone.", message: "Message to us (optional)", messageHelpPickup: "For example, what time you will come.", messageHelpDelivery: "For example, how to find your home.",
    offers: "You may send me offers by text message or WhatsApp.", total: "Total", withoutDelivery: "without delivery", send: "Send reservation request", sending: "Sending…", payNothingNow: "You pay nothing now. The reservation is valid once we have confirmed it.", dataUse: "We use your details to handle the reservation and the delivery.",
    enterName: "Enter your name", enterMobile: "Enter a phone number, such as 040\u00a0123\u00a04567", enterThis: "Fill in this field", checkEmail: "Check the email address",
    reference: "Reservation number", keepNumber: "Keep this number.", nextTitle: "What happens next?", weContact: "We contact you", confirmTo: (number: string) => `We confirm the reservation to ${number}.`, youCollect: "You collect it", weBring: "We bring it to you", deliveryAgreed: "We agree the time and the delivery fee with you before the delivery.", payThen: "You pay only then", again: "Reserve something else",
    howToPay: "How to pay", call: "Call", message1: "Send a message", text: "Text message", email1: "Send an email", help: "Need help? Call us:", helpEmail: "Need help? Write to us:", questions: "Questions? Call or send a message:", questionsEmail: "Questions? Send an email:", byPhone: "You can also reserve by phone or message", byEmail: "You can also reserve by email",
    pausedTitle: "Online reservations are paused", pausedText: "We are not taking new reservations online right now. Reservations already made do not change.", weHelp: "Call or send a message and we will help.", weHelpByEmail: "Send an email and we will help.", notSent: "Your reservation was not sent. What you typed is kept.",
    privacy: "Privacy notice", cookies: "Cookies",
  },
};

export type ReservationWords = (typeof words)["fi"];
export const reservationWords: Record<Locale, ReservationWords> = words;

const METHODS: Record<Locale, Partial<Record<PaymentMethod, string>>> = {
  fi: { CASH: "käteinen", BANK_TRANSFER: "tilisiirto", MOBILEPAY: "MobilePay", CARD: "kortti" },
  en: { CASH: "cash", BANK_TRANSFER: "bank transfer", MOBILEPAY: "MobilePay", CARD: "card" },
};

/** "käteinen, tilisiirto tai MobilePay". Nothing when only "Other" is on, because it tells a customer nothing. */
export const paymentNames = (methods: PaymentMethod[], locale: Locale) => new Intl.ListFormat(intlLocale(locale), { type: "disjunction" }).format(methods.flatMap((method) => METHODS[locale][method] ?? []));

/** "Maksutapa: käteinen, tilisiirto tai MobilePay." */
export function howToPayText(methods: PaymentMethod[], locale: Locale) {
  const names = paymentNames(methods, locale);
  return names && `${words[locale].howToPay}: ${names}.`;
}

export { formatShortEuros as price } from "@/lib/format";
/** "4,70 €/l" */
export const pricePerLitre = ({ priceCents, volumeMl }: { priceCents: number; volumeMl: number }, locale: Locale) => `${formatEuros(Math.round(priceCents * 1000 / volumeMl), locale)}/l`;

/** "to 5.8." */
export const shortDay = (date: string, locale: Locale) => formatStorefrontDate(date, locale, { weekday: "short", day: "numeric", month: locale === "fi" ? "numeric" : "short" });
/** "torstaina 5.8.": the day on which something happens. */
export const longDay = (date: string, locale: Locale) => formatStorefrontDate(date, locale, { weekday: "long", day: "numeric", month: locale === "fi" ? "numeric" : "long" });
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "3 × 10 l ämpäri (30 l)" */
export function sizeText({ volumeMl }: { volumeMl: number }, quantity: number, locale: Locale) {
  const one = words[locale].bucket(formatLitres(volumeMl, locale));
  return quantity > 1 ? `${quantity} × ${one} (${formatLitres(volumeMl * quantity, locale)}\u00a0l)` : one;
}
