import type { Locale } from "@/lib/format";

/**
 * The words of the chat window (#1200), the same in every new look. The answers themselves come from the server in the
 * language they were asked in. `busy` is the line agreed in #1194; `offline` and most others are the prototype's.
 */
const words = {
  fi: {
    ask: "Kysy meiltä", opening: "Avataan…", couldNotOpen: "Ei yhteyttä. Kokeile hetken päästä uudelleen.",
    title: "Kysy meiltä", automatic: "Automaattinen avustaja", call: "Soita", close: "Sulje",
    assistant: "Avustaja", you: "Sinä",
    question: "Kirjoita kysymys", send: "Lähetä", sending: "Lähetetään…",
    noNames: "Älä kirjoita tähän nimeäsi tai puhelinnumeroasi.",
    helped: "Auttoiko tämä?", yes: "Kyllä", no: "Ei", thanks: "Kiitos! Mukava kuulla.",
    sorry: "Harmi. Soita tai laita viesti, niin autamme.", sorryEmail: "Harmi. Lähetä sähköpostia, niin autamme.", sorryAlone: "Harmi. Kokeile kysyä toisin sanoin.",
    offline: "Ei yhteyttä. Viestisi on tallessa, voit lähettää sen kohta uudelleen.", tryAgain: "Yritä uudelleen",
    busy: (phone: string | null) => `Viestiä ei lähetetty. Yhteydestäsi tuli lyhyessä ajassa liian monta viestiä. Kirjoittamasi on tallessa. ${phone ? `Soita ${phone} tai yritä hetken päästä uudelleen.` : "Yritä hetken päästä uudelleen."}`,
    off: "Keskustelu on suljettu juuri nyt.", offHelp: "Soita tai laita viesti, niin autamme.", offHelpEmail: "Lähetä sähköpostia, niin autamme.",
    other: "Viestiä ei voitu lähettää. Kirjoittamasi on tallessa. Yritä hetken päästä uudelleen.",
    callTo: "Soita", textMessage: "Lähetä viesti", email: "Lähetä sähköpostia",
    available: "Saatavilla", full: "Täynnä", coming: "Tulossa", byAsk: "Kysy meiltä", over: "Kausi päättynyt", from: (day: string) => `alkaen ${day}`,
    left: (litres: string) => `${litres} l jäljellä`, few: (litres: string) => `vain ${litres} l`, closed: "suljettu",
  },
  en: {
    ask: "Ask us", opening: "Opening…", couldNotOpen: "No connection. Try again in a while.",
    title: "Ask us", automatic: "Automatic assistant", call: "Call", close: "Close",
    assistant: "Assistant", you: "You",
    question: "Write a question", send: "Send", sending: "Sending…",
    noNames: "Don't write your name or phone number here.",
    helped: "Did this help?", yes: "Yes", no: "No", thanks: "Thank you! Good to hear.",
    sorry: "Sorry. Call or send a message, and we will help.", sorryEmail: "Sorry. Send an email, and we will help.", sorryAlone: "Sorry. Try asking in other words.",
    offline: "No connection. Your message is kept, and you can send it again soon.", tryAgain: "Try again",
    busy: (phone: string | null) => `Your message was not sent. Too many came from your connection in a short time. What you wrote is kept. ${phone ? `Call ${phone}, or try again in a while.` : "Try again in a while."}`,
    off: "The chat is closed right now.", offHelp: "Call or send a message, and we will help.", offHelpEmail: "Send an email, and we will help.",
    other: "Your message could not be sent. What you wrote is kept. Try again in a while.",
    callTo: "Call", textMessage: "Send a message", email: "Send an email",
    available: "Available", full: "Full", coming: "Coming", byAsk: "Ask us", over: "Season ended", from: (day: string) => `from ${day}`,
    left: (litres: string) => `${litres} l left`, few: (litres: string) => `only ${litres} l`, closed: "closed",
  },
} satisfies Record<Locale, unknown>;

export type ChatWords = (typeof words)["fi"];
export const chatWords: Record<Locale, ChatWords> = words;
