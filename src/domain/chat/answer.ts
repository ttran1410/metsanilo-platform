import { formatStorefrontDate, type Locale } from "@/lib/format";
import { paymentText } from "../payment-method-names";
import type { PaymentMethod } from "../payment-methods";
import { availabilityStatus, isFull, newDaysOffer, packageSizes, shopDays, type HomeProduct, type ShopDay } from "../storefront-offer";
import type { PhoneCountry } from "../phone-number";
import type { Match } from "./match";
import type { OrderDraft, OrderTurn } from "./order";
import { CANCEL_ON_PAGE, TOPICS, type MatchKey, type TopicKey } from "./words";

/** How a berry stands now, as the shop pages say it. "ask": only staff take orders for it. */
export type BerryState = "available" | "full" | "nodays" | "upcoming" | "paused" | "ask" | "over";

export type ChatBlock =
  | { kind: "text"; text: string }
  | { kind: "berries"; items: { productId: string; name: string; imageUrl: string | null; priceCents: number; volumeMl: number; state: BerryState; from?: string }[] }
  | { kind: "prices"; items: { productId: string; name: string; sizes: { volumeMl: number; priceCents: number }[] }[] }
  /** The days of one berry, as the reservation page shows them for its smallest size. */
  | { kind: "days"; productId: string; name: string; items: ShopDay[] }
  | { kind: "place"; name: string; address: string; time: string; note: string | null }
  | { kind: "contact"; phone: string | null; email: string | null; hours: string | null };

export type ChatButton =
  | { kind: "topic"; topic: MatchKey; productId?: string; label: string }
  | { kind: "link"; page: "reserve" | "how" | "about" | "picker"; productId?: string; label: string }
  /** "Reserve here" (#1210): starts an order with the berry and the free day that the question named. */
  | { kind: "order"; draft: OrderDraft; label: string }
  /**
   * "Tell me if Friday frees up" (#1196): opens the waiting list form for that day and the berry's main size. The look
   * words it. `date` is null for "Tell me when there are new days", or "when the harvest starts" while it is `coming` (#1209).
   */
  | { kind: "wait"; productId: string; packageId: string; date: string | null; coming?: boolean };

export type ChatAnswer = {
  /** null: not understood, or only a person answers it. */
  topic: TopicKey | null;
  blocks: ChatBlock[];
  /** Three at most, except the berries to choose from. */
  next: ChatButton[];
  /** The answer offers to write to staff and to call, beside the next steps. */
  staff: boolean;
  askHelped: boolean;
  /** The open order, after this answer (#1210). An answer to a draft without it ends the order. */
  order?: OrderTurn;
  /** The customer asked to stop. Nothing was saved. */
  orderStopped?: true;
};

/** The shop as it is at the moment of the question. */
export type ChatFacts = {
  locale: Locale;
  today: string;
  paused: boolean;
  seasonOver: boolean;
  /** Every berry the home or the reservation page lists. */
  products: HomeProduct[];
  pickup: { name: string; address: string; instructions: string; time: string };
  contact: { phone: string; email: string; hours: string };
  paymentMethods: PaymentMethod[];
  /** For the name form of a reservation (#1210): the country of a number without a code, and the city it fills in. */
  country: PhoneCountry;
  usualCity: string;
  /** Settings has the tick "Waiting list" (#1196). */
  waitingList: boolean;
  /** Settings has the tick "Customers can follow their order". */
  orderPages?: boolean;
  /** Settings has the tick "Become a picker": that page exists (#1471). */
  pickers?: boolean;
  /** Answers offer "Reserve here" (#1210). */
  orders?: boolean;
  /** What staff changed or added, by topic (#1206). */
  staffAnswers?: ReadonlyMap<string, StaffAnswer>;
};

/** Staff's version of an answer. Of a live topic the texts are a sentence that comes after the facts, never instead of them. */
export type StaffAnswer = { question: { fi: string | null; en: string | null }; answer: { fi: string | null; en: string | null }; enabled: boolean };

const SAY = {
  hello: { fi: "Hei! Miten voin auttaa?", en: "Hello! How can I help?" },
  thanks: { fi: "Ole hyvä! Mukavaa päivää.", en: "You are welcome! Have a nice day." },
  person: { fi: "Selvä. Kirjoita viesti, niin henkilökunta vastaa sinulle.", en: "Of course. Write a message and our staff will answer you." },
  careful: { fi: "Tähän vastaa aina ihminen. Soita meille tai kirjoita viesti, niin autamme.", en: "A person always answers this. Call us or write a message, and we will help." },
  other: { fi: "Sitä meillä ei ole myynnissä.", en: "We do not sell that." },
  which: { fi: "Tarkoitatko jotakin näistä?", en: "Do you mean one of these?" },
  off: { fi: "Tämä ei liity marjakauppaamme, joten en vastaa siihen. Autan mielelläni, kun kysyt marjoista, hinnoista, varaamisesta tai noudosta.", en: "This is not about our berry shop, so I do not answer it. I am happy to help with berries, prices, reserving and pickup." },
  none: { fi: "En osaa vastata tähän. Vastaan kysymyksiin marjoista, hinnoista, varaamisesta ja noudosta. Jos asiasi koskee kauppaamme, kirjoita henkilökunnalle.", en: "I cannot answer that. I can answer questions about berries, prices, reserving and pickup. If it is about our shop, write to our staff." },
  over: { fi: "Tämän vuoden kausi on päättynyt. Uudet päivät tulevat tälle sivulle, kun seuraava sato alkaa.", en: "This year’s season has ended. New days appear on the page when the next harvest starts." },
  paused: { fi: "Verkkovaraukset ovat tauolla. Jo tehdyt varaukset eivät muutu. Soita tai laita viesti, niin autamme.", en: "Online reservations are paused. Reservations already made do not change. Call or text us and we will help." },
  now: { fi: "Nyt voit varata:", en: "You can reserve now:" },
  inAdvance: { fi: "Et maksa mitään etukäteen.", en: "You pay nothing in advance." },
  noDays: { fi: "Vapaita päiviä ei ole juuri nyt. Soita tai laita viesti, niin autamme.", en: "There are no free days right now. Call or send a message and we will help." },
  picker: { fi: "Voit tulla mukaan poimijatiimiimme. Tarkistamme marjojen laadun ja ostamme ne, jotka kelpaavat. Ilmoittaudu, niin soitamme sinulle.", en: "You can join our picking team. We check the quality and buy the berries that pass. Sign up and we will call you." },
  noPickers: { fi: "Emme ota nyt uusia poimijoita. Jos haluat kysyä lisää, kirjoita viesti tai soita meille.", en: "We are not taking new pickers now. If you want to ask more, write a message or call us." },
  becomePicker: { fi: "Tule poimijaksi", en: "Become a picker" },
  whichBerry: { fi: "Mitä marjaa haluat?", en: "Which berry would you like?" },
  reserve: { fi: "Varaa marjoja", en: "Reserve berries" },
  reserveHere: { fi: "Varaa tässä", en: "Reserve here" },
  reservePage: { fi: "Avaa varaussivu", en: "Open the reservation page" },
} as const;

const longDay = (date: string, locale: Locale) => formatStorefrontDate(date, locale, { weekday: "long", day: "numeric", month: locale === "fi" ? "numeric" : "long" });
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What the chat window shows when it opens (#1199). The shop's phone is always in it. */
export type ChatStart = {
  /** Says that it is automatic, not a person, and what it answers. */
  greeting: string;
  /** A paused shop or a finished season, said before anything else. */
  notice: string | null;
  /** Six common questions as buttons. */
  questions: ChatButton[];
  contact: { phone: string | null; email: string | null };
};
/** What the window shows first. */
export type ChatOpening = ChatStart & { /** The country of a number without a code. Null while customers cannot write to staff (#1205). */ writeToStaff: { country: PhoneCountry; /** When staff usually answer, in both languages: the page may change language (#1206). */ promise: { fi: string; en: string } } | null };

const GREETING = {
  fi: "Hei! Olen automaattinen avustaja, en ihminen. Vastaan kysymyksiin marjoista, hinnoista, vapaista päivistä, noudosta ja maksamisesta.",
  en: "Hello! I am an automatic assistant, not a person. I answer questions about berries, prices, free days, pickup and paying.",
};
/** The rows of days one answer shows at most. */
const MOST_DAYS = 7;
const COMMON: MatchKey[] = ["now", "price", "days", "pickup", "pay", "delivery"];

export function buildStart({ locale, paused, seasonOver, contact, staffAnswers }: Pick<ChatFacts, "locale" | "paused" | "seasonOver" | "contact" | "staffAnswers">): ChatStart {
  return {
    greeting: GREETING[locale],
    notice: seasonOver ? SAY.over[locale] : paused ? SAY.paused[locale] : null,
    questions: COMMON.filter((key) => staffAnswers?.get(key)?.enabled !== false).map((key) => ({ kind: "topic", topic: key, label: TOPICS.find((item) => item.key === key)!.question[locale] })),
    contact: { phone: contact.phone || null, email: contact.email || null },
  };
}

/** Answers built from the shop's data. The others are texts. */
export const LIVE_TOPICS: ReadonlySet<string> = new Set<TopicKey>([...TOPICS.filter((topic) => !topic.text).map((topic) => topic.key as TopicKey), "berry"]);

/**
 * The answer to a matched question, from the shop's data as it is now. Never starts an order (`reply.ts` does). Staff's sentence is one more
 * line after the facts. It is left out where no fact is told: the shop is paused, the season is over, the chat asks which berry, or the
 * shop takes no new pickers.
 */
export function buildAnswer(match: Match, facts: ChatFacts): ChatAnswer {
  const answer = buildFacts(match, facts);
  const staff = answer.topic && LIVE_TOPICS.has(answer.topic) ? facts.staffAnswers?.get(answer.topic) : undefined;
  const sentence = staff?.enabled && staff.answer[facts.locale];
  const noFact = [SAY.over, SAY.paused, SAY.whichBerry, SAY.noPickers].map((text) => text[facts.locale] as string);
  if (!sentence || answer.blocks.some((block) => block.kind === "text" && noFact.includes(block.text))) return answer;
  return { ...answer, blocks: [...answer.blocks, { kind: "text", text: sentence }] };
}

function buildFacts(match: Match, facts: ChatFacts): ChatAnswer {
  const { locale, today, products } = facts;
  const fi = locale === "fi";
  const say = (text: { fi: string; en: string }): ChatBlock => ({ kind: "text", text: text[locale] });
  const text = (value: string): ChatBlock => ({ kind: "text", text: value });
  const shut = facts.seasonOver ? say(SAY.over) : facts.paused ? say(SAY.paused) : null;

  const state = (product: HomeProduct): BerryState => {
    if (!product.reservable) return "ask";
    const { status } = availabilityStatus(product, today, false);
    return status === "upcoming" || status === "paused" ? status : status === "season_ended" ? "over" : status === "available" ? "available" : isFull(product) ? "full" : "nodays";
  };
  const open = shut ? [] : products.filter((product) => state(product) === "available");
  const smallest = (product: HomeProduct) => Math.min(...product.packages.map((item) => item.volumeMl));
  // A season can have 60 days: the window shows the first ones, and "Reserve berries" leads to the rest (#1200). The list
  // starts at the first free day, so seven full days never hide the free ones after them.
  const daysOf = (product: HomeProduct, { date, free = false }: { date?: string; free?: boolean } = {}): ChatBlock => {
    const days = shopDays(product, smallest(product)).filter((day) => (!date || day.date === date) && (!free || !day.reason));
    const first = date ? 0 : Math.max(0, days.findIndex((day) => !day.reason));
    return { kind: "days", productId: product.id, name: product.name, items: days.slice(first, first + MOST_DAYS) };
  };
  const prices = (list: HomeProduct[]): ChatBlock => ({ kind: "prices", items: list.map((product) => ({ productId: product.id, name: product.name, sizes: [...product.packages].sort((a, b) => b.volumeMl - a.volumeMl).map(({ volumeMl, priceCents }) => ({ volumeMl, priceCents })) })) });
  const from = (product: HomeProduct) => product.availableFrom ? formatStorefrontDate(product.availableFrom, locale, { day: "numeric", month: fi ? "numeric" : "long" }) : "";
  // A Finnish date ends in a full stop already: "20.8."
  const soon = (product: HomeProduct) => text(fi ? `${product.name}: sato alkaa ${from(product)}` : `${product.name}: the harvest starts on ${from(product)}.`);
  // Nothing to reserve: every berry is full, or a harvest has not started. Said as the shop pages say it. Before any
  // harvest the first start is enough; once one has started, each berry still to come is named.
  const startsLater = (product: HomeProduct) => product.availableFrom && today < product.availableFrom ? product.availableFrom : undefined;
  // The harvests that have not started, the first one first. Some may already be sold in advance (#1449).
  const ahead = products.filter((product) => product.reservable && startsLater(product)).sort((a, b) => a.availableFrom!.localeCompare(b.availableFrom!));
  const coming = ahead.filter((product) => state(product) === "upcoming" || state(product) === "full");
  // "Full" alone would lose the day the harvest starts (#1475).
  const startOfFull = (product: HomeProduct) => state(product) === "full" && startsLater(product) ? soon(product) : null;
  const callUs = !shut && !open.length && (!coming.length || products.some((product) => product.reservable && state(product) !== "upcoming"));
  const nothingOpen: ChatBlock[] = shut || open.length ? []
    : callUs ? [say(SAY.noDays), ...coming.map(soon)]
    : [text(fi ? `Vapaita päiviä ei ole juuri nyt. Sato alkaa ${from(coming[0])}` : `There are no free days right now. The harvest starts ${from(coming[0])}.`)];
  const byAsk = (product: HomeProduct) => text(fi ? `${product.name}: myymme vain sopimuksen mukaan, pieniä eriä. Kysy meiltä.` : `${product.name}: we sell it only by agreement, in small amounts. Ask us.`);
  const noDays = (product: HomeProduct) => text(state(product) === "paused"
    ? fi ? `${product.name}: varaukset ovat tauolla.` : `${product.name}: reservations are paused.`
    : isFull(product)
    ? fi ? `${product.name} on täynnä: kaikki päivät on varattu. Uusia päiviä tulee sadon mukaan.` : `${product.name} is full: every day is reserved. New days come with the harvest.`
    : fi ? `${product.name}: vapaita päiviä ei ole nyt. Uusia päiviä tulee sadon mukaan.` : `${product.name}: there are no free days now. New days come with the harvest.`);

  // Only for the day the customer named when nothing fits it, and only for one clear berry: the one asked about, or the
  // only one whose main size can wait that day. A paused shop or a finished season offers nothing (#1196).
  const waitFor = (date: string | undefined, berry: HomeProduct | undefined): ChatButton | null => {
    if (!facts.waitingList || shut || !date) return null;
    const size = (product: HomeProduct) => {
      const { main } = packageSizes(product);
      return product.reservable && main && shopDays(product, main.volumeMl).some((day) => day.date === date && day.canWait) ? main : undefined;
    };
    const [only, ...more] = berry ? [berry] : products.filter(size);
    const main = only && !more.length ? size(only) : undefined;
    return main ? { kind: "wait", productId: only.id, packageId: main.id, date } : null;
  };
  // Without a day, only while no size of the one clear berry fits any day. A day the customer named wins (#1209).
  const newDays = (berry: HomeProduct | undefined): ChatButton | null => {
    if (!facts.waitingList || shut) return null;
    const [only, ...more] = berry ? [berry] : products.filter((product) => product.reservable && newDaysOffer(product));
    const offer = only && !more.length && only.reservable ? newDaysOffer(only) : undefined;
    const { main } = offer ? packageSizes(only) : {};
    return offer && main ? { kind: "wait", productId: only.id, packageId: main.id, date: null, coming: offer.coming } : null;
  };
  const staffAnswer = (key: string) => facts.staffAnswers?.get(key);
  // No button leads to an answer that staff turned off.
  const topic = (key: MatchKey, productId?: string): ChatButton | null => {
    const label = TOPICS.find((item) => item.key === key)?.question[locale] ?? staffAnswer(key)?.question[locale];
    return label && staffAnswer(key)?.enabled !== false ? { kind: "topic", topic: key, productId, label } : null;
  };
  // "Open the reservation page" is always beside "Reserve here" (#1210).
  const reserve = (productId?: string, date?: string): ChatButton[] => {
    if (!open.length) return [];
    const known = open.some((product) => product.id === productId) ? productId : undefined;
    const page: ChatButton = { kind: "link", page: "reserve", productId: known, label: SAY[facts.orders ? "reservePage" : "reserve"][locale] };
    return facts.orders ? [{ kind: "order", draft: { ...(known && { productId: known }), ...(date && { date }) }, label: SAY.reserveHere[locale] }, page] : [page];
  };
  // A text that asks the customer to call or write always comes with the way to do it.
  const asksToCall = (block: ChatBlock | null | false | undefined) => !!block && ((facts.paused && !facts.seasonOver && block === shut) || (callUs && block === nothingOpen[0]));
  const out = (key: TopicKey | null, blocks: (ChatBlock | null | false | undefined)[], next: (ChatButton | null | false | undefined)[] = [], { staff = false, askHelped = true, most = 3 } = {}): ChatAnswer =>
    ({ topic: key, blocks: blocks.filter((block): block is ChatBlock => !!block), next: next.filter((button): button is ChatButton => !!button).slice(0, most), staff: staff || blocks.some(asksToCall), askHelped });

  switch (match.kind) {
    case "hello": return out(null, [say(SAY.hello)], [topic("now"), topic("price"), topic("pickup")], { askHelped: false });
    case "thanks": return out(null, [say(SAY.thanks)], [], { askHelped: false });
    case "person": return out(null, [say(SAY.person)], [], { staff: true, askHelped: false });
    case "careful": return out(null, [say(SAY.careful)], [], { staff: true, askHelped: false });
    case "which": return out(null, [say(SAY.which)], match.options.map((key) => topic(key, match.productId)), { askHelped: false });
    case "off": return out(null, [say(SAY.off)], [topic("now"), topic("price"), topic("pickup")], { askHelped: false });
    case "none": return out(null, [say(SAY.none)], [...new Set([match.guess, "now", "price", "days"] as const)].filter((key): key is MatchKey => !!key).map((key) => topic(key)), { staff: true, askHelped: false });
    case "other": return out(null, [say(SAY.other), ...(shut ? [shut] : nothingOpen.length ? nothingOpen : [text(fi ? `Nyt on myynnissä: ${open.map((product) => product.name).join(", ")}.` : `We sell these now: ${open.map((product) => product.name).join(", ")}.`)])], [topic("now"), topic("season")]);
  }

  // Turned off by staff, or an own answer that is gone: a person answers instead (#1206).
  const asked = match.kind === "berry" ? "berry" : match.key;
  if (staffAnswer(asked)?.enabled === false || (asked.startsWith("custom:") && !staffAnswer(asked))) return out(null, [say(SAY.none)], (["now", "price", "days"] as const).map((key) => topic(key)), { staff: true, askHelped: false });

  // The page "Become a picker" does not exist while it is off, and no berry changes the answer (#1471).
  if (asked === "picker") return facts.pickers
    ? out("picker", [say(SAY.picker)], [{ kind: "link", page: "picker", label: SAY.becomePicker[locale] }])
    : out("picker", [say(SAY.noPickers)], [], { staff: true });

  const berry = products.find((product) => product.id === match.productId);
  if (berry && !berry.reservable && !shut) return out("berry", [byAsk(berry)], [topic("now")], { staff: true, askHelped: false });
  if (match.kind === "berry") {
    if (!berry) return out(null, [say(SAY.none)], [topic("now")], { staff: true, askHelped: false });
    if (shut) return out("berry", [shut, facts.paused && !facts.seasonOver && prices([berry])], [topic("season")]);
    const now = state(berry);
    if (now === "upcoming") return out("berry", [soon(berry), prices([berry])], [newDays(berry), topic("now")]);
    if (now !== "available") return out("berry", [noDays(berry), startOfFull(berry), prices([berry])], [newDays(berry), topic("now")]);
    return out("berry", [!!startsLater(berry) && soon(berry), prices([berry]), daysOf(berry)], [...reserve(berry.id), topic("pickup"), topic("delivery")]);
  }

  const definition = TOPICS.find((item) => item.key === match.key);
  const own = staffAnswer(match.key)?.answer[locale];
  if (!definition) return out(match.key as TopicKey, [text(own ?? "")]);
  // Staff's own text stays as they wrote it.
  const written = text(own ?? [definition.text?.[locale], match.key === "change" && facts.orderPages && CANCEL_ON_PAGE[locale]].filter(Boolean).join(" "));
  switch (match.key) {
    case "now":
      return shut
        ? out("now", [shut], [topic("season"), topic("origin")])
        : out("now", [...(nothingOpen.length ? nothingOpen : [say(SAY.now)]), { kind: "berries", items: products.map((product) => {
          const main = packageSizes(product).main;
          return { productId: product.id, name: product.name, imageUrl: (product.media.find((image) => image.isPrimary) ?? product.media[0])?.url ?? null, priceCents: main?.priceCents ?? 0, volumeMl: main?.volumeMl ?? 0, state: state(product), from: startsLater(product) };
        }) }], [...reserve(), topic("days"), topic("price")]);
    case "price":
      return facts.seasonOver
        ? out("price", [say(SAY.over)], [topic("season")])
        : out("price", [prices(berry ? [berry] : products.filter((product) => product.reservable)), say(SAY.inAdvance)], [topic("days", berry?.id), topic("delivery"), topic("pay")]);
    case "days": {
      if (shut) return out("days", [shut], [topic("season")]);
      if (berry && state(berry) === "upcoming") return out("days", [soon(berry)], [newDays(berry), topic("now")]);
      const date = match.date;
      if (berry && state(berry) !== "available") return out("days", [noDays(berry), startOfFull(berry)], [waitFor(date, berry) ?? newDays(berry), topic("now")]);
      if (!berry && nothingOpen.length) return out("days", nothingOpen, [waitFor(date, undefined) ?? newDays(undefined), topic("now"), topic("season")]);
      if (date) {
        const list = berry ? [berry] : open;
        const free = list.filter((product) => shopDays(product, smallest(product)).some((day) => day.date === date && !day.reason));
        if (free.length) return out("days", [text(fi ? `Kyllä, ${longDay(date, locale)} on vielä vapaata:` : `Yes, there are free litres on ${longDay(date, locale)}:`), ...free.map((product) => daysOf(product, { date }))], [...reserve(berry?.id, date), topic("pickup"), topic("price", berry?.id)]);
        return out("days", [text(fi ? `${capital(longDay(date, locale))} ei ole vapaata. Nämä päivät ovat vapaana:` : `Nothing is free on ${longDay(date, locale)}. These days are free:`), ...list.map((product) => daysOf(product, { free: true })).filter((block) => block.kind === "days" && block.items.length > 0)], [waitFor(date, berry), ...reserve(berry?.id), topic("pickup")]);
      }
      if (!berry) return out("days", [say(SAY.whichBerry)], open.map((product) => ({ kind: "topic", topic: "days", productId: product.id, label: product.name })), { askHelped: false, most: Infinity });
      return out("days", [daysOf(berry)], [...reserve(berry.id), topic("pickup"), topic("price", berry.id)]);
    }
    case "pickup":
      return out("pickup", [{ kind: "place", name: facts.pickup.name, address: facts.pickup.address, time: facts.pickup.time, note: facts.pickup.instructions || null }], [topic("days"), topic("delivery"), topic("pay")]);
    case "season":
      // Nothing can be reserved now, but when a harvest starts is still true.
      if (facts.paused && !facts.seasonOver) return out("season", [shut, ...ahead.filter((product) => !berry || product === berry).map(soon)], [topic("price"), topic("pickup")]);
      return out("season", [facts.seasonOver ? say(SAY.over) : { kind: "berries", items: products.filter((product) => product.reservable && (!berry || product === berry)).map((product) => {
        const main = packageSizes(product).main;
        return { productId: product.id, name: product.name, imageUrl: null, priceCents: main?.priceCents ?? 0, volumeMl: main?.volumeMl ?? 0, state: state(product), from: startsLater(product) };
      }) }], [newDays(berry), topic("now"), topic("days")]);
    case "contact":
      return out("contact", [{ kind: "contact", phone: facts.contact.phone || null, email: facts.contact.email || null, hours: facts.contact.hours || null }], [], { staff: true });
    case "pay":
      return out("pay", [text(paymentText(facts.paymentMethods, locale))], [topic("pickup"), topic("delivery")]);
    case "mine":
    case "list":
      return out(null, [written], [], { staff: true, askHelped: false });
  }
  const followUps: Partial<Record<MatchKey, MatchKey[]>> = { delivery: ["price", "days"], reserve: ["days", "pay"], clean: ["origin", "price"], origin: ["clean", "now"], large: ["days"], change: [] };
  const linked = match.key === "reserve" || match.key === "large";
  return out(definition.key as TopicKey, [written, ...(linked ? (shut ? [shut] : nothingOpen) : [])], [...(linked ? reserve() : []), ...(followUps[match.key] ?? []).map((key) => topic(key))], { staff: !!definition.staff });
}
