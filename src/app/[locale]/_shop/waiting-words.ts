import { formatStorefrontDate, type Locale } from "@/lib/format";
import { ARCHIVE_DAYS } from "@/domain/waiting-list-values";

/** "perjantai 6.8." / "Friday 6 Aug": the day somebody waits for, in the middle of a sentence. */
export const wishDay = (date: string, locale: Locale) =>
  `${formatStorefrontDate(date, locale, { weekday: "long" })} ${formatStorefrontDate(date, locale, { day: "numeric", month: locale === "fi" ? "numeric" : "short" })}`;

/**
 * The words of "Tell me if Friday frees up" (#1196) and "Tell me when there are new days" (#1209), the same in every
 * new look. The owner approved them on 31 December 2026. Without a day, nothing promises a message or guesses why none
 * came. The shop answers the same for every number, so nothing here says that a number was saved.
 * The limit of 5 days is `MAX_OPEN_PLACES`, written out because Finnish says it in words.
 */
const words = {
  fi: {
    newDays: "Ilmoita minulle, kun uusia päiviä tulee",
    starts: "Ilmoita minulle, kun sato alkaa",
    any: "Mikä tahansa uusi päivä",
    suggest: "Jos marjoja riittää sinulle, voimme ehdottaa päivää.",
    anyText: "Et maksa mitään etkä sitoudu mihinkään. Jos marjoja riittää sinulle, voimme ehdottaa päivää. Vastaat kyllä tai ei.",
    free: "Hyvä uutinen: vapaita päiviä on nyt",
    berries: "Katso muita marjoja",
    anySmall: `Käytämme nimeäsi ja numeroasi vain tähän. Poistamme ne, kun tämän marjan kausi päättyy tai kun jonopaikkasi arkistoinnista on kulunut ${ARCHIVE_DAYS} päivää, sen mukaan kumpi tulee ensin, tai pian sen jälkeen.`,
    full: (day: string) => `${day} on täynnä`,
    few: (day: string, litres: string) => `${day}: vain ${litres} l jäljellä`,
    whyOthers: "Muut vapaat päivät näet yllä. Jos joku peruu, voimme lähettää sinulle viestin.",
    why: "Jos joku peruu, voimme lähettää sinulle viestin.",
    allFull: "Kaikki päivät ovat täynnä. Paina päivää, niin voit jättää numerosi.",
    ask: (day: string) => `Ilmoita minulle, jos ${day} vapautuu`,
    askBerry: "Ilmoita minulle, kun päivä vapautuu",
    title: (day: string) => `Lähetämme viestin, jos ${day} vapautuu`,
    notYet: "Tämä ei ole vielä varaus",
    notYetText: "Et maksa mitään etkä sitoudu mihinkään. Jos marjoja vapautuu, lähetämme sinulle viestin. Vastaat kyllä tai ei. Voimme ehdottaa myös toista päivää.",
    howMany: "Kuinka monta ämpäriä?",
    phoneHelp: "Mieluiten matkapuhelinnumero: lähetämme tekstiviestin tai WhatsApp-viestin. Lankanumeroon soitamme.",
    send: "Lähetä numeroni", sendAgain: "Lähetä uudelleen",
    small: `Käytämme nimeäsi ja numeroasi vain tähän. Poistamme ne ${ARCHIVE_DAYS} päivän kuluttua toivomastasi päivästä tai pian sen jälkeen.`,
    sentTitle: "Pyyntösi on lähetetty",
    status: "Tila", waiting: "Odotat. Mitään ei ole vielä varattu.",
    next: "Mitä seuraavaksi?",
    weSend: "Lähetämme viestin, jos marjoja vapautuu", weSendText: (phone: string) => `Numeroon ${phone}. Kysymme jonon järjestyksessä niiltä, joille marjat riittävät.`,
    youAnswer: "Vastaat kyllä tai ei", youAnswerText: "Jos vastaat kyllä, teemme varauksen puolestasi.",
    noContact: "Jos emme ota yhteyttä, marjoja ei riittänyt sinulle tälle päivälle", noContactText: "Sinun ei tarvitse tehdä mitään.",
    limit: "Yhdellä numerolla voi olla enintään viisi jonopaikkaa kerrallaan. Myös pyyntö ilman päivää vie yhden paikan. Kuudetta ei lisätä.",
    another: "Varaa toinen päivä",
    room: (day: string) => `Hyvä uutinen: ${day} vapautui`, roomText: "Voit varata nyt. Nimesi ja numerosi ovat tallessa.",
    busy: "Lähetys ei onnistunut juuri nyt", busyText: "Yhteydestäsi tuli lyhyessä ajassa liian monta lähetystä. Nimesi ja numerosi ovat tallessa. Soita tai laita viesti, niin lisäämme sinut listalle. Voit myös yrittää hetken päästä uudelleen.",
    noAnswer: "Emme saaneet vastausta", noAnswerText: "Yhteys katkesi, eikä pyyntö ehkä tullut perille. Voit lähettää uudelleen: sama pyyntö ei mene jonoon kahdesti.",
    closed: "Jonoon ei voi liittyä juuri nyt", closedText: "Soita tai laita viesti, niin autamme.",
    pausedText: "Pyyntöäsi ei lähetetty. Kirjoittamasi tiedot ovat tallessa.",
    other: "Pyyntöä ei voitu lähettää", otherText: "Kirjoittamasi tiedot ovat tallessa. Yritä hetken kuluttua uudelleen.",
  },
  en: {
    newDays: "Tell me when there are new days",
    starts: "Tell me when the harvest starts",
    any: "Any new day",
    suggest: "If we have enough berries for you, we may suggest a day.",
    anyText: "You pay nothing and promise nothing. If we have enough berries for you, we may suggest a day. You answer yes or no.",
    free: "Good news: there are free days now",
    berries: "See other berries",
    anySmall: `We use your name and number only for this. We delete them when this berry’s season ends or ${ARCHIVE_DAYS} days after your place is archived, whichever comes first, or soon after.`,
    full: (day: string) => `${day} is full`,
    few: (day: string, litres: string) => `Only ${litres} l left on ${day}`,
    whyOthers: "The other free days are above. If somebody cancels, we can send you a message.",
    why: "If somebody cancels, we can send you a message.",
    allFull: "Every day is full. Press a day to leave your number.",
    ask: (day: string) => `Tell me if ${day} frees up`,
    askBerry: "Tell me when a day frees up",
    title: (day: string) => `We send you a message if ${day} frees up`,
    notYet: "This is not a reservation yet",
    notYetText: "You pay nothing and promise nothing. If berries free up, we send you a message. You answer yes or no. We may also suggest another day.",
    howMany: "How many buckets?",
    phoneHelp: "Preferably a mobile number: we send a text message or WhatsApp. If it is a landline, we call.",
    send: "Send my number", sendAgain: "Send again",
    small: `We use your name and number only for this. We delete them ${ARCHIVE_DAYS} days after the day you wanted, or soon after.`,
    sentTitle: "Your request has been sent",
    status: "Status", waiting: "Waiting. Nothing is reserved yet.",
    next: "What happens next?",
    weSend: "We send you a message if berries free up", weSendText: (phone: string) => `To ${phone}. We ask in the order of the line, those the berries are enough for.`,
    youAnswer: "You answer yes or no", youAnswerText: "If you answer yes, we make the reservation for you.",
    noContact: "If we do not contact you, there were not enough berries for you that day", noContactText: "You do not need to do anything.",
    limit: "One number can have up to 5 places on the waiting list at a time. A request without a date also counts as one place. A sixth is not added.",
    another: "Reserve another day",
    room: (day: string) => `Good news: ${day} has room again`, roomText: "You can reserve now. Your name and number are kept.",
    busy: "This could not be sent just now", busyText: "Too many were sent from your connection in a short time. Your name and number are kept. Call or text us, and we put you on the list. You can also try again in a while.",
    noAnswer: "We did not get an answer", noAnswerText: "The connection was lost and the request may not have arrived. You can send it again: the same request never joins the list twice.",
    closed: "You cannot join the waiting list right now", closedText: "Call or send a message and we will help.",
    pausedText: "Your request was not sent. What you typed is kept.",
    other: "The request could not be sent", otherText: "What you typed is kept. Please try again in a moment.",
  },
};

export const waitingWords: Record<Locale, (typeof words)["fi"]> = words;

/** The button of a berry that nobody can reserve now: before its harvest, or while no size fits any day (#1209). */
export const newDaysLabel = ({ coming }: { coming: boolean }, locale: Locale) => words[locale][coming ? "starts" : "newDays"];
