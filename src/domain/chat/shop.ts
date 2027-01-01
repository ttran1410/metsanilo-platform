import type { Database } from "@/db/client";
import type { Locale } from "@/lib/format";
import { getPublicCatalog } from "../availability";
import { DomainError } from "../errors";
import { listPaymentMethods } from "../payment-methods";
import { findDefaultLocation, pickupDetails } from "../pickup-details";
import { countryOf } from "../shop-location";
import { listedProducts } from "../storefront-offer";
import { buildAnswer, type ChatFacts } from "./answer";
import { berryWords, matchQuestion, type Match } from "./match";
import { readStaffTopics, staffWordsOf } from "./staff-topics";
import type { MatchKey } from "./words";

/** A typed question, or a topic button with its berry. */
export type ChatQuestion = { locale: Locale } & ({ question: string } | { topic: MatchKey; productId?: string });

/** The shop as the chat reads it now. `chatOn` is checked only by the customers' routes. */
export async function readShop(database: Database, locale: Locale) {
  const catalog = await getPublicCatalog(database);
  if (!catalog) throw new DomainError("NOT_FOUND", "Shop is not configured", 404);
  const { shop, today } = catalog;
  const staff = await readStaffTopics(database, shop.id);
  const facts: ChatFacts = {
    locale,
    today,
    paused: !shop.active,
    seasonOver: catalog.seasonOver,
    products: listedProducts(catalog, locale),
    pickup: pickupDetails(shop, await findDefaultLocation(database, shop.id, "PICKUP"), locale),
    contact: { phone: shop.contactPhone, email: shop.contactEmail, hours: shop.contactHours },
    paymentMethods: (await listPaymentMethods(database)).filter(({ enabled }) => enabled).map(({ method }) => method),
    country: countryOf(shop),
    usualCity: shop.usualCity,
    waitingList: shop.waitingListVisible === true,
    orderPages: shop.orderPageVisible,
    pickers: shop.pickersVisible === true,
    staffAnswers: new Map(staff.map((topic) => [topic.key, topic])),
  };
  const berries = catalog.rows.map(({ product }) => product).filter((product, index, all) => all.findIndex((other) => other.id === product.id) === index).map(berryWords);
  return { shopId: shop.id, chatOn: shop.chatEnabled, writeToStaff: shop.chatStaffEnabled === true,
    /** Customers can reserve in the chat (#1210). */
    ordersOn: shop.chatEnabled && shop.chatOrdersEnabled,
    promise: { fi: shop.chatPromiseFi, en: shop.chatPromiseEn }, country: countryOf(shop), today, facts, berries, staffWords: staffWordsOf(staff) };
}

export type ChatShop = Awaited<ReturnType<typeof readShop>>;

/** Finds the topic and builds its answer. `counted` is what the day's count calls it. */
export function answerFrom({ facts, berries, today, staffWords }: Pick<ChatShop, "facts" | "berries" | "today" | "staffWords">, input: ChatQuestion) {
  let match: Match = "question" in input
    ? matchQuestion(input.question, berries, today, staffWords)
    : { kind: "topic", key: input.topic, productId: input.productId, found: [] };
  const isOn = (key: MatchKey) => facts.staffAnswers?.get(key)?.enabled !== false;
  // Without an answer that staff's words lead to, the question is what it was before they added them.
  if (match.kind === "which" && match.base && !match.taught?.some(isOn)) match = match.base;
  if (match.kind === "which") {
    // A turned-off answer is no choice. When one is left, that is the answer.
    const { productId, date, found } = match, options = match.options.filter(isOn);
    match = options.length > 1 ? { ...match, options } : { kind: "topic", key: options[0] ?? match.options[0], productId, date, found };
  }
  const key = match.kind === "topic" ? match.key : match.kind === "berry" ? "berry" : null;
  const known = key !== null && (!key.startsWith("custom:") || facts.staffAnswers?.has(key) === true);
  const answer = buildAnswer(match, facts);
  return {
    match, answer,
    /** The topic of the question, also when staff turned its answer off. */
    key: known ? key : null,
    turnedOff: known && facts.staffAnswers?.get(key)?.enabled === false,
    // Complaints and asking for a person go to staff.
    counted: answer.topic ?? (known ? key : key ? "none" : match.kind === "careful" || match.kind === "person" ? "staff" : match.kind),
  };
}
