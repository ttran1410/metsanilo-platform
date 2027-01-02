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
    available: "Saatavilla", full: "Täynnä", noDays: "Ei päiviä juuri nyt", coming: "Tulossa", paused: "Varaukset tauolla", byAsk: "Kysy meiltä", over: "Kausi päättynyt", from: (day: string) => `alkaen ${day}`, starts: (day: string) => `sato alkaa ${day}`,
    left: (litres: string) => `${litres} l jäljellä`, few: (litres: string) => `vain ${litres} l`, closed: "suljettu",
    write: "Kirjoita henkilökunnalle", staff: "Henkilökunta",
    yourMessage: "Viestisi", phone: "Puhelinnumero", phoneHelp: "Jos suljet sivun, vastaamme tähän numeroon.", name: "Nimi",
    weSave: "Tallennamme viestin, numeron ja nimen asiakastietoihimme, jotta voimme vastata.", alsoAsked: "Henkilökunta näkee myös, mitä kysyit avustajalta.", privacy: "Tietosuojaseloste", back: "Takaisin",
    enterMessage: "Kirjoita viesti", enterPhone: "Kirjoita puhelinnumero, esim. 040\u00a0123\u00a04567", enterName: "Kirjoita nimesi",
    late: "Emme ole vielä vastanneet.", lateNext: "Voit sulkea sivun: soitamme tai lähetämme tekstiviestin.",
    sent: "Viestisi on lähetetty", sentNext: (phone: string) => `Vastaus tulee tähän. Voit myös sulkea sivun: soitamme tai lähetämme tekstiviestin numeroon ${phone}.`,
    tabs: "Keskustelut", tabAssistant: "Avustaja", tabMessages: "Viestit", unseen: (count: number) => count === 1 ? "1 uusi" : `${count} uutta`,
    end: "Lopeta keskustelu tällä laitteella", endAsk: "Lopetetaanko keskustelu?", endText: "Et näe viestejä enää tällä laitteella. Jos vastaus on vielä tulossa, soitamme tai lähetämme tekstiviestin.", endYes: "Lopeta", endNo: "Jatka keskustelua",
    cannotWrite: (phone: string | null) => `Tähän ei voi enää kirjoittaa.${phone ? ` Soita meille: ${phone}` : ""}`,
    ended: "Keskustelu on päättynyt tällä laitteella. Voit aloittaa uuden. Kirjoittamasi on tallessa.", preview: "Tämä on esikatselu. Viestiä ei lähetetä.",
    sorryWrite: "Harmi. Kirjoita henkilökunnalle, niin autamme.",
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
    available: "Available", full: "Full", noDays: "No days right now", coming: "Coming", paused: "Reservations paused", byAsk: "Ask us", over: "Season ended", from: (day: string) => `from ${day}`, starts: (day: string) => `harvest starts ${day}`,
    left: (litres: string) => `${litres} l left`, few: (litres: string) => `only ${litres} l`, closed: "closed",
    write: "Write to our staff", staff: "Our staff",
    yourMessage: "Your message", phone: "Phone number", phoneHelp: "If you close the page, we answer to this number.", name: "Name",
    weSave: "We save the message, number and name in our customer list so that we can answer.", alsoAsked: "Our staff also see what you asked the assistant.", privacy: "Privacy notice", back: "Back",
    enterMessage: "Write a message", enterPhone: "Enter a phone number, such as 040\u00a0123\u00a04567", enterName: "Enter your name",
    late: "We have not answered yet.", lateNext: "You can close the page: we call or text you.",
    sent: "Your message has been sent", sentNext: (phone: string) => `The answer comes here. You can also close the page: we call or text ${phone}.`,
    tabs: "Conversations", tabAssistant: "Assistant", tabMessages: "Messages", unseen: (count: number) => `${count} new`,
    end: "End the chat on this device", endAsk: "End the chat?", endText: "You will no longer see the messages on this device. If an answer is still coming, we call or text you.", endYes: "End", endNo: "Keep the chat",
    cannotWrite: (phone: string | null) => `You can't write here any more.${phone ? ` Call us: ${phone}` : ""}`,
    ended: "The chat has ended on this device. You can start a new one. What you wrote is kept.", preview: "This is a preview. Nothing is sent.",
    sorryWrite: "Sorry. Write to our staff, and we will help.",
  },
} satisfies Record<Locale, unknown>;

export type ChatWords = (typeof words)["fi"];
export const chatWords: Record<Locale, ChatWords> = words;
